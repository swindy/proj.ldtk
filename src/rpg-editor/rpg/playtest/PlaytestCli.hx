package rpg.playtest;

import haxe.Json;
import js.Node;
import js.lib.Error;
import js.lib.Object;
import js.node.Fs;
import js.node.Os;
import js.node.Path;
import rpg.storage.ProjectResources;
import rpg.storage.ProjectZip;
import rpg.storage.ProjectZip.ZipReader;
import rpg.storage.ProjectResources.Archive;
import rpg.storage.StorageTools;

/** The debug CLI always saves an isolated copy, never the input project. */
class PlaytestCli {
	static function isolate(json:Dynamic) {
		json.customCommands = [];
		json.backupOnSave = json.exportTiled = json.simplifiedExport = false;
		json.imageExportMode = "None";
		final flags = new js.lib.Set<String>(json.flags ?? []);
		flags.add("IgnoreBackupSuggest");
		json.flags = [for (flag in flags) flag];
	}

	// Exercise cache limits with a single atlas. Two UIDs deliberately share a path.
	static function addAtlasPeers(json:Dynamic, archive:ZipReader, entries:js.lib.Map<String, Dynamic>):Dynamic {
		final tilesets:Array<Dynamic> = json.defs.tilesets;
		final source = Lambda.find(tilesets, t -> t.relPath != null && ~/\.png$/i.match(t.relPath));
		if (source == null) throw new Error("Atlas test requires a PNG tileset");
		final peers:Array<Int> = [];
		function copy(identifier:String, relPath:String):Int {
			final uid:Int = json.nextUid;
			json.nextUid = uid + 1;
			tilesets.push(Object.assign({}, source, {uid:uid, identifier:identifier, relPath:relPath}));
			return uid;
		}
		for (i in 0...6) {
			final relPath = 'cache-test/atlas-$i.png';
			if (entries.has(relPath)) throw new Error("Atlas fixture path in use: " + relPath);
			entries.set(relPath, archive.raw(source.relPath));
			peers.push(copy("CacheAtlas_" + i, relPath));
		}
		return {peers:peers, alias:copy("CacheAtlasAlias", "cache-test/atlas-0.png")};
	}

	static function validateEntities(snapshot:Archive) {
		final entities = new js.lib.Set<String>();
		final refs:Array<String> = [];
		for (iid => _ in snapshot.headers) {
			final actual = snapshot.readLevel(iid);
			for (layer in (actual.layerInstances:Array<Dynamic>))
				for (entity in (layer.entityInstances ?? [] : Array<Dynamic>)) {
					if (entities.has(entity.iid)) throw new Error("Duplicate entity: " + entity.iid);
					entities.add(entity.iid);
					for (field in (entity.fieldInstances ?? [] : Array<Dynamic>)) {
						if (!StringTools.contains(field.__type, "EntityRef")) continue;
						final values:Array<Dynamic> = Std.isOfType(field.__value, Array) ? field.__value : [field.__value];
						for (ref in values) if (ref != null) refs.push(ref.entityIid);
					}
				}
		}
		for (id in refs) if (!entities.has(id)) throw new Error("Missing entity: " + id);
	}

	public static function fixture(request:Dynamic, dir:String):Dynamic {
		return copyFixture(request, dir, false, false);
	}

	static function copyFixture(request:Dynamic, dir:String, cache:Bool, atlas:Bool):Dynamic {
		final archive = ProjectZip.open(StorageTools.fs.realpathSync.native(request.project));
		return StorageTools.withCleanup(() -> {
			var json:Dynamic;
			var target:Dynamic;
			if (cache) {
				// Keep compressed levels and the index cold during fixture setup.
				json = Json.parse(archive.read(archive.project).toString("utf8"));
				if (!json.externalLevels || (!atlas && json.levels.length < 8)) throw new Error("Cache test requires packed levels");
				target = Lambda.find((json.levels:Array<Dynamic>), l -> l.identifier == request.level);
			} else {
				final snapshot = ProjectResources.openArchive(archive);
				json = Json.parse(snapshot.main.toString("utf8"));
				target = null;
				for (header in snapshot.headers)
					if (header.identifier == request.level) {
						target = header;
						break;
					}
				if (target != null) validateEntities(snapshot);
			}
			if (target == null) throw new Error("Unknown level: " + request.level);
			isolate(json);
			final project = Path.join(dir, "fixture.ldtk");
			final test:Dynamic = {project:project, iid:json.iid, level:target.identifier, levelIid:target.iid};
			final entries = new js.lib.Map<String,Dynamic>();
			for (name in archive.names())
				if (name != "manifest.json" && name != archive.project) entries.set(name, archive.raw(name));
			if (cache) {
				test.verify = request.verify;
				test.atlases = atlas ? addAtlasPeers(json, archive, entries) : null;
			}
			entries.set(archive.project, Json.stringify(json));
			ProjectZip.api.pack(project, entries, archive.manifest);
			return test;
		}, archive.close);
	}

	public static function install(app:Dynamic, ipc:Dynamic, argv:Array<String>, timeout = 60000):Null<String> {
		final index = argv.indexOf("--test-case");
		if (index < 0) return null;
		final reqIndex = argv.indexOf("--request");
		if (reqIndex < 0 || argv[reqIndex + 1] == null || argv[reqIndex + 1] == "") {
			app.exit(2);
			return null;
		}
		final file = Path.resolve(argv[reqIndex + 1]);
		final result = Path.join(Path.dirname(file), "editor.json");
		var req:Dynamic = {};
		var finished = false;
		var timer:js.node.Timers.Timeout = null;
		function finish(code:Int, message:String, ?data:Dynamic) {
			if (finished) return;
			finished = true;
			Node.clearTimeout(timer);
			Fs.writeFileSync(result + ".tmp", Json.stringify({
				version:1, session:req.session, code:code, status:code == 0 ? "passed" : "failed",
				message:message, data:data ?? {}
			}));
			Fs.renameSync(result + ".tmp", result);
			app.exit(code);
		}
		timer = Node.setTimeout(() -> finish(5, "Editor timeout"), timeout);
		try {
			req = Json.parse(Fs.readFileSync(file, "utf8"));
			final name = argv[index + 1];
			final cases = ["validate","playtest","npc-create","village-create","archive-save","archive-new","archive-cache","archive-atlas"];
			if (js.Syntax.strictNeq(req.version, 1) || !req.session || !cases.contains(name)) {
				finish(2, "Invalid test request");
				return null;
			}
			final tmp = Fs.mkdtempSync(Path.join(Os.tmpdir(), "ldtk-test-"));
			app.setPath("userData", tmp);
			final test:Dynamic = switch name {
				case "archive-new": {project:Path.join(tmp, "新地图.ldtk")};
				case "archive-atlas" | "archive-cache": copyFixture(req, tmp, true, name == "archive-atlas");
				default: fixture(req, tmp);
			}
			final dir = Path.join(tmp, "settings");
			if (name == "playtest") PlaytestSettings.settings(dir, test.iid, test.project).set(req.exe, Path.dirname(test.project));
			ipc.on("playtest:fixture", (ev:Dynamic) -> {
				ev.returnValue = Object.assign({}, test, {name:name, dir:dir});
			});
			ipc.handle("playtest:result", (_, data:Dynamic) -> {
				final ok = data.status == "ready" && (name == "archive-new" || data.level == test.level);
				finish(ok ? 0 : 4, data.message != null && data.message != "" ? data.message : data.status, data);
			});
			return dir;
		} catch (error:Dynamic) {
			finish(3, error.message);
			return null;
		}
	}
}
