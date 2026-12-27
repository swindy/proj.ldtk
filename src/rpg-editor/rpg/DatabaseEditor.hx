package rpg;

import rpg.EventUi.node;
import rpg.EventUi.button;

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
	public var category(default,null):String;
	var rows:Array<Dynamic> = [];
	var index = 0;
	var list:Dynamic;
	var search:Dynamic;
	var actions:Dynamic;
	var busy = false;

	public function new(content:Dynamic,initial:String,host:DatabaseHost) {
		this.host = host;
		root = content;
		root.id = "rpgDatabase";
		root.classList.add("db-view");
		EventUi.styles(root.ownerDocument,"database");
		nav = node(root,"nav","db-nav");
		nav.setAttribute("aria-label","数据库分类");
		for( c in DatabaseModel.categories ) {
			var tab = button(nav,c.label,()->show(c.id),"db-tab");
			tab.dataset.dbTab = c.id;
			var icon = switch c.id {
				case "actors","enemies","entities": "entity";
				case "classes","types": "enum";
				case "skills": "wizard";
				case "items","shops": "folder";
				case "weapons","armors": "pick";
				case "troops": "layer";
				case "states": "toggleOn";
				case "animations": "gridView";
				case "tilesets": "tile";
				case "events": "list";
				case "terms": "doc";
				default: "settings";
			};
			EventUi.icon(tab,icon);
		}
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

	function changed() {
		message(db!=null && db.changed() ? "有未应用的修改" : "");
		if( list!=null ) {
			var active = list.querySelector(".is-selected");
			if( active!=null && rows[index]!=null ) {
				active.lastChild.textContent = rows[index].name;
				active.title = rows[index].id;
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
		var write = db!=null && db.changed();
		if( write ) db.validate();
		saveProject(()->{
			if( write ) {
				if( db.path!=host.projectPath() ) throw new js.lib.Error("工程路径已改变，请重新打开数据库");
				db.save();
			}
			message("已应用");
			if( close ) host.close();
			else if( db==null && !isProjectTab(category) ) show(category);
		});
	}

	static inline function isProjectTab(id:String) return id=="entities" || id=="tilesets";

	public function show(id:String) {
		if( busy ) return;
		category = id;
		var tab = nav.querySelector('[data-db-tab="'+id+'"]');
		var old = nav.querySelector(".is-selected");
		if( old!=null ) { old.classList.remove("is-selected"); old.removeAttribute("aria-current"); }
		tab.setAttribute("aria-current","true");
		tab.classList.add("is-selected");
		tab.scrollIntoView({block:"nearest"});
		root.dataset.category = id;
		detail.hidden = isProjectTab(id);
		detail.replaceChildren();
		records.hidden = true;
		records.replaceChildren();
		list = null;
		rows = [];
		hint.textContent = switch id {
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
			if( Events.isSplit(path) ) {
				var table = switch id {
					case "actors","classes": "actors/"+id;
					case "items","weapons","armors": "inventory/"+id;
					case "skills","states": "skills/"+id;
					case "enemies": "skills/enemy-profiles";
					case "troops": "battle/troops";
					case "events","shops": "events/common-events";
					case "animations": "resources/animations";
					case "terms": "text/terms";
					case "types": "system/types";
					default: "system/settings";
				};
				hint.textContent = "分类数据在独立窗口中保存到工程";
				hint.title = hint.textContent;
				var info = note(DatabaseModel.label(id)+" · game/"+table+".json");
				action(info,"split-tables","打开分类数据库",()->Events.openTable(root.ownerDocument,path,table),"blue");
				return;
			}
			if( db==null ) db = new DatabaseModel(path);
			if( id=="events" ) rows = Events.current(path).events;
			else if( id=="system" || id=="display" ) { render(); return; }
			else rows = db.rows(id);
			records.hidden = false;
			var title = node(records,"div","db-title",DatabaseModel.label(id));
			node(title,"span","db-count",Std.string(rows.length));
			search = node(records,"input","db-search");
			search.type = "search";
			search.placeholder = "搜索名称或 ID";
			search.oninput = _->renderList();
			list = node(records,"div","db-list");
			actions = node(records,"div","db-actions");
			select(selected.get(DatabaseModel.table(id))??0);
		} catch(e:Dynamic) {
			note("无法读取"+DatabaseModel.label(id)+" · "+Std.string(e));
			message("请检查工程数据",true);
		}
	}

	function note(text:String):Dynamic {
		var box = node(detail,"div","db-notice");
		node(box,"p",null,text);
		return box;
	}

	function renderList() {
		list.replaceChildren();
		var filter = StringTools.trim(search.value).toLowerCase();
		for( i in 0...rows.length ) {
			var r = rows[i];
			var name:String = r.name==null || r.name=="" ? r.id : r.name;
			var number = StringTools.lpad(Std.string(i+1),"0",4);
			if( (number+" "+name+" "+r.id).toLowerCase().indexOf(filter)<0 ) continue;
			var item = button(list,"",()->select(i),"db-row");
			item.title = Std.string(r.id);
			item.dataset.dbRow = i;
			item.classList.toggle("is-selected",index==i);
			node(item,"span","db-number",number);
			node(item,"span",null,name);
		}
		if( list.childElementCount==0 ) node(list,"p","db-empty",rows.length==0?"暂无记录":"没有匹配的记录");
	}

	function select(i:Int) {
		index = Std.int(Math.max(0,Math.min(i,rows.length-1)));
		selected.set(DatabaseModel.table(category),index);
		renderList();
		list.querySelector(".is-selected")?.scrollIntoView({block:"nearest"});
		actions.replaceChildren();
		if( category!="events" ) {
			action(actions,"add","新建",()->add(false),"blue");
			action(actions,"copy","复制",()->add(true)).disabled = rows.length==0;
			action(actions,"delete","删除",confirmDelete,"red").disabled = rows.length==0;
		}
		detail.scrollTop = 0;
		render();
	}

	function add(copy:Bool) {
		db.add(category,copy ? rows[index] : null);
		selected.set(DatabaseModel.table(category),rows.length-1);
		show(category);
		var input = detail.querySelector('[name="name"]');
		input.focus();
		input.select();
	}

	function confirmDelete() {
		actions.replaceChildren();
		action(actions,"confirm-delete","确认删除",()->{
			db.remove(category,rows[index]);
			show(category);
		},"red");
		action(actions,"keep","取消",()->select(index));
	}

	function render() {
		var top = detail.scrollTop;
		detail.replaceChildren();
		var row:Dynamic = rows[index];
		switch category {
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
