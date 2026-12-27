package rpg.storage;

import rpg.storage.ProjectZip.ZipReader;

private typedef Match = {
	file:String,
	dir:String
}

typedef Archive = {
	zip:ZipReader,
	main:Buffer,
	headers:JsMap<String, Dynamic>,
	levelNames:Set<String>,
	atlasNames:Set<String>,
	index:Dynamic,
	readLevel:String->Dynamic,
	?required:Set<String>
}

/** The ZIP root is the project directory. Resources in subdirectory levels are relative to it too. */
class ProjectResources {
	static final gameFiles = ["game/events.json", "game/database.json"];

	// New projects start with an empty library. events-v1.json describes the command protocol.
	@:allow(rpg.storage.ProjectStorage)
	static function defaults(?existing:Dynamic):JsMap<String, Buffer> {
		final files = new JsMap<String, Buffer>();
		if (existing == null || !existing.has("game/events.json"))
			files.set("game/events.json", Buffer.from(Json.stringify({version:1, events:[], bindings:{}}, null, "  ") + "\n"));
		if (existing == null || !existing.has("game/database.json"))
			files.set("game/database.json", fs.readFileSync(Path.join(rpg.EventUi.assetsDir(), "database-v1.json")));
		return files;
	}

	public static function missingGameData(?existing:Dynamic) return defaults(existing).entries();

	static function json(bytes:Dynamic, name:String):Dynamic {
		try {
			return Json.parse(stripBom(bytes.toString()));
		} catch (error:Dynamic) {
			throw new Error("无法读取 JSON " + name + " · " + error.message);
		}
	}

	// Table IDs are not arbitrary paths. Validate mounted ZIPs and edited working copies alike.
	static function splitTables(manifest:Dynamic, levels:Dynamic, read:String->Dynamic) {
		final runtime = json(read(manifest.game), manifest.game);
		if (Syntax.strictNeq(runtime?.version, 1) || !isArray(runtime.modules) ||
			!runtime.modules.every((m:Dynamic) -> isString(m) && m.length > 0) || !isArray(runtime.tables))
			throw new Error("游戏入口格式错误 · " + manifest.game);
		if (runtime.startLevelIid != null && !levels.has(runtime.startLevelIid))
			throw new Error("游戏起始关卡不存在 · " + runtime.startLevelIid);
		final seen = new Set<String>();
		for (id in list(runtime.tables)) {
			if (!isString(id) || !~/^[a-z0-9_-]+\/[a-z0-9_-]+$/i.match(id) || seen.has(id.toLowerCase()))
				throw new Error("游戏数据表标识无效或重复 · " + id);
			seen.add(id.toLowerCase());
			final name = "game/" + id + ".json";
			final table = json(read(name), name);
			if (Syntax.strictNeq(table?.version, 1) || !(isArray(table.rows) ||
				(table.data != null && Syntax.typeof(table.data) == "object")))
				throw new Error("游戏数据表格式错误 · " + name);
		}
	}

	static function checkLevel(header:Dynamic, level:Dynamic) {
		final keys = ["iid", "identifier", "worldX", "worldY", "pxWid", "pxHei"];
		if (!isArray(level?.layerInstances) ||
			Lambda.exists(keys, k -> Reflect.field(header,k) != null && Syntax.strictNeq(Reflect.field(header,k), Reflect.field(level,k))))
			throw new Error("关卡数据与主工程不匹配 · " + (present(header.externalRelPath) ? header.externalRelPath : header.identifier));
	}

	// Traverse editor ValueWrappers, exported __value fields, and the table of contents together.
	static function projectPaths(project:Dynamic, resource:String->String, ?atlas:String->String):Dynamic->Void {
		atlas ??= resource;
		final defs:Dynamic = project.defs ?? {};
		final fileIds = new Set<Int>();
		function isFile(field:Dynamic):Bool {
			return ["FilePath","Array<FilePath>"].contains(field.__type) ||
				["F_Path","F_File"].contains(field.type) || fileIds.has(field.defUid ?? field.defId);
		}
		function map(value:Dynamic):Dynamic {
			if (isArray(value)) return list(value).map(map);
			return present(value) ? resource(value) : value;
		}
		function wrapper(value:Dynamic):Dynamic {
			if (isString(value) && ~/^V_String\(.*\)$/.match(value)) return "V_String(" + map(value.slice(9, -1)) + ")";
			final params:Dynamic = value?.params ?? value?.p;
			if (present(params?.length)) params[0] = map(params[0]);
			return value;
		}
		function fields(values:Dynamic) {
			for (field in list(values)) if (isFile(field)) {
				field.__value = map(field.__value);
				if (present(field.realEditorValues)) field.realEditorValues = field.realEditorValues.map(wrapper);
				if (present(field.realEditorValue)) field.realEditorValue = wrapper(field.realEditorValue);
			}
		}

		for (ts in list(defs.tilesets)) {
			if (present(ts.relPath)) ts.relPath = atlas(ts.relPath);
			else if (present(ts.path)) throw new Error("旧版图集路径，请先运行 tools/upgrade-ldtk.cjs");
		}
		for (def in list(defs.externalEnums).concat(list(defs.enums)))
			if (present(def.externalRelPath)) def.externalRelPath = resource(def.externalRelPath);
		final fieldDefs = list(defs.levelFields).copy();
		for (entity in list(defs.entities)) for (field in list(entity.fieldDefs)) fieldDefs.push(field);
		for (def in fieldDefs) {
			if (!isFile(def)) continue;
			if (def.uid != null) fileIds.add(def.uid);
			if (present(def.defaultOverride)) def.defaultOverride = wrapper(def.defaultOverride);
		}
		for (table in list(project.toc)) {
			final entity:Dynamic = Lambda.find(list(defs.entities), e -> Syntax.strictEq(e.identifier, table.identifier));
			final names = [for (f in list(entity?.fieldDefs)) if (isFile(f)) f.identifier];
			for (row in list(table.instancesData))
				for (key in names) if (row.fields != null && Reflect.hasField(row.fields, key))
					Reflect.setField(row.fields, key, map(Reflect.field(row.fields, key)));
		}
		return level -> {
			if (present(level.bgRelPath)) level.bgRelPath = resource(level.bgRelPath);
			fields(level.fieldInstances);
			for (layer in list(level.layerInstances)) {
				if (present(layer.__tilesetRelPath)) layer.__tilesetRelPath = atlas(layer.__tilesetRelPath);
				for (entity in list(layer.entityInstances)) fields(entity.fieldInstances);
			}
		};
	}

	static function animations(data:Dynamic, map:String->String):Dynamic {
		final database = json(data, "game/database.json");
		var changed = false;
		for (row in list(database.animations)) if (present(row.asset)) {
			final file = map(row.asset);
			if (file != row.asset) {
				row.asset = file;
				changed = true;
			}
		}
		return changed ? Json.stringify(database, null, "  ") + "\n" : data;
	}

	static function validParts(name:String):Bool {
		return Lambda.foreach(name.split("/"), p -> p.length > 0 && p != ".." && p != ".");
	}

	// A plain project can refer to ../shared/foo.png. A mounted ZIP cannot read outside its workspace.
	@:allow(rpg.storage.ProjectStorage)
	static function validPath(name:String):Bool return isString(name) && !~/[\\:\x00]/.match(name) && validParts(name);

	public static function openArchive(zip:ZipReader, ?materialize:String->Void):Archive {
		final names = new Set<String>(zip.names());
		final headers = new JsMap<String, Dynamic>();
		final levelNames = new Set<String>();
		final atlasNames = new Set<String>();
		function requireEntry(name:String):String {
			if (!validPath(name) || !names.has(name)) throw new Error("工程包中的资源路径无效或文件缺失 · " + name);
			return name;
		}
		function checkResource(name:String) {
			requireEntry(name);
			if (~/\.ldtkl$/i.match(name) || name == ProjectEntities.ENTRY || name == "manifest.json" || name == zip.project)
				throw new Error("工程包中的资源路径无效 · " + name);
		}
		function resource(name:String):String {
			checkResource(name);
			if (materialize != null) materialize(name);
			return name;
		}
		function atlas(name:String):String {
			checkResource(name);
			atlasNames.add(name);
			return name;
		}
		final main = zip.read(requireEntry(zip.project));
		final project = json(main, zip.project);
		// Validate atlas paths now, leave the pixels in the ZIP until the renderer needs them.
		final visit = projectPaths(project, resource, atlas);
		for (header in allLevels(project)) {
			final id = header.iid ?? header.identifier;
			if (!present(id) || headers.has(id)) throw new Error("工程包中关卡标识重复或无效 · " + id);
			headers.set(id, header);
			visit(header);
			if (present(header.externalRelPath)) {
				if (!project.externalLevels) throw new Error("关卡存储模式不一致 · " + header.identifier);
				final name = requireEntry(header.externalRelPath);
				if (!~/\.ldtkl$/i.match(name)) throw new Error("关卡路径无效 · " + name);
				if (levelNames.has(name)) throw new Error("关卡文件被多次引用 · " + name);
				levelNames.add(name);
			} else {
				if (project.externalLevels) throw new Error("关卡缺少独立文件 · " + header.identifier);
				checkLevel(header, header);
			}
		}
		if (Syntax.strictEq(zip.manifest?.version, 2)) {
			splitTables(zip.manifest, headers, name -> zip.read(resource(name)));
		} else {
			for (name in gameFiles) resource(name);
			animations(zip.read("game/database.json"), resource);
		}
		for (key in ["hd2d", "tilemap"]) if (zip.manifest != null && present(Reflect.field(zip.manifest, key)))
			requireEntry(Reflect.field(zip.manifest, key));
		final index = ProjectEntities.open(zip);
		function readLevel(iid:String):Dynamic {
			final header:Dynamic = headers.get(iid);
			if (header == null) throw new Error("工程包中不存在关卡 · " + iid);
			final name = header.externalRelPath;
			final level = present(name) ? json(zip.read(name), name) : Json.parse(Json.stringify(header));
			checkLevel(header, level);
			if (present(level.externalRelPath)) requireEntry(level.externalRelPath);
			visit(level);
			index.set(iid, ProjectEntities.summarize(level));
			return level;
		}
		return {zip:zip, main:main, headers:headers, levelNames:levelNames, atlasNames:atlasNames, index:index, readLevel:readLevel};
	}

	// Standard export validates all levels, unlike a lazy editor mount.
	public static function validateArchive(zip:ZipReader):Archive {
		final archive = openArchive(zip);
		for (iid => _ in archive.headers) archive.readLevel(iid);
		return archive;
	}

	public static function collect(projectPath:String, ?options:Dynamic) {
		options ??= {};
		final stage = Path.dirname(Path.resolve(projectPath));
		final source = Path.resolve(present(options.sourceDir) ? options.sourceDir : stage);
		final project = json(options.projectJson ?? fs.readFileSync(projectPath), projectPath);
		final previous:Archive = options.previous;
		final index = previous != null ? previous.index.fork() : ProjectEntities.open(null);
		final live = new Set<String>();
		var copied = 0;
		var written = 0;
		final manifest:Dynamic = previous != null && Syntax.strictEq(previous.zip.manifest?.version, 2)
			? Object.assign({}, previous.zip.manifest)
			: {format:"ldtk-zip", version:1, project:"project.ldtk"};
		final entries = new JsMap<String, Dynamic>();
		final imported = new JsMap<String, String>();
		final reserved = new Set<String>(["manifest.json", manifest.project, ProjectEntities.ENTRY]);

		function add(name:String, data:Dynamic) {
			if (entries.has(name)) throw new Error("工程包中存在重名文件 · " + name);
			entries.set(name, data);
		}

		function locate(name:String, ?first:String, ?second:String):Null<Match> {
			if (!isString(name) || name.length == 0 || ~/^[\\\/]{2}/.match(name)) throw new Error("资源路径无效 · " + name);
			final rel = StringTools.replace(name, "\\", "/");
			for (dir in new Set<String>([first ?? source, second ?? stage])) {
				final file = Path.resolve(dir, rel);
				if (fs.statSync(file, {throwIfNoEntry:false})?.isFile()) return {file:file, dir:dir};
			}
			return null;
		}

		function importResource(name:String, match:Null<Match>):String {
			// A cold or evicted atlas has no working file. Copy it without inflating it.
			if (match == null && previous != null && previous.atlasNames.has(name)) {
				if (!entries.has(name)) add(name, previous.zip.raw(name));
				return name;
			}
			if (match == null) throw new Error("缺少工程资源 · " + name);
			final file = match.file;
			final key = js.Node.process.platform == "win32" ? file.toLowerCase() : file;
			if (imported.has(key)) return imported.get(key);
			final bytes:Buffer = fs.readFileSync(file);
			var rel = Path.relative(match.dir, file).split(Path.sep).join("/");
			if (StringTools.startsWith(rel, "../") || Path.isAbsolute(rel) || reserved.has(rel.toLowerCase())) {
				final id = fingerprint(bytes).substring(0, 16);
				rel = "resources/" + id + "/" + Path.basename(file);
			}
			final existing:Dynamic = entries.get(rel);
			if (!Buffer.isBuffer(existing) || !bytes.equals(existing)) add(rel, bytes);
			imported.set(key, rel);
			return rel;
		}
		function resource(name:String):String return importResource(name, locate(name));

		final visit = projectPaths(project, resource);
		for (header in allLevels(project)) {
			final iid = header.iid ?? header.identifier;
			if (present(iid) && live.has(iid)) throw new Error("工程包中关卡标识重复 · " + iid);
			if (present(iid)) live.add(iid);
			final old:Dynamic = previous?.headers.get(iid);
			if (previous != null && !isArray(header.layerInstances)) {
				if (!present(old?.externalRelPath)) throw new Error("关卡缺少数据 · " + iid);
				// A placeholder may contain just the IID. Keep the last successful save's header and path.
				for (key in Object.keys(header)) Syntax.delete(header, key);
				Object.assign(header, old);
				add(old.externalRelPath, previous.zip.raw(old.externalRelPath));
				copied++;
				continue;
			}
			var level = header;
			// Duplicates may still carry the original level's path. Only the matching IID owns it.
			final rel:String = previous != null ? old?.externalRelPath
				: header.externalRelPath != null ? StringTools.replace(header.externalRelPath, "\\", "/") : null;
			if (!isArray(header.layerInstances) && present(rel)) {
				final match = locate(rel, stage, source);
				if (match == null) throw new Error("缺少外部关卡 · " + rel);
				level = json(fs.readFileSync(match.file), rel);
				visit(header);
			}
			checkLevel(header, level);
			visit(level);
			final id = present(header.iid) ? header.iid : present(header.identifier) ? header.identifier : header.uid;
			final keep = present(rel) && ~/^[^:]+\.ldtkl$/i.match(rel) && validParts(rel);
			if (!keep && (id == null || !~/^[\w-]+$/.match(id))) throw new Error("无效关卡标识 · " + id);
			final name = keep ? rel : "levels/" + id + ".ldtkl";
			level.externalRelPath = null;
			if (present(iid)) index.set(iid, ProjectEntities.summarize(level));
			final body = Json.stringify(level);
			final value = previous != null ? previous.zip.reuse(name, body) : body;
			if (Syntax.strictEq(value, body)) written++;
			else copied++;
			add(name, value);
			header.externalRelPath = name;
			header.layerInstances = null;
		}
		project.externalLevels = true;
		final main = Json.stringify(project);
		add(manifest.project, main);
		add(ProjectEntities.ENTRY, index.serialize(live));

		// Include only owned sidecars, never unrelated projects, settings or backups.
		if (manifest.version == 2) {
			splitTables(manifest, live, name -> entries.get(resource(name)));
		} else if (options.newProject) {
			for (name => data in defaults(entries)) add(name, data);
		} else {
			for (name in gameFiles) {
				final match = locate(name);
				if (match != null) importResource(name, match);
				else if (!options.upgrade) throw new Error("工程缺少 " + name + "，请重新打开工程或运行 tools/upgrade-ldtk.cjs");
			}
		}
		final db = "game/database.json";
		if (entries.has(db))
			entries.set(db, animations(entries.get(db), name -> importResource(name, locate(name) ?? locate("game/" + name))));

		function baked(dir:String) {
			final abs = Path.join(source, dir);
			if (!fs.lstatSync(abs, {throwIfNoEntry:false})?.isDirectory()) return;
			for (entry in list(fs.readdirSync(abs, {withFileTypes:true}))) {
				if (~/^\.|^(backups?|tools|node_modules)$/i.match(entry.name)) continue;
				final name = dir + "/" + entry.name;
				if (entry.isDirectory()) baked(name);
				else if (entry.isFile() && ~/\.(json|ldtk|ldtkl|png|jpg|jpeg|webp|bin)$/i.match(name)) resource(name);
			}
		}
		baked("baked");
		if (previous != null) {
			// Unopened levels may reference assets the working directory has never seen.
			for (name in previous.zip.names()) {
				if (name == "manifest.json" || name == previous.zip.project || previous.levelNames.has(name) || entries.has(name))
					continue;
				final asset = Path.join(stage, name);
				if (fs.existsSync(asset)) add(name, fs.readFileSync(asset));
				else add(name, previous.zip.raw(name));
			}
			// Read opaque references only when rebuilding an existing v2 render index.
			final renderIndex = "baked/render-index.json";
			if (manifest.version == 2 && entries.has(renderIndex)) {
				final snapshot = {
					names: () -> arrayFrom(entries.keys()),
					read: (name:String) -> {
						final value:Dynamic = entries.get(name);
						if (isString(value)) return Buffer.from(value);
						return Buffer.isBuffer(value) ? value : previous.zip.read(name);
					}
				};
				final render = ProjectBake.generate(snapshot, project,
					header -> json(snapshot.read(header.externalRelPath), header.externalRelPath));
				entries.set(renderIndex, Json.stringify(render));
			}
			// Level bodies already went through reuse() for the per-save counters.
			for (name => value in entries)
				if (Buffer.isBuffer(value) || (isString(value) && !previous.levelNames.has(name)))
					entries.set(name, previous.zip.reuse(name, value));
		}
		if (entries.has("baked/ldtk/ldtk-bundle.json")) manifest.hd2d = "baked/ldtk/ldtk-bundle.json";
		if (entries.has("baked/place_127/manifest.json")) manifest.tilemap = "baked/place_127/manifest.json";
		if (Lambda.exists(ProjectAtlases.roles, role -> entries.has(role.relPath))) manifest.rpgTilesets = true;
		return {entries:entries, manifest:manifest, main:main, copied:copied, written:written};
	}
}
