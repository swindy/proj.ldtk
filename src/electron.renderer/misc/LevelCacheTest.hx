package misc;

#if debug
import electron.renderer.IpcRenderer;

/** Renderer integration checks run by tests/playtest/archive-cli.cjs. **/
class LevelCacheTest {
	// Operate on a disposable project model. No writes to the reopened fixture.
	static function checkReferences(p:data.Project, check:(Bool,String)->Void):Bool {
		for(w in p.worlds)
		for(l in w.levels) {
			var rows = p.archive.entityRows(l.iid);
			if( rows==null ) continue;
			for(row in rows)
			for(iid in (row.refs:Array<String>)) {
				var copy = p.clone();
				copy.tidy();
				var target = copy.getEntityInstanceByIid(iid);
				if( target==null || target._li.level.iid==l.iid ) continue;
				var source = copy.getLevelAnywhere(l.uid);
				check(!source.isLoaded(), "Resolving target also loaded its referrer");
				var dest = copy.createWorld(false);
				var moved = target._li.level;
				check(moved.moveToWorld(dest) && !source.isArchiveClean() && !source.isLoaded(), "Move did not invalidate deferred references");
				var referrer = copy.getEntityInstanceByIid(row.iid);
				check(referrer!=null && referrer.hasEntityRefTo(target), "Cross-world reference was lost");
				var address = referrer.getEntityRefFieldTo(target).getFullJsonValue();
				var values:Array<Dynamic> = Std.isOfType(address,Array) ? address : [address];
				check(Lambda.exists(values,r->r!=null && r.entityIid==iid && r.worldIid==dest.iid), "Stale world IID");
				dest.removeLevel(moved);
				check(!referrer.hasEntityRefTo(target), "Removal left a dangling reference");
				return true;
			}
		}
		return false;
	}

	public static function run(p:data.Project, level:data.Level, fixture:Dynamic) {
		final editor = page.Editor.ME;
		final levels = p.worlds[0].levels;
		final limit = data.Project.LEVEL_CACHE_LIMIT;
		function loaded() return levels.filter(l->l.isLoaded()).length;
		function reads():Int return p.archive.stats().reads;
		function check(ok:Bool, message:String) {
			if( !ok ) {
				var detail = message+" loaded="+loaded()+" "+haxe.Json.stringify(p.archive.stats());
				IpcRenderer.invoke("playtest:result",{status:"failed",message:detail});
				throw new js.lib.Error(detail);
			}
		}
		final first = editor.curLevel;
		final initialReads = reads();
		final initialLoaded = loaded();
		check(initialReads==1 && initialLoaded==1 && first.isLoaded(), "Expected just the active level at startup");
		function bit(index:Int,coord:Null<Int>):Int {
			var li = level.layerInstances[index];
			return coord==null ? (li.visible ? 1 : 0) : li.gridTiles.get(coord)[0].flips;
		}
		if( fixture.verify!=null ) {
			editor.selectLevel(level);
			final value = bit(fixture.verify.layer,fixture.verify.coord);
			check(value==fixture.verify.flips, "Layer edit missing after reopen");
			var references = checkReferences(p,check);
			IpcRenderer.invoke("playtest:result",{status:"ready",level:level.identifier,flips:value,references:references});
			return;
		}

		final other = level==first ? levels[1] : level;
		editor.selectLevel(other);
		check(other.isLoaded() && reads()==initialReads+1, "Selecting a new level must load it once");
		editor.selectLevel(first);
		editor.selectLevel(level);
		check(reads()==initialReads+1, "Revisiting a cached level read it again");

		// For auto-layer-only projects toggle visibility instead of flipping a painted tile.
		final painted = Lambda.find(level.layerInstances, li->li.gridTiles.keys().hasNext());
		final layer = painted ?? level.layerInstances[0];
		check(layer!=null, "The target level needs a layer");
		final index = level.layerInstances.indexOf(layer);
		final coord:Null<Int> = painted==null ? null : layer.gridTiles.keys().next();
		function flips() return bit(index,coord);
		final before = flips();
		final changed = before ^ 1;
		if( painted!=null ) {
			layer.gridTiles.get(coord)[0].flips = changed;
			editor.ge.emit(LayerInstanceEditedByTool(layer));
		}
		else {
			layer.visible = !layer.visible;
			editor.ge.emit(LayerInstanceVisiblityChanged(layer));
		}
		editor.curLevelTimeline.saveLayerState(layer);
		check(editor.curLevelTimeline.undo() && flips()==before, "Undo failed");
		editor.ge.onEndOfFrame();
		check(editor.curLevelTimeline.redo() && flips()==changed, "Redo failed");
		editor.ge.onEndOfFrame();
		check(!level.isArchiveClean(), "Edited level was marked clean");

		final peers = levels.filter(l->l!=first && l!=other);
		peers.sort((a,b)->a.pxWid*a.pxHei-b.pxWid*b.pxHei);
		check(peers.length>limit+1, "Too few levels to force eviction");
		final untouched = peers[peers.length-1];
		for(i in 0...(limit+1)) {
			editor.selectLevel(peers[i]);
		}
		final retained = loaded();
		check(retained<=limit && !peers[0].isLoaded() && editor.curLevel.isLoaded(), "Clean level eviction failed");
		editor.selectLevel(peers[0]);
		final readsBeforeSave = reads();
		check(readsBeforeSave==initialReads+limit+3 && peers[0].isLoaded() && !untouched.isLoaded(), "Unexpected reads after eviction");
		check(level.isLoaded() && !level.isArchiveClean() && flips()==changed, "Unsaved edit lost after eviction");
		check(!p.unloadLevel(level,editor.curLevel) && !p.unloadLevel(editor.curLevel,editor.curLevel), "Protected level unloaded");
		// LastChance uses this snapshot for level deletion, resize and definition changes.
		final snapshot = p.snapshot();
		check(snapshot.levels.filter(l->l.layerInstances!=null).length==1, "Snapshot expanded unmodified levels");
		final restored = data.Project.fromJson(p.filePath.full,snapshot,p.archive);
		restored.tidy();
		check(!restored.getLevelAnywhere(untouched.uid).isLoaded() && restored.getLevelAnywhere(level.uid).isLoaded()
			&& reads()==readsBeforeSave, "Snapshot restore read unrelated levels");
		editor.saveForPlaytest(outcome -> switch outcome {
			case Saved(file):
				final stats = p.archive.stats();
				check(stats.copied==levels.length-1 && stats.written==1, "Expected exactly one rewritten level");
				check(reads()==readsBeforeSave && !untouched.isLoaded() && level.isArchiveClean(), "Save read cold levels or left dirty state");
				check(p.unloadLevel(level,editor.curLevel) && !level.isLoaded(), "Manual unload failed");
				editor.selectLevel(level);
				check(reads()==readsBeforeSave+1 && flips()==changed, "Reload after save used stale data");
				check(editor.curLevelTimeline.undo() && flips()==before, "History lost across unload");
				editor.ge.onEndOfFrame();
				check(editor.curLevelTimeline.redo() && flips()==changed, "Redo after unload failed");
				IpcRenderer.invoke("playtest:result",{
					status:"ready",level:level.identifier,file:file,initialReads:initialReads,initialLoaded:initialLoaded,
					retained:retained,reads:readsBeforeSave,copied:stats.copied,written:stats.written,
					verify:{layer:index,coord:coord,flips:changed}
				});
			case _: IpcRenderer.invoke("playtest:result",{status:"failed",message:Std.string(outcome)});
		});
	}
}
#end
