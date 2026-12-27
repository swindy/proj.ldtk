package rpg.storage;

/** A missing record is unknown. [] means the level was inspected and has no entities.
	Never open a level just to fill the optional editor index. */
class ProjectEntities {
	public static final ENTRY = "editor/entities.json";
	static final eventFields = new Set<String>(["eventId", "characterId", "direction"]);

	public static function summarize(level:Dynamic):Null<Array<Dynamic>> {
		if (!isArray(level?.layerInstances)) return null;
		final rows = [];
		for (layer in list(level.layerInstances)) {
			for (entity in list(layer.entityInstances)) {
				final refs = new JsMap<String, Null<Int>>();
				final fields = [];
				for (field in list(entity.fieldInstances)) {
					final value = field.__value;
					if (eventFields.has(field.__identifier))
						fields.push({__identifier:field.__identifier, __type:field.__type, __value:value});
					if (field.__type == "EntityRef" || field.__type == "Array<EntityRef>") {
						for (ref in (isArray(value) ? list(value) : [value]))
							if (isString(ref?.entityIid) && ref.entityIid.length > 0 && !refs.has(ref.entityIid))
								refs.set(ref.entityIid, field.defUid);
					}
				}
				final row:Dynamic = {
					iid:entity.iid, layerIid:layer.iid ?? null, __identifier:entity.__identifier,
					__grid:entity.__grid?.slice() ?? [], fieldInstances:fields, refs:arrayFrom(refs.keys())
				};
				// Link endpoints in level space avoid retaining the target's tiles or entities.
				if (entity.px != null && entity.__pivot != null && entity.width != null && entity.height != null) {
					final x = entity.px[0] + (layer.__pxTotalOffsetX ?? 0);
					final y = entity.px[1] + (layer.__pxTotalOffsetY ?? 0);
					row.link = [x, y, Math.round(x + (0.5 - entity.__pivot[0]) * entity.width),
						Math.round(y + (0.5 - entity.__pivot[1]) * entity.height)];
					if (refs.size > 0) {
						row.refFields = [for (uid in refs) uid ?? null];
						if (~/^#[a-f0-9]{6}$/i.match(entity.__smartColor))
							row.color = Lib.parseInt(entity.__smartColor.slice(1), 16);
					}
				}
				rows.push(row);
			}
		}
		return rows;
	}

	static function validRow(row:Dynamic):Bool {
		return isString(row?.iid) && row.iid.length > 0 &&
			(Syntax.strictEq(row.layerIid, null) || isString(row.layerIid)) &&
			isString(row.__identifier) &&
			(row.link == null || (isArray(row.link) && row.link.length == 4 && row.link.every(isInt))) &&
			isArray(row.__grid) && row.__grid.every(isInt) &&
			isArray(row.fieldInstances) && row.fieldInstances.every((f:Dynamic) -> eventFields.has(f?.__identifier)) &&
			isArray(row.refs) && row.refs.every((iid:Dynamic) -> isString(iid) && iid.length > 0) &&
			(row.color == null || isInt(row.color)) &&
			(row.refFields == null || (isArray(row.refFields) && row.refFields.length == row.refs.length &&
				row.refFields.every((id:Dynamic) -> id == null || isInt(id))));
	}

	public static function open(reader:Dynamic):Dynamic {
		final index = new JsMap<String, Array<Dynamic>>();
		if (reader != null && reader.names().includes(ENTRY)) {
			try {
				final doc:Dynamic = Json.parse(reader.read(ENTRY));
				if (Syntax.strictEq(doc?.version, 1) && doc.levels != null && Syntax.typeof(doc.levels) == "object" && !isArray(doc.levels)) {
					for (iid in Object.keys(doc.levels)) {
						final rows:Dynamic = Reflect.field(doc.levels, iid);
						if (isArray(rows) && rows.every(validRow)) index.set(iid, rows);
					}
				}
			} catch (_:Dynamic) {
				// The index is derived. Old archives and unreadable indexes start cold.
				index.clear();
			}
		}
		return view(index);
	}

	// Share immutable per-level summaries until a save replaces an entire row list.
	static function view(index:JsMap<String, Array<Dynamic>>):Dynamic {
		return {
			fork: () -> view(new JsMap(index)),
			rows: (iid:String) -> index.get(iid) ?? null,
			set: (iid:String, rows:Array<Dynamic>) -> {
				if (rows == null) index.delete(iid);
				else index.set(iid, rows);
				return;
			},
			serialize: (liveIids:Dynamic) -> {
				final levels:Dynamic = Object.create(null);
				final iids:Array<String> = arrayFrom(liveIids);
				for (iid in iids) if (index.has(iid)) Reflect.setField(levels, iid, index.get(iid));
				return Json.stringify({version:1, levels:levels});
			}
		};
	}
}
