package rpg.storage;

import js.lib.Promise;
import rpg.storage.ProjectResources.Archive;
import rpg.storage.ProjectZip.ZipReader;

private typedef ArchiveLevel = #if editor ldtk.Json.LevelJson #else Dynamic #end;

/** The public path stays the archive path for recent files, backups and F6. */
typedef EditorArchive = {
	var workPath(default,null):String;
	function readLevel(iid:String):ArchiveLevel;
	function levelPath(iid:String):Null<String>;
	function levelHeader(iid:String):ArchiveLevel;
	function entityRows(iid:String):Null<Array<Dynamic>>;
	function hasAtlas(path:String):Bool;
	function materializeAtlas(path:String):Bool;
	function releaseAtlas(path:String):Bool;
	function atlasStats():Dynamic;
	function stats():Dynamic;
	function importFile(file:String):String;
	function save(file:String, projectJson:String, ?copyOnly:Bool):Void;
	function close():Void;
}

private typedef StagedTable = {
	target:String,
	originalText:String,
	newText:String
}

/** The editor, file watchers and RPG tools use real paths. Extract atlases on demand
	while keeping the level bodies in the ZIP. */
class ProjectStorage {
	static final sessions = initSessions();

	static function initSessions() {
		final active = new JsMap<String, Dynamic>();
		if (Syntax.typeof(js.Browser.window) != "undefined") {
			js.Browser.window.addEventListener("unload", _ -> {
				for (session in active) session.close();
			});
		}
		return active;
	}

	public static function readMain(file:String):String {
		final reader = ProjectZip.open(file);
		return withCleanup(() -> reader.read(reader.project).toString("utf8"), reader.close);
	}

	static function extract(reader:ZipReader, root:String) {
		final archive = ProjectResources.validateArchive(reader);
		final paths = new JsMap<String, String>();
		// Standalone LDtk expects a level directory matching the main file stem.
		final project:Dynamic = Json.parse(archive.main.toString());
		for (i => level in allLevels(project)) if (present(level.externalRelPath)) {
			final dest = Path.parse(reader.project).name + "/level-" + i + ".ldtkl";
			paths.set(level.externalRelPath, dest);
			level.externalRelPath = dest;
		}
		fs.writeFileSync(Path.join(root, reader.project), Json.stringify(project, null, "  "), {flag:"wx"});
		// The standard export changes level paths, which are also part of the index.
		final index = "baked/render-index.json";
		final rebake = reader.manifest.version == 2 && reader.names().contains(index)
			? ProjectBake.generate(reader, project, header -> archive.readLevel(header.iid))
			: null;
		for (name in reader.names()) {
			if (name == "manifest.json" || name == reader.project || name == ProjectEntities.ENTRY) continue;
			final target = Path.join(root, paths.get(name) ?? name);
			fs.mkdirSync(Path.dirname(target), {recursive:true});
			final data:Dynamic = rebake != null && name == index ? Json.stringify(rebake) : reader.read(name);
			fs.writeFileSync(target, data, {flag:"wx"});
		}
	}

	/** Only write to a newly created directory. Never merge into an existing project. */
	public static function exportJson(file:String, parent:String):String {
		final reader = ProjectZip.open(file);
		final root = Path.join(parent, Path.parse(file).name + "-json");
		return withCleanup(() -> {
			fs.mkdirSync(root);
			try extract(reader, root) catch (error:Dynamic) {
				fs.rmSync(root, {recursive:true, force:true});
				throw error;
			}
			return Path.join(root, reader.project);
		}, reader.close);
	}

	// The Ogmo importer produces a new in-memory project.
	public static function importProject(source:String, target:String, projectJson:String) {
		if (!isString(projectJson)) throw new Error("缺少导入工程数据");
		final result = ProjectResources.collect(source, {projectJson:projectJson, newProject:true});
		ProjectZip.api.pack(target, result.entries, result.manifest);
	}

	static function stamp(file:String):String return revisionOf(fs.statSync(file, {bigint:true}));

	static function mount(reader:ZipReader, root:String, ?created:Array<String>, ?previous:Archive):Archive {
		// An atlas may double as a background, custom field or animation. Keep files needed
		// by other consumers across saves that do not revisit all previously read levels.
		final required = new Set<String>(previous?.required);
		try {
			final snapshot = ProjectResources.openArchive(reader, name -> {
				if (required.has(name)) return;
				final target = Path.join(root, name);
				if (!fs.existsSync(target)) {
					fs.mkdirSync(Path.dirname(target), {recursive:true});
					fs.writeFileSync(target, reader.read(name), {flag:"wx"});
					created?.push(target);
				}
				required.add(name);
			});
			snapshot.required = required;
			return snapshot;
		} catch (error:Dynamic) {
			reader.close();
			throw error;
		}
	}

	/** Start new projects in an empty workspace so an unrelated game/ folder beside the
		destination cannot silently become part of the project. */
	public static function create(?file:String):EditorArchive {
		final root:String = fs.mkdtempSync(Path.join(js.node.Os.tmpdir(), "ldtk-editor-"));
		var project = "project.ldtk";
		var current:String = null;
		var archive:Archive = null;
		final counts = {reads:0, copied:0, written:0};
		final atlasCounts = {reads:0, hits:0, released:0};
		final atlasFiles = new JsMap<String, Null<String>>();
		try {
			if (present(file)) {
				current = Path.resolve(file);
				archive = mount(ProjectZip.open(current), root);
				project = archive.zip.project;
				fs.writeFileSync(Path.join(root, project), archive.main, {flag:"wx"});
			} else {
				fs.mkdirSync(Path.join(root, "game"));
				for (name => data in ProjectResources.defaults())
					fs.writeFileSync(Path.join(root, name), data, {flag:"wx"});
			}
		} catch (error:Dynamic) {
			archive?.zip.close();
			fs.rmSync(root, {recursive:true, force:true});
			throw error;
		}

		final workPath = Path.join(root, project);
		final pending = new JsMap<String, {name:String, packed:Bool}>();
		var mapSave:{packed:Bool} = null;
		function close() {
			if (!sessions.delete(workPath)) return;
			archive?.zip.close();
			archive = null;
			atlasFiles.clear();
			try fs.rmSync(root, {recursive:true, force:true, maxRetries:2})
			catch (error:Dynamic) js.Browser.console.warn("LDtk editor cache:", error.message);
		}

		function readLevel(iid:String):Dynamic {
			if (archive == null) throw new Error("工程未保存或已关闭");
			counts.reads++;
			return archive.readLevel(iid);
		}

		function levelPath(iid:String):Null<String> return archive?.headers.get(iid)?.externalRelPath ?? null;

		function levelHeader(iid:String):Dynamic {
			final header:Dynamic = archive?.headers.get(iid);
			if (header == null) throw new Error("工程包中不存在关卡 · " + iid);
			return Json.parse(Json.stringify(header));
		}

		function entityRows(iid:String):Null<Array<Dynamic>> return archive?.index.rows(iid) ?? null;
		function hasAtlas(name:String):Bool return archive != null && archive.atlasNames.has(name);

		function materializeAtlas(name:String):Bool {
			if (!sessions.has(workPath)) throw new Error("工程已关闭");
			if (!hasAtlas(name)) {
				// Before their first save new imports have no backing entry to release.
				return ProjectResources.validPath(name) &&
					fs.statSync(Path.join(root, name), {throwIfNoEntry:false})?.isFile() == true;
			}
			final target = Path.join(root, name);
			if (fs.existsSync(target)) {
				atlasCounts.hits++;
				if (!atlasFiles.has(name)) atlasFiles.set(name, null);
				return true;
			}
			// Validate and decode first so a failed read can never leave a cache hit.
			final data = archive.zip.read(name);
			fs.mkdirSync(Path.dirname(target), {recursive:true});
			final fd:Int = fs.openSync(target, "wx");
			try {
				withCleanup(() -> fs.writeFileSync(fd, data), () -> fs.closeSync(fd));
				atlasFiles.set(name, stamp(target));
			} catch (error:Dynamic) {
				fs.unlinkSync(target);
				throw error;
			}
			atlasCounts.reads++;
			return true;
		}

		function releaseAtlas(name:String):Bool {
			if (!hasAtlas(name) || !atlasFiles.has(name) || archive.required.has(name)) return false;
			final target = Path.join(root, name);
			try {
				if (!fs.lstatSync(target, {throwIfNoEntry:false})?.isFile()) {
					atlasFiles.delete(name);
					return false;
				}
				if (stamp(current) != archive.zip.revision) return false;
				if (atlasFiles.get(name) != stamp(target)) {
					// A hot reload may have replaced the file. Remove it only if the latest save has those bytes.
					final bytes:Buffer = fs.readFileSync(target);
					if (Syntax.strictEq(archive.zip.reuse(name, bytes), bytes)) return false;
				}
				fs.unlinkSync(target);
			} catch (error:Dynamic) {
				// A viewer may have the file open on Windows. Keep the copy.
				if (["EPERM","EBUSY","EACCES","ENOENT"].contains(error.code)) return false;
				throw error;
			}
			atlasFiles.delete(name);
			atlasCounts.released++;
			return true;
		}

		function importFile(file:String):String {
			final relative = Path.relative(root, file);
			if (!Path.isAbsolute(relative) && relative.split(Path.sep)[0] != "..")
				return relative.split(Path.sep).join("/");
			final data:Buffer = fs.readFileSync(file);
			final parts = Path.parse(file);
			final dir = Path.join(root, "resources");
			// Unopened levels may already own a name, even if the asset was never extracted.
			final existing = new Set<String>(archive?.zip.names().map(pathKey));
			fs.mkdirSync(dir, {recursive:true});
			var i = 0;
			while (true) {
				final name = i > 0 ? parts.name + "-" + i + parts.ext : parts.base;
				i++;
				final target = Path.join(dir, name);
				if (!fs.existsSync(target)) {
					if (existing.has(pathKey("resources/" + name))) continue;
					fs.writeFileSync(target, data, {flag:"wx"});
				} else if (!fs.readFileSync(target).equals(data)) continue;
				return "resources/" + name;
			}
		}

		function save(target:String, ?projectJson:String, copyOnly = false):Void {
			if (!sessions.has(workPath)) throw new Error("工程已关闭");
			final dest = Path.resolve(target);
			final inPlace = current != null && Path.relative(current, dest) == "";
			if (inPlace && copyOnly) throw new Error("工程副本不能覆盖当前工程");
			function checkRevision() {
				if (inPlace && fs.existsSync(dest) && stamp(dest) != archive.zip.revision)
					throw new Error("工程已在其他窗口修改，请另存为新文件");
			}
			checkRevision();
			final result = ProjectResources.collect(workPath, {projectJson:projectJson, previous:archive});
			// Map events can create an entity and change its binding in the same save.
			for (tmp => edit in pending) {
				final body:Buffer = fs.readFileSync(tmp);
				result.entries.set(edit.name, archive != null ? archive.zip.reuse(edit.name, body) : body);
			}
			if (copyOnly) {
				ProjectZip.api.pack(dest, result.entries, result.manifest);
				return;
			}
			final temp = workPath + "." + uuid() + ".tmp";
			final created = new Array<String>();
			var staged = false;
			withCleanup(() -> {
				try {
					fs.writeFileSync(temp, result.main, {flag:"wx"});
					final next = ProjectZip.api.pack(dest, result.entries, result.manifest, reader -> {
						final snapshot = mount(reader, root, created, archive);
						checkRevision();
						fs.renameSync(temp, workPath);
						staged = true;
						return snapshot;
					});
					archive?.zip.close();
					archive = next;
					current = dest;
					counts.copied = result.copied;
					counts.written = result.written;
					for (edit in pending) edit.packed = true;
					if (mapSave != null) mapSave.packed = true;
				} catch (error:Dynamic) {
					if (staged) {
						if (archive != null) fs.writeFileSync(workPath, archive.main);
						else fs.unlinkSync(workPath);
					}
					for (name in created) fs.unlinkSync(name);
					throw error;
				}
			}, () -> { if (fs.existsSync(temp)) fs.unlinkSync(temp); });
		}

		function publish(tmp:String, target:String):Void {
			if (current == null) throw new Error("请先保存工程");
			final edit = pending.get(tmp);
			final old:Buffer = fs.existsSync(target) ? fs.readFileSync(target) : null;
			fs.renameSync(tmp, target);
			pending.delete(tmp);
			if (edit == null || !edit.packed) {
				try save(current) catch (error:Dynamic) {
					if (old == null) fs.unlinkSync(target);
					else fs.writeFileSync(target, old);
					throw error;
				}
			}
		}

		function restoreTables(staged:Array<StagedTable>) {
			if (sessions.has(workPath)) for (edit in staged) fs.writeFileSync(edit.target, edit.originalText);
		}

		function stageTables(edits:Array<Dynamic>):Array<StagedTable> {
			if (current == null || archive?.zip.manifest.version != 2) throw new Error("请先打开分类数据库工程");
			if (mapSave != null) throw new Error("正在保存地图事件");
			if (!isArray(edits)) throw new Error("数据表修改列表无效");
			final game:String = archive.zip.manifest.game;
			final source = archive.zip.read(game).toString("utf8");
			if (fs.readFileSync(Path.join(root, game), "utf8") != source)
				throw new Error("数据表目录已更新，请重新打开工程");
			final runtime:Dynamic = Json.parse(stripBom(source));
			final targets = new JsMap<String, StagedTable>();
			// Validate the entire batch, including edits through other tools, before touching any file.
			for (edit in edits) {
				final table:String = edit.table;
				if (!runtime.tables.includes(table)) throw new Error("未登记的数据表 · " + table);
				if (targets.has(table)) throw new Error("重复的数据表 · " + table);
				final target = Path.join(root, "game", table + ".json");
				if (Syntax.strictNeq(fs.readFileSync(target, "utf8"), edit.originalText))
					throw new Error("数据表已更新，请重新打开后再编辑 · " + table);
				final data:Dynamic = isString(edit.newText) ? Json.parse(stripBom(edit.newText)) : null;
				if (Syntax.strictNeq(data?.version, 1) || !(isArray(data.rows) || data.data != null && Syntax.typeof(data.data) == "object"))
					throw new Error("数据表格式错误 · " + table);
				targets.set(table, {target:target, originalText:edit.originalText, newText:edit.newText});
			}
			// Only the atomic archive replacement publishes the changes. Roll back partial writes too.
			final staged:Array<StagedTable> = [];
			try {
				for (edit in targets) if (edit.originalText != edit.newText) {
					staged.push(edit);
					fs.writeFileSync(edit.target, edit.newText);
				}
				return staged;
			} catch (error:Dynamic) {
				restoreTables(staged);
				throw error;
			}
		}

		function saveTables(edits:Array<Dynamic>) {
			final staged = stageTables(edits);
			try {
				if (staged.length > 0) save(current);
			} catch (error:Dynamic) {
				restoreTables(staged);
				throw error;
			}
		}

		// Stage tables before ProjectSaver gathers them and hashes them for the render index.
		function saveMapEvent(edit:Dynamic, action:String, persist:(Void->Bool)->Dynamic):Promise<Dynamic> {
			var staged:Array<StagedTable>;
			try staged = stageTables([edit]) catch (error:Dynamic) return Promise.reject(error);
			final change = mapSave = {packed:false};
			return new Promise<Dynamic>((resolve, reject) -> resolve(persist(() -> change.packed))).then(ok -> {
				if (!change.packed) {
					if (!ok || action != "update") throw new Error("地图实体未保存，请重试");
					// No pending map edit, so the renderer skipped ProjectSaver.
					if (staged.length > 0) save(current);
				}
				return Lib.undefined;
			}).catchError((error:Dynamic) -> {
				if (!change.packed) {
					restoreTables(staged);
					throw error;
				}
				// Keep a committed pair intact if an optional post-save export failed.
				return Lib.undefined;
			}).finally(() -> { mapSave = null; });
		}

		final session = {
			workPath:workPath, close:close, importFile:importFile, save:save, publish:publish,
			pending:pending, saveTables:saveTables, saveMapEvent:saveMapEvent,
			saveTable:(table:String, originalText:String, newText:String) ->
				saveTables([{table:table, originalText:originalText, newText:newText}]),
			isSplit:() -> archive?.zip.manifest.version == 2,
			hasAtlas:hasAtlas, materializeAtlas:materializeAtlas, releaseAtlas:releaseAtlas,
			atlasStats:() -> Object.assign({}, atlasCounts, {resident:atlasFiles.size}),
			readLevel:readLevel, levelPath:levelPath, levelHeader:levelHeader, entityRows:entityRows,
			stats:() -> Object.assign({}, counts)
		};
		sessions.set(workPath, session);
		return session;
	}

	public static function readLevel(workPath:String, header:Dynamic):Dynamic {
		if (header.layerInstances != null || !present(header.externalRelPath)) return header;
		final session:Dynamic = sessions.get(Path.resolve(workPath));
		if (session != null) return session.readLevel(header.iid ?? header.identifier);
		throw new Error("独立关卡必须来自已打开的 ZIP 工程，请先运行 tools/upgrade-ldtk.cjs");
	}

	public static function entityRows(workPath:String, iid:String):Null<Array<Dynamic>> {
		return sessions.get(Path.resolve(workPath))?.entityRows(iid) ?? null;
	}

	public static function materializeAtlas(workPath:String, name:String):Bool {
		return sessions.get(Path.resolve(workPath))?.materializeAtlas(name) ?? false;
	}

	public static function stageEvents(workPath:String, tmp:String):Void {
		sessions.get(Path.resolve(workPath))?.pending.set(tmp, {name:"game/events.json", packed:false});
	}

	public static function cancelEvents(workPath:String, tmp:String):Void {
		sessions.get(Path.resolve(workPath))?.pending.delete(tmp);
	}

	public static function publish(workPath:String, tmp:String, target:String):Void {
		final session:Dynamic = sessions.get(Path.resolve(workPath));
		if (session != null) session.publish(tmp, target);
		else fs.renameSync(tmp, target);
	}

	public static function isSplit(workPath:String):Bool {
		return present(workPath) && sessions.get(Path.resolve(workPath))?.isSplit() == true;
	}

	public static function saveTables(workPath:String, edits:Array<Dynamic>):Void {
		final session:Dynamic = sessions.get(Path.resolve(workPath));
		if (session == null) throw new Error("工程已关闭，请重新打开");
		session.saveTables(edits);
	}

	public static function saveTable(workPath:String, table:String, originalText:String, newText:String):Void {
		saveTables(workPath, [{table:table, originalText:originalText, newText:newText}]);
	}

	public static function saveMapEvent(workPath:String, edit:Dynamic, action:String, persist:(Void->Bool)->Dynamic):Promise<Dynamic> {
		final session:Dynamic = sessions.get(Path.resolve(workPath));
		if (session == null) throw new Error("工程已关闭，请重新打开");
		return session.saveMapEvent(edit, action, persist);
	}
}
