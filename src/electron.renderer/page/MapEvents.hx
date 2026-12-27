package page;

import data.inst.EntityInstance;
import misc.Coords;
import js.lib.Promise;

/** The game reads a fixed 16px grid, independent of the active paint layer. */
class MapEvents {
	static inline var SIZE = 16;
	var editor:Editor;
	var marks:h2d.Graphics;
	var hover:h2d.Graphics;
	var dirty = true;
	public var opened(default,null) = false;

	public function new(editor:Editor) {
		this.editor = editor;
		marks = new h2d.Graphics();
		hover = new h2d.Graphics();
		editor.levelRender.root.add(marks,Const.DP_TOP);
		editor.levelRender.root.add(hover,Const.DP_TOP);
		hover.lineStyle(1,0xffdc79);
		hover.beginFill(0xffdc79,0.22);
		hover.drawRect(0,0,SIZE,SIZE);
		hover.endFill();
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

	static inline function gridX(e:EntityInstance) return e.getCx(e._li.def)+Std.int(e._li.pxTotalOffsetX/SIZE);
	static inline function gridY(e:EntityInstance) return e.getCy(e._li.def)+Std.int(e._li.pxTotalOffsetY/SIZE);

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

	public function update(active:Bool) {
		active = active && editor.curLevel!=null;
		if( !active ) dirty = true;
		marks.visible = active;
		hover.visible = false;
		if( !active ) return;
		if( dirty ) {
			dirty = false;
			marks.clear();
			marks.removeChildren();
			var atlas = editor.project.defs.getRpgTileset("Actors");
			var images:Dynamic = null;
			if( atlas!=null && !rpg.Events.isSplit(editor.project.workPath) ) {
				try images = rpg.MapEvents.previews(editor.project.workPath)
				catch(_) {} // An unreadable sidecar is reported on edit. Keep placement markers visible.
			}
			for(li in editor.curLevel.layerInstances)
				for(e in li.entityInstances) if( editable(e) ) {
					var x = gridX(e)*SIZE, y = gridY(e)*SIZE;
					var frame:Dynamic = images==null ? null : Reflect.field(images,e.iid);
					if( frame!=null && atlas.ensureAtlasLoaded() ) {
						marks.lineStyle(1,0xffcd66);
						marks.beginFill(0x1c2138,0.85);
						marks.drawRect(x,y,SIZE,SIZE);
						marks.endFill();
						var sprite = new h2d.Bitmap(atlas.getTileById(frame.tile),marks);
						sprite.scaleX = frame.flip ? -1 : 1;
						sprite.setPosition(frame.flip ? x+SIZE : x,y);
						continue;
					}
					marks.lineStyle(1,0x29194b);
					marks.beginFill(0xffcd66,0.93);
					marks.moveTo(x+8,y+1);
					marks.lineTo(x+15,y+8);
					marks.lineTo(x+8,y+15);
					marks.lineTo(x+1,y+8);
					marks.lineTo(x+8,y+1);
					marks.endFill();
				}
		}
		if( !opened && !editor.isLocked() && App.ME.overCanvas ) {
			var m = editor.getMouse();
			if( editor.curLevel.inBounds(m.levelX,m.levelY) ) {
				hover.visible = true;
				hover.setPosition(Std.int(m.levelX/SIZE)*SIZE,Std.int(m.levelY/SIZE)*SIZE);
			}
		}
	}

	public function edit(m:Coords) {
		if( opened ) return;
		var project = editor.project;
		var level = editor.curLevel;
		if( !NT.fileExists(project.filePath.full) || App.ME.isInAppDir(project.filePath.full,true) ) {
			editor.saveForPlaytest(result -> switch result {
				case Saved(_) if( editor.curLevel==level ): js.Browser.window.requestAnimationFrame(_ -> edit(m));
				case _:
			});
			return;
		}
		var cx = Std.int(m.levelX/SIZE), cy = Std.int(m.levelY/SIZE);
		try {
			if( rpg.Events.isSplit(project.workPath) ) {
				var ids = [for(li in level.layerInstances) for(e in li.entityInstances)
					if( e.def.identifier=="MapEvent" && gridX(e)==cx && gridY(e)==cy ) e.iid];
				if( ids.length==0 ) throw "请先在 Events 实体层放置 MapEvent，再点选标记编辑事件页。";
				opened = true;
				var open = () -> rpg.Events.openTable(js.Browser.document,project.workPath,"events/map-events",ids,()->{
					opened = false;
					dirty = true;
				});
				if( editor.needSaving )
					editor.saveForPlaytest(result -> switch result {
						case Saved(_) if( editor.project==project && editor.curLevel==level ):
							try open() catch(err:Dynamic) {
								opened = false;
								N.error(L.untranslated(StringTools.htmlEscape(Std.string(err))));
							}
						case _: opened = false;
					});
				else open();
				return;
			}
			var target:EntityInstance = null;
			for(li in level.layerInstances) for(e in li.entityInstances)
				if( editable(e) && gridX(e)==cx && gridY(e)==cy && (target==null || e.def.identifier=="MapEvent") )
					target = e;
			var rows = entities(project);
			opened = true;
			rpg.MapEvents.open(js.Browser.document,{
				path:project.workPath,
				level:level.identifier, levelIid:level.iid, x:cx, y:cy, rows:rows,
				iid:target==null ? project.generateUniqueId_UUID() : target.iid,
				atlas:editor.rpgAtlasUrl,
				persist:(iid:String,action:String)->{
					if( project!=editor.project || level!=editor.curLevel ) throw "地图已切换，请重新打开事件";
					return persist(iid,action,cx,cy);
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
	function persist(iid:String,action:String,cx:Int,cy:Int):Promise<Bool> {
		return new Promise((resolve,reject)->{
			var p = editor.project, level = editor.curLevel;
			var undo:Array<Void->Void> = [];
			function fail(error:Dynamic) {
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
						ld.gridSize = SIZE;
						p.tidy();
						editor.ge.emit(LayerDefAdded);
					}
					if( ld.identifier!="Events" || ld.type!=Entities || ld.gridSize!=SIZE )
						throw "Events 必须是 16 像素网格的实体层";
					var li = level.getLayerInstance(ld);
					if( li.pxTotalOffsetX%SIZE!=0 || li.pxTotalOffsetY%SIZE!=0 ) throw "Events 图层偏移须为 16 的倍数";
					var ed = p.defs.getEntityDef(null,"MapEvent");
					if( ed==null ) {
						ed = p.defs.createEntityDef();
						undo.push(()->{ p.defs.removeEntityDef(ed); editor.ge.emit(EntityDefRemoved); });
						ed.identifier = "MapEvent";
						ed.width = ed.height = SIZE;
						ed.setPivot(0,0);
						ed.color = 0xffbd68;
						p.defs.initFastAccesses();
						editor.ge.emit(EntityDefAdded);
					}
					if( ed.identifier!="MapEvent" ) throw "当前标识符格式不支持 MapEvent";
					var e = new EntityInstance(p,li,ed.uid,iid);
					if( !ld.isEntityAllowedFromTags(e) ) throw "Events 图层的标签过滤不允许放置 MapEvent";
					e.x = cx*SIZE - li.pxTotalOffsetX + (ed.pivotX==1 ? SIZE : 0);
					e.y = cy*SIZE - li.pxTotalOffsetY + (ed.pivotY==1 ? SIZE : 0);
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
						// ProjectSaver leaves its queue only on disposal at the end of this frame.
						js.Browser.window.requestAnimationFrame(_ -> resolve(true));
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
