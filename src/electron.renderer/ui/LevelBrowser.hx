package ui;

typedef LevelBrowserEntry = {
	var uid : Int;
	var name : String;
	var color : UInt;
}

typedef LevelBrowserGroup = {
	var uid : Int;
	var name : String;
	var levelUids : Array<Int>;
}

class LevelBrowser {
	static inline var ROW_HEIGHT = 26;
	static inline var BUFFER_ROWS = 5;
	static inline var DEFAULT_HEIGHT = 240;
	static inline var MIN_HEIGHT = 72;
	static inline var MAX_HEIGHT = 640;
	static inline var MAX_RECENT = 30;

	public var editor(get,never) : Editor; inline function get_editor() return Editor.ME;
	public var project(get,never) : data.Project; inline function get_project() return Editor.ME.project;

	var jRoot : J;
	var jTitle : J;
	var jCount : J;
	var jManageGroups : J;
	var jSearch : J;
	var jClear : J;
	var jWorldSelect : J;
	var jFilterSelect : J;
	var jListWrapper : J;
	var jSpacer : J;
	var jList : J;
	var jEmpty : J;
	var jResizer : J;
	var jActionCreate : J;
	var jActionDuplicate : J;
	var jActionDelete : J;

	var entries : Array<LevelBrowserEntry> = [];
	var filtered : Array<LevelBrowserEntry> = [];
	var query = "";
	var filterMode = "";
	var listedWorldIid : String;
	var expandedHeight = DEFAULT_HEIGHT;

	// Editor-local per-project state (never written to project data)
	var localStateProjectIid : String;
	var favoriteUids : Map<Int,Bool> = new Map();
	var recentUids : Array<Int> = [];
	var groups : Array<LevelBrowserGroup> = [];
	var nextGroupUid = 1;

	// Virtual list state
	var rowNodes : Array<J> = [];
	var activeRowNodes : Array<J> = [];
	var lastStart = -1;
	var lastEnd = -1;
	var renderVersion = 0;
	var lastRenderVersion = -1;

	var disposed = false;


	public function new() {
		jRoot = new J("#levelBrowser");
		jTitle = jRoot.prev(".levelBrowserCollapser");
		jCount = jTitle.find(".count");
		jManageGroups = jTitle.find(".manageGroups");
		jSearch = jRoot.find(".searchWrapper input.search");
		jClear = jRoot.find(".searchWrapper .clear");
		jWorldSelect = jRoot.find(".worldSelect");
		jFilterSelect = jRoot.find(".filterRow .filterSelect");
		jListWrapper = jRoot.find(".levelListWrapper");
		jSpacer = jListWrapper.find(".levelListSpacer");
		jList = jListWrapper.find("ul.levelList");
		jEmpty = jListWrapper.find(".empty");
		jResizer = jRoot.find(".resizer");
		jActionCreate = jRoot.find(".levelBrowserActions button.create");
		jActionDuplicate = jRoot.find(".levelBrowserActions button.duplicate");
		jActionDelete = jRoot.find(".levelBrowserActions button.delete");

		jRoot.css("height", expandedHeight+"px");
		bindEvents();

		editor.ge.addGlobalListener(onGlobalEvent);

		rebuildEntries();
		updateWorldSelect();
		updateFilterSelect();
		applyFilter(true);
		updateActionButtons();
	}

	public function hasFocus() : Bool {
		return jListWrapper!=null && jListWrapper.is(":focus");
	}

	function bindEvents() {
		jManageGroups.on("click.lb", function(ev:js.jquery.Event) {
			ev.preventDefault();
			ev.stopPropagation();
			openGroupsMenu();
		});

		jSearch
			.on("input.lb", function(_) onSearchChanged())
			.on("keydown.lb", function(ev:js.jquery.Event) {
				// Keep typing/arrow keys inside the search input: never trigger editor shortcuts.
				ev.stopPropagation();
				if( ev.keyCode==K.ESCAPE ) {
					ev.preventDefault();
					clearSearch(true);
					jSearch.focus();
				}
			});

		jClear.on("click.lb", function(ev:js.jquery.Event) {
			ev.preventDefault();
			clearSearch(true);
			jSearch.focus();
		});

		jEmpty
			.on("click.lb", "a.clearSearch", function(ev:js.jquery.Event) {
				ev.preventDefault();
				clearSearch(true);
				jSearch.focus();
			})
			.on("click.lb", "a.resetFilter", function(ev:js.jquery.Event) {
				ev.preventDefault();
				resetFilter();
			});

		jWorldSelect.on("change.lb", function(_) onWorldSelectChanged());
		jFilterSelect.on("change.lb", function(_) {
			filterMode = Std.string( jFilterSelect.val() );
			applyFilter(true);
		});

		jListWrapper
			.on("scroll.lb", function(_) updateRows())
			.on("keydown.lb", onListKeyDown);

		jResizer.on("mousedown.lb", onResizerMouseDown);

		jActionCreate.on("click.lb", function(ev:js.jquery.Event) {
			ev.preventDefault();
			createLevel();
		});
		jActionDuplicate.on("click.lb", function(ev:js.jquery.Event) {
			ev.preventDefault();
			duplicateLevel(editor.curLevel);
		});
		jActionDelete.on("click.lb", function(ev:js.jquery.Event) {
			ev.preventDefault();
			deleteLevel(editor.curLevel);
		});
	}

	function onResizerMouseDown(ev:js.jquery.Event) {
		ev.preventDefault();
		var startY = ev.pageY;
		var startH = jRoot.outerHeight();
		App.ME.jBody
			.on("mousemove.lbResize", function(mev:js.jquery.Event) {
				var h = Std.int( startH + mev.pageY - startY );
				var maxH = Std.int(js.Browser.window.innerHeight) - 180;
				h = M.imin( MAX_HEIGHT, M.imax(MIN_HEIGHT, h) );
				if( maxH>MIN_HEIGHT )
					h = M.imin(maxH, h);
				expandedHeight = h;
				jRoot.css("height", h+"px");
				forceRender();
			})
			.on("mouseup.lbResize", function(_) {
				App.ME.jBody.off(".lbResize");
				forceRender();
			});
	}

	function onSearchChanged() {
		applyFilter(true);
	}

	function resetFilter() {
		filterMode = "";
		if( jFilterSelect!=null )
			jFilterSelect.val("");
		applyFilter(true);
	}

	function onWorldSelectChanged() {
		if( project==null )
			return;
		var iid = Std.string( jWorldSelect.val() );
		var w = project.getWorldIid(iid);
		if( w==null || w==editor.curWorld )
			return;

		var target = w.levels.length>0 ? w.levels[0] : null;
		editor.selectWorld(w, false, target, true);
	}

	function onListKeyDown(ev:js.jquery.Event) {
		var key = ev.keyCode;

		if( key==K.F2 ) {
			ev.preventDefault();
			ev.stopPropagation();
			renameLevel(editor.curLevel);
			return;
		}

		if( key!=K.UP && key!=K.DOWN && key!=K.HOME && key!=K.END )
			return;

		ev.preventDefault();
		ev.stopPropagation();

		if( filtered.length==0 )
			return;

		var curIdx = -1;
		for(i in 0...filtered.length)
			if( filtered[i].uid==editor.curLevelId ) {
				curIdx = i;
				break;
			}

		var nextIdx = curIdx;
		switch key {
			case K.UP:
				nextIdx = curIdx<0 ? filtered.length-1 : M.imax(0, curIdx-1);
			case K.DOWN:
				nextIdx = curIdx<0 ? 0 : M.imin(filtered.length-1, curIdx+1);
			case K.HOME:
				nextIdx = 0;
			case K.END:
				nextIdx = filtered.length-1;
		}

		if( nextIdx<0 || nextIdx>=filtered.length )
			return;

		var targetUid = filtered[nextIdx].uid;
		scrollToUid(targetUid);
		if( editor.worldMode || targetUid!=editor.curLevelId ) {
			var l = project.getLevelAnywhere(targetUid);
			if( l!=null )
				editor.selectLevel(l, true);
		}
	}

	function makeEntry(l:data.Level) : LevelBrowserEntry {
		return {
			uid: l.uid,
			name: l.identifier,
			color: l.getBgColor(),
		}
	}

	function rebuildEntries() {
		entries = [];
		listedWorldIid = editor.curWorld==null ? null : editor.curWorld.iid;

		if( project!=null && editor.curWorld!=null )
			for(l in editor.curWorld.levels)
				entries.push( makeEntry(l) );
	}

	function getEntryByUid(uid:Int) : Null<LevelBrowserEntry> {
		for(e in entries)
			if( e.uid==uid )
				return e;
		return null;
	}

	function updateEntry(l:data.Level) {
		if( l==null || project==null || editor.curWorld==null || l._world!=editor.curWorld )
			return;

		var idx = -1;
		for(i in 0...entries.length)
			if( entries[i].uid==l.uid ) {
				idx = i;
				break;
			}

		if( idx<0 ) {
			rebuildEntries();
		}
		else {
			var old = entries[idx];
			var neu = makeEntry(l);
			if( old.name==neu.name && old.color==neu.color )
				return;
			entries[idx] = neu;
		}

		// Name changes can change whether the level matches the current search.
		applyFilter(false);
	}

	function isFavorite(uid:Int) : Bool {
		return favoriteUids.exists(uid);
	}

	function toggleFavorite(uid:Int) {
		if( favoriteUids.exists(uid) )
			favoriteUids.remove(uid);
		else
			favoriteUids.set(uid, true);

		if( filterMode=="favorites" )
			applyFilter(false);
		else
			forceRender();
	}

	function recordRecent(uid:Int) {
		recentUids.remove(uid);
		recentUids.unshift(uid);
		while( recentUids.length>MAX_RECENT )
			recentUids.pop();
	}

	function getFilteredBase() : Array<LevelBrowserEntry> {
		if( filterMode=="" )
			return entries.copy();

		if( filterMode=="favorites" ) {
			var out = [];
			for(e in entries)
				if( isFavorite(e.uid) )
					out.push(e);
			return out;
		}

		if( filterMode=="recent" ) {
			var out = [];
			for(uid in recentUids) {
				var e = getEntryByUid(uid);
				if( e!=null )
					out.push(e);
			}
			return out;
		}

		if( filterMode.indexOf("group:")==0 ) {
			var g = getGroupByUid( Std.parseInt(filterMode.substr(6)) );
			var out = [];
			if( g!=null )
				for(e in entries)
					if( g.levelUids.contains(e.uid) )
						out.push(e);
			return out;
		}

		return entries.copy();
	}

	function applyFilter(resetScroll:Bool) {
		query = StringTools.trim( Std.string(jSearch.val()) ).toLowerCase();

		var base = getFilteredBase();
		var uidQuery = query.indexOf("#")==0 ? query.substr(1) : query;
		if( query.length==0 )
			filtered = base;
		else {
			filtered = [];
			for(e in base) {
				if( e.name.toLowerCase().indexOf(query)>=0 || Std.string(e.uid).indexOf(uidQuery)>=0 )
					filtered.push(e);
			}
		}

		jCount.text( Std.string(entries.length) );
		if( query.length>0 )
			jClear.show();
		else
			jClear.hide();

		jSpacer.css( "height", (filtered.length*ROW_HEIGHT)+"px" );

		if( filtered.length==0 ) {
			if( query.length>0 )
				jEmpty.html("未找到匹配的关卡 <a href=\"#\" class=\"clearSearch\">清空搜索</a>");
			else if( filterMode!="" )
				jEmpty.html("该视图暂无可用关卡 <a href=\"#\" class=\"resetFilter\">显示全部关卡</a>");
			else
				jEmpty.html("No levels");
			jEmpty.show();
		}
		else
			jEmpty.hide();

		if( resetScroll )
			jListWrapper.scrollTop(0);

		forceRender();
	}

	function clearSearch(resetScroll:Bool) {
		jSearch.val("");
		applyFilter(resetScroll);
	}

	function ensureInFilter(uid:Int) : Bool {
		for(e in filtered)
			if( e.uid==uid )
				return true;
		return false;
	}

	function onLevelSelected(l:data.Level) {
		if( l==null )
			return;

		// A jump from the command palette, entity refs etc. can lead to another world.
		if( editor.curWorld==null || listedWorldIid!=editor.curWorld.iid ) {
			rebuildEntries();
			updateWorldSelect();
			updateFilterSelect();
		}

		recordRecent(l.uid);
		if( filterMode=="recent" )
			applyFilter(false);

		// If the current filter hides the target, clear it first.
		if( query.length>0 && !ensureInFilter(l.uid) ) {
			clearSearch(false);
			jListWrapper.scrollTop(0);
		}
		if( !ensureInFilter(l.uid) ) {
			filterMode = "";
			if( jFilterSelect!=null )
				jFilterSelect.val("");
			applyFilter(false);
		}

		updateEntry(l);
		scrollToUid(l.uid);
	}

	function updateWorldSelect() {
		if( jWorldSelect==null )
			return;

		if( project==null || project.worlds.length<=1 ) {
			jWorldSelect.hide();
			jWorldSelect.empty();
			return;
		}

		jWorldSelect.show();
		jWorldSelect.empty();
		for(w in project.worlds) {
			var jOpt = new J("<option/>");
			jOpt.attr("value", w.iid);
			jOpt.text(w.identifier);
			jOpt.appendTo(jWorldSelect);
		}
		if( editor.curWorld!=null )
			jWorldSelect.val( editor.curWorld.iid );
	}

	function updateFilterSelect() {
		if( jFilterSelect==null )
			return;

		jFilterSelect.empty();
		var jAll = new J("<option/>");
		jAll.attr("value", "");
		jAll.text("全部关卡");
		jAll.appendTo(jFilterSelect);

		var jFav = new J("<option/>");
		jFav.attr("value", "favorites");
		jFav.text("收藏");
		jFav.appendTo(jFilterSelect);

		var jRec = new J("<option/>");
		jRec.attr("value", "recent");
		jRec.text("最近访问");
		jRec.appendTo(jFilterSelect);

		if( groups.length>0 ) {
			var jOg = new J('<optgroup label="分组"></optgroup>');
			jOg.appendTo(jFilterSelect);
			for(g in groups) {
				var jOpt = new J("<option/>");
				jOpt.attr("value", "group:"+g.uid);
				jOpt.text(g.name);
				jOpt.appendTo(jOg);
			}
		}

		if( filterMode.indexOf("group:")==0 && getGroupByUid( Std.parseInt(filterMode.substr(6)) )==null )
			filterMode = "";

		jFilterSelect.val(filterMode);
	}

	function updateActionButtons() {
		var canEdit = project!=null && !project.isBackup();
		var canDelete = canEdit && editor.curWorld!=null && editor.curWorld.levels.length>1;
		if( jActionCreate!=null ) {
			jActionCreate.prop("disabled", !canEdit);
			jActionDuplicate.prop("disabled", !canEdit || editor.curLevel==null);
			jActionDelete.prop("disabled", !canDelete);
		}
	}

	function forceRender() {
		renderVersion++;
		lastStart = -1;
		lastEnd = -1;
		updateRows();
	}

	function updateRow(jRow:J, e:LevelBrowserEntry, rowIdx:Int) {
		jRow.attr("uid", Std.string(e.uid));
		jRow.attr("data-index", Std.string(rowIdx));
		jRow.css("top", Std.int(rowIdx*ROW_HEIGHT)+"px");
		jRow.find(".name").text(e.name);
		jRow.find(".color").css("background-color", C.intToHex(e.color));
		if( e.uid==editor.curLevelId )
			jRow.addClass("active");
		else
			jRow.removeClass("active");
		if( isFavorite(e.uid) )
			jRow.addClass("favorite");
		else
			jRow.removeClass("favorite");
	}

	function getRowUid(jRow:J) : Null<Int> {
		var raw = Std.string( jRow.attr("uid") );
		return Std.parseInt(raw);
	}

	function createRowNode() : J {
		var jRow = new J('<li class="levelRow"><span class="marker"></span><span class="color"></span><span class="name"></span><span class="fav">★</span><span class="indicator"></span></li>');
		jRow.on("click.lb", function(_) {
			var uid = getRowUid(jRow);
			if( uid==null || project==null )
				return;
			var l = project.getLevelAnywhere(uid);
			if( l==null )
				return;
			jListWrapper.focus();
			if( !editor.worldLayoutMode && l.uid==editor.curLevelId && l._world==editor.curWorld )
				return;
			editor.selectLevel(l, true);
		});
		jRow.on("dblclick.lb", function(ev:js.jquery.Event) {
			ev.preventDefault();
			var uid = getRowUid(jRow);
			if( uid!=null )
				openLevelProperties(uid);
		});
		jRow.on("contextmenu.lb", function(ev:js.jquery.Event) {
			ev.preventDefault();
			ev.stopPropagation();
			var uid = getRowUid(jRow);
			if( uid!=null )
				openLevelContextMenu(uid, ev);
		});
		return jRow;
	}

	function updateRows() {
		if( disposed )
			return;

		var total = filtered.length;
		var scrollTop = jListWrapper.scrollTop();
		var viewH = jListWrapper.innerHeight();
		if( viewH<=0 )
			viewH = ROW_HEIGHT*15;

		var start = Std.int( Math.floor(scrollTop/ROW_HEIGHT) ) - BUFFER_ROWS;
		var end = Std.int( Math.ceil((scrollTop+viewH)/ROW_HEIGHT) ) + BUFFER_ROWS;
		start = M.imax( 0, M.imin(start, total) );
		end = M.imax( start, M.imin(end, total) );

		if( start==lastStart && end==lastEnd && renderVersion==lastRenderVersion )
			return;

		lastStart = start;
		lastEnd = end;
		lastRenderVersion = renderVersion;

		var count = end-start;

		// Recycle rows that are no longer needed
		while( activeRowNodes.length>count ) {
			var jRow = activeRowNodes.pop();
			jRow.detach();
			rowNodes.push(jRow);
		}

		// Create/reuse required rows
		while( activeRowNodes.length<count ) {
			var jRow : J = null;
			if( rowNodes.length>0 )
				jRow = rowNodes.pop();
			else
				jRow = createRowNode();
			jRow.appendTo(jList);
			activeRowNodes.push(jRow);
		}

		// Update visible rows
		for(i in 0...count) {
			var rowIdx = start+i;
			updateRow( activeRowNodes[i], filtered[rowIdx], rowIdx );
		}
	}

	function scrollToUid(uid:Int) {
		if( uid==null )
			return;

		var idx = -1;
		for(i in 0...filtered.length)
			if( filtered[i].uid==uid ) {
				idx = i;
				break;
			}
		if( idx<0 )
			return;

		var viewH = jListWrapper.innerHeight();
		if( viewH<=0 )
			return;

		var rowTop = idx*ROW_HEIGHT;
		var curTop = jListWrapper.scrollTop();
		if( rowTop<curTop || rowTop+ROW_HEIGHT>curTop+viewH )
			jListWrapper.scrollTop( M.imax(0, Std.int(rowTop - viewH*0.5 + ROW_HEIGHT*0.5)) );

		forceRender();
	}

	/** Groups ******************************************************/

	function getGroupByUid(uid:Null<Int>) : Null<LevelBrowserGroup> {
		if( uid==null )
			return null;
		for(g in groups)
			if( g.uid==uid )
				return g;
		return null;
	}

	function toggleLevelInGroup(g:LevelBrowserGroup, levelUid:Int) {
		if( g.levelUids.contains(levelUid) )
			g.levelUids.remove(levelUid);
		else
			g.levelUids.push(levelUid);

		if( filterMode=="group:"+g.uid )
			applyFilter(false);
		else
			forceRender();
	}

	function removeLevelFromAllGroups(levelUid:Int) {
		for(g in groups)
			g.levelUids.remove(levelUid);
		forceRender();
	}

	function promptGroupName(title:String, curName:String, ?excludeGroup:LevelBrowserGroup, onDone:String->Void) {
		new ui.modal.dialog.InputDialog<String>(
			L.untranslated(title),
			curName,
			"",
			function(str:String):Null<String> {
				var n = StringTools.trim(str);
				if( n.length==0 )
					return "名称不能为空。";
				for(g in groups)
					if( g!=excludeGroup && g.name.toLowerCase()==n.toLowerCase() )
						return "该分组名称已存在。";
				return null;
			},
			function(str:String) return StringTools.trim(str),
			function(name:String) {
				var n = StringTools.trim(name);
				if( n.length>0 )
					onDone(n);
			}
		);
	}

	function createGroup(?addLevelUid:Int) {
		if( project==null )
			return;
		promptGroupName("输入新分组名称：", "", null, function(name:String) {
			var g : LevelBrowserGroup = {
				uid: nextGroupUid++,
				name: name,
				levelUids: [],
			};
			if( addLevelUid!=null )
				g.levelUids.push(addLevelUid);
			groups.push(g);
			updateFilterSelect();
			forceRender();
		});
	}

	function renameGroup(g:LevelBrowserGroup) {
		if( g==null )
			return;
		promptGroupName("重命名分组：", g.name, g, function(name:String) {
			g.name = name;
			updateFilterSelect();
			forceRender();
		});
	}

	function deleteGroup(g:LevelBrowserGroup) {
		if( g==null || project==null )
			return;
		new ui.modal.dialog.Confirm(null, L.untranslated('删除分组「'+g.name+'」？（不会删除关卡）'), false, function() {
			groups.remove(g);
			if( filterMode=="group:"+g.uid )
				filterMode = "";
			updateFilterSelect();
			applyFilter(false);
		});
	}

	function openGroupsMenu() {
		if( project==null )
			return;

		var ctx = new ui.modal.ContextMenu(null, jManageGroups, null);
		ctx.addAction({
			label: L.untranslated("＋ 新建分组..."),
			iconId: "add",
			cb: function() createGroup(),
		});

		if( groups.length>0 ) {
			ctx.addTitle(L.untranslated("管理分组"));
			for(g in groups) {
				var group = g;
				ctx.addAction({
					label: L.untranslated("重命名「"+group.name+"」..."),
					iconId: "rename",
					cb: function() renameGroup(group),
				});
				ctx.addAction({
					label: L.untranslated("删除「"+group.name+"」..."),
					iconId: "delete",
					cb: function() deleteGroup(group),
				});
			}
		}

		ctx.addAction({
			label: L.untranslated("清空最近访问"),
			iconId: "history",
			cb: function() {
				recentUids = [];
				if( filterMode=="recent" )
					applyFilter(false);
			},
			separatorBefore: true,
		});
	}

	function buildGroupSubmenu(l:data.Level) : Array<ui.modal.ContextMenu.ContextAction> {
		var actions : Array<ui.modal.ContextMenu.ContextAction> = [];
		for(g in groups) {
			var group = g;
			actions.push({
				label: L.untranslated(group.name),
				selectionTick: group.levelUids.contains(l.uid),
				cb: function() toggleLevelInGroup(group, l.uid),
			});
		}
		if( groups.length>0 )
			actions.push({
				label: L.untranslated("从所有分组移除"),
				enable: function() return true,
				cb: function() removeLevelFromAllGroups(l.uid),
				separatorBefore: true,
			});
		actions.push({
			label: L.untranslated("＋ 新建分组..."),
			iconId: "add",
			cb: function() createGroup(l.uid),
		});
		return actions;
	}

	/** Level actions ******************************************************/

	public function createLevel() {
		if( project==null )
			return;
		if( project.isBackup() ) {
			N.error("Backup files should not be edited directly");
			return;
		}
		new ui.vp.LevelSpotPicker();
	}

	public function duplicateLevel(l:data.Level) {
		if( project==null || l==null )
			return;
		if( project.isBackup() ) {
			N.error("Backup files should not be edited directly");
			return;
		}

		new ui.modal.dialog.Confirm(null, Lang.t._("Create a copy of the current level?"), false, function() {
			if( project.getLevelAnywhere(l.uid)!=l )
				return;

			var w = l._world;
			if( w==null || !editor.tryLoadLevel(l) )
				return;

			var copy = w.duplicateLevel(l);
			switch w.worldLayout {
				case Free, GridVania:
					copy.worldX += project.defaultGridSize*4;
					copy.worldY += project.defaultGridSize*4;

				case LinearHorizontal:
				case LinearVertical:
			}
			editor.invalidateLevelCache(copy);
			editor.ge.emit( LevelAdded(copy) );
			editor.selectLevel(copy, true);
		});
	}

	public function deleteLevel(l:data.Level) {
		if( project==null || l==null )
			return;
		if( project.isBackup() ) {
			N.error("Backup files should not be edited directly");
			return;
		}
		if( editor.curWorld.levels.length<=1 ) {
			N.error(L.t._("You can't delete the last level."));
			return;
		}

		new ui.modal.dialog.Confirm(null, Lang.t._("Are you sure you want to delete this level?"), true, function() {
			if( project.getLevelAnywhere(l.uid)!=l )
				return;
			if( editor.curWorld.levels.length<=1 ) {
				N.error(L.t._("You can't delete the last level."));
				return;
			}

			var closest = editor.curWorld.getClosestLevelFrom(l);
			if( !editor.tryLoadLevel(l) || editor.curLevel==l && closest!=null && !editor.tryLoadLevel(closest) )
				return;
			new LastChance( L.t._('Level ::id:: removed', {id:l.identifier}), project );
			var deleted = l;
			var wasCurrent = editor.curLevel==deleted;
			if( wasCurrent && closest!=null )
				editor.selectLevel(closest, !editor.worldLayoutMode);

			for(nl in deleted.getNeighbours())
				editor.invalidateLevelCache(nl);
			editor.curWorld.removeLevel(deleted);
			editor.ge.emit( LevelRemoved(deleted) );
		});
	}

	public function renameLevel(l:data.Level) {
		if( project==null || l==null )
			return;
		if( project.isBackup() ) {
			N.error("Backup files should not be edited directly");
			return;
		}

		new ui.modal.dialog.InputDialog<String>(
			L.untranslated("输入关卡名称："),
			l.identifier,
			"",
			function(str:String):Null<String> {
				var n = StringTools.trim(str);
				if( n.length==0 )
					return "名称不能为空。";
				return null;
			},
			function(str:String) return StringTools.trim(str),
			function(rawName:String) {
				if( project.getLevelAnywhere(l.uid)!=l )
					return;
				var fixed = project.fixUniqueIdStr( rawName, function(id) return project.isLevelIdentifierUnique(id, l) );
				if( fixed==l.identifier && !l.useAutoIdentifier )
					return;
				l.useAutoIdentifier = false;
				l.identifier = fixed;
				editor.invalidateLevelCache(l);
				editor.ge.emit( LevelSettingsChanged(l) );
			}
		);
	}

	public function openLevelProperties(uid:Int) {
		if( project==null )
			return;
		var l = project.getLevelAnywhere(uid);
		if( l==null )
			return;

		if( editor.worldMode || editor.curLevel!=l )
			editor.selectLevel(l, true);
		if( editor.curLevel!=l ) return;

		if( ui.Modal.isOpen(ui.modal.panel.LevelInstancePanel) )
			ui.Modal.closeAll();
		new ui.modal.panel.LevelInstancePanel();
	}

	function openLevelContextMenu(uid:Int, ev:js.jquery.Event) {
		if( project==null )
			return;
		var l = project.getLevelAnywhere(uid);
		if( l==null )
			return;

		var ctx = new ui.modal.ContextMenu(null, null, ev);
		ctx.addAction({
			label: L.untranslated("新建关卡..."),
			iconId: "add",
			enable: function() return !project.isBackup(),
			cb: function() createLevel(),
		});
		ctx.addAction({
			label: L.untranslated("编辑属性"),
			iconId: "edit",
			cb: function() openLevelProperties(uid),
		});
		ctx.addAction({
			label: L.untranslated("重命名（F2）"),
			iconId: "rename",
			enable: function() return !project.isBackup(),
			cb: function() renameLevel(l),
		});
		ctx.addAction({
			label: L.untranslated("复制"),
			iconId: "copy",
			enable: function() return !project.isBackup(),
			cb: function() duplicateLevel(l),
		});
		ctx.addAction({
			label: L.untranslated("删除"),
			iconId: "delete",
			enable: function() return !project.isBackup() && editor.curWorld.levels.length>1,
			cb: function() deleteLevel(l),
		});
		ctx.addAction({
			label: L.untranslated(isFavorite(uid) ? "取消收藏" : "添加到收藏"),
			iconId: "love",
			cb: function() toggleFavorite(uid),
		});
		ctx.addAction({
			label: L.untranslated("分组"),
			iconId: "folder",
			subMenu: function() return buildGroupSubmenu(l),
		});
		if( project.archive!=null ) {
			var status = l==editor.curLevel ? "当前关卡" : !l.isArchiveClean() ? "尚未保存"
				: !l.isLoaded() ? "未加载" : "已缓存";
			ctx.addAction({
				label: L.untranslated("卸载关卡缓存"),
				subText: L.untranslated(status),
				separatorBefore: true,
				enable: ()->!ui.ValuePicker.exists() && !ui.ProjectSaver.hasAny() &&
					project.canUnloadLevel(l,editor.curLevel,tool.lt.EntityTool.chainLevel()),
				cb: ()->{
					if( project.unloadLevel(l,editor.curLevel,tool.lt.EntityTool.chainLevel()) )
						N.quick("已卸载关卡缓存 " + l.identifier);
				},
			});
		}
	}


	public function onGlobalEvent(e:GlobalEvent) {
		if( disposed )
			return;

		switch e {
			case ProjectSelected:
				if( project!=null && localStateProjectIid!=project.iid ) {
					localStateProjectIid = project.iid;
					favoriteUids = new Map();
					recentUids = [];
					groups = [];
					nextGroupUid = 1;
					filterMode = "";
				}
				rebuildEntries();
				updateWorldSelect();
				updateFilterSelect();
				applyFilter(true);
				scrollToUid(editor.curLevelId);
				updateActionButtons();

			case WorldSelected(_):
				rebuildEntries();
				updateWorldSelect();
				updateFilterSelect();
				jListWrapper.scrollTop(0);
				applyFilter(false);
				scrollToUid(editor.curLevelId);
				updateActionButtons();

			case LevelSelected(l):
				onLevelSelected(l);
				updateActionButtons();

			case LevelAdded(l):
				if( l!=null && l._world==editor.curWorld ) {
					rebuildEntries();
					applyFilter(false);
					if( l.uid==editor.curLevelId )
						scrollToUid(l.uid);
				}
				updateActionButtons();

			case LevelRemoved(_):
				rebuildEntries();
				applyFilter(false);
				scrollToUid(editor.curLevelId);
				updateActionButtons();

			case LevelSettingsChanged(l), LevelResized(l), LevelRestoredFromHistory(l):
				updateEntry(l);

			case WorldLevelMoved(l, isFinal, _):
				if( isFinal ) {
					rebuildEntries();
					applyFilter(false);
					scrollToUid(editor.curLevelId);
				}

			case WorldCreated(_), WorldRemoved(_), WorldSettingsChanged, ProjectSettingsChanged:
				updateWorldSelect();
				updateFilterSelect();

			case WorldMode(active):
				// Keep the current level highlighted and visible when returning from world view.
				if( !active )
					scrollToUid(editor.curLevelId);
				else
					forceRender();

			case ViewportChanged(_):
				// Ignored on purpose: panning/zooming must never rebuild the list.
				return;

			case _:
		}
	}


	public function dispose() {
		if( disposed )
			return;
		disposed = true;

		if( editor!=null && editor.ge!=null )
			editor.ge.removeListener(onGlobalEvent);

		App.ME.jBody.off(".lbResize");

		if( jTitle!=null )
			jTitle.off(".lb");
		if( jRoot!=null ) {
			jRoot.off(".lb");
			jRoot.find("*").off(".lb");
		}

		for(jRow in rowNodes)
			jRow.remove();
		for(jRow in activeRowNodes)
			jRow.remove();
		rowNodes = [];
		activeRowNodes = [];
		entries = [];
		filtered = [];
		groups = [];
		favoriteUids = new Map();
		recentUids = [];
		jRoot = null;
		jTitle = null;
		jCount = null;
		jManageGroups = null;
		jSearch = null;
		jClear = null;
		jWorldSelect = null;
		jFilterSelect = null;
		jListWrapper = null;
		jSpacer = null;
		jList = null;
		jEmpty = null;
		jResizer = null;
		jActionCreate = null;
		jActionDuplicate = null;
		jActionDelete = null;
	}
}
