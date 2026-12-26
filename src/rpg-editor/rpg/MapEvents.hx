package rpg;

import haxe.Json;
import js.lib.Error;
import js.lib.Promise;

/** Bind a grid cell to one event. The renderer owns all LDtk model mutations. */
class MapEvents {
	static function uses(commands:Array<Dynamic>,id:String):Bool {
		for (command in commands) {
			if (command.type == "Common" && command.id == id) return true;
			if (command.type == "If" && (uses(command.yes,id) || uses(command.no,id))) return true;
		}
		return false;
	}

	static function shared(data:Dynamic,rows:Array<Dynamic>,iid:String,id:String):Bool {
		for (key in Reflect.fields(data.bindings))
			if (key != iid && Reflect.field(data.bindings,key) == id) return true;
		for (row in rows)
			if (row.iid != iid && Events.field(row,"eventId") == id) return true;
		for (event in (data.events:Array<Dynamic>)) if (event.id != id)
			for (page in (event.pages:Array<Dynamic>)) if (uses(page.commands,id)) return true;
		return false;
	}

	static function nextName(events:Array<Dynamic>):String {
		final used:Map<String,Bool> = [];
		for (event in events) if (event.name != null) used.set(event.name,true);
		var n = 1;
		while (true) {
			final name = "EV" + StringTools.lpad(Std.string(n++),"0",3);
			if (!used.exists(name)) return name;
		}
	}

	/** Shared library bindings are copied on edit so that only this cell changes. */
	public static function session(o:Dynamic):Dynamic {
		final p:String = o.path, iid:String = o.iid;
		var data = Events.current(p);
		var rows:Array<Dynamic> = o.rows;
		final events:Array<Dynamic> = data.events;
		final original:Dynamic = Lambda.find(rows,r -> r.iid == iid);
		final direct:String = Events.field(original,"eventId");
		final hasField = direct != null && direct != "";
		final prior:String = hasField ? direct : Reflect.field(data.bindings,iid);
		final template = Lambda.find(events,e -> e.id == prior);
		final cloneBinding = prior != null && shared(data,rows,iid,prior);
		final legacy = original != null && original.__identifier != "MapEvent";
		var id = prior;
		if (prior == null || prior == "" || cloneBinding) {
			id = "map_" + iid;
			while (Lambda.exists(events,e -> e.id == id)) id = "map_" + Events.uuid();
		}
		final event:Dynamic = template != null ? EventUi.clone(template) : {
			version:1, name:legacy ? original.__identifier : nextName(events), note:"",
			pages:[{trigger:"ActionButton",conditions:[],commands:[],priority:legacy ? "same" : "below"}]
		};
		event.id = id;
		if (legacy) for (page in (event.pages:Array<Dynamic>)) {
			page.priority ??= "same";
			if (!Reflect.hasField(page,"graphic")) page.graphic = {
				characterId:Events.field(original,"characterId") ?? 0,
				direction:Events.field(original,"direction") ?? "down"
			};
		}

		function persist(draft:Dynamic):Promise<Bool> {
			// Session errors are promise rejections, including validation before the first write.
			return Promise.resolve(true).then(_ -> {
				if (Json.stringify(data) != Json.stringify(Events.current(p))) throw new Error("事件库已更新，请重新打开事件");
				if (hasField && (cloneBinding || draft == null)) throw new Error("请先在实体属性中解除 eventId 引用");
				final next:Dynamic = EventUi.clone(data);
				final nextEvents:Array<Dynamic> = next.events;
				final row = Lambda.find(rows,r -> r.iid == iid);
				final action = row == null ? "create" : draft == null && !legacy ? "remove" : "update";
				var updated = rows;
				if (draft != null) {
					if (action == "create") {
						updated = rows.copy();
						updated.push({
							level:o.level, levelIid:o.levelIid, iid:iid,
							__identifier:"MapEvent", __grid:[o.x,o.y], fieldInstances:[]
						});
					}
					final index = Lambda.findIndex(nextEvents,e -> e.id == id);
					final saved:Dynamic = EventUi.clone(draft);
					saved.id = id;
					if (index < 0) nextEvents.push(saved);
					else nextEvents[index] = saved;
					if (!hasField) Reflect.setField(next.bindings,iid,id);
				}
				else {
					Reflect.deleteField(next.bindings,iid);
					if (action == "remove") updated = rows.filter(r -> r.iid != iid);
					if (!shared(data,rows,iid,id)) next.events = nextEvents.filter(e -> e.id != id);
				}

				final staged = Events.stage(p,next,updated);
				return Promise.resolve(true).then(_ -> {
					return (o.persist(iid,action):Promise<Bool>);
				}).then(_ -> {
					// The map now contains the new IID. Retain it even if the final rename fails.
					data = next;
					rows = updated;
					staged.commit();
					return true;
				}).catchError(error -> {
					staged.cancel();
					throw error;
				});
			});
		}
		return {
			event:event, db:Events.database(p), events:events, rows:rows,
			level:o.level, x:o.x, y:o.y, legacy:legacy, atlas:o.atlas,
			existing:template != null || original != null && !legacy,
			save:persist, remove:() -> persist(null), onClose:o.onClose
		};
	}

	/** Without game state, display the first page specifying a character graphic. */
	public static function previews(p:String):Dynamic {
		final data = Events.current(p);
		final graphics:Map<String,Dynamic> = [];
		for (event in (data.events:Array<Dynamic>)) {
			for (page in (event.pages:Array<Dynamic>)) if (page.graphic != null) {
				graphics.set(event.id,page.graphic);
				break;
			}
		}
		final images:Dynamic = js.lib.Object.create(null);
		for (iid in Reflect.fields(data.bindings)) {
			final graphic = graphics.get(Reflect.field(data.bindings,iid));
			if (graphic == null || !Std.isOfType(graphic.characterId,Int)
				|| graphic.characterId < 0 || graphic.characterId > 239) continue;
			final offset = switch graphic.direction {
				case "down": 0;
				case "up": 2;
				case "left","right": 4;
				default: continue;
			};
			Reflect.setField(images,iid,{tile:graphic.characterId * 6 + offset, flip:graphic.direction == "left"});
		}
		return images;
	}

	public static function open(doc:js.html.Document,options:Dynamic):Dynamic {
		return MapEventDialog.open(doc,session(options));
	}
}
