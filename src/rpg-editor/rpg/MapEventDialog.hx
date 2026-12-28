package rpg;

import rpg.split.SplitCommands;
import rpg.split.SplitEvents;
#if editor
import page.Editor;
#end

import haxe.Json;
import js.html.ButtonElement;
import js.html.DialogElement;
import js.html.Document;
import js.html.Element;
import js.html.InputElement;
import js.html.KeyboardEvent;
import js.html.SelectElement;
import js.lib.Promise;

private typedef Movement = {
	var type:String;
	var speed:Int;
	var frequency:Int;
	var route:Array<String>;
}

private typedef EventPage = {
	var trigger:String;
	var conditions:Array<Dynamic>;
	var commands:Array<Dynamic>;
	@:optional var entityDefUid:Int;
	@:optional var graphic:{characterId:Int, direction:String};
	@:optional var movement:Movement;
	@:optional var priority:String;
}

private typedef EventDraft = {
	var id:String;
	var name:String;
	var note:String;
	var pages:Array<EventPage>;
}

private typedef Snapshot = { event:EventDraft, pageIndex:Int };
private typedef CopiedPage = { value:EventPage, ?projectIid:String };
private typedef Choices = Array<Array<String>>;

/** One draft per window. Only the page clipboard is shared between events. */
class MapEventDialog {
	static final directions:Choices = [["down","下"], ["left","左"], ["right","右"], ["up","上"]];
	static final arrows = ["up"=>"↑", "down"=>"↓", "left"=>"←", "right"=>"→"];
	static final triggers:Choices = [
		["ActionButton","确定键"], ["PlayerTouch","玩家接触"], ["EventTouch","事件接触"],
		["Autorun","自动执行"], ["Parallel","并行处理"]
	];
	static final movements:Choices = [["fixed","固定"], ["random","随机"], ["approach","接近玩家"], ["custom","自定义路线"]];
	static final priorities:Choices = [["below","在人物下方"], ["same","与人物同层"], ["above","在人物上方"]];
	static final speeds:Choices = [["1","1 · 最慢"], ["2","2 · 慢"], ["3","3 · 较慢"], ["4","4 · 标准"], ["5","5 · 快"], ["6","6 · 最快"]];
	static final frequencies:Choices = [["1","1 · 最低"], ["2","2 · 低"], ["3","3 · 标准"], ["4","4 · 高"], ["5","5 · 最高"]];
	static final flags:Choices = [["walkAnime","步行动画"], ["stepAnime","踏步动画"], ["directionFix","固定朝向"], ["through","穿透"]];
	static var clipboard:Null<CopiedPage>;
	static var splitClipboard:Null<CopiedPage>;
	static var commonClipboard:Null<CopiedPage>;
	static final splitTriggers:Choices = [
		["ActionButton","确定键"], ["PlayerTouch","玩家接触"], ["PlayerStep","玩家移动一步"],
		["Search","调查"], ["EventTouch","事件接触"], ["Autorun","自动执行"], ["Parallel","并行处理"]
	];

	final doc:Document;
	final options:Dynamic;
	final split:Dynamic;
	final common:Bool;
	final dialog:DialogElement;
	final history:Array<Snapshot> = [];
	final redo:Array<Snapshot> = [];
	var event:EventDraft;
	var pageIndex = 0;
	var exists:Bool;
	var busy = false;
	var grouping:Null<Element>;
	var status:Element;
	var undoButton:ButtonElement;
	var redoButton:ButtonElement;

	public static function open(doc:Document, options:Dynamic):Dynamic {
		return new MapEventDialog(doc, options).dialog;
	}

	function new(doc:Document, options:Dynamic) {
		this.doc = doc;
		this.options = options;
		split = options.split;
		common = options.common == true;
		event = copy(options.event);
		exists = options.existing == true;
		dialog = cast node(doc.body,"dialog");
		dialog.id = "mapEventDialog";
		EventUi.attach(dialog);
		if( split!=null ) {
			dialog.classList.add("v2-event");
			if( common ) dialog.classList.add("v2-common");
			for( css in ["split-events","split-event-fields","split-commands"] ) EventUi.styles(doc,css);
		}
		dialog.setAttribute("aria-labelledby","mapEventTitle");
		EventUi.isolate(dialog);
		dialog.onkeydown = onKeyDown;
		dialog.addEventListener("cancel", e -> { if (busy) e.preventDefault(); });
		dialog.onclose = () -> {
			dialog.remove();
			if (options.onClose != null) options.onClose();
		};
		render();
		dialog.showModal();
		final name:InputElement = cast dialog.querySelector("input[name=name]");
		name.focus();
		name.select();
	}

	static inline function copy<T>(value:T):T return EventUi.clone(value);
	static function blank():EventPage return {trigger:"ActionButton", conditions:[], commands:[]};

	inline function node(parent:Element,tag:String,?cls:String,?text:String):Element
		return EventUi.node(parent,tag,cls,text);

	function button(parent:Element, action:String, text:String, fn:Void->Void, disabled=false):ButtonElement {
		final color = switch action {
			case "ok", "save-route": "confirm";
			case "new-page", "apply": "blue";
			case "delete", "confirm-delete", "delete-page": "red";
			case "move-page-left", "move-page-right": "dark";
			default: "gray";
		}
		final icon = switch action {
			case "new-page": "add";
			case "copy-page": "copy";
			case "paste-page": "paste";
			case "delete-page", "delete": "delete";
			case "clear-page": "clear";
			case "ok": "save";
			default: null;
		}
		final b:ButtonElement = cast node(parent,"button",color,text);
		if (icon != null) EventUi.icon(b,icon);
		b.type = "button";
		b.dataset.action = action;
		b.disabled = disabled;
		b.onclick = fn;
		return b;
	}

	function select(parent:Element, name:String, choices:Choices, value:Dynamic, fn:String->Void, disabled=false):SelectElement {
		final el:SelectElement = cast node(parent,"select");
		el.name = name;
		final selected = Std.string(value);
		var found = false;
		for (entry in choices) {
			node(el,"option",null,entry[1]).setAttribute("value",entry[0]);
			if (entry[0] == selected) found = true;
		}
		// Preserve unresolved references until the user deliberately replaces them.
		if (value != null && !found) node(el,"option",null,selected).setAttribute("value",selected);
		el.value = selected;
		el.disabled = disabled;
		el.onchange = () -> fn(el.value);
		return el;
	}

	function checkbox(parent:Element, name:String, label:String, checked:Bool, fn:Bool->Void):InputElement {
		final l = node(parent,"label","me-check");
		final box:InputElement = cast node(l,"input");
		box.name = name;
		box.type = "checkbox";
		box.checked = checked;
		box.onchange = () -> fn(box.checked);
		node(l,"span",null,label);
		return box;
	}

	function input(parent:Element, name:String, value:Dynamic, fn:Dynamic->Void, type="text", disabled=false):InputElement {
		final el:InputElement = cast node(parent,"input");
		el.type = type;
		el.name = name;
		if (split!=null && type=="number") el.required = true;
		el.value = value == null ? "" : Std.string(value);
		el.disabled = disabled;
		el.oninput = () -> change(() -> {
			if (type == "number") fn(el.valueAsNumber); else fn(el.value);
		},false,el);
		el.onblur = () -> { grouping = null; };
		return el;
	}

	function onKeyDown(e:KeyboardEvent) {
		if (busy || e.isComposing || (!e.ctrlKey && !e.metaKey)) return;
		final key = e.key.toLowerCase();
		switch key {
			case "s":
				e.preventDefault();
				commit("ok");
			case "z", "y":
				e.preventDefault();
				if (key == "y" || e.shiftKey) restore(redo,history); else restore(history,redo);
			default:
		}
	}

	function snapshot():Snapshot return {event:copy(event), pageIndex:pageIndex};

	function notify(message="", error=false) {
		status.textContent = message;
		status.title = message;
		status.classList.toggle("me-error",error);
		undoButton.disabled = history.length == 0;
		redoButton.disabled = redo.length == 0;
	}

	// Coalesce keystrokes in the same input into one undo step until it loses focus.
	function change(fn:Void->Void, refresh=true, ?group:Element) {
		if (busy) return;
		if (group == null || group != grouping) {
			history.push(snapshot());
			if (history.length > 100) history.shift();
		}
		redo.resize(0);
		grouping = group;
		fn();
		if (refresh) render(); else notify();
	}

	function restore(from:Array<Snapshot>, to:Array<Snapshot>) {
		if (busy || from.length == 0) return;
		to.push(snapshot());
		final previous = from.pop();
		event = previous.event;
		pageIndex = previous.pageIndex;
		render();
	}

	/** Focus the first invalid field even if its page is not selected. */
	function validatePages():Bool {
		if( split!=null ) {
			var invalid:Dynamic = dialog.querySelector("input:invalid,textarea:invalid");
			if( invalid!=null ) {
				invalid.reportValidity();
				return false;
			}
			try SplitEvents.validate(event,common,split)
			catch( e:Dynamic ) {
				if( e?.pageIndex != null && e.pageIndex != pageIndex ) {
					pageIndex = e.pageIndex;
					render();
				}
				notify(e?.message ?? Std.string(e),true);
				return false;
			}
			return true;
		}
		for (index => page in event.pages) {
			final missing = Lambda.find(page.conditions,c -> ["Switch","Variable","VariableAtLeast"].contains(c.type)
				&& (c.key == null || StringTools.trim(c.key) == ""));
			final routeMissing = page.movement?.type == "custom" && (page.movement.route?.length ?? 0) == 0;
			if (missing == null && !routeMissing) continue;
			pageIndex = index;
			render();
			final reason = missing == null ? "请设置自定义移动路线" : "请填写"+(missing.type == "Switch" ? "开关" : "变量")+"名称";
			notify("第 "+(index+1)+" 页 · "+reason,true);
			if (missing == null) dialog.querySelector("[data-action=route]")?.focus();
			else {
				final fields = dialog.querySelectorAll(".me-condition input[type=text]:enabled");
				for (i in 0...fields.length) {
					final field:InputElement = cast fields.item(i);
					if (StringTools.trim(field.value) == "") {
						field.focus();
						break;
					}
				}
			}
			return false;
		}
		return true;
	}

	function commit(action:String) {
		if (busy || (action != "delete" && !validatePages())) return;
		busy = true;
		dialog.setAttribute("inert","");
		notify(action == "delete" ? "正在删除…" : "正在保存…");
		Promise.resolve(null).then(_ -> {
			return action == "delete" ? options.remove() : options.save(copy(event));
		}).then(_ -> {
			if (action == "apply") {
				exists = true;
				render();
				notify("更改已应用");
			}
			else dialog.close(action);
			return null;
		}).catchError((error:Dynamic) -> {
			notify(error?.message ?? Std.string(error),true);
			return null;
		}).finally(() -> {
			busy = false;
			dialog.removeAttribute("inert");
			if (dialog.open) dialog.focus();
		});
	}

	function popover(title:String):DialogElement {
		final pop:DialogElement = cast node(dialog,"dialog","me-form me-popup event-window");
		EventUi.isolate(pop);
		final bar = node(pop,"div","me-bar");
		node(bar,"strong",null,title);
		button(bar,"close-popup","×",() -> pop.close()).title = "关闭";
		pop.onclose = () -> pop.remove();
		pop.showModal();
		return pop;
	}

	function remove() {
		final pop = popover("删除事件");
		node(pop,"p",null,options.legacy == true
			? "解除「"+event.name+"」的事件绑定？原实体将保留。"
			: "删除地图上的「"+event.name+"」及其事件绑定？此操作无法撤销。");
		final actions = node(pop,"div","me-actions");
		button(actions,"cancel-delete","取消",() -> pop.close());
		button(actions,"confirm-delete","删除事件",() -> {
			pop.close();
			commit("delete");
		});
	}

	function actorsUrl():Null<String> {
		return options.atlas==null ? null : options.atlas("Actors");
	}

	#if editor
	function pickEntity(page:EventPage) {
		final pop = popover("实体浏览器");
		ui.EventEntityBrowser.show(pop,page.entityDefUid,uid -> {
			pop.close();
			if (uid == page.entityDefUid) return;
			change(() -> {
				if (uid == null) Reflect.deleteField(page,"entityDefUid");
				else page.entityDefUid = uid;
			});
		});
	}
	#end

	function graphic(parent:Element, url:String, characterId:Int, direction:String, scale:Int) {
		final sprite = node(parent,"span","me-sprite");
		final offset = switch direction {
			case "up": 2;
			case "left", "right": 4;
			default: 0;
		}
		final x = (characterId%16*96 + offset*16) * scale;
		final y = Std.int(characterId/16)*16*scale;
		sprite.style.width = sprite.style.height = 16*scale+"px";
		sprite.style.backgroundImage = "url("+Json.stringify(url)+")";
		sprite.style.backgroundSize = 1536*scale+"px "+240*scale+"px";
		sprite.style.backgroundPosition = '-${x}px -${y}px';
		if (direction == "left") sprite.style.transform = "scaleX(-1)";
	}

	function renderGraphic(view:ButtonElement,page:EventPage) {
		final img = page.graphic;
		final tile:Dynamic = img;
		final url = img?.characterId!=null ? actorsUrl() : null;
		if (url != null) graphic(view,url,img.characterId,img.direction,4);
		else node(view,"span","me-empty",tile?.tile!=null ? "关卡图块" : img?.characterId!=null ? "角色 #"+img.characterId : "＋ 选择");
	}

	function pickGraphic(page:EventPage) {
		final pop = popover("选择图像");
		final dir = page.graphic?.direction ?? "down";
		final strip = node(pop,"div","me-graphic-tools");
		final url = actorsUrl();
		final cells:Array<ButtonElement> = [];
		var orientation:SelectElement = null;

		function choose(id:Null<Int>) {
			pop.close();
			change(() -> {
				if( id==null ) page.graphic = null;
				else if( split!=null && page.graphic?.characterId!=null ) {
					page.graphic.characterId = id;
					page.graphic.direction = orientation.value;
				}
				else page.graphic = {characterId:id,direction:orientation.value};
			});
		}

		button(strip,"graphic-none","无图像",() -> choose(null));
		if( split!=null ) button(strip,"graphic-tile","关卡图块",()->{
			pop.close();
			change(()->page.graphic=cast {tile:0,source:"levelTileset"});
		});
		final label = node(strip,"label",null,"朝向");
		orientation = select(label,"graphicDirection",directions,dir,value -> {
			for (i => b in cells) {
				b.textContent = "";
				graphic(b,url,i,value,2);
			}
		});
		final hint = node(strip,"span");
		if (url==null) {
			final id:InputElement = cast node(strip,"input");
			id.type = "number";
			id.min = "0";
			id.max = "239";
			id.required = true;
			id.value = Std.string(page.graphic?.characterId ?? 0);
			id.setAttribute("aria-label","角色编号");
			button(strip,"choose-graphic","确定",() -> {
				if (id.reportValidity()) choose(Std.int(id.valueAsNumber));
			});
			node(pop,"p",null,"请在工程图块集中配置 Actors（1536×240，网格 16），也可以直接输入 0–239 的角色编号。");
			return;
		}
		final grid = node(pop,"div","me-characters");
		for (i in 0...240) {
			final b = button(grid,"choose-graphic","",() -> choose(i));
			cells.push(b);
			b.dataset.character = Std.string(i);
			b.title = '角色 #$i';
			b.setAttribute("aria-label",b.title);
			b.setAttribute("aria-pressed",Std.string(page.graphic?.characterId == i));
			graphic(b,url,i,dir,2);
			b.onmouseenter = b.onfocus = () -> { hint.textContent = b.title; };
		}
		final selected:Dynamic = grid.querySelector("[aria-pressed=true]");
		selected?.scrollIntoView({block:"center"});
	}

	function route(movement:Movement, save:Array<String>->Void) {
		final pop = popover("移动路线");
		final steps = movement.route?.copy() ?? [];
		final sequence = node(pop,"div","me-sequence");
		var clear:ButtonElement = null;
		var done:ButtonElement = null;

		function redraw() {
			sequence.textContent = "";
			if (steps.length == 0) node(sequence,"span",null,"依次选择方向，点击已添加的步骤可移除。");
			for (i => dir in steps) {
				button(sequence,"remove-step",arrows[dir],() -> {
					steps.splice(i,1);
					redraw();
				}).title = "移除第 "+(i+1)+" 步";
			}
			done.disabled = clear.disabled = steps.length == 0;
		}

		final row = node(pop,"div","me-actions");
		for (entry in directions) {
			final dir = entry[0];
			button(row,"add-"+dir,arrows[dir]+" "+entry[1],() -> {
				steps.push(dir);
				redraw();
			});
		}
		clear = button(row,"clear-route","清空",() -> {
			steps.resize(0);
			redraw();
		});
		done = button(row,"save-route","确定",() -> {
			pop.close();
			save(steps);
		});
		redraw();
	}

	function conditions(panel:Element, page:EventPage) {
		final slots = [
			{type:"Switch",label:"开关",min:2}, {type:"VariableAtLeast",label:"变量",min:1},
			{type:"SelfSwitch",label:"独立开关",min:1}, {type:"Item",label:"物品",min:1}, {type:"Actor",label:"角色",min:1}
		];
		final db = options.db;
		for (slot in slots) {
			final type = slot.type;
			final active = page.conditions.filter(c -> c.type == type || (type == "VariableAtLeast" && c.type == "Variable"));
			for (i in 0...Std.int(Math.max(slot.min,active.length))) {
				final off = active[i] == null;
				final c:Dynamic = if (!off) active[i] else switch type {
					case "Switch": {type:type,key:"",value:true};
					case "SelfSwitch": {type:type,key:"A",value:true};
					case "VariableAtLeast": {type:type,key:"",value:1};
					case "Item": {type:type,itemId:db.items[0]?.id,amount:1};
					default: {type:type,actorId:db.actors[0]?.id};
				}
				final row = node(panel,"div","me-condition");
				final name = type+"-"+i;
				final toggle = checkbox(row,"enabled-"+name,slot.label,!off,_ -> change(() -> {
					if (off) page.conditions.push(c); else page.conditions.remove(c);
				}));
				toggle.dataset.condition = type;

				function number(key:String) {
					final n = input(row,name+"-"+key,Reflect.field(c,key),v -> Reflect.setField(c,key,v),"number",off);
					n.className = "me-number";
					n.setAttribute("aria-label",slot.label+"数值");
					if (key == "amount") n.min = "1";
				}

				if (type == "Item" || type == "Actor") {
					final item = type == "Item";
					final records:Array<Dynamic> = item ? db.items : db.actors;
					final entries:Choices = [for (r in records) [r.id,r.name+" · "+r.id]];
					final key = item ? "itemId" : "actorId";
					select(row,name+"-"+key,entries,Reflect.field(c,key),v -> change(() -> Reflect.setField(c,key,v),false),off)
						.setAttribute("aria-label",slot.label);
					if (item) {
						node(row,"span",null,"≥");
						number("amount");
					}
				}
				else {
					if (type == "SelfSwitch")
						select(row,name+"-key",[for (k in ["A","B","C","D"]) [k,k]],c.key,v -> change(() -> c.key=v,false),off);
					else {
						final key = input(row,name+"-key",c.key,v -> c.key=v,"text",off);
						key.placeholder = off ? "" : slot.label+"名称";
						key.setAttribute("aria-label",slot.label+"名称");
					}
					if (type == "VariableAtLeast") {
						select(row,name+"-type",[["VariableAtLeast","≥"],["Variable","="]],c.type,
							v -> change(() -> c.type=v,false),off).className = "me-comparison";
						number("value");
					}
					else {
						select(row,name+"-value",[["true","开启"],["false","关闭"]],c.value,
							v -> change(() -> c.value=(v=="true"),false),off).className = "me-state";
					}
				}
			}
		}
	}

	function editField(fn:Void->Void, ?element:Element) {
		change(fn,element==null,element);
	}

	function details(parent:Element, page:EventPage) {
		function panel(title:String, cls:String) {
			final section = node(parent,"section","me-panel "+cls);
			node(section,"div","me-section-title",title);
			return section;
		}
		final tests = panel("出现条件","me-conditions");
		tests.title = "全部条件满足时出现。多个事件页同时满足时，优先执行编号最大的页。";
		if( split!=null ) SplitEvents.conditions(tests,page,split,editField);
		else conditions(tests,page);
		#if editor
		final box = panel("实体","me-graphic");
		final graphicButton = button(box.firstElementChild,"graphic","角色图",() -> pickGraphic(page));
		graphicButton.title = "设置试玩使用的角色图像与朝向";
		final view = button(box,"entity","",() -> pickEntity(page));
		view.title = "打开实体浏览器";
		view.setAttribute("aria-label","选择实体");
		if (page.entityDefUid != null) ui.EventEntityBrowser.renderSelection(view,page.entityDefUid);
		else renderGraphic(view,page);
		#else
		final box = panel("图像","me-graphic");
		final view = button(box,"graphic","",() -> pickGraphic(page));
		view.title = "选择事件图像";
		renderGraphic(view,page);
		#end
		final img = page.graphic;
		final tile:Dynamic = img;
		if (img?.characterId!=null) select(box,"direction",directions,img.direction,v -> change(() -> img.direction=v)).title = "初始朝向";
		if (tile?.tile!=null) input(box,"tile",tile.tile,v->tile.tile=v,"number").title = "图块编号";

		final movement:Movement = {type:"fixed",speed:3,frequency:3,route:[]};
		if (page.movement != null)
			for (k in Reflect.fields(page.movement)) Reflect.setField(movement,k,Reflect.field(page.movement,k));
		function set(k:String,v:Dynamic) change(() -> {
			// Fixed V2 movement may contain only a type. Populate missing speed
			// and frequency when switching to a mode which requires them.
			Reflect.setField(movement,k,v);
			page.movement = movement;
		});
		final moving = panel("自主移动","me-move");
		function mode(label:String,k:String,values:Choices) {
			final l = node(moving,"label","me-option",label);
			select(l,k == "type" ? "movement" : k,values,Reflect.field(movement,k),v -> {
				if (k == "type") set(k,v); else set(k,Std.parseInt(v));
			},k != "type" && movement.type == "fixed");
		}
		mode("类型","type",movements);
		final n = movement.route?.length ?? 0;
		button(moving,"route",n > 0 ? '路线 · $n 步' : "设置路线…",() -> route(movement,steps -> set("route",steps)),movement.type != "custom");
		mode("速度","speed",speeds);
		mode("频率","frequency",frequencies);

		final controls = panel("选项","me-flags");
		for (pair in flags) {
			final k = pair[0];
			checkbox(controls,k,pair[1],Reflect.field(page,k) ?? (k == "walkAnime"),v -> change(() -> Reflect.setField(page,k,v),false));
		}
		select(panel("优先级","me-priority"),"priority",priorities,page.priority ?? "below",v -> change(() -> page.priority=v,false));
		select(panel("触发条件","me-trigger"),"trigger",split==null ? triggers : splitTriggers,page.trigger,
			v -> change(() -> {
				page.trigger=v;
				if( split!=null ) SplitEvents.setTrigger(page);
			},split!=null));
		if( split!=null ) SplitEvents.pageOptions(parent,page,event,split,editField);
	}

	function header(page:EventPage) {
		final top = node(dialog,"div","me-bar me-form");
		EventUi.icon(top,"entity");
		node(top,"strong",null,common ? "公共事件编辑器" : "事件编辑器").id = "mapEventTitle";
		final location = options.library == true ? common ? "公共事件 · "+event.id :
			split!=null ? "地图事件 · "+options.event.entityIid : "事件库 · "+event.id :
			options.level+"   ·   ("+options.x+", "+options.y+")";
		node(top,"span","me-location",location);
		undoButton = button(top,"undo","↶",() -> restore(history,redo));
		undoButton.title = "撤销  Ctrl+Z";
		redoButton = button(top,"redo","↷",() -> restore(redo,history));
		redoButton.title = "重做  Ctrl+Y";
		button(top,"close","×",() -> dialog.close("cancel")).title = "关闭";

		final fields = node(dialog,"div","me-form me-header");
		input(node(fields,"label",null,"名称"),"name",event.name,v -> event.name=v);
		input(node(fields,"label",null,"备注"),"note",event.note,v -> event.note=v);
		if( common && event.pages==null ) {
			SplitEvents.commonHeader(fields,event,split,editField);
			return;
		}
		final pages = event.pages;
		final tools = node(fields,"div","me-actions");
		function emptyPage():EventPage return split!=null ? SplitEvents.blankPage(common) : blank();
		function copiedPage():CopiedPage return common ? commonClipboard : split!=null ? splitClipboard : clipboard;
		button(tools,"new-page","新建事件页",() -> change(() -> {
			pageIndex = pages.length;
			pages.push(emptyPage());
		}));
		var paste:ButtonElement = null;
		button(tools,"copy-page","复制事件页",() -> {
			final entry:CopiedPage = {value:copy(page)};
			#if editor
			entry.projectIid = Editor.ME.project.iid;
			#end
			if( common ) commonClipboard = entry;
			else if( split!=null ) splitClipboard = entry;
			else clipboard = entry;
			paste.disabled = false;
			notify("已复制第 "+(pageIndex+1)+" 页");
		},page==null);
		paste = button(tools,"paste-page","粘贴事件页",() -> change(() -> {
			if( pages.length>0 ) pageIndex++;
			final entry = copiedPage();
			final pasted = copy(entry.value);
			#if editor
			// Entity definition UIDs are local to a single LDtk project.
			if (entry.projectIid != Editor.ME.project.iid) Reflect.deleteField(pasted,"entityDefUid");
			#end
			pages.insert(pageIndex,pasted);
		}),copiedPage()==null);
		paste.title = "复制到当前页后方";
		button(tools,"delete-page","删除事件页",() -> change(() -> {
			pages.splice(pageIndex,1);
			if (pageIndex >= pages.length) pageIndex = pages.length==0 ? 0 : pages.length-1;
		}),common || split==null ? pages.length<=1 : page==null);
		button(tools,"clear-page","清空事件页",() -> change(() -> pages[pageIndex]=emptyPage()),page==null);

		final tabs = node(dialog,"div","me-form me-tabs");
		tabs.setAttribute("role","tablist");
		final bar = node(tabs,"div","me-tab-strip");
		for (i => p in pages) {
			final tab = button(bar,"page",Std.string(i+1),() -> {
				pageIndex = i;
				render();
			});
			tab.dataset.page = Std.string(i);
			tab.setAttribute("role","tab");
			tab.setAttribute("aria-selected",Std.string(i == pageIndex));
			final trigger = Lambda.find(split==null ? triggers : splitTriggers,pair -> pair[0] == p.trigger);
			tab.title = "第 "+(i+1)+" 页 · "+(trigger == null ? p.trigger : trigger[1]);
		}
		function shift(d:Int) change(() -> {
			pages.splice(pageIndex,1);
			pageIndex += d;
			pages.insert(pageIndex,page);
		});
		if( split!=null && !common ) {
			var source:Dynamic = event;
			checkbox(tabs,"enabled","启用",source.enabled==true,v->change(()->source.enabled=v,false));
			input(node(tabs,"label","me-order","执行顺序"),"order",source.order,v->source.order=v,"number");
		}
		else node(tabs,"span","me-hint","同时满足条件时，优先使用编号较大的页");
		button(tabs,"move-page-left","←",() -> shift(-1),pageIndex==0).title = "当前页左移";
		button(tabs,"move-page-right","→",() -> shift(1),pageIndex>=pages.length-1).title = "当前页右移";
	}

	function render() {
		grouping = null;
		final editingCommands = doc.activeElement?.closest(".me-right") != null;
		final scroll = dialog.querySelector(".me-left")?.scrollTop ?? 0;
		dialog.textContent = "";
		final program = common && event.pages==null;
		dialog.classList.toggle("v2-program",program);
		final page = program ? null : event.pages[pageIndex];
		header(page);
		final body = node(dialog,"div","me-body");
		final left = node(body,"div","me-left me-form");
		if( common ) SplitEvents.commonDetails(left,event,split,editField,page);
		else if( page==null ) SplitEvents.pageOptions(left,null,event,split,editField);
		else details(left,page);
		final right = node(body,"section","me-right");
		final title = node(right,"div","me-section-title");
		node(title,"span",null,"执行内容");
		final toolbar = node(title,"div","me-toolbar");
		final content = node(right,"div","me-content");
		final footer = node(dialog,"div","me-form me-footer");
		if (exists && options.library != true)
			button(footer,"delete",options.legacy == true ? "解除绑定" : "删除事件",remove);
		status = node(footer,"div","me-status");
		status.setAttribute("role","status");
		button(footer,"ok","确定",() -> commit("ok")).title = "保存并关闭  Ctrl+S";
		button(footer,"cancel","取消",() -> dialog.close("cancel"));
		button(footer,"apply","应用",() -> commit("apply"));
		notify();
		if( split!=null ) {
			var source:Dynamic = event;
			if( !program && page==null ) {
				node(content,"p","me-hint","此事件没有事件页。可保留位置锚点，或新建事件页来添加指令。");
				button(content,"add-page","新建事件页",()->change(()->event.pages.push(SplitEvents.blankPage(common))));
			}
			else SplitCommands.render(content,program ? source.program : page.commands,{
				db:split, common:common, sourceEntityIid:common ? null : source.entityIid,
				trigger:page?.trigger, toolbar:toolbar, change:change
			});
			if( options.library==true ) notify("确认后请在"+(options.database==true?"数据库应用修改":"事件库保存"));
		}
		else MapCommandList.render(content,page.commands,{
			db:options.db, rows:options.rows ?? [], events:options.events ?? [],
			toolbar:toolbar, change:change, refresh:render
		});
		left.scrollTop = scroll;
		final selected:Dynamic = dialog.querySelector(".me-tab-strip [aria-selected=true]");
		selected?.scrollIntoView({block:"nearest","inline":"nearest"});
		// Keep keyboard shortcuts inside the dialog after a rebuild, including undo/redo.
		if (dialog.open && !busy) {
			final target:Dynamic = editingCommands ? content.querySelector("[tabindex]") : dialog;
			if( target==null ) dialog.focus();
			else target.focus({preventScroll:true});
		}
	}
}
