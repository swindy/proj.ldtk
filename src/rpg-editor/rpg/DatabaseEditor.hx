package rpg;

import rpg.EventUi.node;
import rpg.EventUi.button;
import js.jquery.JQuery as J;
import ui.modal.ContextMenu;
import sortablejs.Sortable;

typedef DatabaseHost = {
	final projectPath:Void->Null<String>;
	final saveProject:(Bool->Void)->Void;
	final atlas:String->Null<String>;
	final showProjectTab:String->Void;
	final close:Void->Void;
}

/** Project definitions use the native editor. Game data stays in a separate draft. */
class DatabaseEditor {
	final host:DatabaseHost;
	final root:Dynamic;
	final nav:Dynamic;
	final records:Dynamic;
	final detail:Dynamic;
	final status:Dynamic;
	final hint:Dynamic;
	final selected:Map<String,Int> = [];
	var db:Null<DatabaseModel>;
	var split:Dynamic;
	var runtimeTables:Dynamic;
	var table:String;
	var view:Null<String>;
	var tableSearch:Dynamic;
	public var category(default,null):String;
	var rows:Array<Dynamic> = [];
	var index = 0;
	var list:Dynamic;
	var quick:ui.QuickSearch;
	var filter = "";
	var actions:Dynamic;
	var editable = false;
	// A cut is a pending move. No record or dependent data is removed on cut.
	var clipboard:Null<{table:String,row:Dynamic,cut:Bool}>;
	var busy = false;

	public function new(content:Dynamic,initial:String,host:DatabaseHost) {
		this.host = host;
		root = content;
		root.id = "rpgDatabase";
		root.classList.add("db-view");
		EventUi.styles(root.ownerDocument,"database");
		nav = node(root,"nav","db-nav");
		nav.setAttribute("aria-label","数据库分类");
		var path = host.projectPath();
		if( Events.isSplit(path) ) {
			split = EventUi.asset("split-database.cjs").create(path);
			runtimeTables = EventUi.asset("split-tables.cjs").runtimeTables;
			root.classList.add("db-split");
			tableSearch = node(node(nav,"div","db-filter"),"input");
			tableSearch.type = "search";
			tableSearch.placeholder = "筛选分类";
			tableSearch.oninput = _->filterTabs();
			var tabs:Array<{id:String,group:String,label:String,table:String,?view:Bool}> = split.tabs;
			var group = "";
			var section:Dynamic = null;
			for( c in tabs ) {
				if( group!=c.group ) {
					group = c.group;
					section = node(nav,"section");
					node(section,"h3",null,group);
				}
				addTab(section,c.id,c.label,c.table,c.view==true);
			}
			if( !isProjectTab(initial) && !Lambda.exists(tabs,c->c.id==initial) )
				initial = tabs.length>0 ? tabs[0].id : "entities";
			var native = node(nav,"section","db-project-tabs");
			for( id in ["entities","tilesets"] ) addTab(native,id,DatabaseModel.label(id));
		}
		else for( c in DatabaseModel.categories ) addTab(nav,c.id,c.label);
		records = node(root,"aside","db-records");
		detail = node(root,"main","db-detail");
		var footer = node(root,"footer","db-footer");
		status = node(footer,"span","db-status");
		status.setAttribute("role","status");
		hint = node(footer,"span","db-hint");
		action(footer,"ok","确定",()->apply(true),"confirm");
		action(footer,"cancel","取消",host.close).title="放弃未应用的数据库修改，保留实体和图块集的即时修改";
		action(footer,"apply","应用",()->apply(false),"blue");
		for( el in [nav,records,detail,footer] ) {
			el.addEventListener("keydown",(e:Dynamic)->{
				if( e.key=="Escape" ) return;
				e.stopPropagation();
				if( (e.ctrlKey || e.metaKey) && e.key.toLowerCase()=="s" ) {
					e.preventDefault();
					try apply(false) catch(err:Dynamic) message(Std.string(err),true);
				}
			});
		}
		show(initial);
	}

	function addTab(parent:Dynamic,id:String,label:String,?path:String,derived=false) {
		var tab = button(parent,label,()->show(id),"db-tab");
		tab.dataset.dbTab = id;
		if( derived ) {
			tab.dataset.dbView = path;
			tab.title = label+" · game/"+path+".json";
		}
		else {
			if( path!=null ) tab.dataset.dbTable = path;
			tab.title = path==null ? label : label+" · game/"+path+".json";
		}
		if( path!=null ) {
			tab.dataset.runtime = runtimeTables.has(path) ? "direct" : "reference";
			tab.title += runtimeTables.has(path) ? " · 试玩读取" : " · 辅助配置，试玩不直接读取";
		}
		var icon = switch id {
			case "actors","enemies","entities": "entity";
			case "classes","types": "enum";
			case "skills": "wizard";
			case "items","shops": "folder";
			case "weapons","armors","accessories": "pick";
			case "troops","battles","rift-troops": "layer";
			case "states","flags": "toggleOn";
			case "animations","images","attack-clips","defeat-profiles": "gridView";
			case "tilesets": "tile";
			case "terms","dialogues": "doc";
			case "settings","new-game","system","display": "settings";
			default: "list";
		};
		EventUi.icon(tab,icon);
	}

	function filterTabs() {
		var q = StringTools.trim(tableSearch.value).toLowerCase();
		var sections:js.html.NodeList = nav.querySelectorAll("section:not(.db-project-tabs)");
		for( section in sections ) {
			var el:Dynamic = section;
			var any = false;
			var tabs:js.html.NodeList = el.querySelectorAll("button");
			for( t in tabs ) {
				var tab:Dynamic = t;
				tab.hidden = (el.firstChild.textContent+" "+tab.title).toLowerCase().indexOf(q)<0;
				if( !tab.hidden ) any = true;
			}
			el.hidden = !any;
		}
	}

	function action(parent:Dynamic,id:String,label:String,run:Void->Void,cls="gray"):Dynamic {
		var b = button(parent,label,()->{
			if( !busy ) try run() catch(e:Dynamic) message(Std.string(e),true);
		},cls);
		b.dataset.dbAction = id;
		return b;
	}

	function message(text:String,error=false) {
		status.textContent = text;
		status.title = text;
		status.classList.toggle("db-error",error);
	}

	function dirty():Bool return split!=null ? split.changed() : db!=null && db.changed();
	function selectionKey():String return view ?? table;
	function rowName(r:Dynamic):String return split!=null ? split.name(table,r,view) : r.name==null || r.name=="" ? r.id : r.name;
	function rowId(r:Dynamic):String {
		var key:String = view=="defeat-profiles" ? "group" : split!=null ? split.key(table) : "id";
		return Std.string(Reflect.field(r,key)??"");
	}

	function changed() {
		message(dirty() ? "有未应用的修改" : "");
		if( list!=null ) {
			var active = list.querySelector(".is-selected");
			if( active!=null && rows[index]!=null ) {
				updateLabel(active,index);
			}
		}
	}

	function saveProject(next:Void->Void) {
		busy = true;
		message("正在保存工程…");
		host.saveProject(ok->{
			busy = false;
			if( !ok ) { message("工程未保存，草稿已保留",true); return; }
			if( !root.isConnected ) return;
			try next() catch(e:Dynamic) message(Std.string(e),true);
		});
	}

	function apply(close:Bool) {
		if( busy ) return;
		var write = dirty();
		if( write ) {
			if( split!=null ) split.validate(); else db.validate();
		}
		saveProject(()->{
			if( write ) {
				if( (split!=null ? split.path : db.path)!=host.projectPath() ) throw new js.lib.Error("工程路径已改变，请重新打开数据库");
				if( split!=null ) split.save(); else db.save();
			}
			message("已应用");
			if( close ) host.close();
			else if( db==null && split==null && !isProjectTab(category) ) show(category);
		});
	}

	static inline function isProjectTab(id:String) return id=="entities" || id=="tilesets";

	public function disposeList() {
		if( list!=null ) Sortable.get(list)?.destroy();
		list = null;
		quick = null;
		filter = "";
	}

	public function show(id:String) {
		if( busy ) return;
		category = id;
		var tab = nav.querySelector('[data-db-tab="'+id+'"]');
		view = split!=null && tab.dataset.dbView!=null ? id : null;
		table = view!=null ? tab.dataset.dbView : split!=null ? tab.dataset.dbTable : DatabaseModel.table(id);
		if( split!=null && tab.hidden ) {
			tableSearch.value = "";
			filterTabs();
		}
		var old = nav.querySelector(".is-selected");
		if( old!=null ) { old.classList.remove("is-selected"); old.removeAttribute("aria-current"); }
		tab.setAttribute("aria-current","true");
		tab.classList.add("is-selected");
		if( split==null || !isProjectTab(id) ) tab.scrollIntoView({block:"nearest"});
		root.dataset.category = id;
		detail.hidden = isProjectTab(id);
		detail.replaceChildren();
		records.hidden = true;
		disposeList();
		records.replaceChildren();
		rows = [];
		hint.textContent = split!=null && !isProjectTab(id)
			? (runtimeTables.has(table) ? "试玩读取" : "辅助配置，试玩不直接读取")+"  ·  game/"+table+".json  ·  Ctrl+S 应用全部修改" : switch id {
			case "entities","tilesets": "实体和图块集直接修改工程，取消只放弃数据库草稿";
			case "actors": "试玩读取名称、基础能力和技能。图像、职业和装备保存在数据库中";
			case "enemies","troops": "敌人和敌群共用记录，分别编辑能力和编队奖励";
			case "events": "公共事件在事件库中单独保存";
			case "items","skills","shops": "应用到工程中的 game/database.json";
			case "system": "试玩读取队伍、金币和战斗随机种子";
			default: "仅保存编辑器数据，当前试玩暂未使用";
		};
		hint.title = hint.textContent;
		changed();
		host.showProjectTab(id);
		if( isProjectTab(id) ) return;
		try {
			var path = host.projectPath();
			if( path==null ) {
				var info = note("请先保存 LDtk 工程，再编辑游戏数据库。");
				action(info,"save-project","保存工程",()->saveProject(()->show(category)),"blue");
				return;
			}
			if( view!=null ) rows = split.viewRows(view);
			else if( split!=null ) rows = split.rows(table);
			else {
				if( db==null ) db = new DatabaseModel(path);
				if( id=="events" ) rows = Events.current(path).events;
				else if( id=="system" || id=="display" ) { render(); return; }
				else rows = db.rows(id);
			}
			records.hidden = false;
			var title = node(records,"div","db-title",tab.textContent);
			node(title,"span","db-count",Std.string(rows.length));
			editable = split!=null ? view==null && split.canAdd(table) : category!="events";
			if( editable ) {
				var create = action(node(records,"div","buttons"),"add","",()->add(false),"create");
				create.title = "新建记录";
				create.setAttribute("aria-label",create.title);
				EventUi.icon(create,"add");
			}
			var searchBox = node(records,"div","search");
			list = node(records,"ul","db-list niceList compact");
			list.setAttribute("aria-label",tab.textContent);
			quick = new ui.QuickSearch(new J(list),new J(searchBox));
			quick.filterRecords = query->{
				filter = StringTools.trim(query).toLowerCase();
				renderList();
				if( filter=="" ) revealSelection();
			};
			var search:js.html.InputElement = cast searchBox.querySelector("input");
			search.classList.add("db-search");
			search.placeholder = split!=null ? "名称、ID 或内容" : "名称或 ID";
			search.setAttribute("aria-label","搜索"+search.placeholder);
			actions = node(records,"div","db-actions");
			select(selected.get(selectionKey())??0);
			if( editable ) misc.JsTools.makeSortable(new J(list), ev->{
				if( !busy && filter=="" ) moveRow(ev.oldIndex,ev.newIndex);
				else renderList();
			},{onlyDraggables:true});
		} catch(e:Dynamic) {
			note("无法读取"+tab.textContent+" · "+Std.string(e));
			message("请检查工程数据",true);
		}
	}

	function note(text:String):Dynamic {
		var box = node(detail,"div","db-notice");
		node(box,"p",null,text);
		return box;
	}

	function updateLabel(item:Dynamic,i:Int) {
		var name = rowName(rows[i]);
		item.querySelector(".name").textContent = name;
		item.title = StringTools.lpad(Std.string(i+1),"0",4)+" · "+name+" · "+rowId(rows[i]);
	}

	function renderList() {
		list.replaceChildren();
		actions.replaceChildren();
		var reorder = editable && filter=="";
		list.classList.toggle("sortable",reorder);
		for( i in 0...rows.length ) {
			var r = rows[i];
			if( filter!="" && (StringTools.lpad(Std.string(i+1),"0",4)+" "+rowName(r)+" "+rowId(r)).toLowerCase().indexOf(filter)<0
				&& (split==null || haxe.Json.stringify(r).toLowerCase().indexOf(filter)<0) ) continue;
			var item = node(list,"li","db-row");
			item.dataset.dbRow = i;
			item.classList.toggle("draggable",reorder);
			item.classList.toggle("db-cut",clipboard?.cut==true && clipboard.row==r);
			item.tabIndex = 0;
			item.onclick = _->select(i);
			item.onkeydown = (e:Dynamic)->{
				if( e.target!=item ) return;
				if( e.key=="Enter" || e.key==" " ) {
					e.preventDefault();
					select(i);
				}
			};
			if( isEventTable() ) item.ondblclick = _->editEvent();
			if( index==i ) item.classList.add("active","is-selected");
			node(item,"span","name");
			updateLabel(item,i);
			if( editable ) {
				var menu = node(item,"button","transparent context");
				menu.type = "button";
				menu.dataset.dbAction = "menu";
				menu.title = "记录操作";
				menu.setAttribute("aria-label",menu.title);
				menu.setAttribute("aria-haspopup","menu");
				EventUi.icon(menu,"contextMenu");
				menu.onclick = item.oncontextmenu = (e:Dynamic)->{
					e.preventDefault();
					e.stopPropagation();
					if( busy ) return;
					if( index!=i ) select(i);
					openRowMenu(menu);
				};
				menu.ondblclick = (e:Dynamic)->e.stopPropagation();
			}
		}
		list.dataset.empty = rows.length==0 ? "暂无记录" : "没有匹配的记录";
	}

	public function revealSelection() {
		list?.querySelector(".is-selected")?.scrollIntoView({block:"nearest"});
	}

	function select(i:Int) {
		index = Std.int(Math.max(0,Math.min(i,rows.length-1)));
		selected.set(selectionKey(),index);
		if( list.childElementCount==0 ) renderList();
		else {
			list.querySelector(".is-selected")?.classList.remove("active","is-selected");
			list.querySelector('[data-db-row="'+index+'"]')?.classList.add("active","is-selected");
		}
		actions.replaceChildren();
		revealSelection();
		detail.scrollTop = 0;
		render();
	}

	function openRowMenu(menu:Dynamic) {
		var ctx = new ContextMenu(new J(menu));
		var canPaste = clipboard!=null && clipboard.table==table &&
			(!clipboard.cut || (clipboard.row!=rows[index] && rows.indexOf(clipboard.row)>=0));
		var ids = [];
		function entry(id:String,icon:Null<String>,tip:String,cb:Void->Void,enabled=true):CtxElement {
			ids.push(id);
			return Ctx_Action({
				iconId:icon,tip:tip,enable:()->enabled,
				label:icon==null ? Lang.untranslated("x2") : null,
				className:icon==null ? "duplicate" : null,
				cb:()->{ if( !busy ) try cb() catch(e:Dynamic) message(Std.string(e),true); }
			});
		}
		ctx.addElement(Ctx_Group([
			entry("clipboard-copy","copy","复制记录",()->copyRow(false)),
			entry("cut","cut","剪切，粘贴后移动记录",()->copyRow(true)),
			entry("paste","paste","粘贴到此记录之后",pasteRow,canPaste),
			entry("copy",null,"生成副本",()->add(true)),
			entry("delete","delete","删除记录",confirmDelete)
		]));
		ctx.jContent.find("button").each((i,el)->el.setAttribute("data-db-action",ids[i]));
	}

	function copyRow(cut:Bool) {
		clipboard = {table:table,row:cut ? rows[index] : EventUi.clone(rows[index]),cut:cut};
		list.querySelector(".db-cut")?.classList.remove("db-cut");
		if( cut ) list.querySelector(".is-selected")?.classList.add("db-cut");
		message(cut ? "已剪切，粘贴后移动记录" : "已复制，可粘贴到同一分类");
	}

	function pasteRow() {
		if( clipboard.cut ) {
			var from = rows.indexOf(clipboard.row);
			clipboard = null;
			moveRow(from,from<index ? index : index+1);
		}
		else add(true,clipboard.row);
	}

	function moveRow(from:Int,to:Int) {
		if( from<0 || from>=rows.length || to<0 || to>=rows.length ) {
			renderList();
			return;
		}
		if( from!=to ) {
			rows.insert(to,rows.splice(from,1)[0]);
			if( split!=null ) split.touch(table);
		}
		// Keep the active Sortable instance alive until its drop handler finishes.
		index = to;
		if( filter!="" ) quick.clear(); else renderList();
		select(to);
		changed();
	}

	function add(copy:Bool,?source:Dynamic) {
		var template = copy ? source ?? rows[index] : null;
		if( split!=null ) split.add(table,template);
		else db.add(category,template);
		var position = source!=null ? index+1 : rows.length-1;
		if( position!=rows.length-1 ) rows.insert(position,rows.pop());
		selected.set(table,position);
		show(category);
		var input = detail.querySelector('[name="name"], [name="label"]');
		if( input!=null ) { input.focus(); input.select(); }
	}

	function confirmDelete() {
		actions.replaceChildren();
		var label = split!=null && split.key(table)=="itemId" ? "连同物品删除" : "确认删除";
		action(actions,"confirm-delete",label,()->{
			if( split!=null ) split.remove(table,rows[index]);
			else db.remove(category,rows[index]);
			show(category);
		},"red");
		action(actions,"keep","取消",()->select(index));
	}

	function isEventTable():Bool {
		return split!=null && view==null && (table=="events/common-events" || table=="events/map-events");
	}

	function editEvent() {
		openEvent(rows[index]);
	}

	function openEvent(row:Dynamic) {
		if( row==null || busy ) return;
		EventLibrary.editSplit(root.ownerDocument,split,table=="events/common-events",row,host.atlas,true,next->{
			split.updateEvent(table,row,next);
			changed();
			render();
		});
	}

	function render() {
		var top = detail.scrollTop;
		detail.replaceChildren();
		var row:Dynamic = rows[index];
		if( split!=null ) {
			if( row==null ) {
				var info:{message:String,links:Array<Dynamic>} = split.empty(table,view);
				var box = note(info.message);
				for( tab in info.links ) action(box,"goto-"+tab.id,tab.label,()->show(tab.id));
				if( view==null && split.canAdd(table) ) action(box,"first","＋ 新建记录",()->add(false),"blue");
			}
			else if( isEventTable() ) {
				EventUi.styles(root.ownerDocument,"split-events");
				EventUi.asset("split-events.cjs").summary(detail,table=="events/common-events",row,editEvent,split);
			}
			else EventUi.asset("split-form.cjs").render(detail,split,table,row,{
				changed:changed, refresh:render,
				view:view,
				showMember:(targetTable:String,member:Dynamic)->{
					var target:Int = split.rows(targetTable).indexOf(member);
					if( target>=0 ) {
						selected.set(targetTable,target);
						var targetTab = nav.querySelector('[data-db-table="'+targetTable+'"]');
						if( targetTab!=null ) show(targetTab.dataset.dbTab);
					}
				},
				battler:(el:Dynamic,id:Null<Int>)->DatabaseImages.battler(el,id,host.atlas),
				images:(el:Dynamic,visual:Dynamic,update:Void->Void)->DatabaseImages.render(el,visual,host.atlas,update)
			});
		}
		else switch category {
			case "events":
				var box = note(row==null ? "从事件库新建公共事件或生成模板。" : (row.name??row.id)+" · "+row.pages.length+" 个事件页");
				if( row!=null ) for( page in (row.pages:Array<Dynamic>) )
					node(box,"p",null,page.trigger+" · "+page.conditions.length+" 个条件 · "+page.commands.length+" 条指令");
				action(box,"events","打开事件库",()->{
					if( db.changed() ) { message("请先应用数据库修改，供事件库读取",true); return; }
					saveProject(()->{
						message("");
						EventLibrary.open(root.ownerDocument,db.path,host.atlas,()->show("events"),index);
					});
				},"blue");
			default:
				if( category=="system" || category=="display" ) row = db.data;
				if( row==null ) {
					var box = note("还没有"+DatabaseModel.label(category)+"记录。");
					action(box,"first","＋ 新建"+DatabaseModel.label(category),()->add(false),"blue");
				}
				else new DatabaseForm(db,row,changed,render).render(detail,category,host.atlas);
		}
		detail.scrollTop = top;
	}
}
