package data;

/** A file can back several tilesets, a level background and multiple thumbnails.
	Project owns the image data. Evict by path only when no live drawable uses it. */
class AtlasCache {
	public static inline final LIMIT = 4;
	public static inline final MAX_PIXEL_BYTES = 64 * 1024 * 1024;
	final project:Project;
	final recent:Map<String,Int> = [];
	var clock = 0;
	var pending = false;
	var retryAt = 0.;

	public function new(project:Project) {
		this.project = project;
	}

	public function touch(path:String) {
		if( path==null ) return;
		if( !recent.exists(path) ) {
			pending = true;
		}
		recent.set(path,++clock);
	}

	public inline function forget(path:String) recent.remove(path);
	public inline function requestTrim() pending = true;

	@:allow(data.Project)
	function clear() {
		for(path in recent.keys()) releaseFile(path);
		recent.clear();
		pending = false;
		retryAt = 0.;
	}

	// Switching levels invalidates the old render before its replacement is built.
	// Follow the actual scene, including hidden layers, cursors and world previews.
	function protectedPaths() {
		var used:Map<h3d.mat.Texture,Bool> = [];
		function visit(obj:h2d.Object) {
			var tile = if( Std.isOfType(obj,h2d.Bitmap) ) (cast obj:h2d.Bitmap).tile
				else if( Std.isOfType(obj,h2d.TileGroup) ) (cast obj:h2d.TileGroup).tile
				else null;
			var texture = tile?.getTexture();
			if( texture!=null ) used.set(texture,true);
			for(child in obj) visit(child);
		}
		visit(Boot.ME.s2d);
		var paths:Map<String,Bool> = [];
		for(img in project.imageCache)
			if( used.exists(img.tex) ) paths.set(img.relPath,true);
		if( Editor.exists() && Editor.ME.project==project ) {
			var editor = Editor.ME;
			if( editor.curLevel!=null && editor.curLevel.isLoaded() && editor.curLayerDef!=null ) {
				var path = editor.curLayerInstance?.getTilesetDef()?.relPath;
				if( path!=null ) paths.set(path,true);
			}
			var preview = ui.Modal.getFirst(ui.modal.panel.EditTilesetDefs)?.curTd?.relPath
				?? ui.Modal.getFirst(ui.modal.panel.EditEntityDefs)?.previewTileset?.relPath;
			if( preview!=null ) paths.set(preview,true);
			// The database panel is a DOM form. Its file URLs are outside the Heaps scene.
			if( js.Browser.document.querySelector("#rpgDatabase .db-images")!=null )
				for(id in ["Actors","Portraits"]) {
					var path = project.defs.getRpgTileset(id)?.relPath;
					if( path!=null ) paths.set(path,true);
				}
		}
		return paths;
	}

	public function canUnload(path:String) {
		return path!=null && recent.exists(path) && !busy() && !protectedPaths().exists(path);
	}

	// RPG dialogs use file URLs and may need to read another frame later.
	function busy() {
		return ui.modal.Progress.hasAny() || ui.ProjectSaver.hasAny() ||
			js.Browser.document.querySelector("dialog[open]")!=null;
	}

	public function unload(path:String) {
		if( !canUnload(path) ) return false;
		release(path);
		return true;
	}

	function release(path:String) {
		project.disposeImage(path);
		var watcher = Editor.exists() && Editor.ME.project==project ? Editor.ME.watcher : null;
		if( watcher!=null ) watcher.stopWatchingRel(path);
		releaseFile(path);
	}

	function releaseFile(path:String) {
		if( project.archive!=null ) {
			// Imported or externally modified files must survive an eviction.
			try project.archive.releaseAtlas(path)
			catch(e:Dynamic) App.LOG.warning("Atlas cache: "+Std.string(e));
		}
	}

	public function trim() {
		// A preview may close without causing another render or cache miss.
		// Only retry while over budget, without walking the scene every frame.
		if( !pending && (retryAt==0 || haxe.Timer.stamp()<retryAt) ) return;
		if( busy() ) return;
		pending = false;
		retryAt = 0.;
		var paths = [for(path in recent.keys()) path];
		var count = paths.length;
		var sizes:Map<String,Float> = [];
		var bytes = 0.;
		for(img in project.imageCache) {
			if( !recent.exists(img.relPath) ) continue;
			var size = 4. * img.pixels.width * img.pixels.height;
			bytes += size;
			sizes.set(img.relPath,(sizes.get(img.relPath) ?? 0.)+size);
		}
		if( count<=LIMIT && bytes<=MAX_PIXEL_BYTES ) return;
		var pinned = protectedPaths();
		paths.sort((a,b)->recent.get(a)-recent.get(b));
		for(path in paths) {
			if( pinned.exists(path) ) continue;
			release(path);
			bytes -= sizes.get(path) ?? 0.;
			if( --count<=LIMIT && bytes<=MAX_PIXEL_BYTES ) return;
		}
		retryAt = haxe.Timer.stamp()+1;
	}
}
