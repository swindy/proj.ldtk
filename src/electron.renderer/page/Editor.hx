package page;

class Editor extends Page {
	public static var ME : Editor;

	public var jMainPanel(get,never) : J; inline function get_jMainPanel() return new J("#mainPanel");
	public var jEditOptions(get,never) : J; inline function get_jEditOptions() return new J("#editingOptions");
	public var jInstancePanel(get,never) : J; inline function get_jInstancePanel() return new J("#instancePanel");
	public var jLayerList(get,never) : J; inline function get_jLayerList() return new J("#layers");
	public var jPalette(get,never) : J; inline function get_jPalette() return jMainPanel.find("#mainPaletteWrapper");
	var jMouseCoords : js.jquery.JQuery;
	var jDepths : js.jquery.JQuery;


	public var curWorld(get,never) : data.World;
		inline function get_curWorld() return project==null ? null : project.getWorldIid(curWorldIid);

	public var curLevel(get,never) : data.Level;
		inline function get_curLevel() return project==null ? null : project.getLevelAnywhere(curLevelId);

	public var curLayerDef(get,never) : Null<data.def.LayerDef>;
		inline function get_curLayerDef() return project!=null ? project.defs.getLayerDef(curLayerDefUid) : null;

	public var curLayerInstance(get,never) : Null<data.inst.LayerInstance>;
		function get_curLayerInstance() return curLayerDef==null ? null : curLevel.getLayerInstance(curLayerDef);


	public var ge : GlobalEventDispatcher;
	public var watcher : misc.FileWatcher;
	public var project : data.Project;
	public var curWorldIid : String;
	public var curLevelId : Int;
	var curLayerDefUid : Int;

	// Tools
	public var worldTool : WorldTool;
	var panTool : tool.PanView;
	var mapEvents : MapEvents;
	public var resizeTool : Null<tool.ResizeTool>;
	public var curTool(get,never) : tool.LayerTool<Dynamic>;
	public var selectionTool: tool.SelectionTool;
	var allLayerTools : Map<Int,tool.LayerTool<Dynamic>> = new Map();
	var specialTool : Null< Tool<Dynamic> >; // if not null, will be used instead of default tool
	var doNothingTool : tool.lt.DoNothing;
	var invalidatedMouseCoords = true;

	// Editing toolbar state: a persistent selected tool and a transient action (shortcuts, gestures)
	public var selectedTool(default,null) : EditTool = ET_Draw;
	var transientTool : Null<EditTool> = null;
	var transientSpecial : Null<String> = null;
	var gestureActive = false;
	var gestureRectangle = false;
	var samplingActive = false;
	var samplingOrigin : Null<Coords> = null;
	var samplingCurrent : Null<Coords> = null;
	public var currentAction(get,never) : EditTool;
		inline function get_currentAction() return transientTool!=null ? transientTool : selectedTool;
	public var isGestureActive(get,never) : Bool;
		inline function get_isGestureActive() return gestureActive;

	public var needSaving = false;
	public var worldMode(default,null) = false;
	public var worldModeShowAll(default,null) = false;
	/** True when world mode is active AND the canvas should display all levels (layout view). **/
	public var worldLayoutMode(get,never) : Bool;
		inline function get_worldLayoutMode() return worldMode && worldModeShowAll;
	public var curWorldDepth = 0;

	public var camera : display.Camera;
	public var worldRender : display.WorldRender;
	public var levelRender : display.LevelRender;
	public var rulers : display.Rulers;
	var bg : h2d.Bitmap;
	public var cursor : ui.Cursor;
	public var levelBrowser : Null<ui.LevelBrowser>;
	public var gifMode = false;
	var zenModeRevealed = false;


	@:allow(LevelTimeline)
	var levelTimelines : Map<Int,LevelTimeline> = new Map();
	public var curLevelTimeline(get,never) : LevelTimeline;
		inline function get_curLevelTimeline() return levelTimelines.get(curLevelId);


	public static function initialLevel(p:data.Project, ?loadLevelIndex:Int):Null<data.Level> {
		var last = App.ME.settings.v.lastProject;
		if( loadLevelIndex==null && last!=null && dn.FilePath.convertToSlashes(last.filePath).toLowerCase()==p.filePath.full.toLowerCase() ) {
			var l = p.getLevelAnywhere(last.levelUid);
			if( l!=null ) return l;
		}
		return p.worlds.length>0 ? p.worlds[0].levels[0] : null;
	}

	public function new(p:data.Project, ?loadLevelIndex:Int) {
		super();

		loadPageTemplate("editor");

		ME = this;
		createRoot(parent.root);
		App.ME.registerRecentProject(p.filePath.full);
		jDepths = jPage.find("#worldDepths");

		// Events
		App.ME.jBody
			.on("mouseup.client", function(_) onMouseUp() )
			.on("mouseleave.client", function(_) onMouseUp() );

		Boot.ME.s2d.addEventListener( onHeapsEvent );

		bg = new h2d.Bitmap();
		root.add(bg, Const.DP_BG);

		ge = new GlobalEventDispatcher();
		ge.addGlobalListener( onGlobalEvent );

		watcher = new misc.FileWatcher();

		worldRender = new display.WorldRender();
		levelRender = new display.LevelRender();
		mapEvents = new MapEvents(this);
		camera = new display.Camera();
		rulers = new display.Rulers();

		selectionTool = new tool.SelectionTool();
		doNothingTool = new tool.lt.DoNothing();
		worldTool = new WorldTool();
		panTool = new tool.PanView();

		cursor = new ui.Cursor();
		root.add(cursor.root, Const.DP_UI);

		showCanvas();
		initUI();
		updateCanvasSize();

		settings.v.showDetails = true;

		// Restore the last valid level of this project directly, without rendering an intermediate level.
		selectProject(p, initialLevel(p,loadLevelIndex));

		// Suggest backups
		if( project.recommendsBackup() && !project.hasFlag(IgnoreBackupSuggest) ) {
			var w = new ui.modal.dialog.Choice(
				L.t._("As your project is growing bigger, it is STRONGLY advised to enable BACKUPS, to secure your work."),
				[
					{
						label:L.t._("Enable backups when saving"),
						className: "strong",
						cb: ()->{
							project.backupOnSave = true;
							ge.emit(ProjectSettingsChanged);
						},
					},
					{
						label:L.t._("No, and I understand the risk."),
						className: "gray",
						cb: ()->{
							setProjectFlag(IgnoreBackupSuggest, true);
						},
					}
				],
				L.t._("Enable backups"),
				false
			);
		}

		if( loadLevelIndex!=null ) {
			// TODO restore world and level on opening (this arg is only useful when starting LDtk from explorer)
		}

		saveLastProjectInfos();
		setZenMode( settings.v.zenMode, false );
		dn.Process.resizeAll();
	}

	public static inline function exists() {
		return ME!=null && !ME.destroyed;
	}

	var playtestBusy = false;
	var playtestSession:Null<String>;

	function hasRuntime():Bool {
		try {
			var runtime:Dynamic = js.Syntax.code("require('./playtest.cjs')");
			return runtime.settings(Settings.getDir(),project.iid,project.filePath.full).get()!=null;
		} catch(_) return false;
	}

	function onPlaytestExit(_:Dynamic,info:Dynamic) {
		if( info.session==playtestSession ) {
			playtestSession = null;
			jMainPanel.find(".stopPlaytest").hide();
		}
	}

	public function playtest(?callback:Dynamic->Void, normal=false, atMouse=false) {
		if( playtestBusy || curLevel==null ) return;
		if( !hasRuntime() ) {
			if( !ui.Modal.isOpen(ui.modal.panel.EditProject) )
				new ui.modal.panel.EditProject();
			if( callback!=null ) callback({status:"failed",message:"请先保存本工程的试玩设置"});
			return;
		}
		var position = null;
		if( atMouse ) {
			var m = getMouse();
			if( worldMode || !curLevel.inBounds(m.levelX,m.levelY) ) {
				N.error(L.untranslated("请将鼠标移到关卡内"));
				return;
			}
			position = {x:Std.int(m.levelX/16), y:Std.int(m.levelY/16), direction:"down"};
		}
		jMainPanel.find(".startPlaytest").text("…");
		playtestBusy = true;
		var target = curLevel;
		var original = project;
		function finish(result:Dynamic) {
			playtestBusy = false;
			jMainPanel.find(".startPlaytest").text("▶");
			if( callback!=null ) callback(result);
		}
		saveForPlaytest(result -> {
			switch result {
				case Cancelled: finish({status:"cancelled"});
				case Failed: finish({status:"failed"});
				case Saved(path):
					if( destroyed || original!=project || project.getLevelAnywhere(target.iid)==null ) {
						finish({status:"failed"});
						return;
					}
					try {
						rpg.Events.beforePlay(project.workPath);
					} catch(error:Dynamic) {
						N.error(L.untranslated(StringTools.htmlEscape(Std.string(error))));
						finish({status:"failed",message:Std.string(error)});
						return;
					}
					electron.renderer.IpcRenderer.invoke("playtest:start", {
						project:path, iid:project.iid, level:normal ? null : target.identifier,
						mode:normal ? "normal" : "level", spawn:position, restart:playtestSession!=null
					}).then((data:Dynamic) -> {
						playtestSession = data.session;
						jMainPanel.find(".stopPlaytest").show();
						finish(data);
					}, error -> {
						N.error(L.untranslated(StringTools.htmlEscape(Std.string(error))));
						finish({status:"failed", message:Std.string(error)});
					});
			}
		});
	}

	public function eventAtlasUrl():Null<String> {
		var atlas = project.defs.getTilesetDef(null,"Actors");
		return rpg.EventUi.url(rpg.MapEvents.findAtlas({
			path:project.workPath, settingsPath:project.filePath.full, projectIid:project.iid, settingsDir:Settings.getDir(),
			atlasPath:atlas==null ? null : atlas.relPath
		}));
	}

	function initUI() {
		#if debug
		js.Syntax.code("window.ldtkPlaytestView={0}", () -> ({
			level:curLevel.iid,x:camera.worldX,y:camera.worldY,zoom:camera.adjustedZoom
		}));
		#end
		electron.renderer.IpcRenderer.on("playtest:exit", onPlaytestExit);
		jMainPanel.find(".startPlaytest").before('<button class="rpgEvents" title="事件库 · 管理绑定和模板">事件库</button>');
		jMainPanel.find(".rpgEvents").click(_ -> {
			saveForPlaytest(result -> switch result {
				case Saved(path):
					try rpg.EventLibrary.open(js.Browser.document,project.workPath,eventAtlasUrl())
					catch(e:Dynamic) N.error(L.untranslated(StringTools.htmlEscape(Std.string(e))));
				case _:
			});
		});
		jMainPanel.find(".startPlaytest").click(_ -> playtest());
		jMainPanel.find(".stopPlaytest").hide().click(_ -> {
			electron.renderer.IpcRenderer.invoke("playtest:stop");
		});
		jMouseCoords = App.ME.jBody.find("xml.mouseCoords").clone().children().first();
		App.ME.jBody.append(jMouseCoords);

		// Edit buttons
		jMainPanel.find("button.editProject").click( function(_) {
			App.ME.executeAppCommand(C_OpenProjectPanel);
		});

		jMainPanel.find("button.world").click( function(_) {
			App.ME.executeAppCommand(C_ToggleWorldMode);
		});

		jMainPanel.find("button.editLevelInstance").click( function(_) {
			App.ME.executeAppCommand(C_OpenLevelPanel);
		});

		jMainPanel.find("button.editLayers").click( function(_) {
			App.ME.executeAppCommand(C_OpenLayerPanel);
		});

		jMainPanel.find("button.editEntities").click( function(_) {
			if( ui.Modal.isOpen(ui.modal.panel.EditEntityDefs) )
				ui.Modal.closeAll();
			else
				new ui.modal.panel.EditEntityDefs(null,"actors");
		});

		jMainPanel.find("button.editTilesets").click( function(_) {
			App.ME.executeAppCommand(C_OpenTilesetPanel);
		});

		jMainPanel.find("button.editEnums").click( function(_) {
			App.ME.executeAppCommand(C_OpenEnumPanel);
		});


		jMainPanel.find("button.close").click( function(ev) onClose(ev.getThis()) );


		jMainPanel.find("button.showHelp").click( function(_) {
			App.ME.executeAppCommand(C_ShowHelp);
		});

		jMainPanel.find("button.settings").click( function(_) {
			App.ME.executeAppCommand(C_AppSettings);
		});


		// Option checkboxes
		updateEditOptions();

		// World depths
		jDepths.hide();

		// Space bar blocking
		new J(js.Browser.window).off().keydown( function(ev) {
			var e = new J(ev.target);
			if( ev.keyCode==K.SPACE && !e.is("input") && !e.is("textarea") && !e.is("button") )
				ev.preventDefault();
		});
	}

	public function setPermanentNotification(id:String, ?jContent:js.jquery.JQuery) {
		jPage.find('#permanentNotifications #$id').remove();
		if( jContent!=null ) {
			var jLi = new J('<li id="$id"></li>');
			jLi.append(jContent);
			jPage.find("#permanentNotifications").append(jLi);
		}
	}

	public function updateBanners() {
		// Display "backup" header
		if( project.isBackup() ) {
			var jBackup = new J('<div class="backupHeader"/>');
			var jDesc = new J('<div class="desc"/>');
			jDesc.appendTo(jBackup);

			if( project.backupOriginalFile!=null )
				jDesc.append("<p>This file is a BACKUP: you cannot edit or modify to it in any way. You may only restore it to replace the original project.</p>");
			else
				jDesc.append("<p>The images are not displayed properly because the location of the original project represented by this backup is unknown.</p>");

			var inf = ui.ProjectSaver.extractBackupInfosFromFileName(project.filePath.full);
			if( inf!=null )
				jDesc.append("<p>"+inf.date+"</p>");

			var jButtons = new J('<div class="actions"></div>');
			jButtons.appendTo(jBackup);

			var jRestore = new J('<button>Restore this backup</button>');
			jRestore.appendTo(jButtons);
			jRestore.click( _->onBackupRestore() );

			if( project.backupOriginalFile==null ) {
				jRestore.prop("disabled",true);
				var jRelink = new J('<button class="gray">Locate the original project</button>');
				jRelink.prependTo(jButtons);
				jRelink.click( _->onBackupRelink() );
			}
			setPermanentNotification("backup", jBackup);
		}
		else
			setPermanentNotification("backup");

		// Display "tutorial description" header
		if( !gifMode && project.tutorialDesc!=null ) {
			var jDesc = new J('<div class="wrapper"/>');
			jDesc.html( "<p>" + project.tutorialDesc.split("\n").join("</p><p>") + "</p>" );
			setPermanentNotification("tutorialDesc", jDesc);
		}
		else
			setPermanentNotification("tutorialDesc");
	}

	public function selectProject(p:data.Project, ?preferredLevel:data.Level) {
		if( project!=null && project!=p && project.iid!=p.iid )
			camera.clearLevelViews();

		watcher.clearAllWatches();
		ui.modal.Dialog.closeAll();

		if( project!=p ) {
			if( project!=null ) project.disposeImages();
			selectedTool = ET_Draw;
			resetTransientToolState();
		}

		project = p;
		project.tidy();

		var all = ui.ProjectSaver.listBackupFiles(project.getBackupId(), project.getAbsBackupDir());

		updateBanners();

		// Check external enums
		if( !project.isBackup() ) {
			for( relPath in project.defs.getExternalEnumPaths() ) {
				if( !NT.fileExists( project.makeAbsoluteFilePath(relPath) ) ) {
					// File not found
					new ui.modal.dialog.LostFile(relPath, function(newAbsPath) {
						var newRel = project.makeRelativeFilePath(newAbsPath);
						if( project.remapExternEnums(relPath, newRel) )
							Editor.ME.ge.emit( EnumDefChanged );
						importer.ExternalEnum.sync(newRel);
						needSaving = true;
					});
				}
				else {
					// Verify checksum
					var f = NT.readFileString( project.makeAbsoluteFilePath(relPath) );
					var checksum = haxe.crypto.Md5.encode(f);
					for(ed in project.defs.getAllExternalEnumsFrom(relPath) )
						if( ed.externalFileChecksum!=checksum ) {
							new ui.modal.dialog.ExternalFileChanged(relPath, function() {
								importer.ExternalEnum.sync(relPath);
							});
							break;
						}
				}
			}
		}


		var targetLevel : Null<data.Level> = null;
		if( preferredLevel!=null && p.getLevelAnywhere(preferredLevel.uid)!=null )
			targetLevel = preferredLevel;
		else if( p.worlds.length>0 && p.worlds[0].levels.length>0 )
			targetLevel = p.worlds[0].levels[0];

		curWorldIid = targetLevel!=null ? targetLevel._world.iid : project.worlds[0].iid;
		if( targetLevel!=null ) {
			targetLevel.ensureLoaded();
			curLevelId = targetLevel.uid;
			curWorldDepth = targetLevel.worldDepth;
		}
		curLayerDefUid = -1;

		// Pick 1st layer in current level
		autoPickFirstValidLayer();

		levelTimelines = new Map();
		levelTimelines.set( curLevelId, new LevelTimeline(curLevelId, curWorldIid, false) ); // save state happens in ProjectSelected event

		project.tidy(); // Needed to fix enum value colors

		ge.emit(ProjectSelected);

		// Later loads start watching the image on its first cache access.
		for( td in project.defs.tilesets )
			if( td.isAtlasLoaded() )
				watcher.watchImage(td.relPath);

		// Level bg image hot-reloading
		for( w in project.worlds )
		for( l in w.levels )
			if( project.isImageLoaded(l.bgRelPath) )
				watcher.watchImage(l.bgRelPath);

		for( ed in project.defs.externalEnums )
			watcher.watchEnum(ed);

		selectionTool.clear();
		needSaving = false;
		checkAutoLayersCache( (anychange)->{
			if( anychange )
				needSaving = true;
		});

		// Check level caches
		if( !project.isBackup() ) {
			for(w in project.worlds)
			for(l in w.levels)
				if( !l.hasJsonCache() && !l.isArchiveClean() ) {
					needSaving = true;
					break;
				}
		}
	}


	public function autoPickFirstValidLayer() {
		if( project.defs.layers.length<=0 )
			return false;

		var curTag = getCurLayerFilterTag();
		for( ld in getVisibleLayerDefsInList() )
			if( shouldLayerDefVisibleInList(ld,curTag) ) {
				selectLayerInstance( curLevel.getLayerInstance(ld), false );
				return true;
			}

		return false;
	}


	public function checkAutoLayersCache(onDone:(anyChange:Bool)->Void) {
		var ops = [];

		for(w in project.worlds)
		for(l in w.levels)
		if( l.isLoaded() )
		for(li in l.layerInstances)
			if( li.def.isAutoLayer() && li.autoTilesCache==null )
				ops.push({
					label: l.identifier+"."+li.def.identifier,
					cb: ()->{
						li.applyAllRules();
						l.invalidateJsonCache();
					},
				});

		if( ops.length>0 )
			new ui.modal.Progress("Updating auto-layers...", ops, onDone.bind(true));
		else if( onDone!=null )
			onDone(false);
	}


	public function reloadEnum(ed:data.def.EnumDef) {
		importer.ExternalEnum.sync(ed.externalRelPath);
	}


	public function onProjectImageChanged(relPath:String) {
		if( project.reloadImage(relPath) ) {
			N.success("Image updated: "+dn.FilePath.extractFileWithExt(relPath));

			// Update tilesets
			for(td in project.defs.tilesets)
				if( td.relPath==relPath )
					reloadTileset(td);

			// Update level bgs
			for(w in project.worlds)
			for(l in w.levels)
				if( l.bgRelPath==relPath ) {
					worldRender.invalidateLevelRender(l);
					if( curLevel==l )
						levelRender.invalidateUiAndBg();
				}
		}
		else
			N.error("Unknown watched image changed: "+relPath);
	}

	public function scheduleAtlasRepair(td:data.def.TilesetDef) {
		var original = project;
		delayer.addF(()->{
			if( project!=original || project.defs.getTilesetDef(td.uid)!=td ) return;
			if( reloadTileset(td,true) ) needSaving = true;
			levelRender.invalidateAll();
			worldRender.invalidateAll();
		},1);
	}

	function reloadTileset(td:data.def.TilesetDef, isInitialLoading=false) {
		App.LOG.fileOp("Reloading tileset: "+td.identifier+" path="+td.relPath);

		if( !td.hasAtlasPointer() )
			return false;

		var oldRelPath = td.relPath;
		var result = td.importAtlasImage( td.relPath );
		App.LOG.fileOp(" -> Reload result: "+result);
		App.LOG.fileOp(" -> pixelData: "+(td.hasValidPixelData() ? "Ok" : "need rebuild"));

		var changed = false;
		var msg = Lang.imageLoadingMessage(td.relPath, result);

		switch result {
			case FileNotFound:
				if( !project.isBackup() ) {
					changed = true;
					new ui.modal.dialog.LostFile( oldRelPath, function(newAbsPath) {
						var newRelPath = project.makeRelativeFilePath(newAbsPath);
						td.importAtlasImage( newRelPath );
						td.buildPixelDataAndNotify();
						ge.emit( TilesetImageLoaded(td, false) );
						levelRender.invalidateAll();
					});
				}

			case LoadingFailed(_):
				new ui.modal.dialog.Retry(msg, ()->reloadTileset(td, isInitialLoading));

			case RemapLoss:
				changed = true;
				new ui.modal.dialog.Warning(msg);

			case TrimmedPadding:
				changed = true;
				new ui.modal.dialog.Message(msg, "tile");

			case Ok:
				if( !isInitialLoading )
					changed = true;

			case RemapSuccessful:
				changed = true;
				new ui.modal.dialog.Message(msg, "tile");

			case UnsupportedFileOrigin(origin):
				var m = new ui.modal.dialog.Message(msg);
				m.addClass("error");
				return false;
		}

		// Rebuild auto layers
		switch result {
			case RemapLoss, RemapSuccessful:
				td.buildPixelData(true);
				for(w in project.worlds)
				for(l in w.levels)
				for(li in l.layerInstances)
					if( li.def.tilesetDefUid==td.uid )
						li.autoTilesCache = null;

			case _:
		}

		// Rebuild "opaque tiles" cache
		if( !td.hasValidPixelData() || !isInitialLoading || result!=Ok ) {
			changed = true;
			td.buildPixelDataAndNotify();
		}

		ge.emit( TilesetImageLoaded(td, isInitialLoading) );
		return changed;
	}


	public inline function hasInputFocus() {
		return App.ME.hasInputFocus();
	}



	var spaceKeyTime = 0.;
	override function onKeyDown(keyCode:Int) {
		super.onKeyDown(keyCode);

		switch keyCode {
			case K.SPACE if( !hasInputFocus() && !App.ME.hasAnyToggleKeyDown() ):
				spaceKeyTime = haxe.Timer.stamp();

			case _:
		}
	}


	override function onKeyUp(keyCode:Int) {
		super.onKeyDown(keyCode);

		switch keyCode {
			case K.SPACE if( !hasInputFocus() && !App.ME.hasAnyToggleKeyDown() ):
				if( haxe.Timer.stamp()-spaceKeyTime<=0.2 ) {
					spaceKeyTime = 0;
					camera.fit();
				}

			case _:
		}
	}


	public inline function cancelSpaceKey() {
		spaceKeyTime = 0;
	}

	override function onKeyPress(keyCode:Int) {
		if( mapEvents.opened ) return;
		super.onKeyPress(keyCode);

		switch keyCode {
			case K.ESCAPE if( selectedTool==ET_Event && !hasInputFocus() && !ui.Modal.hasAnyOpen() ):
				handleToolbarEscape();
				return;
			case K.F5, K.F6 if( !hasInputFocus() && !ui.Modal.hasAnyOpen() && hasRuntime() ):
				if( keyCode==K.F5 && App.ME.isShiftDown() )
					electron.renderer.IpcRenderer.invoke("playtest:stop");
				else playtest(null,keyCode==K.F5,App.ME.isShiftDown());
				return;

			// Select layers (numbers 1-9-0)
			case k if( k>=48 && k<=57 && !hasInputFocus() ):
				var idx = k==48 ? 9 : k-49;
				if( idx < curLevel.layerInstances.length )
					selectLayerInstance( curLevel.layerInstances[idx] );

			// Rename current level (F2)
			case K.F2 if( !hasInputFocus() && curLevel!=null && levelBrowser!=null ):
				levelBrowser.renameLevel(curLevel);

			// Select layers (F1-F10)
			case k if( k>=K.F1 && k<=K.F10 && !hasInputFocus() ):
				var keyIdx = k-K.F1;
				var i = 0;
				var curTag = getCurLayerFilterTag();
				for( ld in getVisibleLayerDefsInList() ) {
					if( !shouldLayerDefVisibleInList(ld,curTag) )
						continue;

					if( i==keyIdx ) {
						selectLayerInstance( curLevel.getLayerInstance(ld) );
						break;
					}
					else
						i++;
				}
		}


		// Propagate to tools
		if( !hasInputFocus() && !ui.Modal.hasAnyOpen() ) {
			worldTool.onKeyPress(keyCode);
			panTool.onKeyPress(keyCode);
			if( resizeTool!=null )
				resizeTool.onKeyPress(keyCode);

			if( !worldMode ) {
				if( isSpecialToolActive() )
					specialTool.onKeyPress(keyCode);
				else {
					selectionTool.onKeyPress(keyCode);
					curTool.onKeyPress(keyCode);
				}
			}
		}
	}


	override function onAppCommand(cmd:AppCommand) {
		if( mapEvents!=null && mapEvents.opened ) return;
		super.onAppCommand(cmd);

		switch cmd {
			case C_ExitApp:
			case C_HideApp:
			case C_MinimizeApp:
			case C_ToggleFullscreen:
			case C_FlipX:
			case C_FlipY:
			case C_ToggleTileRandomMode:
			case C_SaveTileSelection:
			case C_LoadTileSelection:

			case C_Back:
				if( hasInputFocus() ) {
					// BUG jquery crashes on "Blur" if element is removed in the process
					// see: https://github.com/jquery/jquery/issues/4417
					try App.ME.jBody.find("input:focus, textarea:focus").blur()
					catch(e:Dynamic) {}
				}
				else if( Std.is(curTool, tool.lt.EntityTool) && Std.downcast(curTool,tool.lt.EntityTool).isChainingRef() )
					tool.lt.EntityTool.cancelRefChaining();
				else if( ui.ValuePicker.exists() )
					ui.ValuePicker.ME.cancel();
				else if( curTool!=null && curTool.palettePoppedOut() )
					curTool.popInPalette();
				else if( specialTool!=null )
					clearSpecialTool();
				else if( ui.Modal.hasAnyOpen() )
					ui.Modal.closeLatest();
				else if( handleToolbarEscape() ) {
					// One Esc only exits one toolbar/transient state.
				}
				else if( selectionTool.any() )
					selectionTool.clear();

			case C_ZenMode:
				if( ( !ui.Modal.hasAnyOpen() || worldMode ) && !hasInputFocus() )
					setZenMode( !settings.v.zenMode );

			case C_SaveProject:
				if( project.isBackup() )
					N.error("Cannot save over a backup file.");
				else
					onSave();

			case C_SaveProjectAs:
				onSave(true);

			case C_CommandPalette:
				if( ui.CommandPalette.exists() )
					ui.CommandPalette.callAgain();
				else
					new ui.CommandPalette();

			case C_RenameProject:
				new ui.modal.dialog.InputDialog(
					L.t._("Enter the new project file name :"),
					project.filePath.fileName,
					project.filePath.extWithDot,
					(str)->{
						if( str==null || str.length==0 )
							return L.t._("Invalid file name");

						var clean = dn.FilePath.cleanUp(str, true);
						if( clean.length==0 )
							return L.t._("Invalid file name");

						if( project.filePath.fileName==str )
							return L.t._("Enter a new project file name.");

						var newPath = project.filePath.directoryWithSlash + str + project.filePath.extWithDot;
						if( NT.fileExists(newPath) )
							return L.t._("This file name is already in use.");

						return null;
					},
					(str)->{
						return dn.FilePath.cleanUpFileName(str);
					},
					(fileName)->{
						// Rename project
						App.LOG.fileOp('Renaming project: ${project.filePath.fileName} -> $fileName');
						try {
							// Rename project file
							App.LOG.fileOp('  Renaming project file...');
							var oldProjectFp = project.filePath.clone();
							var oldExtDir = project.getAbsExternalFilesDir();
							project.filePath.fileName = fileName;

							// Rename sub dir
							if( project.archive==null && NT.fileExists(oldExtDir) ) {
								App.LOG.fileOp('  Renaming project sub dir...');
								NT.renameFile(oldExtDir, project.getAbsExternalFilesDir());
							}

							// Rename sibling files
							for(ext in ["meta"]) {
								var siblingFp = oldProjectFp.clone();
								siblingFp.extension += "."+ext;
								if( NT.fileExists(siblingFp.full) ) {
									App.LOG.fileOp('  Renaming sibiling file: ${siblingFp.fileWithExt}...');
									var newFp = oldProjectFp.clone();
									newFp.fileWithExt = project.filePath.fileWithExt+"."+ext;
									NT.renameFile(siblingFp.full, newFp.full);
								}
							}

							// Re-save project
							invalidateAllLevelsCache();
							App.LOG.fileOp('  Saving project...');
							new ui.ProjectSaver(this, project, (success)->{
								if( !success ) {
									project.filePath = oldProjectFp;
									return;
								}
								// Remove old project file
								App.LOG.fileOp('  Deleting old project file...');
								NT.removeFile(oldProjectFp.full);
								App.ME.unregisterRecentProject(oldProjectFp.full);

								// Success!
								N.success("Renamed project!");
								needSaving = false;
								updateTitle();
								App.ME.registerRecentProject(project.filePath.full);
								App.LOG.fileOp('  Done.');
							});
						}
					}
				);

			case C_Undo:
				if( !worldMode && !hasInputFocus() && !ui.Modal.hasAnyOpen() )
					curLevelTimeline.undo();

			case C_Redo:
				if( !worldMode && !hasInputFocus() && !ui.Modal.hasAnyOpen() )
					curLevelTimeline.redo();

			case C_AppSettings:
				if( !ui.Modal.isOpen(ui.modal.dialog.EditAppSettings) ) {
					ui.Modal.closeAll();
					new ui.modal.dialog.EditAppSettings();
				}

			case C_RunCommand:
				ui.Modal.closeAll();
				if( ui.Modal.hasAnyOpen() )
					N.error("Cannot run commands for now");
				else {
					var manualCmds = project.customCommands.filter( c->c.when==Manual );
					if( manualCmds.length==0 )
						ui.Notification.warning("The project has no custom command. You can add one in the Project Settings panel (press P)");
					else {
						if( manualCmds.length==1 )
							ui.modal.dialog.CommandRunner.runSingleCommand(project, manualCmds[0]);
						else {
							var menu = new ui.modal.ContextMenu(getMouse());
							menu.addTitle(L.t._("Custom project commands"));
							for( cmd in manualCmds )
								menu.addAction({
									label: L.untranslated(cmd.command),
									cb: ()->{
										ui.modal.dialog.CommandRunner.runSingleCommand(project, cmd);
									},
								});
						}
					}
				}

			case C_ToggleAutoLayerRender:
				var state = levelRender.toggleAutoLayerRendering();
				N.quick( "Auto-layers rendering: "+L.onOff(state));

			case C_CloseProject:
				onClose();

			case C_ToggleWorldMode:
				setWorldMode( !worldMode, false, false );

			case C_ToggleSelectEmptySpaces:
				setEmptySpaceSelection( !settings.v.emptySpaceSelection );

			case C_ToggleTileStacking:
				setTileStacking( !settings.v.tileStacking );

			case C_ToggleSingleLayerMode:
				setSingleLayerMode( !settings.v.singleLayerMode );

			case C_SelectAll:
				if( !worldMode ) {
					if( settings.v.singleLayerMode )
						selectionTool.selectAllInLayers(curLevel, [curLayerInstance]);
					else
						selectionTool.selectAllInLayers(curLevel, curLevel.layerInstances);

					if( !selectionTool.isEmpty() ) {
						if( settings.v.singleLayerMode )
							N.quick( L.t._("Selected all in layer") );
						else
							N.quick( L.t._("Selected all") );
					}
					else
						N.error("Nothing to select");
				}

			case C_ToggleGrid:
				setGrid( !settings.v.grid );

			case C_ShowHelp:
				if( ui.Modal.isOpen( ui.modal.panel.Help ) )
					ui.Modal.closeAll();
				else
					new ui.modal.panel.Help();

			case C_ToggleDetails:
				setShowDetails( !settings.v.showDetails );

			case C_GotoPreviousWorldLayer:
				if( !worldMode )
					setWorldMode(true);
				else {
					// Change active depth
					if( curWorldDepth > curWorld.getLowestLevelDepth() )
						selectWorldDepth(curWorldDepth-1);
				}

			case C_GotoNextWorldLayer:
				if( !worldMode )
					setWorldMode(true);
				else {
					// Change active depth
					if( curWorldDepth < curWorld.getHighestLevelDepth() )
						selectWorldDepth(curWorldDepth+1);
				}

			case C_MoveLevelToPreviousWorldLayer:
				if( !worldMode )
					setWorldMode(true);
				else {
					// Move current level closer
					curWorld.moveLevelToDepthCloser(curLevel);
					ge.emit( LevelSettingsChanged(curLevel) );
					selectWorldDepth(curLevel.worldDepth);
				}

			case C_MoveLevelToNextWorldLayer:
				if( !worldMode )
					setWorldMode(true);
				else {
					// Move current level further
					curWorld.moveLevelToDepthFurther(curLevel);
					ge.emit( LevelSettingsChanged(curLevel) );
					selectWorldDepth(curLevel.worldDepth);
				}

			case C_OpenProjectPanel:
				if( ui.Modal.isOpen(ui.modal.panel.EditProject) )
					ui.Modal.closeAll();
				else
					new ui.modal.panel.EditProject();

			case C_OpenLayerPanel:
				if( ui.Modal.isOpen(ui.modal.panel.EditLayerDefs) )
					ui.Modal.closeAll();
				else
					new ui.modal.panel.EditLayerDefs();

			case C_OpenEntityPanel:
				var panel = ui.Modal.getFirst(ui.modal.panel.EditEntityDefs);
				if( panel==null ) new ui.modal.panel.EditEntityDefs();
				else if( panel.database.category!="entities" ) panel.database.show("entities");
				else ui.Modal.closeAll();

			case C_OpenEnumPanel:
				if( ui.Modal.isOpen(ui.modal.panel.EditEnumDefs) )
					ui.Modal.closeAll();
				else
					new ui.modal.panel.EditEnumDefs();

			case C_OpenTilesetPanel:
				if( ui.Modal.isOpen(ui.modal.panel.EditTilesetDefs) )
					ui.Modal.closeAll();
				else
					new ui.modal.panel.EditTilesetDefs();

			case C_OpenLevelPanel:
				if( ui.Modal.isOpen(ui.modal.panel.LevelInstancePanel) )
					ui.Modal.closeAll();
				else
					new ui.modal.panel.LevelInstancePanel();

			case C_NavUp:
				onNavigateShortcut(0, -1, true);

			case C_NavDown:
				onNavigateShortcut(0, 1, true);

			case C_NavLeft:
				onNavigateShortcut(-1, 0, true);

			case C_NavRight:
				onNavigateShortcut(1, 0, true);
		}

		if( curTool!=null )
			curTool.onAppCommand(cmd);
	}


	function onNavigateShortcut(dx:Int, dy:Int, pressed:Bool) {
		if( App.ME.isCtrlCmdDown() )
			return;

		if( !App.ME.hasAnyToggleKeyDown() ) {
			// Tool navigation
			!panTool.onNavigateSelection(dx,dy,pressed)
			&& ( resizeTool==null || !resizeTool.onNavigateSelection(dx,dy,pressed) )
			&& !selectionTool.onNavigateSelection(dx,dy,pressed)
			&& ( specialTool==null || !specialTool.onNavigateSelection(dx,dy,pressed) )
			&& !curTool.onNavigateSelection(dx,dy,pressed);
		}

	}


	function get_curTool() : tool.LayerTool<Dynamic> {
		if( curLayerDef==null )
			return doNothingTool;

		if( !allLayerTools.exists(curLayerDef.uid) ) {
			var t : tool.LayerTool<Dynamic> = switch curLayerDef.type {
				case AutoLayer: new tool.lt.DoNothing();
				case IntGrid: new tool.lt.IntGridTool();
				case Entities: new tool.lt.EntityTool();
				case Tiles: new tool.lt.TileTool();
			}
			t.initPalette();
			allLayerTools.set( curLayerInstance.layerDefUid, t );
		}

		return allLayerTools.get( curLayerDef.uid );
	}

	function deleteLayerTool(layerUid:Int) {
		if( allLayerTools.exists(layerUid) ) {
			allLayerTools.get(layerUid).destroy();
			allLayerTools.remove(layerUid);
			return true;
		}
		else
			return false;
	}

	public function resetTools() {
		for(t in allLayerTools)
			t.destroy();
		allLayerTools = new Map();
		updateTool();
	}

	function updateTool() {
		// clearSelection();
		for(t in allLayerTools)
			t.pause();

		if( ui.modal.ToolPalettePopOut.isOpen() )
			ui.modal.ToolPalettePopOut.ME.close();

		cursor.set(None);
		curTool.onToolActivation();
		updateToolButtons();
	}

	public function clearSpecialTool() {
		if( specialTool!=null ) {
			if( transientSpecial=="pick" )
				transientSpecial = null;
			specialTool.destroy();
			specialTool = null;
			updateTool();
		}
	}

	public inline function isSpecialToolActive(?tClass:Class<Tool<Dynamic>>) {
		return specialTool!=null && !specialTool.destroyed
			&& ( tClass==null || Std.isOfType(specialTool, tClass) );
	}

	public function setSpecialTool(t:Tool<Dynamic>) {
		clearSpecialTool();
		specialTool = t;
		updateTool();
	}

	function hasEntityInThisLayer(m:Coords) {
		if( curLayerInstance==null || curLayerInstance.def.type!=Entities )
			return false;

		for(ei in curLayerInstance.entityInstances)
			if( ei.isOver(m.layerX,m.layerY) )
				return true;

		return false;
	}

	public function getGenericLevelElementAt(m:Coords, ?limitToLayerType:ldtk.Json.LayerType, limitToActiveLayer=false) : Null<GenericLevelElement> {
		var m = m.clone();

		function getElement(li:data.inst.LayerInstance) {
			var ge : GenericLevelElement = null;

			if( !levelRender.isLayerVisible(li) || curLayerInstance!=li && li.def.inactiveOpacity<=0 )
				return null;

			m.setRelativeLayer(li);

			switch li.def.type {
				case IntGrid:
					if( li.getIntGrid(m.cx,m.cy)>0 )
						ge = GenericLevelElement.GridCell( li, m.cx, m.cy );

				case AutoLayer:

				case Entities:
					for(ei in li.entityInstances) {
						if( ei.isOver(m.layerX, m.layerY) ) {
							ge = GenericLevelElement.Entity(li, ei);
						}
						else {
							// Points
							for(fi in ei.fieldInstances) {
								if( fi.def.type!=F_Point )
									continue;
								for(i in 0...fi.getArrayLength()) {
									var pt = fi.getPointGrid(i);
									if( pt!=null && m.cx==pt.cx && m.cy==pt.cy )
										ge = GenericLevelElement.PointField(li, ei, fi, i);
								}
							}
						}
					}

				case Tiles:
					if( li.hasAnyGridTile(m.cx, m.cy) )
						ge = GenericLevelElement.GridCell(li, m.cx, m.cy);
			}
			return ge;
		}


		if( limitToActiveLayer )
			return limitToLayerType==null || curLayerDef.type==limitToLayerType ? getElement(curLayerInstance) : null;
		else {
			// Search in all layers
			var all = project.defs.layers.copy(); // TODO optimize these allocations!
			all.reverse();
			var best = null;
			for(ld in all) {
				if( !ld.canSelectWhenInactive && ld!=curLayerDef )
					continue;

				if( limitToLayerType!=null && ld.type!=limitToLayerType )
					continue;

				var ge = getElement( curLevel.getLayerInstance(ld) );
				if( ld==curLayerDef && ge!=null && settings.v.singleLayerMode ) // prioritize active layer
					return ge;

				if( ge!=null )
					best = ge;
			}

			return best;
		}
	}

	function onHeapsEvent(e:hxd.Event) {
		if( isPaused() )
			return;

		switch e.kind {
			case EPush: onMouseDown(e);
			case ERelease: onMouseUp();
			case EMove: onMouseMove(e);
			case EOver:
			case EOut: onMouseUp();
			case EWheel: onHeapsMouseWheel(e);
			case EFocus:
			case EFocusLost: onMouseUp();
			case EKeyDown:
			case EKeyUp:
			case EReleaseOutside: //onMouseUp();
			case ETextInput:
			case ECheck:
		}
	}

	public function clearResizeTool() {
		if( resizeTool!=null ) {
			if( resizeTool.isRunning() )
				resizeTool.stopUsing( getMouse() );
			resizeTool.destroy();
		}
		resizeTool = null;
	}

	public function invalidateResizeTool() {
		if( resizeTool!=null )
			resizeTool.invalidate();
	}

	public function createResizeToolFor(ge:GenericLevelElement) {
		clearResizeTool();
		resizeTool = new tool.ResizeTool(ge);
	}

	function onMouseDown(ev:hxd.Event) {
		if( isLocked() || !App.ME.hasGlContext )
			return;

		var m = getMouse();

		panTool.startUsing(ev,m);
		if( panTool.isRunning() )
			setTransientSpecial( panTool.isZooming() ? "zoom" : "pan" );

		if( !ev.cancel && ui.ValuePicker.exists() )
			ui.ValuePicker.ME.onMouseDown(ev, m);

		if( !ev.cancel && !worldMode && selectedTool==ET_Event && !ui.ValuePicker.exists() && !isSpecialToolActive() ) {
			ev.cancel = true;
			if( ev.button==0 && !project.isBackup() && curLevel.inBounds(m.levelX,m.levelY) )
				mapEvents.edit(m);
			return;
		}

		if( !ev.cancel && resizeTool!=null && !ui.ValuePicker.exists() ) {
			resizeTool.onMouseDown( ev, m );
			if( resizeTool.isRunning() )
				setTransientSpecial("resize");
		}

		if( !ev.cancel && !project.isBackup() && !ui.ValuePicker.exists() )
			rulers.onMouseDown( ev, m );

		if( !ev.cancel && !worldMode && !project.isBackup() ) {
			if( isSpecialToolActive() ) {
				specialTool.startUsing( ev, m );
				if( specialTool.isRunning() )
					setTransientSpecial("pick");
			}
			else
				handleEditingMouseDown(ev, m);
		}

		if( !ev.cancel )
			worldTool.onMouseDown(ev, m);

		if( !ev.cancel && project.isBackup() )
			N.error(L.t._("Backup files should not be edited directly"));
	}

	function setTransientTool(t:Null<EditTool>) {
		transientTool = t!=selectedTool ? t : null;
		transientSpecial = null;
	}

	function setTransientSpecial(kind:Null<String>) {
		transientTool = null;
		transientSpecial = kind;
		gestureActive = kind!=null;
		if( kind!=null )
			ui.Tip.clear();
		updateToolButtons();
	}

	function resetTransientToolState() {
		transientTool = null;
		transientSpecial = null;
		gestureActive = false;
		gestureRectangle = false;
		samplingActive = false;
		samplingOrigin = null;
		samplingCurrent = null;
	}

	function endGesture() {
		if( !gestureActive && transientTool==null && transientSpecial==null )
			return;
		resetTransientToolState();
		updateToolButtons();
	}

	function startLayerTool(ev:hxd.Event, m:Coords, mode:Null<ToolEditMode>) {
		if( curTool==null )
			return;
		curTool.prepareEditMode(mode);
		curTool.startUsing(ev, m);
	}

	function handleEditingMouseDown(ev:hxd.Event, m:Coords) {
		// Right click clears the current sampled brush, even after sampling completed
		// and the editor returned to Draw.
		if( ev.button==1 ) {
			if( selectedTool==ET_Sample ) {
				if( curTool!=null && curTool.hasSampledValue() )
					curTool.clearSampledValue();
				resetTransientToolState();
				selectedTool = ET_Draw;
				ui.Tip.clear();
				cursor.set(None);
				updateToolButtons();
				return;
			}

			if( curTool!=null && curTool.hasSampledValue() ) {
				curTool.clearSampledValue();
				ui.Tip.clear();
				cursor.set(None);
				updateToolButtons();
			}
			return;
		}

		// Layer editing is left-click only: erasing requires selecting the Erase tool.
		if( ev.button!=0 )
			return;

		ui.Tip.clear();
		gestureRectangle = false;

		var alt = App.ME.isAltDown();
		var ctrl = App.ME.isCtrlCmdDown();
		var shift = App.ME.isShiftDown();

		// Existing Alt+click shortcuts stay available and are highlighted temporarily
		if( alt ) {
			setTransientTool( ctrl ? ET_Copy : shift ? ET_Select : ET_Sample );
			gestureActive = true;
			gestureRectangle = shift;
			selectionTool.startUsing(ev, m);
			updateToolButtons();
			return;
		}

		var avail = toolAvailabilityFor(selectedTool);
		if( !avail.available ) {
			N.error(avail.reason);
			transientSpecial = "blocked";
			gestureActive = true;
			updateToolButtons();
			return;
		}

		// Default Draw tool keeps all native behaviors
		if( selectedTool==ET_Draw ) {
			var overSelection = selectionTool.isOveringSelection(m);
			var onEntity = hasEntityInThisLayer(m);
			if( overSelection || onEntity ) {
				setTransientTool( overSelection ? ET_Move : ET_Select );
				gestureActive = true;
				selectionTool.startUsing(ev, m);
			}
			else {
				setTransientTool(null);
				gestureActive = true;
				startLayerTool(ev, m, null);
			}
			updateToolButtons();
			return;
		}

		// Explicit persistent tools
		setTransientTool(null);
		gestureActive = true;
		switch selectedTool {
			case ET_Draw:
				startLayerTool(ev, m, null);

			case ET_Erase:
				startLayerTool(ev, m, Remove);

			case ET_Sample:
				// Sampling is validated on mouse up so a drag can sample a multi-cell area.
				samplingActive = true;
				samplingOrigin = m.clone();
				samplingCurrent = m.clone();

			case ET_Select:
				selectionTool.forcedRectangle = true;
				selectionTool.pendingGesture = SG_BoxSelect;
				gestureRectangle = true;
				selectionTool.startUsing(ev, m);

			case ET_Move:
				selectionTool.forcedRectangle = false;
				selectionTool.ignoreShiftModifier = true;
				selectionTool.pendingGesture = SG_MoveTarget;
				selectionTool.startUsing(ev, m);

			case ET_Copy:
				selectionTool.forcedRectangle = false;
				selectionTool.ignoreShiftModifier = true;
				selectionTool.pendingGesture = SG_CopyTarget;
				selectionTool.startUsing(ev, m);

			case ET_Fill:
				curTool.fillOnce(m);
			case ET_Event: return;
		}

		updateToolButtons();
	}

	function onMouseUp() {
		var m = getMouse();

		if( samplingActive ) {
			if( App.ME.focused )
				finishSamplingGesture(m);
			samplingActive = false;
			samplingOrigin = null;
			samplingCurrent = null;
		}

		panTool.stopUsing(m);

		if( ui.ValuePicker.exists() )
			ui.ValuePicker.ME.onMouseUp(m);

		if( resizeTool!=null && resizeTool.isRunning() )
			resizeTool.stopUsing(m);

		// Tool updates
		if( selectionTool.isRunning() )
			selectionTool.stopUsing( m );
		else if( isSpecialToolActive() && specialTool.isRunning() )
			specialTool.stopUsing( m );
		else if( curTool.isRunning() )
			curTool.stopUsing( m );
		else
			worldTool.onMouseUp(m);

		rulers.onMouseUp( m );

		endGesture();
	}

	public function notifyNoSelectionTarget(isCopy:Bool) {
		N.error( isCopy
			? L.t._("No target to copy: move over an object or an existing selection.")
			: L.t._("No target to move: move over an object or an existing selection.")
		);
	}

	function sampleAt(m:Coords) : Bool {
		if( curLayerInstance==null || curLayerDef==null )
			return false;

		var li = curLayerInstance;
		switch curLayerDef.type {
			case Tiles:
				if( !Std.isOfType(curTool, tool.lt.TileTool) )
					return false;
				var t : tool.lt.TileTool = cast curTool;
				if( t.curTilesetDef==null ) {
					N.error(L.t._("No tileset assigned: choose a tileset for this layer."));
					return false;
				}
				var tileInf = li.getTopMostGridTile(m.cx, m.cy);
				if( tileInf==null ) {
					N.error(L.t._("No tile at this position: brush unchanged."));
					return false;
				}
				var savedSel = t.curTilesetDef.getSavedSelectionFor(tileInf.tileId);
				if( savedSel!=null && !t.selectedValueHasAny(savedSel.ids) )
					t.selectValue({ ids:savedSel.ids.copy(), mode:savedSel.mode });
				else
					t.selectValue({ ids:[tileInf.tileId], mode:t.getMode() });
				t.flipX = M.hasBit(tileInf.flips, 0);
				t.flipY = M.hasBit(tileInf.flips, 1);
				t.sampledValueActive = true;
				t.onValuePicking();
				levelRender.bleepLayerRectCase(li, m.cx, m.cy, 1, 1, 0xffcc00);
				N.quick(L.t._("Loaded selection of ::n:: tiles", { n:t.getSelectedValue().ids.length }));
				return true;

			case IntGrid:
				if( !Std.isOfType(curTool, tool.lt.IntGridTool) )
					return false;
				var v = li.isValid(m.cx,m.cy) ? li.getIntGrid(m.cx,m.cy) : 0;
				if( v<=0 ) {
					N.error(L.t._("No IntGrid value at this position: brush unchanged."));
					return false;
				}
				var t : tool.lt.IntGridTool = cast curTool;
				t.selectValue(v);
				t.sampledValueActive = true;
				t.onValuePicking();
				levelRender.bleepLayerRectCase(li, m.cx, m.cy, 1, 1, li.getIntGridColorAt(m.cx,m.cy));
				return true;

			case Entities:
				if( !Std.isOfType(curTool, tool.lt.EntityTool) )
					return false;
				var t : tool.lt.EntityTool = cast curTool;
				var ge = getGenericLevelElementAt(m, null, true);
				switch ge {
					case Entity(_, ei), PointField(_, ei, _, _):
						t.selectValue(ei.defUid);
						t.sampledValueActive = true;
						t.onValuePicking();
						levelRender.bleepEntity(ei);
						return true;
					case _:
						N.error(L.t._("No entity at this position: definition unchanged."));
						return false;
				}

			case AutoLayer:
				N.error(L.t._("Auto-layer is generated automatically: nothing to sample."));
				return false;
		}
	}

	function finishSamplingGesture(m:Coords) : Bool {
		var origin = samplingOrigin!=null ? samplingOrigin : m;
		var ok = origin.cx==m.cx && origin.cy==m.cy
			? sampleAt(m)
			: sampleRect(origin, m);

		if( ok && selectedTool==ET_Sample ) {
			// Explicit Sample is a one-shot tool: return to Draw after success
			selectedTool = ET_Draw;
		}
		return ok;
	}

	function sampleRect(origin:Coords, m:Coords) : Bool {
		if( curLayerInstance==null || curLayerDef==null )
			return false;

		var li = curLayerInstance;
		var r = Rect.fromCoords(origin, m);
		var left = M.imax(0, r.left);
		var top = M.imax(0, r.top);
		var right = M.imin(li.cWid-1, r.right);
		var bottom = M.imin(li.cHei-1, r.bottom);
		if( left>right || top>bottom )
			return false;

		var wid = right-left+1;
		var hei = bottom-top+1;

		switch curLayerDef.type {
			case Tiles:
				if( !Std.isOfType(curTool, tool.lt.TileTool) )
					return false;
				var t : tool.lt.TileTool = cast curTool;
				if( t.curTilesetDef==null ) {
					N.error(L.t._("No tileset assigned: choose a tileset for this layer."));
					return false;
				}

				var cells : Array<data.DataTypes.MapBrushCell> = [];
				var uniqueIds : Array<Int> = [];
				for(cy in top...bottom+1)
				for(cx in left...right+1) {
					var tileInf = li.getTopMostGridTile(cx, cy);
					if( tileInf==null )
						continue;
					cells.push({ dx:cx-left, dy:cy-top, tileId:tileInf.tileId, flips:tileInf.flips });
					if( !uniqueIds.contains(tileInf.tileId) )
						uniqueIds.push(tileInf.tileId);
				}

				if( cells.length==0 ) {
					N.error(L.t._("No tiles in this area: brush unchanged."));
					return false;
				}

				t.selectValue({ ids:uniqueIds, mode:Stamp });
				t.flipX = false;
				t.flipY = false;
				t.setMapBrush(t.curTilesetDef.uid, wid, hei, cells);
				t.onValuePicking();
				levelRender.bleepLayerRectCase(li, left, top, wid, hei, 0x72feff);
				N.quick(L.t._("Sampled map brush: ::w::×::h:: (::n:: tile(s))", { w:wid, h:hei, n:cells.length }));
				return true;

			case IntGrid:
				if( !Std.isOfType(curTool, tool.lt.IntGridTool) )
					return false;
				var picked = 0;
				for(cy in top...bottom+1) {
					for(cx in left...right+1) {
						var v = li.getIntGrid(cx,cy);
						if( v>0 ) {
							picked = v;
							break;
						}
					}
					if( picked>0 )
						break;
				}
				if( picked<=0 ) {
					N.error(L.t._("No IntGrid value in this area: brush unchanged."));
					return false;
				}
				var t : tool.lt.IntGridTool = cast curTool;
				t.selectValue(picked);
				t.sampledValueActive = true;
				t.onValuePicking();
				levelRender.bleepLayerRectCase(li, left, top, wid, hei, li.def.getIntGridValueDef(picked).color);
				return true;

			case Entities:
				if( !Std.isOfType(curTool, tool.lt.EntityTool) )
					return false;
				var pickedEi : Null<data.inst.EntityInstance> = null;
				for(ei in li.entityInstances) {
					var ecx = ei.getCx(li.def);
					var ecy = ei.getCy(li.def);
					if( ecx>=left && ecx<=right && ecy>=top && ecy<=bottom ) {
						pickedEi = ei;
						break;
					}
				}
				if( pickedEi==null ) {
					N.error(L.t._("No entity in this area: definition unchanged."));
					return false;
				}
				var t : tool.lt.EntityTool = cast curTool;
				t.selectValue(pickedEi.defUid);
				t.sampledValueActive = true;
				t.onValuePicking();
				levelRender.bleepEntity(pickedEi);
				return true;

			case AutoLayer:
				N.error(L.t._("Auto-layer is generated automatically: nothing to sample."));
				return false;
		}
	}

	function onMouseMove(ev:hxd.Event) {
		if( !App.ME.hasGlContext )
			return;

		var m = getMouse();

		if( !isLocked() ) {
			// Create a separate cancelable event for cursor update
			var cursorEvent = new hxd.Event(EMove);

			// Propagate event to tools & UI components
			panTool.onMouseMove(ev,m);
			panTool.onMouseMoveCursor(cursorEvent,m);

			if( selectedTool==ET_Event && !worldMode && !ui.ValuePicker.exists() && !isSpecialToolActive() ) {
				if( !cursorEvent.cancel ) cursor.set(None);
				cursor.onMouseMove(m);
				return;
			}

			if( ui.ValuePicker.exists() ) {
				ui.ValuePicker.ME.onMouseMove(ev,m);
				ui.ValuePicker.ME.onMouseMoveCursor(cursorEvent,m);
			}

			if( !ev.cancel && resizeTool!=null && !ui.ValuePicker.exists() ) {
				resizeTool.onMouseMove(ev,m);
				resizeTool.onMouseMoveCursor(cursorEvent,m);
			}

			if( !ev.cancel && !worldMode && !ui.ValuePicker.exists() ) {
				var explicitSelectionCursor = selectedTool==ET_Sample || selectedTool==ET_Select || selectedTool==ET_Move || selectedTool==ET_Copy;
				if( App.ME.isAltDown() || selectionTool.isRunning() || explicitSelectionCursor || selectionTool.isOveringSelection(m) && !curTool.isRunning() || hasEntityInThisLayer(m) ) {
					selectionTool.onMouseMove(ev,m);
					selectionTool.onMouseMoveCursor(cursorEvent,m);
				}
				else if( isSpecialToolActive() ) {
					specialTool.onMouseMove(ev,m);
					specialTool.onMouseMoveCursor(cursorEvent,m);
				}
				else {
					curTool.onMouseMove(ev,m);
					curTool.onMouseMoveCursor(cursorEvent,m);
				}
			}

			if( !ui.ValuePicker.exists() ) {
				rulers.onMouseMove(ev,m); // Note: event cancelation is checked inside
				rulers.onMouseMoveCursor(cursorEvent,m);
			}

			if( !ev.cancel ) {
				worldTool.onMouseMove(ev,m); // Note: event cancelation is checked inside
				worldTool.onMouseMoveCursor(cursorEvent,m);
			}

			if( ui.Modal.isOpen( ui.modal.panel.EditAllAutoLayerRules ) )
				ui.Modal.getFirst( ui.modal.panel.EditAllAutoLayerRules ).onEditorMouseMove(m);

			// Active multi-cell sampling preview
			if( samplingActive && curLayerInstance!=null ) {
				samplingCurrent = m.clone();
				var origin = samplingOrigin!=null ? samplingOrigin : m;
				var r = Rect.fromCoords(origin, m);
				var left = M.imax(0, r.left);
				var top = M.imax(0, r.top);
				var right = M.imin(curLayerInstance.cWid-1, r.right);
				var bottom = M.imin(curLayerInstance.cHei-1, r.bottom);
				if( left<=right && top<=bottom ) {
					cursor.set(
						GridRect(curLayerInstance, left, top, right-left+1, bottom-top+1, 0x72feff),
						'Sample ${right-left+1}x${bottom-top+1}'
					);
					cursorEvent.cancel = true;
				}
			}

			// Default cursor
			if( !cursorEvent.cancel )
				cursor.set(None);

			cursor.onMouseMove(m);

			if( curLevel.inBounds(m.levelX, m.levelY) )
				App.ME.requestCpu(false);
		}

		// Mouse coords infos
		if( ui.Modal.hasAnyOpen() || isLocked() || !App.ME.overCanvas || gifMode ) {
			if( jMouseCoords.is(":visible") )
				jMouseCoords.hide();
		}
		else
			invalidatedMouseCoords = true;
	}


	function updateMouseCoordsBlock(m:Coords) {
		jMouseCoords.show();

		// Coordinates
		if( worldMode ) {
			jMouseCoords.find(".world").text('World = ${m.worldX},${m.worldY}');
			jMouseCoords.find(".grid").hide();
			jMouseCoords.find(".level").hide();
		}
		else {
			jMouseCoords.find(".level").show();
			jMouseCoords.find(".grid").show();
			if( curLayerInstance!=null )
				jMouseCoords.find(".grid").text('Grid = ${m.cx},${m.cy}');
			else
				jMouseCoords.find(".grid").hide();
			jMouseCoords.find(".level").text('Level = ${m.levelX},${m.levelY}');
			jMouseCoords.find(".world").text('World = ${m.worldX},${m.worldY}');
		}
		if( samplingActive && samplingOrigin!=null ) {
			var r = Rect.fromCoords(samplingOrigin, m);
			jMouseCoords.find(".grid").append(' / ${r.wid} x ${r.hei}');
		}
		else if( curTool.getRunningRectCWid(m)>0 || selectionTool.getRunningRectCWid(m)>0 ) {
			var wid = ( curTool.isRunning() ? curTool : selectionTool ).getRunningRectCWid(m);
			var hei = ( curTool.isRunning() ? curTool : selectionTool ).getRunningRectCHei(m);
			jMouseCoords.find(".grid").append(' / ${wid} x $hei');
		}

		// Overed element infos in footer
		var jElement = jMouseCoords.find(".element");
		jElement.removeAttr("style").text("--");
		inline function _colorizeElement(c:UInt) {
			jElement.css("color", C.intToHex( C.toWhite( c, 0.66 ) ));
			jElement.css("background-color", C.intToHex( C.toBlack( c, 0.5 ) ));
		}
		var overed = getGenericLevelElementAt(m, settings.v.singleLayerMode);
		switch overed {
			case null:
			case GridCell(li, cx, cy):
				if( li.hasAnyGridValue(cx,cy) )
					switch li.def.type {
						case IntGrid:
							var v = li.getIntGrid(cx,cy);
							_colorizeElement( li.def.getIntGridValueColor(v) );
							jElement.text('${ li.def.getIntGridValueDisplayName(v) } (IntGrid)');

						case Tiles:
							var stack = li.getGridTileStack(cx,cy);
							if( stack.length==1 )
								jElement.text('Tile ${ stack[0].tileId }');
							else
								jElement.text('Tiles ${ stack.map(t->t.tileId).join(", ") }');

						case Entities:
						case AutoLayer:
					}

			case Entity(li, ei):
				_colorizeElement( ei.getSmartColor(false) );
				jElement.text('${ ei.def.identifier } (Entity)');

			case PointField(li, ei, fi, arrayIdx):
				_colorizeElement( ei.getSmartColor(false) );
				jElement.text('${ ei.def.identifier }.${ fi.def.identifier } (Entity point)');
		}
	}

	public var lastMouseWheelDelta = 0.;
	override function onAppMouseWheel(delta:Float) {
		super.onAppMouseWheel(delta);
		lastMouseWheelDelta = delta;
	}


	function onHeapsMouseWheel(e:hxd.Event) {
		deltaZoom( lastMouseWheelDelta*settings.v.mouseWheelSpeed, getMouse() );
		cursor.onMouseMove( getMouse() );
	}


	public function deltaZoom(delta:Float, c:Coords) {
		var spd = 0.15;
		camera.deltaZoomTo( c.levelX, c.levelY, delta*spd*camera.adjustedZoom );
		camera.cancelAllAutoMovements();

		App.ME.requestCpu();

		// Zooming out always stays in single-level edit mode: world view is only entered manually
		// (World button, ~ shortcut, or temporary level spot picking).

		// Auto level mode on zoom in (only when showing the full world layout on canvas)
		if( settings.v.autoWorldModeSwitch==ZoomInAndOut && worldLayoutMode && delta>0 ) {
			// Find closest level to cursor
			var dh = new dn.DecisionHelper(curWorld.levels);
			dh.keepOnly( l->l.worldDepth==curWorldDepth && l.isWorldOver(c.worldX, c.worldY, 500) );
			dh.score( l->l.isWorldOver(c.worldX, c.worldY) ? 100 : 0 );
			dh.score( l->-l.getDist(c.worldX,c.worldY) );

			var l = dh.getBest();
			if( l!=null ) {
				var wr = camera.getLevelWidthRatio(l);
				var hr = camera.getLevelHeightRatio(l);
				// if( wr>0.3 && hr>0.3 || wr>0.78 || hr>0.78 ) {
				if( camera.adjustedZoom>camera.getMinZoom(l) ) {
					selectLevel(l);
					setWorldMode(false, true);
				}
			}
		}

	}


	public function tryLoadLevel(l:data.Level) {
		try l.ensureLoaded() catch(e:Dynamic) {
			N.error(L.untranslated(StringTools.htmlEscape(Std.string(e))));
			return false;
		}
		return true;
	}

	public function selectWorld(w:data.World, showUp=true, ?targetLevel:data.Level, fitView=false) {
		if( w==null )
			return;

		var target = targetLevel!=null && targetLevel._world==w ? targetLevel : w.levels[0];
		if( target!=null && !tryLoadLevel(target) ) return;

		if( worldLayoutMode )
			setWorldMode(false);

		curWorldIid = w.iid;
		invalidateCachedLevelErrors();

		ge.emit( WorldSelected(w) );

		if( target!=null )
			selectLevel(target, !showUp && fitView);

		if( showUp ) {
			N.quick("World: "+w.identifier);
			setWorldMode(true);
			camera.fit(true);
		}

		ui.Tip.clear();
	}


	public function selectLevel(l:data.Level, fitView=false) {
		if( l==null || project==null || !tryLoadLevel(l) )
			return;

		// Selecting the current level is a no-op: keep the current camera view.
		if( l.uid==curLevelId && l._world==curWorld ) {
			if( fitView ) {
				if( worldMode )
					setWorldMode(false);
				camera.fit();
			}
			return;
		}

		// End any active tool and clear temporary visuals/selection before switching.
		if( curTool!=null && curTool.isRunning() )
			curTool.stopUsing(getMouse());
		if( specialTool!=null && specialTool.isRunning() )
			specialTool.stopUsing(getMouse());
		if( resizeTool!=null && resizeTool.isRunning() )
			resizeTool.stopUsing(getMouse());
		if( selectionTool!=null && selectionTool.isRunning() )
			selectionTool.stopUsing(getMouse());
		if( selectionTool!=null )
			selectionTool.clear();
		clearResizeTool();
		clearSpecialTool();
		levelRender.clearTemp();

		// Remember the current level view before leaving it (per project IID + level UID).
		if( !worldLayoutMode && curLevel!=null )
			camera.saveLevelView(project, curLevel);

		// Cross-world: switch the world context directly, without entering world layout view
		// or rendering an intermediate first level.
		if( l._world!=curWorld ) {
			if( worldLayoutMode )
				setWorldMode(false);
			curWorldIid = l._world.iid;
			invalidateCachedLevelErrors();
			ge.emit( WorldSelected(l._world) );
		}

		if( curLevel!=null )
			worldRender.invalidateLevelRender(curLevel);

		curLevelId = l.uid;
		var restoredView = false;
		if( fitView ) {
			if( worldLayoutMode )
				setWorldMode(false);
			restoredView = camera.restoreLevelView(project, l);
		}
		ge.emit( LevelSelected(l) );
		ge.emit( ViewportChanged(true) );
		saveLastProjectInfos();

		if( fitView && !restoredView ) {
			camera.fit();
		}

		ui.Tip.clear();
		LevelTimeline.garbageCollectTimelines();
		trimLevelCache();
	}

	function trimLevelCache() {
		if( project!=null && project.cacheNeedsTrim && !isLocked() && !ui.ValuePicker.exists() &&
			!ui.ProjectSaver.hasAny() && !ui.Modal.hasAnyOpen() &&
			(curTool==null || !curTool.isRunning()) && !selectionTool.isRunning() )
			project.trimLevelCache(curLevel,tool.lt.EntityTool.chainLevel());
	}

	public function saveLastProjectInfos() {
		if( settings.v.openLastProject ) {
			settings.v.lastProject = {
				filePath: dn.FilePath.convertToSlashes( project.filePath.full ),
				levelUid: curLevelId,
			}
			settings.save();
		}
	}

	public function selectLayerInstance(li:data.inst.LayerInstance, notify=true) {
		if( curLayerDefUid==li.def.uid )
			return;

		if( notify )
			N.quick(li.def.identifier, JsTools.createLayerTypeIcon2(li.def.type));

		curLayerDefUid = li.def.uid;
		ge.emit(LayerInstanceSelected(li));
		clearSpecialTool();
		resetTransientToolState();
		validateSelectedTool();
		ui.Tip.clear();

		updateEditOptions();
	}

	function layerSupportsFreeMode() {
		return switch curLayerDef.type {
			case IntGrid: false;
			case AutoLayer: false;
			case Entities: true;
			case Tiles: false;
		}
	}


	public function selectWorldDepth(depth:Int) {
		if( curWorldDepth==depth )
			return;

		curWorldDepth = depth;
		ge.emit( WorldDepthSelected(curWorldDepth) );
	}


	public function setProjectFlag(flag:ldtk.Json.ProjectFlag, v:Bool) {
		project.setFlag(flag, v);
		ge.emit(ProjectFlagChanged(flag,v));
	}


	public function followEntityRef(tei:data.inst.EntityInstance) {
		if( !tei._li.level.isInWorld(curWorld) )
			selectWorld(tei._li.level._world, false);

		if( tei._li.level!=curLevel )
			selectLevel(tei._li.level);

		if( tei._li!=curLayerInstance )
			selectLayerInstance(tei._li);

		camera.scrollTo(tei.worldX, tei.worldY);
		levelRender.bleepEntity(tei);
		selectionTool.select([ Entity(curLayerInstance, tei) ]);
	}

	function updateWorldList() {
		var jWorldList = jPage.find("#worldList");
		if( project.worlds.length<=1 ) {
			jWorldList.hide();
			return;
		}

		jWorldList.show();
		var w = jMainPanel.width();
		jWorldList.css("left", w+"px");


		var jList = jWorldList.find("ul");
		jList.empty();
		for(w in project.worlds) {
			var w = w;
			var jWorld = new J('<li/>');
			jWorld.appendTo(jList);
			jWorld.text(w.getShortName());
			jWorld.click(_->{
				selectWorld(w, worldMode);
			});
			if( w==curWorld )
				jWorld.addClass("active");
		}
	}


	function updateWorldDepthsUI() {
		var min = curWorld.getLowestLevelDepth();
		var max = curWorld.getHighestLevelDepth();

		if( gifMode || !worldMode || min==max ) {
			jDepths.hide();
			return;
		}

		var jList = jDepths.children("ul");
		jList.empty();
		jDepths.show();

		for(depth in min...max+1) {
			var jDepth = new J('<li/>');
			jDepth.prependTo(jList);
			jDepth.append('<span class="icon"/>');
			jDepth.append('<span class="label">$depth</label>');
			if( depth==curWorldDepth )
				jDepth.addClass("active");
			jDepth.click( _->{
				selectWorldDepth(depth);
			});
		}
	}


	public inline function isSnappingToGrid() {
		return settings.v.grid || !layerSupportsFreeMode();
	}

	function getToolFromName(name:String) : Null<EditTool> {
		return switch name {
			case "draw": ET_Draw;
			case "erase": ET_Erase;
			case "sample": ET_Sample;
			case "select": ET_Select;
			case "move": ET_Move;
			case "copy": ET_Copy;
			case "fill": ET_Fill;
			case "event": ET_Event;
			case _: null;
		}
	}

	function getToolLabel(t:EditTool) : String {
		return switch t {
			case ET_Draw: L.t._("Draw");
			case ET_Erase: L.t._("Erase");
			case ET_Sample: L.t._("Sample");
			case ET_Select: L.t._("Select");
			case ET_Move: L.t._("Move");
			case ET_Copy: L.t._("Copy");
			case ET_Fill: L.t._("Fill");
			case ET_Event: "事件模式";
		}
	}

	function getToolDescription(t:EditTool) : String {
		return switch t {
			case ET_Draw: L.t._("Left click to draw or place on the current layer. Shift+drag draws a rectangle.");
			case ET_Erase: L.t._("Left click or drag to erase. Shift+drag erases a rectangle.");
			case ET_Sample: L.t._("Left click to sample one cell, or left drag to sample a multi-cell area. On Tiles, a dragged area becomes a map brush. Explicit Sample returns to Draw after a successful pick.");
			case ET_Select: L.t._("Left drag to select elements. Dragging inside an existing selection moves it.");
			case ET_Move: L.t._("Left drag a selection or selectable object to move it. Empty space does not edit the map.");
			case ET_Copy: L.t._("Left drag a selection or selectable object to copy it. The original is kept.");
			case ET_Event: "单击空白格新建事件，单击标记编辑已有事件。Esc 返回绘制。";
			case ET_Fill: L.t._("Left click to fill the connected area once. Dragging does not repeat the fill.");
		}
	}

	function toolAvailabilityFor(t:EditTool) : { available:Bool, reason:String } {
		function refuse(reason:String) return { available:false, reason:reason };
		function allow() return { available:true, reason:"" };

		if( project==null || curLevel==null )
			return refuse(L.t._("No level loaded."));

		if( project.isBackup() )
			return t==ET_Select || t==ET_Move || t==ET_Copy
				? allow()
				: refuse(L.t._("Backup is read-only: save a copy to edit."));

		if( worldMode )
			return refuse(L.t._("World view: return to a level to use layer tools."));

		if( t==ET_Event ) return allow();

		if( curLayerDef==null || curLayerInstance==null )
			return refuse(L.t._("No layer available: create or select a layer first."));

		var isWriteTool = t==ET_Draw || t==ET_Erase || t==ET_Sample || t==ET_Fill;
		if( !levelRender.isLayerVisible(curLayerInstance) && isWriteTool )
			return refuse(L.t._("Layer hidden: show the current layer to continue."));

		switch curLayerDef.type {
			case Tiles:
				var td = curLayerInstance.getTilesetDef();
				if( isWriteTool && td==null )
					return refuse(L.t._("No tileset assigned: choose a tileset for this layer."));
				if( isWriteTool && td!=null && !td.ensureAtlasLoaded() )
					return refuse(L.t._("Tileset not loaded: wait for it or check the image path."));
				return allow();

			case IntGrid:
				if( (t==ET_Draw || t==ET_Sample || t==ET_Fill) && curLayerDef.countIntGridValues()==0 )
					return refuse(L.t._("No IntGrid values defined: define a value first."));
				return allow();

			case Entities:
				if( t==ET_Fill )
					return refuse(L.t._("Fill is not available on Entity layers."));
				if( (t==ET_Draw || t==ET_Sample) && project.defs.entities.length==0 )
					return refuse(L.t._("No entity definitions: define an entity first."));
				return allow();

			case AutoLayer:
				if( isWriteTool )
					return refuse(L.t._("Auto-layer is generated automatically: edit rules or source layers."));
				return allow();
		}
	}

	function validateSelectedTool() {
		if( project==null || worldMode )
			return;
		if( selectedTool!=ET_Draw && !toolAvailabilityFor(selectedTool).available )
			selectedTool = ET_Draw;
	}

	function getToolShortcuts(t:EditTool) : String {
		var lines : Array<String> = [];

		if( curLayerDef!=null ) {
			switch curLayerDef.type {
				case Tiles:
					switch t {
						case ET_Erase:
							lines.push(L.t._("Left click/drag: erase · Shift+drag: rectangle erase"));
						case ET_Sample:
							lines.push(L.t._("Left click: sample single top tile · Left drag: sample multi-cell map brush"));
						case ET_Fill:
							lines.push(L.t._("Left click: fill connected tiles once"));
						default:
							lines.push(L.t._("Left click: draw tiles · Shift+drag: rectangle"));
							lines.push(L.t._("Select Erase to erase with left click (right click does not edit)."));
					}

				case IntGrid:
					switch t {
						case ET_Erase:
							lines.push(L.t._("Left click/drag: erase IntGrid value · Shift+drag: rectangle erase"));
						case ET_Sample:
							lines.push(L.t._("Left click/drag: sample IntGrid value from the area"));
						case ET_Fill:
							lines.push(L.t._("Left click: fill connected IntGrid area once"));
						default:
							lines.push(L.t._("Left click: draw IntGrid value · Shift+drag: rectangle"));
							lines.push(L.t._("Select Erase to erase with left click (right click does not edit)."));
					}

				case Entities:
					switch t {
						case ET_Erase:
							lines.push(L.t._("Left click: delete entity or point"));
						case ET_Sample:
							lines.push(L.t._("Left click/drag: pick entity definition from the area"));
						default:
							lines.push(L.t._("Left click: place/select entity"));
							lines.push(L.t._("Select Erase to delete an entity or point with left click (right click does not edit)."));
					}

				case AutoLayer:
					lines.push(L.t._("Auto-layer is read-only."));
			}
		}

		if( t==ET_Fill )
			lines.push(L.t._("Left click: fill connected area once; dragging does not repeat"));
		if( t==ET_Sample )
			lines.push(L.t._("Right click: clear the current Sample state and sampled brush"));
		else if( curTool!=null && curTool.hasSampledValue() )
			lines.push(L.t._("Right click: clear the current sampled brush"));

		lines.push(L.t._("Alt+click: sample · Alt+Shift+drag: select · Ctrl+Alt+drag: copy · Middle mouse: pan"));
		lines.push(L.t._("Esc: leave a temporary action or return from a non-default tool to Draw"));
		return lines.join("\n");
	}

	function getToolTooltip(t:EditTool) : String {
		var avail = toolAvailabilityFor(t);
		var lines : Array<String> = [];

		lines.push("**"+getToolLabel(t)+"**");
		if( !avail.available )
			lines.push(L.t._("Unavailable: ::reason::", { reason:avail.reason }));
		else if( transientTool==t && selectedTool!=t )
			lines.push(L.t._("Temporary shortcut action: returns to ::tool:: when released.", { tool:getToolLabel(selectedTool) }));

		lines.push(getToolDescription(t));
		if( t==ET_Event ) return lines.join("\n");

		if( avail.available && project!=null && curLayerDef!=null && !worldMode ) {
			lines.push(L.t._("Layer: ::name:: (::type::)", {
				name:curLayerDef.identifier,
				type:Std.string(Lang.getLayerType(curLayerDef.type)),
			}));

			switch curLayerDef.type {
				case Tiles:
					if( Std.isOfType(curTool, tool.lt.TileTool) ) {
						var tt : tool.lt.TileTool = cast curTool;
						var sel = tt.getSelectedValue();
						var td = curLayerInstance.getTilesetDef();
						var mb = tt.getActiveMapBrush();
						if( mb!=null )
							lines.push(L.t._("Map brush: ::w::×::h:: (::n:: tile(s), empty cells stay transparent)", { w:mb.wid, h:mb.hei, n:mb.cells.length }));
						else if( sel.ids.length==0 )
							lines.push(L.t._("Brush: none (sample or pick tiles from the palette)."));
						else
							lines.push(L.t._("Brush: ::n:: tile(s) · ::mode:: · Flips X: ::fx:: Y: ::fy::", {
								n:sel.ids.length,
								mode:tt.isRandomMode() ? L.t._("Random") : L.t._("Stamp"),
								fx:tt.flipX ? L.t._("ON") : L.t._("off"),
								fy:tt.flipY ? L.t._("ON") : L.t._("off"),
							}));
						if( mb==null )
							lines.push(L.t._("Sample: left click for one cell · left drag for a multi-cell map brush"));
						if( td!=null )
							lines.push(L.t._("Tileset: ::name::", { name:td.identifier }));
						lines.push(L.t._("Tile stacking: ::state::", { state:L.onOff(settings.v.tileStacking) }));
					}

				case IntGrid:
					if( Std.isOfType(curTool, tool.lt.IntGridTool) ) {
						var it : tool.lt.IntGridTool = cast curTool;
						var v = it.getSelectedValue();
						if( v>0 && curLayerDef.hasIntGridValue(v) )
							lines.push(L.t._("Brush: ::name:: (#::id::)", { name:curLayerDef.getIntGridValueDisplayName(v), id:v }));
						else
							lines.push(L.t._("Brush: none (sample or pick an IntGrid value)."));
					}

				case Entities:
					if( Std.isOfType(curTool, tool.lt.EntityTool) ) {
						var et : tool.lt.EntityTool = cast curTool;
						lines.push( et.curEntityDef==null
							? L.t._("Entity: none (sample or pick an entity).")
							: L.t._("Entity: ::name::", { name:et.curEntityDef.identifier })
						);
					}

				case AutoLayer:
			}

			if( selectionTool.any() )
				lines.push( L.t._("Selection: ::n:: element(s)", { n:selectionTool.getElementsCount() }) );
			if( selectionTool.hasEmptySpaceRect() )
				lines.push( L.t._("Selection includes empty spaces: moving or copying may clear destination cells.") );
		}

		if( avail.available )
			lines.push( getToolShortcuts(t) );

		return lines.join("\n");
	}

	function getToolBadge(t:EditTool, isCurrent:Bool) : String {
		if( isCurrent && gestureActive && gestureRectangle && (t==ET_Draw || t==ET_Erase || t==ET_Select) )
			return "▭";

		if( (t==ET_Move || t==ET_Copy) && selectionTool.hasEmptySpaceRect() )
			return "!";

		if( curLayerDef!=null && curLayerDef.type==Tiles && Std.isOfType(curTool, tool.lt.TileTool) ) {
			var tt : tool.lt.TileTool = cast curTool;
			var mb = tt.getActiveMapBrush();
			if( mb!=null && (t==ET_Draw || t==ET_Erase || t==ET_Fill || t==ET_Sample) )
				return mb.wid+"×"+mb.hei;

			if( t==ET_Draw || t==ET_Erase || t==ET_Fill ) {
				var sel = tt.getSelectedValue();
				if( tt.isRandomMode() )
					return "R";
				else if( sel!=null && sel.ids.length>1 )
					return "▦";
				else if( tt.flipX && tt.flipY )
					return "XY";
				else if( tt.flipX )
					return "X";
				else if( tt.flipY )
					return "Y";
			}
			else if( t==ET_Sample )
				return "1";
		}

		if( t==ET_Fill )
			return "1";

		return "";
	}

	function selectToolFromUI(t:EditTool) {
		if( isLocked() )
			return;

		if( worldMode || isSpecialToolActive() || ui.ValuePicker.exists() ) {
			N.quick(L.t._("Finish the current operation before changing tools."));
			return;
		}

		if( gestureActive || resizeTool!=null && resizeTool.isRunning() )
			return;

		var avail = toolAvailabilityFor(t);
		if( !avail.available ) {
			N.error(avail.reason);
			return;
		}

		if( selectedTool==t ) {
			updateToolButtons();
			return;
		}

		// Keep the sampled result only for Draw (and Sample itself).
		// Switching to any other editing state clears the current sample.
		if( t!=ET_Draw && t!=ET_Sample && curTool!=null && curTool.hasSampledValue() )
			curTool.clearSampledValue();

		// Entering Select starts from a fresh selection.
		if( (t==ET_Select || t==ET_Event) && selectionTool.any() )
			selectionTool.clear();

		if( t==ET_Event ) {
			clearResizeTool();
			cursor.set(None);
			N.quick(getToolDescription(t));
		}
		selectedTool = t;
		transientTool = null;
		transientSpecial = null;
		ui.Tip.clear();
		updateToolButtons();
	}

	function handleToolbarEscape() : Bool {
		// Cancel an active sampling gesture without changing the brush
		if( samplingActive ) {
			resetTransientToolState();
			cursor.set(None);
			updateToolButtons();
			return true;
		}

		// Cancel an active selection drag first without committing it
		if( selectionTool.isRunning() ) {
			selectionTool.cancelGesture();
			if( transientSpecial!=null || transientTool!=null )
				resetTransientToolState();
			updateToolButtons();
			return true;
		}

		// Cancel a temporary shortcut/gesture first, keeping the persistent tool
		if( transientSpecial!=null || transientTool!=null ) {
			if( transientSpecial=="pick" && specialTool!=null )
				clearSpecialTool();
			resetTransientToolState();
			updateToolButtons();
			return true;
		}

		// Esc from any non-default persistent tool returns to Draw
		if( selectedTool!=ET_Draw ) {
			selectedTool = ET_Draw;
			ui.Tip.clear();
			updateToolButtons();
			return true;
		}

		return false;
	}

	function bindToolButtons() {
		jEditOptions.find("button.tool").each( function(_,el) {
			var j = new J(el);

			// Always rebind with a dedicated namespace so updateEditOptions() can refresh safely
			j.off(".tool")
				.on("click.tool", function(ev:js.jquery.Event) {
					ev.preventDefault();
					ev.stopPropagation();
					var t = getToolFromName(j.attr("data-tool"));
					if( t!=null )
						selectToolFromUI(t);
				})
				.on("keydown.tool", function(ev:js.jquery.Event) {
					if( ev.keyCode==K.ENTER || ev.keyCode==K.SPACE ) {
						ev.preventDefault();
						ev.stopPropagation();
						var t = getToolFromName(j.attr("data-tool"));
						if( t!=null )
							selectToolFromUI(t);
					}
				})
				.on("keyup.tool", function(ev:js.jquery.Event) {
					if( ev.keyCode==K.SPACE ) {
						ev.preventDefault();
						ev.stopPropagation();
					}
				});

			ui.Tip.attachDynamic(j, function() {
				if( gestureActive )
					return null;
				var t = getToolFromName(j.attr("data-tool"));
				return t==null ? null : getToolTooltip(t);
			});
		});
	}

	public function updateToolButtons() {
		var jButtons = jEditOptions.find("button.tool");
		if( jButtons.length==0 )
			return;

		jButtons.each( function(_,el) {
			var j = new J(el);
			var t = getToolFromName(j.attr("data-tool"));
			if( t==null )
				return;

			var avail = toolAvailabilityFor(t);
			var isSelected = selectedTool==t;
			var isCurrent = avail.available && transientSpecial==null && currentAction==t;
			var isTemporary = avail.available && transientTool!=null && transientTool==t && selectedTool!=t;
			var isOverride = transientSpecial!=null && isSelected;

			j.toggleClass("selected", isSelected);
			j.toggleClass("hot", isCurrent);
			j.toggleClass("temporary", isTemporary);
			j.toggleClass("tempOverride", isOverride);
			j.toggleClass("disabled", !avail.available);
			j.attr("aria-pressed", isSelected ? "true" : "false");
			j.attr("aria-disabled", avail.available ? "false" : "true");
			j.attr("data-temp-symbol",
				transientSpecial=="pan" ? "✥" :
				transientSpecial=="zoom" ? "＋" :
				transientSpecial=="resize" ? "◢" :
				transientSpecial=="pick" ? "◎" :
				transientSpecial=="blocked" ? "!" : ""
			);

			j.find(".badge").text( getToolBadge(t, isCurrent) );
		});
	}

	function updateEditOptions() {
		ui.Tip.clear();

		// Clean option states & handlers only: toolbar buttons are handled separately below
		jEditOptions
			.find("ul.editing li")
				.removeClass("active unsupported")
				.off(".option");

		// Update all options (Visuals + independent Editing toggles)
		applyEditOption( jEditOptions.find("li.zen"), ()->settings.v.zenMode, (v)->{
			setZenMode(v);
			setZenModeReveal(true);
		});
		applyEditOption( jEditOptions.find("li.grid"), ()->settings.v.grid, (v)->setGrid(v) );
		applyEditOption( jEditOptions.find("li.autoLayerRender"), ()->levelRender.isAutoLayerRenderingEnabled(), (v)->levelRender.setAutoLayerRendering(v) );
		applyEditOption( jEditOptions.find("li.showDetails"), ()->settings.v.showDetails, (v)->setShowDetails(v) );

		applyEditOption( jEditOptions.find("li.singleLayerMode"), ()->settings.v.singleLayerMode, (v)->setSingleLayerMode(v) );
		applyEditOption( jEditOptions.find("li.emptySpaceSelection"), ()->settings.v.emptySpaceSelection, (v)->setEmptySpaceSelection(v) );
		applyEditOption(
			jEditOptions.find("li.tileStacking"),
			()->settings.v.tileStacking,
			(v)->setTileStacking(v),
			()->curLayerDef!=null && curLayerDef.type==Tiles
		);
		applyEditOption(
			jEditOptions.find("li.tileEnums"),
			()->settings.v.tileEnumOverlays,
			(v)->setTileEnumOverlays(v),
			()->curLayerDef!=null && curLayerDef.type==Tiles
		);

		// Re-bind toolbar tools AFTER option cleanup so buttons stay responsive after any refresh
		bindToolButtons();
		updateToolButtons();

		JsTools.parseComponents( jEditOptions.find("ul.visuals, ul.editing") );
	}

	inline function applyEditOption( jOpt:js.jquery.JQuery, getter:()->Bool, setter:Bool->Void, ?isSupported:Void->Bool ) {
		if( jOpt.hasClass("active") && !getter() )
			jOpt.removeClass("active");
		else if( !jOpt.hasClass("active") && getter() )
			jOpt.addClass("active");

		if( isSupported!=null ) {
			if( jOpt.hasClass("unsupported") && isSupported() )
				jOpt.removeClass("unsupported");

			if( !jOpt.hasClass("unsupported") && !isSupported() )
				jOpt.addClass("unsupported");
		}

		jOpt.off(".option").on("click.option", (ev)->{
			if( isPaused() )
				return;
			setter( !getter() );
		});
	}


	function removePendingAction(className:String) {
		var jPendingActions = jPage.find("#pendingActions");
		jPendingActions.find('.$className').remove();
	}

	function addPendingAction(className:String, iconId:String, label:String, desc:String, cb:Void->Void) {
		removePendingAction(className);
		var jPendingActions = jPage.find("#pendingActions");
		var jButton = new J('<button class="$className"/>');
		jButton.appendTo(jPendingActions);
		jButton.append('<span class="icon $iconId"/>');
		jButton.append(label);
		jButton.click(_->{
			removePendingAction(className);
			cb();
		});
		ui.Tip.attach(jButton, desc);

		jButton.slideDown(0.2);
	}


	function addPendingRebuildAutoLayers() {
		addPendingAction("rebuildAutoLayers", "autoLayer", "Rebuild all auto-layers", "All project auto-layers need to be updated to adapt to your latest changes.", ()->{
			for(w in project.worlds)
			for(l in w.levels)
			for(li in l.layerInstances)
				li.autoTilesCache = null;

			checkAutoLayersCache( (_)->{
				N.success("Done");
				levelRender.invalidateAll();
				worldRender.invalidateAll();
			});
		});
	}



	public function applyInvalidatedRulesInAllLevels() {
		var ops = [];
		var affectedLayers : Map<data.inst.LayerInstance,data.Level> = new Map();

		for(ld in project.defs.layers)
		for(rg in ld.autoRuleGroups)
		for(r in rg.rules) {
			if( !r.invalidated )
				continue;

			for( w in project.worlds )
			for( l in w.levels ) {
				var li = l.getLayerInstance(ld);

				r.invalidated = false;

				if( li.autoTilesCache==null ) {
					// Run all rules
					ops.push({
						label: 'Initializing autoTiles cache in ${l.identifier}.${li.def.identifier}',
						cb: ()->{ li.applyAllRules(); }
					});
					affectedLayers.set(li,l);
				}
				else {
					// Apply rule
					if( !r.isEmpty() ) {
						ops.push({
							label: 'Applying rule #${r.uid} in ${l.identifier}.${li.def.identifier}',
							cb: ()->{ li.applyRuleToFullLayer(r, false); },
						});
						affectedLayers.set(li,l);
					}
				}
			}
		}

		// Apply "break on match" cascading effect in changed layers
		var affectedLevels : Map<data.Level, Bool> = new Map();
		for(li in affectedLayers.keys()) {
			affectedLevels.set( affectedLayers.get(li), true );
			ops.push({
				label: 'Applying break on matches on ${affectedLayers.get(li).identifier}.${li.def.identifier}',
				cb: li.applyBreakOnMatchesEverywhere.bind(),
			});
		}

		// Refresh world renders & break caches
		for(l in affectedLevels.keys())
			ops.push({
				label: 'Refreshing world render for ${l.identifier}...',
				cb: ()->{
					worldRender.invalidateLevelRender(l);
					invalidateLevelCache(l);
				},
			});

		if( ops.length>0 ) {
			App.LOG.general("Applying invalidated rules...");
			new ui.modal.Progress(L.t._("Updating auto layers..."), ops, levelRender.renderAll);
		}
	}


	public function setWorldMode(v:Bool, usedMouseWheel=false, showAllLevels=true) {
		if( worldMode==v && worldModeShowAll==showAllLevels )
			return;

		if( worldMode==v && worldModeShowAll!=showAllLevels ) {
			worldModeShowAll = showAllLevels;
			camera.onWorldModeChange(worldMode, usedMouseWheel);
			ge.emit( WorldMode(worldMode) );
			return;
		}

		App.ME.requestCpu();
		selectionTool.clear();
		curWorld.reorganizeWorld();
		curLevel.invalidateCachedError();
		worldMode = v;
		worldModeShowAll = v ? showAllLevels : false;
		ge.emit( WorldMode(worldMode) );
		if( worldMode ) {
			jPage.addClass("worldMode");
			cursor.set(None);
			N.quick(L.t._("World view"), new J('<span class="icon world"/>'));
			ui.Modal.closeAll();
			new ui.modal.panel.WorldPanel();
		}
		else {
			jPage.removeClass("worldMode");
			updateLayerList();
		}

		// Offset editing options & world layers
		var jFloatingOptions = jPage.find("#editingOptions, #worldDepths");
		if( !worldMode )
			jFloatingOptions.css("margin-left", 0);
		else {
			var m = App.ME.jBody.find(".worldPanel>.wrapper").outerWidth() - jMainPanel.outerWidth();
			jFloatingOptions.css("margin-left", m+"px");
		}

		camera.onWorldModeChange(worldMode, usedMouseWheel);
	}

	public function setGrid(v:Bool, notify=true) {
		settings.v.grid = v;
		App.ME.settings.save();
		ge.emit( GridChanged(settings.v.grid) );
		if( notify )
			N.quick( "Grid: "+L.onOff( settings.v.grid ));
		updateEditOptions();
	}

	public function setSingleLayerMode(v:Bool) {
		settings.v.singleLayerMode = v;
		App.ME.settings.save();
		levelRender.applyAllLayersVisibility();
		levelRender.invalidateUiAndBg();
		selectionTool.clear();
		N.quick( "Single layer mode: "+L.onOff( settings.v.singleLayerMode ));
		updateEditOptions();
	}

	public function setEmptySpaceSelection(v:Bool) {
		settings.v.emptySpaceSelection = v;
		App.ME.settings.save();
		selectionTool.clear();
		N.quick( "Select empty spaces: "+L.onOff( settings.v.emptySpaceSelection ));
		updateEditOptions();
	}

	public function setTileStacking(v:Bool) {
		settings.v.tileStacking = v;
		App.ME.settings.save();
		selectionTool.clear();
		N.quick( "Tile stacking: "+L.onOff( settings.v.tileStacking ));
		updateEditOptions();
	}

	public function setTileEnumOverlays(v:Bool) {
		settings.v.tileEnumOverlays = v;
		App.ME.settings.save();
		levelRender.invalidateAll();
		selectionTool.clear();
		N.quick( "Tile enum overlay: "+L.onOff( settings.v.tileEnumOverlays ));
		updateEditOptions();
	}

	public function setShowDetails(v:Bool) {
		settings.v.showDetails = v;
		App.ME.settings.save();
		selectionTool.clear();
		N.quick( settings.v.showDetails ? L.t._("Showing everything") : L.t._("Showing tiles only"));
		ge.emit( ShowDetailsChanged(v) );
		updateEditOptions();
	}

	public function setZenMode(v:Bool, saveSetting=true) {
		settings.v.zenMode = v;
		if( saveSetting )
			App.ME.settings.save();

		var jRevealer = jPage.find("#zenModeRevealer");
		jRevealer.off();
		App.ME.jCanvas.off(".zenMode");
		setZenModeReveal(false);

		if( settings.v.zenMode ) {
			App.ME.jPage.addClass("zenMode");
			jRevealer.mouseover( _->{
				setZenModeReveal(true);
			});
		}
		else
			App.ME.jPage.removeClass("zenMode");



		updateCanvasSize();
		updateAppBg();
		updateWorldList();
		updateEditOptions();
		if( saveSetting )
			N.quick("Zen mode: "+L.onOff(settings.v.zenMode));
	}


	function setZenModeReveal(reveal:Bool) {
		zenModeRevealed = reveal;
		var jCanvas = App.ME.jCanvas;
		jCanvas.off(".zenMode");

		cd.unset("pendingZenModeReHide");
		cd.unset("zenModeReHideLock");

		if( reveal ) {
			App.ME.jPage.addClass("revealed");
			jCanvas.on("mouseover.zenMode", _->{
				cd.setS("pendingZenModeReHide", Const.INFINITE);
				cd.setS("zenModeReHideLock", 1, true);
			});
			jCanvas.on("mousemove.zenMode", (ev:js.jquery.Event)->{
				final t = 0.2;
				if( cd.getS("zenModeReHideLock")>t && ev.pageX > jMainPanel.outerWidth() + 200 )
					cd.setS("zenModeReHideLock", t, true);
			});
			jCanvas.on("mouseleave.zenMode", _->{
				cd.unset("pendingZenModeReHide");
				cd.unset("zenModeReHideLock");
			});
		}
		else {
			App.ME.jPage.removeClass("revealed");
		}
	}



	public function isLocked() {
		return App.ME.isLocked();
	}

	public function onClose(?bt:js.jquery.JQuery) {
		if( isPaused() )
			return;
		ui.Modal.closeAll();
		if( needSaving )
			new ui.modal.dialog.UnsavedChanges( bt, () -> App.ME.loadPage( ()->new Home() ) );
		else
			App.ME.loadPage( ()->new Home(), true );
	}

	public function saveForPlaytest(done:PlaytestSave.SaveOutcome->Void, saveAs=false) {
		if( isLocked() || project.isBackup() || ui.ProjectSaver.hasAny() ) {
			done(Cancelled);
			return;
		}
		var original = project;
		var mustChoose = saveAs || !NT.fileExists(project.filePath.full) || App.ME.isInAppDir(project.filePath.full, true);
		function choose(cb:Null<String>->Void) {
			electron.renderer.IpcRenderer.invoke("saveAsDialog", {
				defaultPath: original.getProjectDir(),
				filters: [{ name:"LDtk", extensions:[Const.FILE_EXTENSION] }]
			}).then(path -> cb(path), _ -> done(Failed));
		}
		PlaytestSave.run(mustChoose ? choose : null, (path, finish)->{
			if( destroyed || project!=original || isLocked() ) {
				finish(false);
				return;
			}
			if( path!=null ) {
				var old = project.getProjectDir();
				project.filePath.parseFilePath(path);
				if( project.archive==null ) project.remapAllRelativePaths(old, project.getProjectDir());
				needSaving = true;
			}
			writeProject(finish);
		}, ()->original.filePath.full, done);
	}

	public function onSave(saveAs=false, ?bypasses:Map<String,Bool>, ?onComplete:Void->Void) {
		if( isLocked() )
			return;

		if( bypasses==null )
			bypasses = new Map();

		// Save as...
		if( saveAs ) {
			var oldDir = project.getProjectDir();

			var extensions = ["."+Const.FILE_EXTENSION];
			if( project.archive==null ) extensions.push(".json");
			dn.js.ElectronDialogs.saveFileAs(extensions, project.getProjectDir(), function(filePath:String) {
				var dest = dn.FilePath.fromFile(filePath);
				if( project.archive==null && dest.extension.toLowerCase()==Const.FILE_EXTENSION ) {
					// Keep the old project, including its resource root, live until conversion succeeds.
					new ui.ProjectSaver(this, project, success->{
						if( success ) {
							needSaving = false;
							if( onComplete!=null ) onComplete();
							else App.ME.loadProject(filePath);
						}
					},filePath);
					return;
				}
				var previous = project.filePath.clone();
				project.filePath.parseFilePath( filePath );
				if( project.archive!=null ) {
					writeProject(success->{
						if( !success ) project.filePath = previous;
						else if( onComplete!=null ) onComplete();
					});
					return;
				}
				var newDir = project.getProjectDir();
				App.LOG.fileOp("Remap project paths: "+oldDir+" => "+newDir);
				project.remapAllRelativePaths(oldDir, newDir);
				bypasses.set("missing",true);
				onSave(false, bypasses, onComplete);
			});
			return;
		}

		// Check sample file
		if( !bypasses.exists("sample") && App.ME.isInAppDir(project.filePath.full, true) ) {
			bypasses.set("sample",true);
			new ui.modal.dialog.Choice(
				Lang.t._("<strong>WARNING:</strong> you are trying to save a file in the application directory!\n<strong>Any file saved here will be LOST during next app update.</strong>"),
				// Lang.t._("The file you're trying to save is a ::app:: sample map.\nAny change to it will be lost during automatic updates, so it's NOT recommended to modify it.", { app:Const.APP_NAME }),
				[
					{ label:"Save somewhere else", cb:onSave.bind(true, bypasses, onComplete) },
					{ label:"Save anyway (and lose my file during next update)", className:"gray", cb:onSave.bind(false, bypasses, onComplete) },
				]
			);
			return;
		}

		// Check missing file
		if( !bypasses.exists("missing") && !NT.fileExists(project.filePath.full) ) {
			needSaving = true;
			new ui.modal.dialog.Confirm(
				null,
				Lang.t._("The project file is no longer in ::path::. Save to this path anyway?", { path:project.filePath.full }),
				onSave.bind(true, bypasses, onComplete)
			);
			return;
		}

		// Check crash backups
		if( project.isBackup() ) {
			needSaving = true;
			onBackupRestore();
			return;
		}

		writeProject(success -> {
			if( success && onComplete!=null ) onComplete();
		});
	}

	function writeProject(finish:Bool->Void) {
		new ui.ProjectSaver(this, project, (success)->{
			if( !success )
				N.error("Saving failed!");
			else {
				App.LOG.fileOp('Saved "${project.filePath.fileWithExt}".');
				N.success('Saved project', project.filePath.fileName);

				App.ME.registerRecentProject(project.filePath.full);
				this.needSaving = false;
				ge.emit(ProjectSaved);
				updateTitle();
			}

			finish(success);
		});
	}


	function onBackupRelink() {
		dn.js.ElectronDialogs.openFile(project.filePath.directory, (f)->{
			try {
				var raw = ProjectStorage.readMain(f);
				var json : ldtk.Json.ProjectJson = haxe.Json.parse(raw);
				if( json.iid!=project.iid ) {
					new ui.modal.dialog.Warning(L.t._("The select project doesn't match this backup."));
					return;
				}
				project.backupOriginalFile = dn.FilePath.fromFile(f);
				selectProject(project);
			}
		});
	}

	function onBackupRestore() {
		function _restore(targetProjectFp:dn.FilePath) {
			if( !NT.fileExists(targetProjectFp.full) ) {
				// Project not found
				new ui.modal.dialog.Message(L.t._("Sorry, but I can't restore this backup: I can't locate the original project file."));
			}
			else {
				App.LOG.fileOp('Restoring backup: ${project.filePath.full}...');
				var crashBackupDir = ui.ProjectSaver.isCrashFile(project.filePath.full) ? project.filePath.directory: null;

				// Save upon original
				App.LOG.fileOp('Backup original: ${targetProjectFp.full}...');
				project.filePath = targetProjectFp.clone();
				setPermanentNotification("backup");
				for(w in project.worlds)
				for(l in w.levels)
					invalidateLevelCache(l);
				onSave();
				selectProject(project);

				if( worldMode )
					setWorldMode(false);
				ui.Modal.closeAll();

				// Delete crash backup
				if( crashBackupDir!=null )
					NT.removeDir(crashBackupDir);
			}
		}


		if( project.backupOriginalFile==null ) {
			// Unknown original project
			new ui.modal.dialog.Choice(
				L.t._("Please locate the original project represented by this backup."),
				[{
					label: "Locate original project",
					cb: ()->{
						dn.js.ElectronDialogs.openFile(project.filePath.directory, (f)->{
							project.backupOriginalFile = dn.FilePath.fromFile(f);
							onBackupRestore();
						});
					},
				}]
			);
		}
		else {
			// Known original project
			new ui.modal.dialog.Confirm(
				L.t._("WARNING: restoring this backup will REPLACE the original project file with this version.\nAre you sure?"),
				()->{
					_restore(project.backupOriginalFile);
				}
			);
		}

	}

	inline function shouldLogEvent(e:GlobalEvent) {
		return switch(e) {
			case ViewportChanged(_): false;
			case WorldLevelMoved(_): false;
			// case LayerInstanceChangedGlobally(_): false;
			case WorldMode(_): false;
			case GridChanged(_): false;
			case _: true;
		}
	}

	function onGlobalEvent(e:GlobalEvent) {
		if( mapEvents!=null ) mapEvents.invalidate(e);
		// Logging
		if( e==null )
			App.LOG.error("Received null global event!");
		else if( shouldLogEvent(e) ) {
			var extra : Dynamic = null;
			switch e {
				case AppSettingsChanged:
				case WorldMode(active):
				case ViewportChanged(_):
				case ProjectSelected:
				case ProjectSettingsChanged:
				case ProjectFlagChanged(flag,active): flag+"=>"+active;
				case BeforeProjectSaving:
				case ProjectSaved:
				case LevelSelected(l): extra = l.uid;
				case LevelSettingsChanged(l): extra = l.uid;
				case LevelAdded(l): extra = l.uid;
				case LevelRemoved(l): extra = l.uid;
				case LevelResized(l): extra = l.uid;
				case LevelRestoredFromHistory(l):
				case LevelJsonCacheInvalidated(l):
				case WorldLevelMoved(l,isFinal, _): if( isFinal ) extra = l.uid;
				case WorldSettingsChanged:
				case LayerDefAdded:
				case LayerDefConverted:
				case LayerDefRemoved(defUid): extra = defUid;
				case LayerDefChanged(defUid,contentInvalidated): extra = defUid;
				case LayerDefSorted:
				case LayerDefIntGridValueRemoved(defUid, valueId, isUsed): extra = defUid+'($valueId, $isUsed)';
				case LayerRuleChanged(rule): extra = rule.uid;
				case LayerRuleAdded(rule): extra = rule.uid;
				case LayerRuleRemoved(rule,invalidates): extra = rule.uid;
				case LayerRuleSeedChanged:
				case LayerRuleSorted:
				case LayerRuleGroupAdded(rg): extra = rg.uid;
				case LayerRuleGroupRemoved(rg): extra = rg.uid;
				case LayerRuleGroupChanged(rg): extra = rg.uid;
				case LayerRuleGroupChangedActiveState(rg): extra = rg.uid;
				case LayerRuleGroupSorted:
				case LayerRuleGroupCollapseChanged(rg): extra = rg.uid;
				case LayerInstanceSelected(li): extra = li.layerDefUid;
				case LayerInstanceChangedGlobally(li): extra = li.layerDefUid;
				case LayerInstanceVisiblityChanged(li): extra = li.layerDefUid;
				case LayerInstancesRestoredFromHistory(lis): extra = lis.map( li->li.def.identifier ).join(",");
				case LayerInstanceTilesetChanged(li): extra = li.layerDefUid;
				case AutoLayerRenderingChanged(lis): extra = lis.map( li->li.def.identifier ).join(",");
				case TilesetDefChanged(td): extra = td.uid;
				case TilesetDefAdded(td): extra = td.uid;
				case TilesetDefRemoved(td): extra = td.uid;
				case TilesetMetaDataChanged(td): extra = td.uid;
				case TilesetSelectionSaved(td): extra = td.uid;
				case TilesetDefPixelDataCacheRebuilt(td): extra = td.uid;
				case TilesetDefSorted:
				case EntityInstanceAdded(ei): extra = ei.defUid;
				case EntityInstanceRemoved(ei): extra = ei.defUid;
				case EntityInstanceChanged(ei): extra = ei.defUid;
				case LevelFieldInstanceChanged(l,fi): extra = fi.defUid;
				case EntityFieldInstanceChanged(ei,fi): extra = fi.defUid;

				case EntityDefAdded:
				case EntityDefRemoved:
				case EntityDefChanged:
				case EntityDefSorted:
				case FieldDefAdded(fd): extra = fd.identifier;
				case FieldDefRemoved(fd): extra = fd.identifier;
				case FieldDefChanged(fd): extra = fd.identifier;
				case FieldDefSorted:
				case EnumDefAdded:
				case EnumDefRemoved:
				case EnumDefChanged:
				case EnumDefSorted:
				case EnumDefValueRemoved:
				case ToolOptionChanged:
				case ToolValueSelected:
				case GridChanged(active):
				case _:
			}
			App.LOG.add( "event", e.getName() + (extra==null ? "" : " "+Std.string(extra)) );
		}


		// Level cache invalidation
		switch e {
			case LastChanceEnded:
			case ViewportChanged(_):
			case AppSettingsChanged:
			case ProjectSelected:
			case ProjectSettingsChanged:
			case ProjectFlagChanged(flag,active):
			case BeforeProjectSaving:
			case ProjectSaved:
			case LevelSelected(level):
				LOG.userAction("Opened level "+level);
			case LevelSettingsChanged(l): invalidateLevelCache(l);
			case LevelAdded(l):
				for(nl in l.getNeighbours())
					invalidateLevelCache(nl);
				invalidateLevelCache(l);

			case LevelRemoved(_):
				switch curWorld.worldLayout {
					case Free, GridVania:
					case LinearHorizontal, LinearVertical: invalidateAllLevelsCache();
				}
			case LevelResized(level): invalidateLevelCache(level);
			case LevelRestoredFromHistory(level): invalidateLevelCache(level);
			case LevelJsonCacheInvalidated(level):
			case WorldLevelMoved(level,isFinal, oldNeig):
				if( isFinal ) {
					var newNeig = level.getNeighboursIids();

					// Invalidate old neighbours
					for(iid in oldNeig)
						invalidateLevelCache( project.getLevelAnywhere(iid) );

					// Invalidate new neighbours
					for(iid in newNeig)
						invalidateLevelCache( project.getLevelAnywhere(iid) );

					switch curWorld.worldLayout {
						case Free, GridVania: invalidateLevelCache(level);
						case LinearHorizontal, LinearVertical: invalidateLevelCache(level);
					}
				}

			case WorldSettingsChanged: invalidateAllLevelsCache();
			case LayerDefAdded: invalidateAllLevelsCache();
			case LayerDefRemoved(defUid): invalidateAllLevelsCache();
			case LayerDefChanged(defUid, contentInvalidated):
				if( contentInvalidated )
					invalidateAllLevelsCache();

			case LayerDefSorted: invalidateAllLevelsCache();
			case LayerDefIntGridValuesSorted(defUid,groupChanged):
			case LayerDefIntGridValueAdded(defUid,value):
			case LayerDefIntGridValueRemoved(defUid,value,used):
				if( used ) {
					invalidateAllLevelsCache();
					checkAutoLayersCache( anyChange->{
						worldRender.invalidateAllLevelRenders();
					});
				}
			case LayerDefConverted: invalidateAllLevelsCache();
			case LayerRuleChanged(rule): invalidateAllLevelsCache();
			case LayerRuleAdded(rule):
			case LayerRuleRemoved(rule,invalidates):
				if( invalidates )
					invalidateAllLevelsCache();

			case LayerRuleSeedChanged: invalidateAllLevelsCache();
			case LayerRuleSorted: invalidateAllLevelsCache();
			case LayerRuleGroupAdded(rg): if( rg.rules.length>0 ) invalidateAllLevelsCache();
			case LayerRuleGroupRemoved(rg): if( rg.rules.length>0 ) invalidateAllLevelsCache();
			case LayerRuleGroupChanged(rg): if( rg.rules.length>0 ) invalidateAllLevelsCache();
			case LayerRuleGroupChangedActiveState(rg):
				if( rg.isOptional )
					invalidateLevelCache(curLevel);
				else
					invalidateAllLevelsCache();
			case LayerRuleGroupSorted: invalidateAllLevelsCache();
			case LayerRuleGroupCollapseChanged(rg):
			case LayerInstanceSelected(li):
			case LayerInstanceEditedByTool(li): invalidateLevelCache(li.level);
			case LayerInstanceChangedGlobally(li): invalidateLevelCache(li.level);
			case LayerInstanceVisiblityChanged(li): invalidateLevelCache(li.level);
			case LayerInstancesRestoredFromHistory(lis):
				for(li in lis)
					invalidateLevelCache(li.level);
			case AutoLayerRenderingChanged(lis):
			case LayerInstanceTilesetChanged(li): invalidateLevelCache(li.level);
			case TilesetDefChanged(td): invalidateAllLevelsCache();
			case TilesetImageLoaded(td, init):
				if( !init )
					invalidateAllLevelsCache();
			case TilesetDefAdded(td):
			case TilesetDefRemoved(td): invalidateAllLevelsCache();
			case TilesetMetaDataChanged(td):
			case TilesetSelectionSaved(td):
			case TilesetDefPixelDataCacheRebuilt(td):
			case TilesetDefSorted:
			case TilesetEnumChanged:
			case EntityInstanceAdded(ei): invalidateLevelCache(ei._li.level);
			case EntityInstanceRemoved(ei): invalidateLevelCache(ei._li.level);
			case EntityInstanceChanged(ei): invalidateLevelCache(ei._li.level);
			case EntityDefAdded:
			case EntityDefRemoved: invalidateAllLevelsCache();
			case EntityDefChanged: invalidateAllLevelsCache();
			case EntityDefSorted:
			case FieldDefAdded(fd): invalidateAllLevelsCache();
			case FieldDefRemoved(fd): invalidateAllLevelsCache();
			case FieldDefChanged(fd): invalidateAllLevelsCache();
			case FieldDefSorted: invalidateAllLevelsCache();
			case LevelFieldInstanceChanged(l, fi): invalidateLevelCache(l);
			case EntityFieldInstanceChanged(ei, fi): invalidateLevelCache(ei._li.level);
			case EnumDefAdded:
			case EnumDefRemoved: invalidateAllLevelsCache();
			case EnumDefChanged: invalidateAllLevelsCache();
			case EnumDefSorted:
			case EnumDefValueRemoved: invalidateAllLevelsCache();
			case ExternalEnumsLoaded(anyCriticalChange):
			case ToolValueSelected:
			case ToolOptionChanged:
			case WorldSelected(w):
			case WorldCreated(w):
			case WorldRemoved(w):
			case WorldMode(active):
			case WorldDepthSelected(worldDepth):
			case GridChanged(active):
			case ShowDetailsChanged(active):
		}


		// Check if events changes the NeedSaving flag
		switch e {
			case WorldMode(_):
			case WorldDepthSelected(_):
			case AppSettingsChanged:
			case ViewportChanged(_):
			case LayerInstanceSelected(_):
			case LevelSelected(_):
			case WorldSelected(_):
			case AutoLayerRenderingChanged(lis):
			case ToolOptionChanged:
			case ToolValueSelected:
			case BeforeProjectSaving:
			case LayerRuleGroupCollapseChanged(rg):
			case ProjectSaved:
			case GridChanged(active):
			case ShowDetailsChanged(active):
			case TilesetImageLoaded(td,init):
				if( !init )
					needSaving = true;

			case _:
				needSaving = true;
		}


		// Use event
		switch e {
			case LastChanceEnded:
				LevelTimeline.garbageCollectTimelines();

			case AppSettingsChanged:

			case WorldMode(active):
				if( !active && curWorldDepth!=curLevel.worldDepth )
					selectWorldDepth(curLevel.worldDepth);
				updateWorldDepthsUI();
				if( !active )
					validateSelectedTool();
				updateToolButtons();

			case WorldDepthSelected(worldDepth):
				updateWorldDepthsUI();

			case ViewportChanged(zoomChanged):

			case EnumDefAdded, EnumDefRemoved, EnumDefChanged, EnumDefSorted, EnumDefValueRemoved:

			case ExternalEnumsLoaded(anyCriticalChange):
				Tool.clearSelectionMemory();
				clearSpecialTool();
				selectionTool.clear();
				updateTool();


			case LayerInstanceChangedGlobally(li):
			case LayerInstanceEditedByTool(li):

			case FieldDefChanged(fd):
				invalidateCachedLevelErrors();

			case FieldDefSorted:

			case LevelFieldInstanceChanged(l,fi):
				l.invalidateCachedError();

			case EntityFieldInstanceChanged(ei,fi):
				ei._li.level.invalidateCachedError();

			case EntityInstanceAdded(ei):
				ei._li.level.invalidateCachedError();

			case EntityInstanceRemoved(ei):
				ei._li.level.invalidateCachedError();
				if( resizeTool!=null && resizeTool.isOnEntity(ei) )
					clearResizeTool();

			case EntityInstanceChanged(ei):
				ei._li.level.invalidateCachedError();
				if( selectionTool.any() )
					selectionTool.invalidateRender();

			case ToolOptionChanged:
				updateTool();

			case ToolValueSelected:
				updateToolButtons();

			case GridChanged(active):

			case ShowDetailsChanged(active):

			case LayerInstanceSelected(li):
				updateTool();
				updateLayerList();
				updateGuide();

			case AutoLayerRenderingChanged(lis):
				updateEditOptions();

			case LayerInstanceVisiblityChanged(li):
				selectionTool.clear();
				updateLayerVisibilities();
				validateSelectedTool();
				updateEditOptions();

			case FieldDefAdded(_), FieldDefRemoved(_):
				project.tidy();
				updateTool();

			case LayerDefConverted:
				updateLayerList();
				resetTools();
				validateSelectedTool();
				updateTool();
				updateEditOptions();

			case LayerDefAdded:
				checkAutoLayersCache( (_)->{} );
				updateLayerList();
				updateTool();

			case LayerDefRemoved(uid):
				deleteLayerTool(uid);
				updateLayerList();
				updateTool();

			case LayerRuleChanged(r):
			case LayerRuleAdded(r):
			case LayerRuleRemoved(r,invalidates):
			case LayerRuleSorted:
			case LayerRuleSeedChanged:

			case LayerRuleGroupChanged(rg):
			case LayerRuleGroupChangedActiveState(rg):
			case LayerRuleGroupAdded(rg):
			case LayerRuleGroupRemoved(rg):
			case LayerRuleGroupSorted:
			case LayerRuleGroupCollapseChanged(rg):

			case BeforeProjectSaving:
				applyInvalidatedRulesInAllLevels();

			case ProjectSaved:

			case ProjectSelected:
				updateAppBg();
				updateLayerList();
				updateGuide();
				Tool.clearSelectionMemory();
				clearSpecialTool();
				resetTransientToolState();
				validateSelectedTool();
				updateTool();
				updateEditOptions();

			case LevelSettingsChanged(l):
				updateGuide();
				updateWorldDepthsUI();

			case LevelJsonCacheInvalidated(l):
			case LevelAdded(l):

			case LevelRemoved(l):

			case LevelResized(l):

			case WorldLevelMoved(l, isFinal, _):

			case LevelSelected(l):
				updateWorldDepthsUI();
				updateLayerList();
				updateGuide();
				clearSpecialTool();
				selectionTool.clear();
				resetTransientToolState();
				validateSelectedTool();
				updateTool();
				updateEditOptions();
				if( !levelTimelines.exists(l.uid) )
					levelTimelines.set(l.uid, new LevelTimeline(l.uid, l._world.iid, true) );
				selectWorldDepth(l.worldDepth);
				l.invalidateCachedError();

			case LayerInstancesRestoredFromHistory(_), LevelRestoredFromHistory(_):
				selectionTool.clear();
				clearSpecialTool();
				resetTransientToolState();
				validateSelectedTool();
				updateAppBg();
				updateLayerList();
				updateGuide();
				updateTool();
				updateEditOptions();
				project.tidyFields();
				project.resetQuickLevelAccesses();

			case LayerInstanceTilesetChanged(li):

			case TilesetDefRemoved(_):
				updateLayerList(); // for rule-based layers
				updateTool();
				updateGuide();

			case TilesetDefChanged(_), EntityDefChanged, EntityDefAdded, EntityDefRemoved, EntityDefSorted, TilesetDefSorted:
				tool.lt.EntityTool.cancelRefChaining();
				updateTool();
				updateGuide();

			case TilesetImageLoaded(td, init):
				updateTool();

			case TilesetMetaDataChanged(td):

			case TilesetSelectionSaved(td):

			case TilesetDefPixelDataCacheRebuilt(td):
				project.tidy();

			case TilesetDefAdded(td):

			case TilesetEnumChanged:

			case ProjectSettingsChanged:
				updateBanners();
				updateAppBg();

			case ProjectFlagChanged(flag,active):

			case LayerDefChanged(defUid, contentInvalidated):
				project.defs.initFastAccesses();
				if( curLayerDef==null && project.defs.layers.length>0 )
					selectLayerInstance( curLevel.getLayerInstance(project.defs.layers[0]) );
				resetTools();
				updateLayerList();

			case LayerDefSorted:
				if( curLayerDef==null && project.defs.layers.length>0 )
					selectLayerInstance( curLevel.getLayerInstance(project.defs.layers[0]) );
				updateTool();
				updateGuide();
				updateLayerList();

			case LayerDefIntGridValuesSorted(defUid,groupChanged):
				updateTool();
				if( groupChanged ) {
					project.recountIntGridValuesInAllLayerInstances();
					addPendingRebuildAutoLayers();
				}

			case LayerDefIntGridValueAdded(_):
				updateTool();

			case LayerDefIntGridValueRemoved(_):
				updateTool();

			case WorldSettingsChanged:
				updateWorldList();

			case WorldSelected(_):
				updateWorldList();
				// NOTE: a LevelSelected event always happens right after this one

			case WorldCreated(_):
				updateWorldList();

			case WorldRemoved(_):
				updateWorldList();
		}

		// Propagate to all LevelTimelines
		for(tl in levelTimelines)
			tl.manualOnGlobalEvent(e);

		// Propagate to resize tool
		if( curTool!=null )
			curTool.onGlobalEvent(e);

		selectionTool.onGlobalEvent(e);

		updateTitle();
	}

	public inline function invalidateAllLevelsCache() {
		for(w in project.worlds)
		for(l in w.levels)
			invalidateLevelCache(l);
	}

	public function invalidateLevelCache(l:data.Level) {
		if( l==null ) {
			N.error("Unknown level in invalidateLevelCache()");
			return;
		}

		if( l.hasJsonCache() || l.isArchiveClean() ) {
			l.invalidateJsonCache();
			ge.emit( LevelJsonCacheInvalidated(l) );
		}
	}

	public inline function invalidateCachedLevelErrors() {
		for(l in curWorld.levels)
			l.invalidateCachedError();
	}


	function updateCanvasSize() {
		var panelWid = jMainPanel.outerWidth();
		App.ME.jCanvas.show();
		if( settings.v.zenMode )
			App.ME.jCanvas.css({
				left: "0",
				width: "100vw",
			});
		else
			App.ME.jCanvas.css({
				left: panelWid+"px",
				width: "calc( 100vw - "+panelWid+"px )",
			});
		camera.invalidateCache();
	}

	function updateAppBg() {
		bg.tile = h2d.Tile.fromColor(project.bgColor);
		onAppResize();
	}

	override function onAppResize() {
		super.onAppResize();

		updateCanvasSize();

		if( bg!=null ) {
			bg.scaleX = camera.width;
			bg.scaleY = camera.height;
		}
		ge.emit( ViewportChanged(true) );
		dn.Process.resizeAll();
	}

	public function updateTitle() {
		App.ME.setWindowTitle(
			project.filePath.fileName
			+ ( needSaving ? " [UNSAVED]" : "" )
			+ ( curLevel!=null ? "  @ "+curLevel.identifier : "" )
		);
		// jMainPanel.find("h2#levelName").text( curLevel.getName() );
	}

	public function updateGuide() {
		var jGuide = new J("#guide");
		jGuide.empty();

		function _createGuideBlock(?keys:Array<Int>, mouseIconId:Null<String>, label:LocaleString) {
			var block = new J('<span/>');
			block.appendTo(jGuide);

			if( keys!=null )
				for(kid in keys)
					block.append( JsTools.createKey(kid) );

			if( mouseIconId!=null )
				block.append( JsTools.createIcon(mouseIconId) );

			block.append(label);
			return block;
		}

		if( project.defs.layers.length==0 ) {
			jGuide.append( _createGuideBlock([], null, Lang.t._("Need at least 1 layer")) );
		}
		else if( curLayerDef!=null ) {
			switch curLayerDef.type {
				case IntGrid:
					_createGuideBlock([K.SHIFT], "mouseLeft", L.t._("Rectangle"));
					_createGuideBlock([K.ALT], "mouseLeft", L.t._("Pick"));

				case AutoLayer:

				case Entities:
					_createGuideBlock([K.ALT], "mouseLeft", L.t._("Pick"));
					_createGuideBlock([K.CTRL,K.ALT], "mouseLeft", L.t._("Copy"));
					// _createGuideBlock([K.CTRL], null, L.t._("(while moving) Free mode"));

				case Tiles:
					_createGuideBlock([K.SHIFT], "mouseLeft", L.t._("Rectangle"));
					_createGuideBlock([K.ALT], "mouseLeft", L.t._("Pick"));
					// _createGuideBlock([K.SHIFT,K.ALT], "mouseLeft", L.t._("Pick saved selection"));
			}
		}
	}

	override function onAppFocus() {
		super.onAppFocus();
		camera.invalidateCache();
		delayer.addF(disableClicktrap,2);
	}

	override function onAppBlur() {
		super.onAppBlur();
		onMouseUp();
		heldVisibilitySet = null;

		setZenModeReveal(false);

		if( !ET.isDevToolsOpened() )
			enableClicktrap();
	}

	function enableClicktrap() {
		var jCtrap = App.ME.jBody.find("#clicktrap");
		jCtrap.show();
		jCtrap.off().click( _->delayer.addF(disableClicktrap,1) );
		if( settings.v.blurMask )
			jCtrap.removeClass("transparent");
		else
			jCtrap.addClass("transparent");
	}

	function disableClicktrap() {
		var jCtrap = App.ME.jBody.find("#clicktrap");
		jCtrap.hide().off();
	}

	override function onAppMouseUp() {
		super.onAppMouseUp();
		onMouseUp();
		heldVisibilitySet = null;
	}


	function getCurLayerFilterTag() {
		if( settings.hasUiState(LayerUIFilter,project) ) {
			var uiFilterTags = project.defs.getAllTagsFrom(project.defs.layers, false, (ld)->ld.uiFilterTags);
			var tagIdx = settings.getUiStateInt(LayerUIFilter,project);
			var idx = 0;
			for(tag in uiFilterTags)
				if( idx==tagIdx )
					return tag;
				else
					idx++;
		}

		return null;
	}

	function shouldLayerDefVisibleInList(ld:data.def.LayerDef, curTag:Null<String>) {
		var li = curLevel.getLayerInstance(ld);
		if( ld.hideInList )
			return false;
		else if( curTag!=null && !ld.uiFilterTags.has(curTag) )
			return false;
		else
			return true;

	}

	public function getVisibleLayerDefsInList() {
		var curTag = getCurLayerFilterTag();

		var visibleLayerDefs = [];
		for(ld in project.defs.layers)
			if( curLayerInstance!=null && curLayerInstance.layerDefUid==ld.uid || shouldLayerDefVisibleInList(ld,curTag) )
				visibleLayerDefs.push(ld);

		return visibleLayerDefs;
	}


	var heldVisibilitySet = null;
	public function updateLayerList() {
		jLayerList.empty();

		// List all tags
		var uiFilterTags = project.defs.getAllTagsFrom(project.defs.layers, false, (ld)->ld.uiFilterTags);
		if( uiFilterTags.length==0 )
			settings.deleteUiState(LayerUIFilter, project);

		// Tag filter select
		var curTag = getCurLayerFilterTag();
		if( uiFilterTags.length>0 ) {
			function _selectLayerTag(tagIdx=-1) {
				if( tagIdx<0 )
					settings.deleteUiState(LayerUIFilter, project);
				else
					settings.setUiStateInt(LayerUIFilter, tagIdx, project);

				// Fix currently selected layer
				if( curLayerDef!=null && !shouldLayerDefVisibleInList(curLayerDef, tagIdx<0 ? null : uiFilterTags[tagIdx]) )
					autoPickFirstValidLayer();
				updateLayerList();
			}

			uiFilterTags.sort( (a,b)->Reflect.compare(a.toLowerCase(),b.toLowerCase()) );
			var jLi = new J('<li class="filter"/>');
			jLi.prependTo(jLayerList);

			// List tags (SELECT mode)
			if( uiFilterTags.length>3 ) {
				var jSelect = new J('<select/>');
				jSelect.appendTo(jLi);
				var jOpt = new J('<option value="">- Show all layers -</option>');
				jOpt.appendTo(jSelect);

				var tagIdx = 0;
				for(tag in uiFilterTags) {
					var jOpt = new J('<option value="$tag" tagIdx="$tagIdx">$tag</option>');
					jOpt.appendTo(jSelect);
					tagIdx++;
				}

				jSelect.change( _->{
					var tagIdx = Std.parseInt( jSelect.find(":selected").attr("tagIdx") );
					_selectLayerTag(tagIdx);
				});

				// Pick current
				if( curTag!=null )
					jSelect.val(curTag);

			}
			else {
				var jList = new J('<ul class=""/>');
				jList.appendTo(jLi);

				var tagIdx = -1;
				var tagsAndAll = ["All"].concat(uiFilterTags);
				for(tag in tagsAndAll) {
					var jTag = new J('<li/>');
					jTag.text(tag);
					var idx = tagIdx;
					jTag.click( _->_selectLayerTag(idx));
					jTag.appendTo(jList);
					if( tagIdx<0 && curTag==null || tagIdx>=0 && tag==curTag )
						jTag.addClass("active");
					tagIdx++;
				}
			}
		}

		// Add layers
		var shortcutIdx = 1;
		for(ld in getVisibleLayerDefsInList()) {
			var li = curLevel.getLayerInstance(ld);
			var active = li==curLayerInstance;

			var jLi = App.ME.jBody.find("xml.layer").clone().children().wrapAll("<li/>").parent();
			jLayerList.append(jLi);
			jLi.attr("uid",ld.uid);
			jLi.attr("tags",ld.uiFilterTags.toArray().join(","));
			jLi.addClass("layer");
			JsTools.applyListCustomColor(jLi, li.def.uiColor, active);

			if( active )
				jLi.addClass("active");

			if( ld.hideInList )
				jLi.addClass("hiddenFromList");

			if( ld.doc!=null ) {
				jLi.attr("tip", "right");
				ui.Tip.attach(jLi, ld.doc);
			}

			if( shouldLayerDefVisibleInList(ld,curTag) )
				jLi.find(".shortcut").text( shortcutIdx<=10 ? "F"+(shortcutIdx++) : "" );

			// Icon
			var jIcon = jLi.find(">.layerIcon");
			jIcon.append( JsTools.createLayerTypeIcon2(li.def.type) );

			// Name
			var name = jLi.find(".name");
			name.text(li.def.identifier);
			jLi.click( function(_) {
				selectLayerInstance(li);
			});

			// Rules button
			var jRules = jLi.find(".rules");
			if( li.def.isAutoLayer() )
				jRules.show();
			else
				jRules.hide();
			jRules.click( function(ev:js.jquery.Event) {
				if( ui.Modal.closeAll() )
					return;
				ev.preventDefault();
				ev.stopPropagation();
				selectLayerInstance(li);
				new ui.modal.panel.EditAllAutoLayerRules(li);
			});

			// Visibility button
			var jVis = jLi.find(".vis");
			jVis.mouseover( (_)->{
				if( App.ME.isMouseButtonDown(0) && heldVisibilitySet!=null )
					levelRender.setLayerVisibility(li, heldVisibilitySet);
			});
			jVis.mousedown( (ev:js.jquery.Event)->{
				if( App.ME.isShiftDown() ) {
					// Keep only this one
					var anyChange = !levelRender.isLayerVisible(li,true);
					for(oli in curLevel.layerInstances)
						if( oli!=li && levelRender.isLayerVisible(oli,true) ) {
							anyChange = true;
							levelRender.setLayerVisibility(oli, false);
						}
					if( anyChange )
						levelRender.setLayerVisibility(li, true);
					else {
						// Re-enable all if it's already the case
						for(oli in curLevel.layerInstances)
							levelRender.setLayerVisibility(oli, true);
					}
				}
				else {
					// Toggle this one
					heldVisibilitySet = !levelRender.isLayerVisible(li,true);
					levelRender.setLayerVisibility(li, heldVisibilitySet);
					invalidateLevelCache(curLevel);
				}
			});

			var actions : Array<ui.modal.ContextMenu.ContextAction> = [
				{
					label: L.t._("Toggle visibility"),
					iconId: "visible",
					cb: ()->jVis.mousedown(),
				},
				{
					label: L.t._("Edit rules"),
					iconId: "rule",
					cb: ()->jRules.click(),
					show: ()->li.def.isAutoLayer(),
				},
				{
					label: L.t._("Edit layer settings"),
					iconId: "edit",
					cb: ()->{
						selectLayerInstance(li);
						App.ME.executeAppCommand(C_OpenLayerPanel);
					},
				}
			];
			ui.modal.ContextMenu.attachTo(jLi, false, actions);
		}

		updateLayerVisibilities();
	}

	function updateLayerVisibilities() {
		jLayerList.children().each( (idx,e)->{
			var jLayer = new J(e);
			if( !jLayer.hasClass("layer") )
				return;

			var li = curLevel.getLayerInstance( Std.parseInt(jLayer.attr("uid")) );
			if( li==null )
				return;

			if( levelRender.isLayerVisible(li,true) )
				jLayer.removeClass("hidden");
			else
				jLayer.addClass("hidden");
		});
	}


	public function isCurrentLayerVisible() {
		return curLayerInstance!=null && levelRender.isLayerVisible(curLayerInstance);
	}

	public inline function getMouse() : Coords {
		return new Coords();
	}

	override function onDispose() {
		mapEvents.dispose();
		if( project!=null ) project.disposeImages();
		if( project!=null && project.archive!=null ) {
			var archive = project.archive;
			// CrashReport may still need the working files during this frame.
			js.Browser.window.setTimeout(archive.close,0);
		}
		#if debug
		js.Syntax.code("delete window.ldtkPlaytestView");
		#end
		electron.renderer.IpcRenderer.removeListener("playtest:exit", onPlaytestExit);
		if( playtestBusy || playtestSession!=null )
			electron.renderer.IpcRenderer.invoke("playtest:stop");
		super.onDispose();

		watcher = null;

		if( levelBrowser!=null ) {
			levelBrowser.dispose();
			levelBrowser = null;
		}

		if( camera!=null )
			camera.clearLevelViews();

		cursor.dispose();

		ge.dispose();
		ge = null;

		jMouseCoords.remove();

		App.ME.jCanvas.hide();
		Boot.ME.s2d.removeEventListener(onHeapsEvent);
		Tool.clearSelectionMemory();
		ui.Tileset.clearScrollMemory();

		App.ME.jBody.off(".client");
		LevelTimeline.disableDebug();

		if( ME==this )
			ME = null;
	}


	function updateDebug() {
		// IntGrid use counts debugging
		if( App.ME.hasDebugFlag(F_IntGridUseCounts) ) {
			App.ME.clearDebug();
			@:privateAccess
			for(li in curLevel.layerInstances) {
				if( li.def.type==IntGrid ) {
					// Show cached area counts
					App.ME.debugPre(li.toString());
					for(iv in li.def.intGridValues) {
						var n = 0;
						if( li.areaIntGridUseCount.exists(iv.value) )
							for(areaCount in li.areaIntGridUseCount.get(iv.value))
								n++;
						var nLayer = li.layerIntGridUseCount.get(iv.value);
						if( n>0 )
							App.ME.debugPre('  #${iv.value} => $n area (layer count=$nLayer)', n<=0 ? dn.Col.midGray() : dn.Col.white());
					}
				}
				if( li.def.isAutoLayer() ) {
					// Count relevant rules
					for(rg in li.def.autoRuleGroups) {
						var n = 0;
						for(r in rg.rules)
							if( r.isRelevantInLayer(li) )
								n++;

						if( n>0 )
							App.ME.debugPre("  Group "+rg.toString()+": "+n+" rule(s)", "#56b0ff");
					}
				}
			}
		}

		// Project images cache
		if( App.ME.hasDebugFlag(F_ProjectImgCache) ) {
			App.ME.clearDebug();
			@:privateAccess
			for(c in project.imageCache.keyValueIterator()) {
				var cache = project.imageCache.get(c.key);
				App.ME.debugPre('${c.key}: (${cache.pixels.width}x${cache.pixels.height})');
			}
		}
	}


	override function postUpdate() {
		super.postUpdate();
		ge.onEndOfFrame();
		trimLevelCache();
		if( project!=null && !isLocked() ) project.atlases.trim();
		cursor.update();
	}

	var wasLocked : Bool = null;
	override function update() {
		super.update();
		mapEvents.update(selectedTool==ET_Event && !worldMode && !isSpecialToolActive() && !ui.ValuePicker.exists());

		if( camera.isAnimated() )
			cursor.onMouseMove( getMouse() );


		// Zoom keyboard shortcuts
		if( App.ME.focused && !App.ME.hasInputFocus() ) {
			if( App.ME.isKeyDown(K.NUMPAD_ADD) || App.ME.isKeyDown(K.QWERTY_EQUALS) )
				deltaZoom(0.45*tmod, Coords.fromLevelCoords(camera.levelX,camera.levelY) );

			if( App.ME.isKeyDown(K.NUMPAD_SUB) || App.ME.isKeyDown(K.QWERTY_MINUS) )
				deltaZoom(-0.45*tmod, Coords.fromLevelCoords(camera.levelX,camera.levelY) );
		}

		// DOM locking
		if( isLocked()!=wasLocked ) {
			wasLocked = isLocked();
			if( isLocked() && !ui.Modal.hasAnyUnclosable() )
				App.ME.jPage.addClass("locked");
			else if( !isLocked() )
				App.ME.jPage.removeClass("locked");
		}

		// Render mouse coords block
		if( invalidatedMouseCoords && !cd.hasSetS("mouseCoordsLimit",0.06) ) {
			invalidatedMouseCoords = false;
			updateMouseCoordsBlock( getMouse() );
		}

		// Auto re-hide panel in zen mode
		if( settings.v.zenMode && cd.has("pendingZenModeReHide") && !cd.has("zenModeReHideLock") )
			setZenModeReveal(false);

		updateDebug();
	}
}
