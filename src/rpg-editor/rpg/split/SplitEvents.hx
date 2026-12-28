package rpg.split;

import haxe.Json;
import js.Syntax;
import js.lib.Object;
import rpg.EventUi.node;

/** A common event can be a program or a list of conditional pages.
    A map event with no pages can still define start and return anchors. */
class SplitEvents {
	static inline final COMMON = "events/common-events";
	static final triggers = {
		ActionButton:"确定键",PlayerTouch:"玩家接触",PlayerStep:"玩家移动一步",Search:"调查",
		EventTouch:"事件接触",Autorun:"自动执行",Parallel:"并行处理"
	};

	public static function targets(db:Dynamic):Array<Dynamic> return SplitEventValidation.targets(db);
	public static function createValidator(db:Dynamic):(Dynamic,Bool)->Void return SplitEventValidation.createValidator(db);
	public static function validate(event:Dynamic,common:Bool,db:Dynamic):Void SplitEventValidation.validate(event,common,db);

	static function label(names:Dynamic,id:String):String
		return Reflect.hasField(names,id) ? Reflect.field(names,id) : id;

	static function button(p:Dynamic,text:String,action:String,run:Dynamic,cls="gray"):Dynamic {
		final b:Dynamic = node(p,"button",cls,text);
		b.type = "button";
		b.dataset.action = action;
		b.onclick = run;
		return b;
	}

	static function select(p:Dynamic,name:String,values:Dynamic,current:String,edit:String->Void):Dynamic {
		final el:Dynamic = node(p,"select");
		el.name = name;
		if (current!=null && !Reflect.hasField(values,current)) node(el,"option",null,current).value = current;
		for (key in Object.keys(values)) node(el,"option",null,Reflect.field(values,key)).value = key;
		if (current!=null) el.value = current;
		el.onchange = ()->edit(el.value);
		return el;
	}

	static function panel(p:Dynamic,title:String):Dynamic {
		final box = node(p,"section","me-panel");
		node(box,"div","me-section-title",title);
		return box;
	}

	public static function blankPage(common=false):Dynamic {
		if (common) return {trigger:"ActionButton",conditions:[],commands:[]};
		return {conditions:[],trigger:"Search",graphic:null,priority:"below",movement:{type:"fixed"},
			walkAnime:false,stepAnime:false,directionFix:false,through:true,commands:[],range:"self"};
	}

	public static function setTrigger(page:Dynamic):Void {
		if (page.trigger=="PlayerStep") page.chanceOneIn ??= 1;
		else Reflect.deleteField(page,"chanceOneIn");
		if (page.trigger=="PlayerTouch") page.phase ??= "afterStep";
		else Reflect.deleteField(page,"phase");
		if (page.trigger=="Search" || page.trigger=="ActionButton")
			page.range = page.trigger=="Search" ? "self" : "front";
		else Reflect.deleteField(page,"range");
	}

	public static function conditions(p:Dynamic,page:Dynamic,db:Dynamic,change:Dynamic):Void {
		final tests = SplitCommands.conditionLabels;
		final list:Array<Dynamic> = page.conditions ?? [];
		final add = node(p,"div","ev-add");
		final picker:Dynamic = select(add,"conditionType",tests,"Switch",_-> {});
		picker.setAttribute("aria-label","条件类型");
		button(add,"＋ 添加","add-condition",()->change(()->{
			page.conditions ??= [];
			page.conditions.push(SplitCommands.condition(picker.value,db));
		}),"blue");
		if (list.length==0) node(p,"small","ev-muted","无条件限制");
		for (index => c in list) {
			final item = node(p,"details","ev-test");
			item.open = list.length<=2 || index==list.length-1;
			final head = node(item,"summary",null,label(tests,c.type ?? c.variable) ?? "条件");
			button(head,"×","remove-condition",(e:Dynamic)->{
				e.preventDefault();
				change(()->list.splice(index,1));
			},"dark").title = "移除条件";
			SplitEventFields.render(item,c,{db:db,skip:["type"],prefix:"conditions."+index+".",change:change});
		}
	}

	public static function pageOptions(p:Dynamic,page:Dynamic,event:Dynamic,db:Dynamic,change:Dynamic):Void {
		final more = node(p,"div","ev-options");
		if (page==null) p.classList.add("ev-marker");
		else {
			final skip = ["conditions","commands","movement","graphic","entityDefUid","trigger","priority","walkAnime","stepAnime","directionFix","through"];
			final extra:Dynamic = panel(more,"事件页设置");
			SplitEventFields.render(extra,page,{db:db,skip:skip,change:change});
			if (page.graphic!=null) SplitEventFields.render(extra,page.graphic,{db:db,skip:["tile","characterId","direction"],prefix:"graphic.",change:change});
			if (page.movement!=null) SplitEventFields.render(extra,page.movement,{db:db,skip:["type","speed","frequency","route"],prefix:"movement.",change:change});
			if (!extra.querySelector(".se-row")) extra.remove();
		}
		final meta = panel(more,"地图事件属性");
		// Moving the bound entity is a map operation, not a transfer target edit.
		if (event.levelIid) node(meta,"small","ev-muted","所属关卡 · "+event.levelIid);
		SplitEventFields.render(meta,event,{db:db,skip:["entityIid","levelIid","name","note","enabled","order","pages","legacy"],change:change});
		if (event.legacy!=null) {
			final legacy = node(meta,"details","ev-test");
			node(legacy,"summary",null,"原始记录");
			SplitEventFields.render(legacy,event.legacy,{db:db,prefix:"legacy.",change:change});
		}
	}

	public static function toPages(event:Dynamic):Void {
		if (Std.isOfType(event.pages,Array) || !Std.isOfType(event.program,Array)) return;
		final first = blankPage(true);
		first.commands = event.program;
		event.pages = [first];
		Reflect.deleteField(event,"program");
	}

	public static function commonHeader(p:Dynamic,event:Dynamic,db:Dynamic,change:Dynamic):Void {
		final convert = button(p,"转为分页事件","convert-pages",()->change(()->toPages(event)),"blue");
		convert.title = "将现有指令保留为第 1 页，之后可添加条件页。可用撤销还原。";
	}

	public static function commonDetails(p:Dynamic,event:Dynamic,db:Dynamic,change:Dynamic,?page:Dynamic):Void {
		if (page!=null) {
			final tests = panel(p,"事件页条件");
			tests.classList.add("me-conditions");
			conditions(tests,page,db,change);
			final settings = panel(p,"事件页设置");
			select(node(settings,"label",null,"触发条件"),"trigger",triggers,page.trigger,v->change(()->{
				page.trigger = v;
				setTrigger(page);
			}));
			SplitEventFields.render(settings,page,{db:db,skip:["trigger","conditions","commands"],change:change});
		}
		final meta = panel(p,"公共事件属性");
		node(meta,"small","ev-muted",event.id);
		node(meta,"small","ev-muted",page!=null ? "公共事件按条件选页。用于开场时，触发条件需设为确定键。" : "由地图事件、公共事件或对白调用。需要按条件执行时可转为分页事件。");
		SplitEventFields.render(meta,event,{db:db,skip:["id","name","program","pages","note"],change:change});
	}

	/** Traverse on demand. The draft can contain edits in several tables,
	    including calls nested in either side of an If. */
	public static function callers(db:Dynamic,id:String):Array<String> {
		function uses(value:Dynamic):Bool {
			if (value==null || Syntax.typeof(value)!="object") return false;
			if ((value.type=="Common" || value.type=="CallCommon") && value.id==id) return true;
			for (v in Object.values(value)) if (uses(v)) return true;
			return false;
		}
		final matches:Array<String> = [];
		for (r in (db.related("events/map-events"):Array<Dynamic>)) {
			for (index => page in (r.pages:Array<Dynamic>)) {
				if (uses(page)) matches.push("地图 · "+(r.name ? r.name : r.entityIid)+" · 第 "+(index+1)+" 页");
			}
		}
		for (r in (db.related(COMMON):Array<Dynamic>)) {
			final name = "公共 · "+(r.name ? r.name+" · " : "")+r.id;
			if (r.pages!=null) {
				for (index => page in (r.pages:Array<Dynamic>)) if (uses(page)) matches.push(name+" · 第 "+(index+1)+" 页");
			} else if (uses(r.program)) matches.push(name);
		}
		for (r in (db.related("text/dialogues"):Array<Dynamic>)) {
			if (r.eventId==id) matches.push("对白 · "+(r.label ? r.label+" · " : "")+r.id);
		}
		if (db.related("system/new-game")[0]?.introEvent==id) matches.push("开局状态 · 开场事件");
		return matches;
	}

	public static function summary(parent:Dynamic,common:Bool,row:Dynamic,edit:Dynamic,db:Dynamic):Dynamic {
		final box = node(parent,"section","db-section ev-summary");
		final title = node(box,"h3",null,row.name ? row.name : row.id ? row.id : "地图事件");
		final launch = button(title,common?"编辑公共事件":"编辑事件页","edit-event",edit,"blue");
		launch.dataset.dbAction = "edit-event";
		launch.classList.add("ev-edit");
		node(box,"small","ev-muted",common ? row.id : row.entityIid);
		if (row.note) node(box,"p",null,row.note);
		function preview(title:String,?list:Array<Dynamic>) {
			list ??= [];
			final section = node(box,"details","ev-help");
			section.open = true;
			node(section,"summary","ev-page",title+list.length+" 条指令");
			for (command in list.slice(0,12)) {
				final line = node(section,"div","ev-line");
				node(line,"b",null,SplitCommands.caption(SplitCommands.kind(command)));
				node(line,"span",null,SplitCommands.summary(command,db));
			}
			if (list.length>12) node(section,"small","ev-muted","另有 "+(list.length-12)+" 条指令");
		}
		if (common) {
			node(box,"div",null,row.pages!=null ? "分页公共事件 · "+row.pages.length+" 页" : "公共事件 · 主动调用");
			if (row.pages==null) preview("",row.program);
			final more:Dynamic = node(box,"details","ev-help ev-callers");
			node(more,"summary",null,"调用来源");
			more.ontoggle = ()->{
				if (!more.open) return;
				more.ontoggle = null;
				final names = callers(db,row.id);
				if (names.length==0) node(more,"p",null,"未找到直接引用。");
				for (name in names) node(more,"p",null,name);
			};
		} else {
			node(box,"div",null,(row.enabled?"已启用":"已停用")+" · 执行顺序 "+row.order+" · "+row.anchors.length+" 个锚点");
			if (row.pages.length==0) {
				final more = node(box,"details","ev-help");
				more.open = true;
				node(more,"summary","ev-page","暂无事件页 · "+row.anchors.length+" 个锚点");
				for (a in (row.anchors:Array<Dynamic>))
					node(more,"p",null,[a.role,a.key,a.direction].filter(s->s!=null && s!="").join(" · "));
			}
		}
		for (i => page in (row.pages ?? [] :Array<Dynamic>)) {
			final count:Int = page.conditions?.length ?? 0;
			preview("第 "+(i+1)+" 页 · "+label(triggers,page.trigger)+" · "+count+" 个条件 · ",page.commands);
		}
		return box;
	}

	/** The toolbar library owns a separate working copy. Undo stores only
	    the affected row, so history does not duplicate every common program. */
	public static function library(dialog:Dynamic,db:Dynamic,edit:Dynamic,?onSaved:Void->Void,index=0):Void {
		final rows:Array<Dynamic> = db.rows(COMMON);
		var selected:Dynamic = rows[index] ?? rows[0];
		final history:Array<Void->Void> = [];
		dialog.classList.add("v2-library");
		dialog.setAttribute("aria-label","公共事件库");
		final bar = node(dialog,"div","me-bar");
		node(bar,"strong",null,"公共事件库");
		node(bar,"span","me-location","game/events/common-events.json");
		button(bar,"×","close",()->dialog.close());
		final side = node(dialog,"aside","ev-side");
		final search:Dynamic = node(side,"input");
		search.type = "search";
		search.placeholder = "搜索名称、触发入口或 ID";
		final list:Dynamic = node(side,"div","ev-list");
		final main:Dynamic = node(dialog,"main","ev-main");
		final footer = node(dialog,"div","me-footer");
		final status:Dynamic = node(footer,"div","me-status");
		status.setAttribute("role","status");
		var refresh:Bool->Void = null;

		function run(fn:Void->Void) {
			try fn() catch (e:Dynamic) {
				status.textContent = status.title = e.message ?? Std.string(e);
				status.classList.add("me-error");
			}
		}
		function checkpoint(revert:Void->Void) {
			history.push(revert);
			if (history.length>100) history.shift();
		}
		function add(?source:Dynamic) {
			final prior = selected, row = db.add(COMMON,source);
			checkpoint(()->{ rows.splice(rows.indexOf(row),1); selected = prior; });
			selected = row;
			search.value = "";
			refresh(true);
		}
		button(footer,"新建","new",()->run(()->add()),"blue");
		final copy = button(footer,"复制事件","copy",()->run(()->add(selected)));
		final remove = button(footer,"删除事件","delete",()->run(()->{
			final row = selected, i = rows.indexOf(row);
			db.remove(COMMON,row);
			checkpoint(()->{ rows.insert(i,row); selected = row; });
			selected = rows[Std.int(Math.min(i,rows.length-1))];
			refresh(true);
		}),"red");
		final undo = button(footer,"撤销","undo",()->run(()->{
			history.pop()();
			search.value = "";
			refresh(true);
		}));
		function save() {
			db.save();
			dialog.close();
			if (onSaved!=null) onSaved();
		}
		button(footer,"保存","save",()->run(save),"confirm");
		button(footer,"取消","cancel",()->dialog.close());
		function open() {
			final row = selected;
			if (row==null) return;
			run(()->edit(row,(next:Dynamic)->{
				if (Json.stringify(row)==Json.stringify(next)) return;
				final original:Dynamic = Syntax.code("structuredClone({0})",row);
				db.updateEvent(COMMON,row,next);
				checkpoint(()->{ db.updateEvent(COMMON,row,original); selected = row; });
				refresh(true);
			}));
		}
		function filter() {
			list.replaceChildren();
			final query:String = search.value.trim().toLowerCase();
			for (row in rows) {
				final text = (row.name ? row.name : row.id)+" "+row.id+" "+(row.entry?.trigger ?? "");
				if (query!="" && !StringTools.contains(text.toLowerCase(),query)) continue;
				var b:Dynamic = null;
				b = button(list,row.name ? row.name : row.id,"select",()->{
					selected = row;
					list.querySelector("[aria-current]")?.removeAttribute("aria-current");
					b.setAttribute("aria-current","page");
					refresh(false);
				},"ev-record");
				b.dataset.eventId = row.id;
				b.title = text;
				b.ondblclick = open;
				if (selected==row) b.setAttribute("aria-current","page");
			}
			if (!list.childElementCount) node(list,"p","ev-muted","没有匹配的公共事件");
			list.querySelector("[aria-current]")?.scrollIntoView({block:"nearest"});
		}
		refresh = refreshList->{
			if (refreshList) filter();
			undo.disabled = history.length==0;
			remove.disabled = copy.disabled = selected==null;
			status.classList.remove("me-error");
			status.textContent = history.length>0 ? "有未保存的修改" : rows.length+" 条公共事件";
			main.replaceChildren();
			if (selected!=null) summary(main,true,selected,open,db);
			else node(main,"p",null,"新建公共事件后可编辑触发入口和指令。");
		};
		search.oninput = filter;
		dialog.onkeydown = (e:Dynamic)->{
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()=="s") {
				e.preventDefault();
				run(save);
			}
		};
		dialog.onclose = ()->dialog.remove();
		dialog.showModal();
		refresh(true);
		search.focus();
	}
}
