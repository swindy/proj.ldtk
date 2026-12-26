package rpg;

import haxe.Json;
import js.html.ButtonElement;
import js.html.DialogElement;
import js.html.Document;
import js.html.Element;
import js.html.FormElement;
import js.html.KeyboardEvent;
import js.html.SelectElement;
import js.html.TextAreaElement;
import js.lib.WeakMap;

using StringTools;

private typedef CommandContext = {
	var db:Dynamic;
	var rows:Array<Dynamic>;
	var events:Array<Dynamic>;
	var toolbar:Null<Element>;
	var change:Dynamic;
}

private typedef CommandEntry = {
	var row:Element;
	var list:Array<Dynamic>;
	var index:Int;
}

private typedef Option = {
	var id:String;
	var title:String;
}

private class CommandUi {
	static final names:Dynamic = {
		ShowText:"显示文字", ShowChoices:"显示选项", SetSwitch:"开关操作", SetSelfSwitch:"独立开关操作",
		SetVariable:"变量操作", AddItem:"增减物品", Wait:"等待", If:"条件分支", Transfer:"场所移动",
		Move:"移动事件", Sound:"播放提示音", Common:"公共事件", Shop:"商店处理", Battle:"战斗处理",
		Switch:"开关", SelfSwitch:"独立开关", Variable:"变量等于", VariableAtLeast:"变量至少",
		Item:"持有物品", Actor:"角色在队伍中"
	};
	public static final directions:Dynamic = {down:"下", up:"上", left:"左", right:"右"};
	public static function name(type:String):String return Reflect.field(names, type) ?? type;
	public static function clone(value:Dynamic):Dynamic return Json.parse(Json.stringify(value));

	public static function node(parent:Element, tag:String, ?cls:String, ?text:String):Element {
		var n = parent.ownerDocument.createElement(tag);
		if (cls != null) n.className = "map-commands-" + cls;
		if (text != null) n.textContent = text;
		parent.appendChild(n);
		return n;
	}

	public static function button(parent:Element, cls:String, label:String, fn:Void->Void):ButtonElement {
		var b:ButtonElement = cast node(parent, "button", cls, label);
		b.classList.add(switch cls {
			case "add": "blue";
			case "delete": "red";
			case "confirm": "confirm";
			case "up", "down": "dark";
			default: "gray";
		});
		if (cls == "add") EventUi.icon(b, "add");
		b.type = "button";
		b.onclick = fn;
		return b;
	}

	public static function table(db:Dynamic, key:String):Array<Dynamic> {
		return Reflect.field(db, Reflect.field(Events.tables, key));
	}

	public static function summary(c:Dynamic, ctx:CommandContext):String {
		function lookup(key:String, id:String):String {
			var row:Dynamic = Lambda.find(table(ctx.db, key), r -> r.id == id);
			return row?.name ?? id;
		}
		return switch c.type {
			case "ShowText": c.text;
			case "ShowChoices": c.choices.join(" / ") + " → " + c.key;
			case "SetSwitch", "SetSelfSwitch", "Switch", "SelfSwitch": c.key + " = " + (c.value ? "开" : "关");
			case "SetVariable", "Variable": c.key + " = " + c.value;
			case "VariableAtLeast": c.key + " ≥ " + c.value;
			case "Actor": lookup("actorId", c.actorId);
			case "Item": lookup("itemId", c.itemId) + " ≥ " + c.amount;
			case "AddItem": lookup("itemId", c.itemId) + " " + (c.amount > 0 ? "+" : "") + c.amount;
			case "Wait": c.frames + " 帧";
			case "If": name(c.condition.type) + "  " + summary(c.condition, ctx);
			case "Transfer":
				var target:Dynamic = Lambda.find(ctx.rows, r -> r.iid == c.entityIid && r.levelIid == c.levelIid);
				target == null ? "目标不存在" : target.level + "  (" + target.__grid.join(", ") + ")";
			case "Move": "向" + Reflect.field(directions, c.direction) + "移动一格";
			case "Sound": c.hz + " Hz";
			case "Common":
				var event:Dynamic = Lambda.find(ctx.events, e -> e.id == c.id);
				event?.name == null || event.name == "" ? c.id : event.name;
			case "Shop": lookup("shopId", c.shopId) + " → " + c.key;
			case "Battle": lookup("actorId", c.actorId) + " / " + lookup("troopId", c.troopId) + " → " + c.key;
			default: "";
		}
	}
}

/** 参数窗口只编辑副本，取消和切换类型都不会修改原指令。 */
private class CommandEditor {
	final ctx:CommandContext;
	final original:Dynamic;
	final dialog:DialogElement;
	final form:FormElement;
	final kind:SelectElement;
	final body:Element;
	final accept:Dynamic->Void;
	final getters:Array<Void->Void> = [];
	var draft:Dynamic;

	public function new(doc:Document, ctx:CommandContext, original:Dynamic, accept:Dynamic->Void) {
		this.ctx = ctx;
		this.original = original;
		this.accept = accept;
		dialog = cast CommandUi.node(doc.body, "dialog", "editor");
		EventUi.attach(dialog);
		form = cast CommandUi.node(dialog, "form");
		form.autocomplete = "off";
		var title = original == null ? "添加指令" : "编辑指令";
		dialog.setAttribute("aria-label", title);
		EventUi.icon(CommandUi.node(form, "div", "heading", title), "list");
		kind = selector(field(form, "指令类型"), "commandType", typeOptions(Events.spec.commands), original?.type ?? "ShowText");
		body = CommandUi.node(form, "div", "fields");
		var footer = CommandUi.node(form, "div", "footer");
		var ok:ButtonElement = cast CommandUi.node(footer, "button", "confirm", "确定");
		ok.type = "submit";
		CommandUi.button(footer, "cancel", "取消", () -> dialog.close());
		// 已有分支内容时只能修改判断条件，避免切换类型时丢失子指令。
		if (original?.type == "If" && (original.yes.length > 0 || original.no.length > 0))
			kind.disabled = true;
		kind.onchange = draw;
		draw();
		form.onsubmit = submit;
		dialog.onclose = () -> dialog.remove();
		for (name in ["keyup","keydown","keypress","mousedown","mouseup","wheel","pointerdown","pointerup","contextmenu"])
			dialog.addEventListener(name, e -> e.stopPropagation());
		dialog.onkeydown = (e:KeyboardEvent) -> {
			if (!e.isComposing && (e.ctrlKey || e.metaKey) && (e.key == "Enter" || e.key == "s")) {
				e.preventDefault();
				untyped form.requestSubmit();
			}
		};
		dialog.showModal();
		body.querySelector("textarea, input:not([type=search]), select")?.focus();
	}

	function submit(e:js.html.Event):Void {
		e.preventDefault();
		for (box in body.querySelectorAll("textarea")) {
			var text:TextAreaElement = cast box;
			if (text.value.trim() == "") {
				text.setCustomValidity("请填写内容");
				text.reportValidity();
				return;
			}
		}
		for (read in getters) read();
		dialog.close();
		accept(draft);
	}

	static function field(parent:Element, title:String):Element {
		var label = CommandUi.node(parent, "label", "field");
		CommandUi.node(label, "span", null, title);
		return label;
	}

	static function typeOptions(group:Dynamic):Array<Option> {
		return [for (type in Reflect.fields(group)) {id:type, title:CommandUi.name(type)}];
	}

	static function option(select:SelectElement, id:String, title:String) {
		var el:js.html.OptionElement = cast CommandUi.node(select, "option", null, title);
		el.value = id;
	}

	static function selector(parent:Element, key:String, choices:Array<Option>, value:Dynamic):SelectElement {
		var select:SelectElement = cast CommandUi.node(parent, "select");
		select.name = key;
		select.required = true;
		for (entry in choices) option(select, entry.id, entry.title);
		if (value != null) select.value = Std.string(value);
		return select;
	}

	function picker(label:String, key:String, entries:Array<Option>, value:String, missing:String):SelectElement {
		var wrap = CommandUi.node(body, "div", "picker");
		var query:js.html.InputElement = cast CommandUi.node(wrap, "input");
		query.type = "search";
		query.placeholder = "搜索" + label + "名称或 ID";
		query.setAttribute("aria-label", query.placeholder);
		var select = selector(field(wrap, label), key, [], null);
		function filter(selected:String) {
			var term = query.value.trim().toLowerCase();
			select.textContent = "";
			var found = false;
			for (entry in entries)
				if ((entry.title + " " + entry.id).toLowerCase().indexOf(term) >= 0) {
					option(select, entry.id, entry.title);
					if (entry.id == selected) found = true;
				}
			if (select.options.length == 0)
				option(select, "", entries.length > 0 ? "没有匹配项" : missing);
			else if (found)
				select.value = selected;
			else if (selected != null && term == "" && selected == value) {
				option(select, "", "引用已失效，请重新选择");
				select.value = "";
			}
		}
		query.oninput = () -> filter(select.value);
		filter(value);
		return select;
	}

	function hint(text:String):Void {
		CommandUi.node(body, "div", "hint", text);
	}

	function draw():Void {
		body.textContent = "";
		getters.resize(0);
		var type = kind.value;
		draft = original?.type == type ? CommandUi.clone(original) : {type:type};
		params(draft, Reflect.field(Events.spec.commands, type));
		switch type {
			case "ShowChoices": hint("每行一个选项。第一个选项的结果为 0，第二个为 1，依次递增。");
			case "Shop": hint("购买成功写入 1，取消写入 0，余额不足写入 -1。");
			case "Battle": hint("胜利写入 1，撤退写入 0，战败写入 -1。");
			case "AddItem": hint("填正数获得物品，填负数减少物品。");
			case "Wait": hint("每秒 60 帧。");
		}
	}

	function condition(obj:Dynamic):Void {
		obj.yes ??= [];
		obj.no ??= [];
		var cond = selector(field(body, "判断条件"), "conditionType", typeOptions(Events.spec.conditions), obj.condition?.type ?? "Switch");
		var count = getters.length;
		function redraw() {
			getters.resize(count);
			while (body.lastElementChild != cond.parentElement) body.lastElementChild.remove();
			obj.condition = original?.condition?.type == cond.value ? CommandUi.clone(original.condition) : {type:cond.value};
			params(obj.condition, Reflect.field(Events.spec.conditions, cond.value));
			hint("确定后，在列表的两个分支下分别添加指令。");
		}
		cond.onchange = redraw;
		redraw();
	}

	static function label(type:String, key:String):String {
		return switch key {
			case "key": switch type {
				case "ShowChoices", "Battle", "Shop": "结果变量";
				case "Switch", "SetSwitch": "开关名称";
				case "SelfSwitch", "SetSelfSwitch": "独立开关";
				case "Variable", "VariableAtLeast", "SetVariable": "变量名称";
				default: "名称";
			}
			case "text": "文字";
			case "choices": "选项";
			case "value": "值";
			case "itemId": "物品";
			case "actorId": "角色";
			case "amount": "数量";
			case "frames": "等待帧数";
			case "direction": "方向";
			case "hz": "频率 (Hz)";
			case "shopId": "商店";
			case "troopId": "敌群";
			default: key;
		}
	}

	function inputFor(obj:Dynamic, key:String, type:String):Dynamic {
		var title = label(obj.type, key);
		var current:Dynamic = Reflect.field(obj, key);
		if (Reflect.hasField(Events.tables, key)) {
			var options = [for (r in CommandUi.table(ctx.db, key)) {id:r.id, title:r.name + " · " + r.id}];
			return picker(title, key, options, current, "数据表中没有可选项");
		}
		if (key == "entityIid") {
			var targets = ctx.rows.filter(r -> r.__identifier == "SpawnPoint");
			var options = [for (r in targets) {id:r.iid, title:r.level + "  (" + r.__grid.join(", ") + ")"}];
			var input = picker("传送落点", key, options, current, "请先在目标地图放置 SpawnPoint");
			getters.push(() -> {
				var target:Dynamic = Lambda.find(targets, r -> r.iid == input.value);
				obj.levelIid = target.levelIid;
			});
			return input;
		}
		if (key == "id") {
			var options = [for (e in ctx.events) {id:e.id, title:e.name == null || e.name == "" ? e.id : e.name}];
			return picker("公共事件", key, options, current, "请先创建可调用的事件");
		}
		var wrap = field(body, title);
		if (type == "bool")
			return selector(wrap, key, [{id:"true",title:"开"},{id:"false",title:"关"}], current ?? true);
		if (type == "direction")
			return selector(wrap, key, [for (dir in ["down","up","left","right"]) {id:dir, title:Reflect.field(CommandUi.directions, dir)}], current);
		if (key == "text" || type == "choices") {
			var input:TextAreaElement = cast CommandUi.node(wrap, "textarea");
			input.value = type == "choices" ? (current ?? ["是","否"]).join("\n") : current ?? "";
			input.placeholder = type == "choices" ? "每行填写一个选项" : "输入显示给玩家的文字";
			input.oninput = () -> input.setCustomValidity("");
			return input;
		}
		var input:js.html.InputElement = cast CommandUi.node(wrap, "input");
		input.type = type == "int" ? "number" : "text";
		if (type == "int") {
			var bounds = switch key {
				case "frames": [0,36000,60];
				case "hz": [60,4000,440];
				default: [obj.type == "Item" ? 1 : -2147483648,2147483647,1];
			};
			input.min = Std.string(bounds[0]);
			input.max = Std.string(bounds[1]);
			input.value = Std.string(current ?? bounds[2]);
		} else {
			input.value = current ?? switch obj.type {
				case "SelfSwitch", "SetSelfSwitch": "A";
				case "ShowChoices": "choice";
				case "Shop", "Battle": "result";
				default: "";
			};
			input.pattern = ".*\\S.*";
		}
		return input;
	}

	function params(obj:Dynamic, shape:Dynamic):Void {
		for (key in Reflect.fields(shape)) {
			var type:String = Reflect.field(shape, key);
			if (type == "commands" || key == "levelIid") continue;
			if (type == "condition") {
				condition(obj);
				continue;
			}
			var input = inputFor(obj, key, type);
			input.required = true;
			input.name = key;
			getters.push(() -> {
				var value:String = input.value;
				var parsed:Dynamic = switch type {
					case "bool": value == "true";
					case "int": input.valueAsNumber;
					case "choices": [for (line in value.split("\n")) if (line.trim() != "") line.trim()];
					default: value;
				}
				Reflect.setField(obj, key, parsed);
			});
		}
	}
}

/** 命令行引用实际所在的分支列表，移动和粘贴只作用于该列表。 */
class MapCommandList {
	static final selections = new WeakMap<Dynamic>();
	static var clipboard:Dynamic;
	final parent:Element;
	final area:Element;
	final commands:Array<Dynamic>;
	final ctx:CommandContext;
	final entries:Array<CommandEntry> = [];
	final editButton:ButtonElement;
	final copyButton:ButtonElement;
	final pasteButton:ButtonElement;
	final up:ButtonElement;
	final down:ButtonElement;
	final del:ButtonElement;
	var selected:Null<CommandEntry>;

	public static function render(parent:Dynamic, commands:Array<Dynamic>, ctx:Dynamic):Void {
		new MapCommandList(parent, commands, ctx);
	}

	function new(parent:Element, commands:Array<Dynamic>, ctx:CommandContext) {
		this.parent = parent;
		this.commands = commands;
		this.ctx = ctx;
		parent.textContent = "";
		if (ctx.toolbar != null) ctx.toolbar.textContent = "";
		var bar = CommandUi.node(ctx.toolbar ?? parent, "div", "toolbar");
		area = CommandUi.node(parent, "div", "list");
		area.tabIndex = 0;
		area.setAttribute("aria-label", "执行内容");
		CommandUi.button(bar, "add", "指令", () -> add(commands, commands.length)).title = "在末尾添加指令";
		editButton = CommandUi.button(bar, "edit", "编辑", modify);
		copyButton = CommandUi.button(bar, "copy", "复制", copy);
		pasteButton = CommandUi.button(bar, "paste", "粘贴", paste);
		pasteButton.disabled = clipboard == null;
		up = CommandUi.button(bar, "up", "↑", () -> move(-1));
		down = CommandUi.button(bar, "down", "↓", () -> move(1));
		del = CommandUi.button(bar, "delete", "删除", remove);
		up.title = "上移指令";
		down.title = "下移指令";
		del.title = "删除选中的指令及其子分支";
		rows(commands, 0);
		var last = selections.get(commands);
		select(Lambda.find(entries, row -> row.list[row.index] == last) ?? entries[0]);
		area.onkeydown = onKey;
	}

	function mutate(fn:Void->Dynamic) {
		var container = parent.closest("dialog") ?? parent;
		var change:Void->Void = () -> {
			var next = fn();
			if (next == null) selections.delete(commands);
			else selections.set(commands, next);
		};
		ctx.change(change, true, null);
		var focus:Dynamic = container.querySelector(".map-commands-list");
		focus?.focus({preventScroll:true});
	}

	function add(list:Array<Dynamic>, index:Int) {
		new CommandEditor(parent.ownerDocument, ctx, null, value -> mutate(() -> {
			list.insert(index, value);
			return value;
		}));
	}

	function modify() {
		var entry = selected;
		if (entry == null) return;
		new CommandEditor(parent.ownerDocument, ctx, entry.list[entry.index], value -> mutate(() -> entry.list[entry.index] = value));
	}

	function move(step:Int) {
		if (selected == null) return;
		var list = selected.list, index = selected.index;
		var dest = index + step;
		if (dest < 0 || dest >= list.length) return;
		mutate(() -> {
			var command = list.splice(index, 1)[0];
			list.insert(dest, command);
			return command;
		});
	}

	function remove() {
		if (selected == null) return;
		var list = selected.list, index = selected.index;
		mutate(() -> {
			list.splice(index, 1);
			return list[index] ?? list[index-1];
		});
	}

	function copy() {
		if (selected == null) return;
		clipboard = CommandUi.clone(selected.list[selected.index]);
		pasteButton.disabled = false;
	}

	function paste() {
		if (clipboard == null) return;
		var list = selected?.list ?? commands;
		var index = selected == null ? list.length : selected.index + 1;
		mutate(() -> {
			var entry = CommandUi.clone(clipboard);
			list.insert(index, entry);
			return entry;
		});
	}

	function select(item:Null<CommandEntry>) {
		selected?.row.classList.remove("is-selected");
		selected = item;
		if (item != null) {
			selections.set(commands, item.list[item.index]);
			item.row.classList.add("is-selected");
			var row:Dynamic = item.row;
			row.scrollIntoView({block:"nearest"});
		}
		editButton.disabled = copyButton.disabled = del.disabled = item == null;
		up.disabled = item == null || item.index == 0;
		down.disabled = item == null || item.index == item.list.length - 1;
	}

	function rows(list:Array<Dynamic>, depth:Int) {
		function line(kind:String) {
			var row = CommandUi.node(area, "div", kind);
			row.style.paddingLeft = (12 + depth * 20) + "px";
			return row;
		}
		for (index in 0...list.length) {
			var command = list[index];
			var row = line("row");
			row.setAttribute("data-type", command.type);
			var entry = {row:row, list:list, index:index};
			entries.push(entry);
			CommandUi.node(row, "span", "diamond", "◆");
			CommandUi.node(row, "b", null, CommandUi.name(command.type));
			var text = CommandUi.summary(command, ctx);
			CommandUi.node(row, "span", "summary", text);
			row.title = text;
			row.onclick = () -> {
				select(entry);
				var target:Dynamic = area;
				target.focus({preventScroll:true});
			};
			row.ondblclick = () -> { select(entry); modify(); };
			if (command.type == "If") {
				rows(command.yes, depth + 1);
				line("branch").textContent = "◇ 否则";
				rows(command.no, depth + 1);
				line("branch").textContent = "◇ 分支结束";
			}
		}
		var empty = line("empty");
		var append = CommandUi.button(empty, "append", "◇  添加指令", () -> add(list, list.length));
		append.title = "在此处添加指令";
		empty.onclick = (e:js.html.MouseEvent) -> { if (e.target == empty) append.click(); };
	}

	function onKey(e:KeyboardEvent):Void {
		if (e.target != area || e.isComposing) return;
		var ctrl = e.ctrlKey || e.metaKey;
		switch e.key {
			case "c","C" if (ctrl): copy();
			case "v","V" if (ctrl): paste();
			case "Enter": if (selected != null) modify() else add(commands, 0);
			case "Insert": add(selected?.list ?? commands, selected?.index ?? 0);
			case "Delete": remove();
			case "ArrowDown", "ArrowUp":
				var step = e.key == "ArrowDown" ? 1 : -1;
				var next = entries[entries.indexOf(selected) + step];
				if (e.altKey) move(step);
				else if (next != null) select(next);
			default: return;
		}
		e.preventDefault();
		e.stopPropagation();
	}
}
