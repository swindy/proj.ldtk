package rpg.storage;

private typedef Chunk = {
	final cx:Int;
	final cy:Int;
	final ranges:Array<Array<Int>>;
}

/** Derive the index only from saved LDtk level bodies and game tables. */
class ProjectBake {
	static inline function digest(value:Dynamic):String return fingerprint(Json.stringify(value));

	// Each chunk records contiguous runs in the original tile array, without copying cells.
	static function pages(layer:Dynamic):Dynamic {
		final grid:Int = layer.__gridSize;
		final ox:Int = layer.__pxTotalOffsetX ?? layer.pxOffsetX ?? 0;
		final oy:Int = layer.__pxTotalOffsetY ?? layer.pxOffsetY ?? 0;
		final key = present(layer.gridTiles?.length) ? "gridTiles" : "autoLayerTiles";
		final tiles = list(Reflect.field(layer, key));
		final buckets = new JsMap<String, Chunk>();
		if (!isInt(grid) || grid <= 0) throw new Error("无效图层网格 " + layer.iid);
		for (i => tile in tiles) {
			final x = tile.px[0] + ox;
			final y = tile.px[1] + oy;
			if (!isInt(x) || !isInt(y) || !isInt(tile.t)) throw new Error("无效图块 " + layer.iid + " " + i);
			// A tile with a partial-cell offset can overlap multiple chunks.
			for (cy in Math.floor(y / 512)...Math.floor((y + grid - 1) / 512) + 1)
				for (cx in Math.floor(x / 512)...Math.floor((x + grid - 1) / 512) + 1) {
					final id = cx + "," + cy;
					if (!buckets.has(id)) buckets.set(id, {cx:cx, cy:cy, ranges:[]});
					final ranges = buckets.get(id).ranges;
					final last = ranges[ranges.length - 1];
					if (last != null && last[0] + last[1] == i) last[1]++;
					else ranges.push([i, 1]);
				}
		}
		return {
			tileArray:key, tileCount:tiles.length, offsetPx:[ox,oy], grid:grid, sourceHash:digest(layer),
			layerIid:layer.iid, defUid:layer.layerDefUid, name:layer.__identifier,
			tilesetUid:layer.overrideTilesetUid ?? layer.__tilesetDefUid ?? null,
			editorVisible:Syntax.strictNeq(layer.visible, false), chunks:arrayFrom(buckets.values())
		};
	}

	public static function generate(z:Dynamic, project:Dynamic, load:Dynamic->Dynamic):Dynamic {
		final names = new Set<String>(z.names());
		final atlases = list(project.defs?.tilesets).map(t -> {
			if (present(t.relPath) && !names.has(t.relPath)) throw new Error("图集缺失 " + t.relPath);
			return {
				uid:t.uid, path:t.relPath, grid:t.tileGridSize, definitionHash:digest(t),
				imageHash:present(t.relPath) ? fingerprint(z.read(t.relPath)) : null
			};
		});
		final seen = new Set<String>();
		final levels = allLevels(project).map(h -> {
			final level = load(h);
			if (Syntax.strictNeq(level.iid, h.iid) || !present(level.iid) || seen.has(level.iid))
				throw new Error("关卡 IID 错误 " + h.identifier);
			seen.add(level.iid);
			if (!isArray(level.layerInstances)) throw new Error("缺少图层 " + level.identifier);
			final layers = [for (layer in list(level.layerInstances))
				if (["Tiles","IntGrid","AutoLayer"].contains(layer.__type)) pages(layer)];
			for (layer in layers)
				if (layer.tilesetUid != null && !Lambda.exists(atlases, t -> Syntax.strictEq(t.uid, layer.tilesetUid)))
					throw new Error("找不到图集 " + layer.tilesetUid);
			return {
				levelIid:level.iid, name:level.identifier, path:h.externalRelPath ?? null,
				originPx:[level.worldX,level.worldY], sizePx:[level.pxWid,level.pxHei], levelHash:digest(level), layers:layers
			};
		});
		final extraDependencies = [for (path in ["game/events/common-events.json", "game/events/map-events.json", "game/events/variables.json"])
			if (names.has(path)) {path:path, hash:fingerprint(z.read(path))}];
		final data:Dynamic = {
			version:1, extraDependencies:extraDependencies, chunkPx:512, rangeFormat:"start,count",
			projectIid:project.iid, definitionsHash:digest(project.defs ?? {}), atlases:atlases, levels:levels
		};
		data.sourceHash = digest(data);
		return data;
	}
}
