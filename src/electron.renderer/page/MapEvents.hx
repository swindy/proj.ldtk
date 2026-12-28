package page;

import data.inst.EntityInstance;
import misc.Coords;
import js.lib.Promise;

/** Event placement and playtesting share the map grid, independent of the active paint layer. */
class MapEvents {
	var editor:Editor;
	var marks:h2d.Graphics;
	var hover:h2d.Graphics;
	var dirty = true;
	public var opened(default,null) = false;

	public static function gridSize(project:data.Project):Int {
		return project.defs.getLayerDef("Terrain")?.gridSize
			?? project.defs.getLayerDef("Events")?.gridSize
			?? project.defs.getLayerDef("Entities")?.gridSize
			?? project.defaultGridSize;
	}

	public function new(editor:Editor) {
		this.editor = editor;
		marks = new h2d.Graphics();
		hover = new h2d.Graphics();
		editor.levelRender.root.add(marks,Const.DP_TOP);
		editor.levelRender.root.add(hover,Const.DP_TOP);
		hover.visible = false;
	}

	public function invalidate(event:GlobalEvent) {
		switch event {
			case ViewportChanged(_):
			case _: dirty = true;
		}
	}

	static function editable(e:EntityInstance) {
		return (e._li.def.identifier=="Events" || e._li.def.identifier=="Entities")
			&& ["MapEvent","NPC","Door","Chest"].contains(e.def.identifier);
	}

	static inline function gridX(e:EntityInstance) return e.getCx(e._li.def)+Std.int(e._li.pxTotalOffsetX/e._li.def.gridSize);
	static inline function gridY(e:EntityInstance) return e.getCy(e._li.def)+Std.int(e._li.pxTotalOffsetY/e._li.def.gridSize);

	// Extra trigger cells use layer grid coordinates just like the primary cell.
	static function extraCell(e:EntityInstance,cx:Int,cy:Int):Bool {
		var x = cx - Std.int(e._li.pxTotalOffsetX/e._li.def.gridSize);
		var y = cy - Std.int(e._li.pxTotalOffsetY/e._li.def.gridSize);
		for( f in e.fieldInstances ) if( f.def?.identifier=="extraCells" && f.def.type==F_Point )
			for( i in 0...f.getArrayLength() ) {
				var point = f.getPointGrid(i);
				if( point!=null && point.cx==x && point.cy==y ) return true;
			}
		return false;
	}

	/** The event library and map picker both need unsaved edits and cross-level targets. */
	public static function entities(project:data.Project):Array<Dynamic> {
		var rows:Array<Dynamic> = [];
		var indexed = false;
		for(w in project.worlds) for(l in w.levels) {
			if( !l.isLoaded() ) {
				var cached = project.archive.entityRows(l.iid);
				if( cached==null ) {
					// Old archives acquire a summary on read without creating editor layers.
					project.archive.readLevel(l.iid);
					cached = project.archive.entityRows(l.iid);
					indexed = true;
				}
				rpg.Events.appendEntities(rows,l.identifier,l.iid,cached);
				continue;
			}
			for(li in l.layerInstances) for(e in li.entityInstances)
				rows.push({
					level:l.identifier, levelIid:l.iid, iid:e.iid, __identifier:e.def.identifier,
					__grid:[gridX(e),gridY(e)],
					fieldInstances:[for(f in e.fieldInstances)
						if( f.def!=null && ["eventId","characterId","direction"].contains(f.def.identifier) )
							{ __identifier:f.def.identifier, __type:f.def.getJsonTypeString(), __value:f.getFullJsonValue() }]
				});
		}
		if( indexed ) project.initEntityIidsCache();
		return rows;
	}

	function drawEntityPreview(def:data.def.EntityDef, x:Int, y:Int, cell:Int) {
		var rect = def.uiTileRect ?? def.getDefaultTile();
		var tileset = rect==null ? null : editor.project.defs.getTilesetDef(rect.tilesetUid);
		if( tileset!=null && rect.w>0 && rect.h>0 && tileset.isTileRectInBounds(rect) ) {
			var image = new h2d.Bitmap(tileset.getTileRect(rect),marks);
			var scale = cell / Math.max(rect.w,rect.h);
			image.setScale(scale);
			image.setPosition(x+(cell-rect.w*scale)*0.5,y+(cell-rect.h*scale)*0.5);
		}
		else {
			var core = display.EntityRender.renderCore(null,def).wrapper;
			var scale = cell / Math.max(def.width,def.height);
			core.setScale(scale);
			core.setPosition(x+cell*0.5+(def.pivotX-0.5)*def.width*scale,y+cell*0.5+(def.pivotY-0.5)*def.height*scale);
			marks.addChild(core);
		}
	}

	public function update(active:Bool) {
		active = active && editor.curLevel!=null;
		marks.visible = active;
		hover.visible = false;
		// The database can edit the event table without a map-level change notification.
		if( !active || ui.Modal.hasAnyOpen() ) {
			dirty = true;
			return;
		}
		var size = gridSize(editor.project);
		if( dirty ) {
			dirty = false;
			hover.clear();
			hover.lineStyle(1,0xffdc79);
			hover.beginFill(0xffdc79,0.22);
			hover.drawRect(0,0,size,size);
			hover.endFill();
			marks.clear();
			marks.removeChildren();
			var atlas = editor.project.defs.getRpgTileset("Actors");
			var images:Dynamic = null;
			var split = rpg.Events.isSplit(editor.project.workPath);
			var targets = [];
			var direct:Map<String,String> = [];
			for(li in editor.curLevel.layerInstances)
				for(e in li.entityInstances) if( split ? e.def.identifier=="MapEvent" : editable(e) ) {
					targets.push(e);
					if( !split ) {
						var fd = e.def.getFieldDef("eventId");
						var id = fd==null ? null : e.getFieldInstance(fd,false)?.getFullJsonValue();
						if( Std.isOfType(id,String) && id!="" ) direct.set(e.iid,id);
					}
				}
			if( targets.length>0 ) {
				try images = rpg.MapEvents.previews(editor.project.workPath,direct)
				catch(_) {} // An unreadable sidecar is reported on edit. Keep placement markers visible.
			}
			for(e in targets) {
				var cell = e._li.def.gridSize;
				var x = gridX(e)*cell, y = gridY(e)*cell;
				var frame:Dynamic = images==null ? null : Reflect.field(images,e.iid);
				var def = frame?.entityDefUid==null ? null : editor.project.defs.getEntityDef(frame.entityDefUid);
				if( def!=null ) {
					drawEntityPreview(def,x,y,cell);
					continue;
				}
				if( frame?.tile!=null && atlas!=null && atlas.ensureAtlasLoaded() ) {
					marks.lineStyle(1,0xffcd66);
					marks.beginFill(0x1c2138,0.85);
					marks.drawRect(x,y,cell,cell);
					marks.endFill();
					var sprite = new h2d.Bitmap(atlas.getTileById(frame.tile),marks);
					sprite.scaleY = cell / atlas.tileGridSize;
					sprite.scaleX = frame.flip ? -sprite.scaleY : sprite.scaleY;
					sprite.setPosition(frame.flip ? x+cell : x,y);
					continue;
				}
				marks.lineStyle(1,0x29194b);
				marks.beginFill(0xffcd66,0.93);
				var half = cell * 0.5;
				marks.moveTo(x+half,y+1);
				marks.lineTo(x+cell-1,y+half);
				marks.lineTo(x+half,y+cell-1);
				marks.lineTo(x+1,y+half);
				marks.lineTo(x+half,y+1);
				marks.endFill();
			}
		}
		if( !opened && !editor.isLocked() && App.ME.overCanvas ) {
			var m = editor.getMouse();
			if( editor.curLevel.inBounds(m.levelX,m.levelY) ) {
				hover.visible = true;
				hover.setPosition(Std.int(m.levelX/size)*size,Std.int(m.levelY/size)*size);
			}
		}
	}

	public function edit(m:Coords) {
		if( opened ) return;
		var project = editor.project;
		var level = editor.curLevel;
		if( !NT.fileExists(project.filePath.full) || App.ME.isInAppDir(project.filePath.full,true) ) {
			editor.saveForPlaytest(result -> switch result {
				case Saved(_) if( editor.project==project && editor.curLevel==level ): js.Browser.window.requestAnimationFrame(_ -> edit(m));
				case _:
			});
			return;
		}
		var size = gridSize(project);
		var cx = Std.int(m.levelX/size), cy = Std.int(m.levelY/size);
		try {
			var split = rpg.Events.isSplit(project.workPath);
			var target:EntityInstance = null;
			var ids:Array<String> = [];
			var extra:Array<String> = [];
			for(li in level.layerInstances) for(e in li.entityInstances) {
				if( split ) {
					if( e.def.identifier!="MapEvent" ) continue;
					if( gridX(e)==cx && gridY(e)==cy ) ids.push(e.iid);
					else if( extraCell(e,cx,cy) ) extra.push(e.iid);
				}
				else if( editable(e) && gridX(e)==cx && gridY(e)==cy && (target==null || e.def.identifier=="MapEvent") )
					target = e;
			}
			opened = true;
			rpg.MapEvents.open(js.Browser.document,{
				path:project.workPath,
				level:level.identifier, levelIid:level.iid, x:cx, y:cy,
				rows:split ? null : entities(project),
				ids:ids.concat(extra), extra:extra, newIid:()->project.generateUniqueId_UUID(),
				iid:split ? ids[0] : target==null ? project.generateUniqueId_UUID() : target.iid,
				atlas:editor.rpgAtlasUrl,
				persist:(iid:String,action:String,?published:Void->Bool)->{
					if( project!=editor.project || level!=editor.curLevel ) throw "地图已切换，请重新打开事件";
					if( split && (editor.isLocked() || project.isBackup()) )
						throw "当前无法保存地图事件，请稍后再试";
					return persist(iid,action,cx,cy,size,published);
				},
				onClose:()->{ opened = false; dirty = true; }
			});
		}
		catch(e:Dynamic) {
			opened = false;
			N.error(L.untranslated(StringTools.htmlEscape(Std.string(e))));
		}
	}

	// The sidecar is already validated and staged. Undo in-memory additions if LDtk cannot save.
	function persist(iid:String,action:String,cx:Int,cy:Int,size:Int,?published:Void->Bool):Promise<Bool> {
		return new Promise((resolve,reject)->{
			var p = editor.project, level = editor.curLevel;
			var undo:Array<Void->Void> = [];
			function fail(error:Dynamic) {
				if( published!=null && published() ) {
					// A post-save export failed, but the map and table are already on disk.
					resolve(true);
					return;
				}
				while( undo.length>0 ) undo.pop()();
				reject(error);
			}
			try {
				if( action=="update" && !editor.needSaving ) {
					resolve(true);
					return;
				}
				if( action=="create" ) {
					var ld = p.defs.getLayerDef("Events");
					if( ld==null ) {
						ld = p.defs.createLayerDef(Entities,"Events");
						undo.push(()->{ p.defs.removeLayerDef(ld); editor.ge.emit(LayerDefRemoved(ld.uid)); });
						ld.gridSize = size;
						p.tidy();
						editor.ge.emit(LayerDefAdded);
					}
					if( ld.identifier!="Events" || ld.type!=Entities || ld.gridSize!=size )
						throw 'Events 必须是 $size 像素网格的实体层';
					var li = level.getLayerInstance(ld);
					if( li.pxTotalOffsetX%size!=0 || li.pxTotalOffsetY%size!=0 ) throw 'Events 图层偏移须为 $size 的倍数';
					if( !li.isValid(cx-Std.int(li.pxTotalOffsetX/size),cy-Std.int(li.pxTotalOffsetY/size)) )
						throw "所选位置超出 Events 图层范围";
					var ed = p.defs.getEntityDef(null,"MapEvent");
					if( ed==null ) {
						ed = p.defs.createEntityDef();
						undo.push(()->{ p.defs.removeEntityDef(ed); editor.ge.emit(EntityDefRemoved); });
						ed.identifier = "MapEvent";
						ed.width = ed.height = size;
						ed.setPivot(0,0);
						ed.color = 0xffbd68;
						p.defs.initFastAccesses();
						editor.ge.emit(EntityDefAdded);
					}
					if( ed.identifier!="MapEvent" ) throw "当前标识符格式不支持 MapEvent";
					var e = new EntityInstance(p,li,ed.uid,iid);
					if( !ld.isEntityAllowedFromTags(e) ) throw "Events 图层的标签过滤不允许放置 MapEvent";
					e.x = cx*size - li.pxTotalOffsetX + (ed.pivotX==1 ? size : 0);
					e.y = cy*size - li.pxTotalOffsetY + (ed.pivotY==1 ? size : 0);
					e.tidy(p,li);
					li.entityInstances.push(e);
					p.registerEntityInstance(e);
					undo.push(()->{ li.removeEntityInstance(e); editor.ge.emit(EntityInstanceRemoved(e)); });
					editor.ge.emit(EntityInstanceAdded(e));
				}
				else if( action=="remove" ) {
					var e = p.getEntityInstanceByIid(iid);
					if( e==null || e._li.level!=level || e.def.identifier!="MapEvent" ) throw "事件已变化，请重新打开";
					if( p.getEntityInstancesReferingTo(e).length>0 ) throw "其他实体正在引用此事件，请先解除引用";
					var li = e._li, index = li.entityInstances.indexOf(e);
					li.removeEntityInstance(e);
					undo.push(()->{ li.entityInstances.insert(index,e); p.registerEntityInstance(e); editor.ge.emit(EntityInstanceAdded(e)); });
					editor.ge.emit(EntityInstanceRemoved(e));
				}
				editor.saveForPlaytest(result -> switch result {
					case Saved(_):
						// ProjectSaver leaves the queue on disposal. Its completion bar can
						// still lock the editor for a few frames after that. Keep Apply busy
						// until the next edit can actually be saved.
						function ready(_:Float) {
							if( !editor.destroyed && editor.project==p && (ui.ProjectSaver.hasAny() || ui.modal.MetaProgress.exists()) )
								js.Browser.window.requestAnimationFrame(ready);
							else
								resolve(true);
						}
						js.Browser.window.requestAnimationFrame(ready);
					case _: fail("工程未能保存，请重试");
				});
			}
			catch(e:Dynamic) fail(e);
		});
	}

	public function dispose() {
		marks.remove();
		hover.remove();
	}
}
