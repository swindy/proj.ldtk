package rpg.storage;

class ProjectAtlases {
	// Import conventions only. Consumers always use the tileset's relPath.
	public static final roles = [
		{identifier:"Actors", relPath:"atlas/actors.png", pxWid:1536, pxHei:240, tileGridSize:16},
		{identifier:"Portraits", relPath:"atlas/portraits.png", pxWid:768, pxHei:720, tileGridSize:48}
	];

	public static function register(project:Dynamic, role:Dynamic):Dynamic {
		final defs:Dynamic = project.defs ??= {};
		final tilesets:Array<Dynamic> = defs.tilesets ??= [];
		// Old exports can have stale nextUid values. Avoid walking tile instances.
		var uid = Math.max(1, project.nextUid ?? 0);
		function reserve(item:Dynamic) {
			if (isInt(item?.uid)) uid = Math.max(uid, item.uid + 1);
		}
		for (values in Object.values(defs)) if (isArray(values))
			for (item in list(values)) {
				reserve(item);
				for (field in list(item.fieldDefs)) reserve(field);
			}
		for (world in [project].concat(list(project.worlds))) {
			reserve(world);
			for (level in list(world.levels)) reserve(level);
		}
		if (!isInt(uid) || uid >= 0x7fffffff) throw new Error("图集 UID 超出范围");
		final def = Object.assign({}, role, {
			uid:uid, embedAtlas:null, spacing:0, padding:0,
			__cWid:role.pxWid / role.tileGridSize, __cHei:role.pxHei / role.tileGridSize,
			tags:[], tagsSourceEnumUid:null, enumTags:[], customData:[], savedSelections:[], cachedPixelData:null
		});
		tilesets.push(def);
		project.nextUid = uid + 1;
		return def;
	}
}
