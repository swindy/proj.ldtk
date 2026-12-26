package rpg;

import haxe.Json;
import js.lib.Error;
import js.node.Fs;
import js.node.Path;

typedef StagedEvents = {
	final commit:() -> Void;
	final cancel:() -> Void;
}

/** Shared by the event library, map placement and pre-play validation. */
class Events {
	public static final spec:Dynamic = EventUi.asset("events-v1.json");
	public static final tables:Dynamic = {itemId:"items", actorId:"actors", shopId:"shops", troopId:"troops"};
	public static final drafts:Map<String,Dynamic> = [];

	public static function file(p:String):String return Path.join(Path.dirname(p), "game", "events.json");
	public static function databaseFile(p:String):String return Path.join(Path.dirname(p), "game", "database.json");
	public static function uuid():String return js.Lib.require("node:crypto").randomUUID();

	static function read(path:String):Dynamic return Json.parse(Fs.readFileSync(path, "utf8"));

	public static function load(p:String):Dynamic {
		final path = file(p);
		if (Fs.existsSync(path)) return read(path);
		return {version:1, events:[], bindings:{}};
	}

	public static function current(p:String):Dynamic return drafts.get(p) ?? load(p);

	// The archive owns these rows. Attach the current level name to a separate view.
	public static function appendEntities(rows:Array<Dynamic>,level:String,levelIid:String,entities:Array<Dynamic>):Void {
		for (entity in entities) rows.push({
			level:level, levelIid:levelIid, iid:entity.iid, __identifier:entity.__identifier,
			__grid:entity.__grid, fieldInstances:entity.fieldInstances
		});
	}

	public static function entities(p:String):Array<Dynamic> {
		#if editor
		if (page.Editor.exists() && page.Editor.ME.project?.workPath == p)
			return page.MapEvents.entities(page.Editor.ME.project);
		#end
		final storage:Dynamic = EventUi.asset("project-storage.cjs");
		final rows:Array<Dynamic> = [];
		final project = read(p);
		var levels:Array<Dynamic> = project.levels ?? [];
		if (levels.length == 0 && project.worlds != null)
			levels = [for (world in (project.worlds:Array<Dynamic>)) for (level in (world.levels:Array<Dynamic>)) level];
		for (level in levels) {
			var cached:Array<Dynamic> = storage.entityRows(p,level.iid);
			var data:Dynamic = null;
			if (cached == null) {
				data = storage.readLevel(p,level);
				// Reading an older archive creates its missing summary. Plain JSON has no index.
				cached = storage.entityRows(p,level.iid);
			}
			if (cached != null) {
				appendEntities(rows,level.identifier,level.iid,cached);
				continue;
			}
			if (data.layerInstances == null) continue;
			for (layer in (data.layerInstances:Array<Dynamic>)) {
				if (layer.entityInstances == null) continue;
				appendEntities(rows,level.identifier,level.iid,layer.entityInstances);
			}
		}
		return rows;
	}

	public static function database(p:String):Dynamic {
		final target = databaseFile(p);
		final db:Dynamic = Fs.existsSync(target) ? read(target) : EventUi.asset("database-v1.json");
		if (db == null || js.Syntax.strictNeq(db.version,1)) throw new Error("game/database.json version");
		for (key in Reflect.fields(tables)) {
			final name:String = Reflect.field(tables,key);
			final rows:Array<Dynamic> = Reflect.field(db,name);
			if (!Std.isOfType(rows,Array)) throw new Error("game/database.json " + name);
			final ids:Map<String,Bool> = [];
			for (row in rows) {
				if (row == null || !Std.isOfType(row.id,String) || row.id == "" || ids.exists(row.id))
					throw new Error('game/database.json $name ' + row?.id);
				ids.set(row.id,true);
			}
		}
		return db;
	}

	public static function search(db:Dynamic,k:String,text = ""):Array<Dynamic> {
		final query = StringTools.trim(text).toLowerCase();
		final rows:Array<Dynamic> = Reflect.field(db,Reflect.field(tables,k));
		return rows.filter(row -> (row.name + " " + row.id).toLowerCase().indexOf(query) >= 0);
	}

	static function fail(message:String):Void throw new Error("game/events.json " + message);

	/**
	 * New instances and edited database rows may not yet exist on disk. Validate
	 * the candidate snapshot before either editor commits its changes.
	 */
	public static function validate(p:String,data:Dynamic,?rows:Array<Dynamic>,?databaseOverride:Dynamic):Void {
		if (data == null || js.Syntax.strictNeq(data.version,1) || !Std.isOfType(data.events,Array)
			|| js.Lib.typeof(data.bindings) != "object" || data.bindings == null || Std.isOfType(data.bindings,Array))
			fail("version or structure");
		final db = databaseOverride ?? database(p);
		rows ??= entities(p);
		final instances:Map<String,Dynamic> = [];
		for (row in rows) instances.set(row.iid,row);
		final ids:Map<String,Bool> = [];
		final events:Array<Dynamic> = data.events;
		for (event in events) {
			if (event == null || js.Syntax.strictNeq(event.version,1) || !Std.isOfType(event.id,String)
				|| !~/^[A-Za-z0-9_-]+$/.match(event.id) || ids.exists(event.id))
				fail("version/id " + event?.id);
			ids.set(event.id,true);
		}
		final fields = Reflect.fields(tables);
		function check(value:Dynamic,type:String,at:String,depth = 0):Void {
			if (depth > 32) fail(at);
			switch type {
				case "command", "condition":
					final dict = Reflect.field(spec,type + "s");
					if (value == null || !Std.isOfType(value.type,String) || !Reflect.hasField(dict,value.type)) fail(at + ".type");
					final shape = Reflect.field(dict,value.type);
					for (key in Reflect.fields(shape))
						check(Reflect.field(value,key),Reflect.field(shape,key),at + "." + key,depth + 1);
					for (key in fields) if (Reflect.hasField(value,key)) {
						final id = Reflect.field(value,key);
						final records:Array<Dynamic> = Reflect.field(db,Reflect.field(tables,key));
						if (records == null || !Lambda.exists(records,r -> r.id == id)) fail('$at.$key $id');
					}
					if (value.type == "Common" && !ids.exists(value.id)) fail(at + ".id");
					if (value.type == "Transfer") {
						final target = instances.get(value.entityIid);
						if (target == null || target.levelIid != value.levelIid || target.__identifier != "SpawnPoint")
							fail(at + ".entityIid");
					}
				case "commands", "conditions", "choices":
					if (!Std.isOfType(value,Array) || type == "choices" && value.length == 0) fail(at);
					final child = type == "choices" ? "string" : type.substr(0,type.length - 1);
					for (i => entry in (value:Array<Dynamic>)) check(entry,child,'$at[$i]',depth + 1);
				case "string": if (!Std.isOfType(value,String) || value.length == 0) fail(at);
				case "bool": if (!Std.isOfType(value,Bool)) fail(at);
				// The JS runtime permits integer command values beyond Haxe's 32-bit Int.
				case "int": if (!Std.isOfType(value,Float) || value % 1 != 0) fail(at);
				case "direction": if (!["up","down","left","right"].contains(value)) fail(at);
				default: fail(at);
			}
		}
		for (event in events) {
			if (!Std.isOfType(event.pages,Array) || event.pages.length == 0) fail(event.id + ".pages");
			for (i => page in (event.pages:Array<Dynamic>)) {
				final at = event.id + '.pages[$i]';
				if (page == null || !(spec.triggers:Array<String>).contains(page.trigger)) fail(at + ".trigger");
				if (page.graphic != null) {
					final id = page.graphic.characterId;
					if (!Std.isOfType(id,Int) || id < 0 || id > 239) fail(at + ".graphic.characterId");
					check(page.graphic.direction,"direction",at + ".graphic.direction");
				}
				if (page.priority != null && !["below","same","above"].contains(page.priority)) fail(at + ".priority");
				for (key in ["walkAnime","stepAnime","directionFix","through"])
					if (Reflect.hasField(page,key)) check(Reflect.field(page,key),"bool",at + "." + key);
				final m = page.movement;
				if (m != null) {
					if (!["fixed","random","approach","custom"].contains(m.type)) fail(at + ".movement.type");
					if (!Std.isOfType(m.speed,Int) || m.speed < 1 || m.speed > 6) fail(at + ".movement.speed");
					if (!Std.isOfType(m.frequency,Int) || m.frequency < 1 || m.frequency > 5) fail(at + ".movement.frequency");
					if (m.type == "custom" || m.route != null) {
						if (!Std.isOfType(m.route,Array) || m.type == "custom" && m.route.length == 0) fail(at + ".movement.route");
						for (dir in (m.route:Array<Dynamic>)) check(dir,"direction",at + ".movement.route");
					}
				}
				for (key in ["commands","conditions"]) check(Reflect.field(page,key),key,at + "." + key);
			}
		}
		for (iid in Reflect.fields(data.bindings)) {
			final id = Reflect.field(data.bindings,iid);
			if (!Std.isOfType(id,String) || !ids.exists(id) || !instances.exists(iid)) fail('$iid → $id');
		}
		for (row in rows) {
			final ref:String = field(row,"eventId");
			if (ref != null && ref != "" && !ids.exists(ref)) fail(row.iid + " → " + ref);
		}
	}

	public static function field(entity:Dynamic,key:String):Dynamic {
		if (entity?.fieldInstances != null)
			for (f in (entity.fieldInstances:Array<Dynamic>)) if (f.__identifier == key) return f.__value;
		return null;
	}

	public static function stage(p:String,data:Dynamic,?rows:Array<Dynamic>):StagedEvents {
		validate(p,data,rows);
		final target = file(p);
		Fs.mkdirSync(Path.dirname(target),cast {recursive:true});
		final tmp = target + "." + uuid() + ".tmp";
		final storage:Dynamic = EventUi.asset("project-storage.cjs");
		function cleanup() {
			storage.cancelEvents(p,tmp);
			if (Fs.existsSync(tmp)) Fs.unlinkSync(tmp);
		}
		try Fs.writeFileSync(tmp,Json.stringify(data,null,"  ") + "\n",{flag:FsOpenFlag.WriteCheck})
		catch (error:Dynamic) {
			if (error.code != "EEXIST") cleanup();
			throw error;
		}
		storage.stageEvents(p,tmp);
		return {
			commit:() -> {
				drafts.set(p,data);
				storage.publish(p,tmp,target);
				drafts.remove(p);
			},
			cancel:cleanup
		};
	}

	public static function save(p:String,data:Dynamic):Void {
		drafts.set(p,data);
		final pending = stage(p,data);
		try pending.commit() catch (error:Dynamic) {
			pending.cancel();
			throw error;
		}
	}

	public static function beforePlay(p:String):Void {
		if (drafts.exists(p)) save(p,drafts.get(p));
		if (Fs.existsSync(file(p))) validate(p,load(p));
	}
}
