package misc;

#if debug
import electron.renderer.IpcRenderer;
import data.def.TilesetDef;

/** Exercise the live Heaps textures and the ZIP session against the same test copy. */
class AtlasCacheTest {
	public static function run(p:data.Project, first:data.Level, fixture:Dynamic) {
		final editor = page.Editor.ME;
		final limit = data.AtlasCache.LIMIT;
		final peers = [for(uid in (fixture.atlases.peers:Array<Int>)) p.defs.getTilesetDef(uid)];
		final alias = p.defs.getTilesetDef(fixture.atlases.alias);
		function reads():Int return p.archive.atlasStats().reads;
		function loaded() {
			var paths = new Map<String,Bool>();
			for(td in p.defs.tilesets)
				if( td.relPath!=null && td.isAtlasLoaded() ) paths.set(td.relPath,true);
			return [for(path in paths.keys()) path];
		}
		function check(ok:Bool, message:String) {
			if( !ok ) {
				final detail = message+" loaded="+loaded()+" "+haxe.Json.stringify(p.archive.atlasStats());
				IpcRenderer.invoke("playtest:result",{status:"failed",message:detail});
				throw new js.lib.Error(detail);
			}
		}
		function present(td:TilesetDef) {
			return NT.fileExists(haxe.io.Path.join([haxe.io.Path.directory(p.workPath),td.relPath]));
		}
		function texture(td:TilesetDef) {
			check(td.ensureAtlasLoaded(),"Cannot load "+td.identifier);
			final tex = td.getTileById(0).getTexture();
			check(!tex.isDisposed() && tex.width==td.pxWid && tex.height==td.pxHei,"Invalid texture for "+td.identifier);
			return tex;
		}

		final active = p.defs.getTilesetDef(fixture.verify.active);
		final initial = reads();
		check(editor.curLevel==first && active.isAtlasLoaded(),"Active layer missing at startup");
		check(initial==1 && loaded().length==1,"Opening a single-atlas level warmed other images");
		for(td in peers) check(!td.isAtlasLoaded() && !present(td),"Unused atlas extracted at startup");
		final visible = texture(active);
		check(!p.atlases.unload(active.relPath) && !visible.isDisposed(),"Unloaded active texture");

		// Two definitions backed by the same image must share one upload and one LRU slot.
		final shared = texture(peers[0]);
		final thumbnail = p.getOrLoadImageSub(peers[0].relPath,0,0,1,1);
		check(thumbnail!=null && texture(alias)==shared && reads()==initial+1,"Repeated atlas read or duplicate upload");
		for(i in 1...(limit-1)) texture(peers[i]);
		check(texture(peers[0])==shared,"Cache hit replaced a texture");
		texture(peers[limit-1]);
		p.atlases.trim();
		final retained = loaded().length;
		check(retained==limit && active.isAtlasLoaded() && !visible.isDisposed(),"Unexpected number of live atlases");
		check(!peers[1].isAtlasLoaded() && !present(peers[1]) && peers[0].isAtlasLoaded(),"Wrong LRU victim");
		final preview = new h2d.Bitmap(h2d.Tile.fromTexture(thumbnail.tex),Boot.ME.s2d);
		check(!p.atlases.unload(alias.relPath) && !thumbnail.tex.isDisposed(),"Unloaded a live preview");
		preview.remove();
		check(p.atlases.unload(alias.relPath) && !present(alias),"Manual release failed");
		check(!peers[0].isAtlasLoaded() && shared.isDisposed() && thumbnail.tex.isDisposed(),"Shared image or thumbnail still live");
		final beforeReload = reads();
		final fresh = texture(alias);
		check(fresh!=shared && texture(peers[0])==fresh && reads()==beforeReload+1,"Stale tile after reload");

		// Real map projects can exercise both shared and overridden layer tilesets.
		function select(iid:String) {
			editor.selectLevel(p.getLevelAnywhere(null,iid));
			editor.levelRender.renderAll();
			p.atlases.trim();
		}
		if( fixture.verify.same!=null ) {
			select(fixture.verify.same);
			check(texture(active)==visible && reads()==beforeReload+1,"Shared level atlas reloaded");
		}
		if( fixture.verify.other!=null ) {
			final other = p.defs.getTilesetDef(fixture.verify.otherUid);
			final n = reads();
			select(fixture.verify.other);
			check(other.isAtlasLoaded() && reads()==n+1,"Level override atlas not loaded on demand");
			check(!p.atlases.unload(other.relPath),"Override texture not protected");
		}
		final cold = peers[peers.length-1];
		final beforeSave = reads();
		check(!cold.isAtlasLoaded() && !present(cold),"Unused atlas loaded before save");
		editor.saveForPlaytest(outcome -> switch outcome {
			case Saved(file):
				check(reads()==beforeSave && !cold.isAtlasLoaded() && !present(cold),"Saving extracted a cold atlas");
				IpcRenderer.invoke("playtest:result",{
					status:"ready",level:first.identifier,file:file,initial:initial,retained:retained,
					limit:limit,stats:p.archive.atlasStats(),switched:fixture.verify.other!=null
				});
			case _: IpcRenderer.invoke("playtest:result",{status:"failed",message:Std.string(outcome)});
		});
	}
}
#end
