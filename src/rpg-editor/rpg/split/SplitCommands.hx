package rpg.split;

import js.Syntax;
import js.lib.Error;
import js.lib.Object;
import js.lib.WeakMap;

using Lambda;

private typedef CommandEntry = {items:Array<Dynamic>,index:Int,row:Dynamic};
private typedef Branch = {owner:Dynamic,key:String,label:String};

/** Choices write an index to a variable. Only If owns subprograms and
    both sides must remain arrays. */
class SplitCommands {
	static final labels:Dynamic = {
		ShowText:"显示文字", ShowDialogue:"显示对白", ShowChoices:"显示选项",
		If:"条件分支", Common:"调用公共事件", CallCommon:"调用公共事件", SetFlag:"设置标志",
		SetSwitch:"设置开关", SetSelfSwitch:"设置独立开关", SetVariable:"设置变量", AddVariable:"增减变量",
		AddItem:"增减物品", AddGold:"增减金钱", AddFood:"增减粮草", AddExperience:"增加经验",
		AddActor:"加入角色", RemoveActor:"移除角色", Roster:"队伍管理", LevelUp:"队伍升级",
		ScalePartyHealth:"按比例调整兵力", RecoverParty:"队伍恢复",
		Battle:"开始战斗", Shop:"打开商店或旅店", SaveGame:"保存游戏",
		Transfer:"传送到实体", TransferSlot:"传送到槽位", ReturnToParent:"返回上层", Move:"移动",
		Wait:"等待", Sound:"播放音效", ScreenEffect:"画面效果", ShowPicture:"显示图片",
		HidePicture:"隐藏图片", InputSequence:"方向键输入"
	};
	public static final conditionLabels:Dynamic = {
		Switch:"开关", SelfSwitch:"独立开关", Variable:"变量等于", VariableAtLeast:"变量不小于",
		Item:"持有物品", Actor:"在队伍中", Recruited:"已招募", CanRemoveActor:"可以移除角色",
		Alive:"角色存活", Leader:"领队", PartySpace:"队伍剩余位置", PartySizeAtLeast:"队伍人数不少于",
		Gold:"金钱不少于", Food:"粮草不少于", Region:"所在区域", SourceEntity:"来源实体",
		ReturnStack:"返回层数", ReturnLevel:"返回关卡", Any:"任一条件组", Not:"条件取反", Flag:"标志开关"
	};
	static final selections = new WeakMap<Dynamic>();
	static var clipboard:Dynamic;

	public static function kind(c:Dynamic):String
		return c.type=="Transfer" && c.targetSlot!=null ? "TransferSlot" : c.type;

	public static function caption(type:String):String
		return Reflect.hasField(labels,type) ? Reflect.field(labels,type) : type;

	public static function branches(c:Dynamic):Array<Branch>
		return c.type=="If" ? [{owner:c,key:"yes",label:"满足条件"},{owner:c,key:"no",label:"否则"}] : [];

	static function firstId(db:Dynamic,table:String):String
		return db.related(table)[0]?.id ?? "";

	static function flag(db:Dynamic):String {
		final id = firstId(db,"events/flags");
		return id=="" ? "switch" : id;
	}

	public static function target(db:Dynamic,landing=true):{levelIid:String,entityIid:String} {
		final row:Dynamic = SplitEventValidation.targets(db).find((r:Dynamic)->r.entityIid && (!landing || Syntax.strictNeq(r.landing,false)));
		return {levelIid:row?.levelIid ?? "",entityIid:row?.entityIid ?? ""};
	}

	public static function condition(type:String,db:Dynamic):Dynamic {
		return switch type {
			case "Switch": {type:type,key:flag(db),value:true};
			case "Flag": {type:type,id:firstId(db,"events/flags"),value:true};
			case "SelfSwitch": {type:type,key:"A",value:true};
			case "Variable","VariableAtLeast": {type:type,key:"response",value:0};
			case "Item": {type:type,itemId:firstId(db,"inventory/items"),amount:1};
			case "Actor","Recruited","CanRemoveActor","Alive","Leader":
				 {type:type,actorId:firstId(db,"actors/actors")};
			case "PartySpace","PartySizeAtLeast","Gold","Food": {type:type,amount:1};
			case "Region": {type:type,id:0};
			case "SourceEntity": {type:type,entityIid:target(db,false).entityIid};
			case "ReturnStack": {type:type,min:1};
			case "ReturnLevel": {type:type,levelIid:target(db,false).levelIid};
			case "Any": {type:type,branches:[[condition("Switch",db)]]};
			case "Not": {type:type,condition:condition("Switch",db)};
			default: throw new Error("不支持的条件 · "+type);
		}
	}

	public static function templates(ctx:Dynamic):Dynamic {
		final db:Dynamic = ctx.db;
		function first(table:String) return firstId(db,table);
		final formation:Array<String> = db.related("system/new-game")[0]?.formation;
		final actorId = (formation==null ? null : formation[0]) ?? first("actors/actors");
		final flag = flag(db);
		final image:Dynamic = (db.related("resources/images"):Array<Dynamic>).find((r:Dynamic)->r.path?.endsWith(".png"));
		final picture = image?.path ?? "";
		final choices:Dynamic = {
			ShowText:{type:"ShowText",text:""},
			ShowDialogue:{type:"ShowDialogue",dialogueId:first("text/dialogues")},
			ShowChoices:{type:"ShowChoices",choices:["确定","取消"],key:"response"},
			If:{type:"If",condition:condition("Switch",db),yes:[],no:[]},
			Common:{type:"Common",id:first("events/common-events")},
			SetSwitch:{type:"SetSwitch",key:flag,value:true},
			SetSelfSwitch:{type:"SetSelfSwitch",key:"A",value:true},
			SetVariable:{type:"SetVariable",key:"response",value:0},
			AddVariable:{type:"AddVariable",key:"response",value:1},
			AddItem:{type:"AddItem",itemId:first("inventory/items"),amount:1},
			AddGold:{type:"AddGold",amount:1}, AddFood:{type:"AddFood",amount:1},
			AddExperience:{type:"AddExperience",amount:1},
			AddActor:{type:"AddActor",actorId:actorId}, RemoveActor:{type:"RemoveActor",actorId:actorId},
			Roster:{type:"Roster",key:"rosterResult"}, LevelUp:{type:"LevelUp"},
			ScalePartyHealth:{type:"ScalePartyHealth",percent:100}, RecoverParty:{type:"RecoverParty"},
			Battle:{type:"Battle",actorId:actorId,troopId:first("battle/troops"),useParty:true,key:"battle_result"},
			Shop:{type:"Shop",shopId:first("inventory/shops"),key:"shopResult"},
			SaveGame:{type:"SaveGame"},
			Transfer:null,
			TransferSlot:{type:"TransferSlot",slot:0}, ReturnToParent:{type:"ReturnToParent"},
			Move:{type:"Move",direction:"down"}, Wait:{type:"Wait",frames:30}, Sound:{type:"Sound",hz:440},
			ScreenEffect:{type:"ScreenEffect",kind:"flash",frames:12,color:"#ffffff",strength:0.5},
			ShowPicture:{type:"ShowPicture",path:picture}, HidePicture:{type:"HidePicture"},
			InputSequence:{type:"InputSequence",directions:["up","down"],key:"sequenceResult",frames:256,text:"请依次输入方向。"}
		};
		// Avoid reading external levels until the direct transfer is selected.
		Object.defineProperty(choices,"Transfer",{
			enumerable:true,configurable:true,
			get:()->Object.assign({type:"Transfer"},target(db))
		});
		return choices;
	}

	public static function summary(c:Dynamic,db:Dynamic):Dynamic {
		function ref(table:String,id:String):String {
			final name:Dynamic = db.find(table,id)?.name;
			return name ? name : id ?? "";
		}
		final on = c.value ? "开" : "关";
		final direction = ["up"=>"上","down"=>"下","left"=>"左","right"=>"右"];
		function test(t:Dynamic):String {
			if (t==null) return "";
			final label:String = Reflect.field(conditionLabels,t.type) ?? t.type;
			return switch t.type {
				case "Any": label+" · "+t.branches.length+" 组";
				case "Not": "非（"+test(t.condition)+"）";
				case "Switch","SelfSwitch","Flag": label+" "+ref("events/flags",t.id ?? t.key)+" = "+(t.value?"开":"关");
				case "Variable","VariableAtLeast": t.key+(t.type=="Variable"?" = ":" ≥ ")+t.value;
				case "Item": ref("inventory/items",t.itemId)+" × "+t.amount;
				default: [label,t.actorId ? ref("actors/actors",t.actorId) : t.amount ?? t.min ?? t.id ?? t.entityIid ?? t.levelIid].join(" ");
			}
		}
		return switch kind(c) {
			case "ShowText": c.text;
			case "ShowDialogue":
				final row:Dynamic = db.find("text/dialogues",c.dialogueId);
				row?.eventId ? c.dialogueId+" → 公共事件 · "+ref("events/common-events",row.eventId) : row?.text ? row.text : c.dialogueId;
			case "ShowChoices": (c.choices ?? []).join(" / ")+" → "+c.key;
			case "CallCommon","Common": ref("events/common-events",c.id);
			case "SetFlag","SetSwitch": ref("events/flags",c.id ?? c.key)+" = "+on;
			case "SetSelfSwitch": c.key+" = "+on;
			case "SetVariable","AddVariable": c.key+(c.type=="SetVariable"?" = ":" += ")+c.value;
			case "AddItem": ref("inventory/items",c.itemId)+" × "+c.amount;
			case "AddActor","RemoveActor": ref("actors/actors",c.actorId)+(c.reserve?" · 后备":"");
			case "Battle": ref("battle/troops",c.troopId)+" → "+c.key;
			case "Shop": ref("inventory/shops",c.shopId)+" → "+c.key;
			case "Roster": "→ "+c.key;
			case "If": test(c.condition);
			case "TransferSlot": "槽位 "+(c.targetSlot ?? c.slot);
			case "Transfer":
				final row:Dynamic = (db.related("events/map-events"):Array<Dynamic>).find((r:Dynamic)->r.entityIid==c.entityIid);
				row?.name ? row.name : c.entityIid;
			case "Move": direction.get(c.direction);
			case "InputSequence": [for (d in (c.directions ?? [] :Array<Dynamic>)) direction.get(d)].join(" ")+" → "+c.key;
			case "Wait": c.frames+" 帧";
			case "Sound": c.hz+" Hz";
			case "ScreenEffect": (Reflect.field(SplitEventFields.effects,c.kind) ?? c.kind)+" · "+c.frames+" 帧";
			case "ScalePartyHealth": c.percent+"%";
			case "ShowPicture": c.path;
			default: c.amount ?? c.name ?? c.id ?? "";
		}
	}

	static inline function clone(value:Dynamic):Dynamic return Syntax.code("structuredClone({0})",value);

	static function node(parent:Dynamic,tag:String,?cls:String,?text:Dynamic):Dynamic
		return EventUi.node(parent,tag,cls==null ? null : "map-commands-"+cls,text);

	static function button(parent:Dynamic,cls:String,label:String,fn:Dynamic,color="gray"):Dynamic {
		final el = node(parent,"button",cls,label);
		el.classList.add(color);
		el.type = "button";
		el.onclick = fn;
		return el;
	}

	static function editor(doc:Dynamic,ctx:Dynamic,original:Dynamic,accept:Dynamic->Void) {
		final choices = templates(ctx);
		final kinds = Object.keys(choices);
		final type = original!=null ? kind(original) : kinds[0];
		final title = original!=null ? "编辑指令" : "添加指令";
		final dialog = node(doc.body,"dialog","editor");
		dialog.classList.add("event-window","split-commands");
		dialog.setAttribute("aria-label",title);
		dialog.onclose = ()->dialog.remove();
		final form = node(dialog,"form");
		form.autocomplete = "off";
		node(form,"div","heading",title);
		final label = node(form,"label","field");
		node(label,"span",null,"指令类型");
		final picker = node(label,"select");
		picker.name = "commandType";
		if (!kinds.contains(type)) kinds.push(type);
		for (key in kinds) node(picker,"option",null,caption(key)).value = key;
		picker.value = type;
		// Changing type must never silently discard existing branch commands.
		if (original!=null && branches(original).exists(b->Reflect.field(b.owner,b.key)?.length>0)) picker.disabled = true;
		final body:Dynamic = node(form,"div","fields");
		final footer = node(form,"div","footer");
		button(footer,"confirm","确定",null,"confirm").type = "submit";
		button(footer,"cancel","取消",()->dialog.close());
		var draft:Dynamic = null;
		function draw() {
			body.replaceChildren();
			draft = clone(original!=null && picker.value==type ? original : Reflect.field(choices,picker.value));
			final transfers = ["Transfer","TransferSlot"];
			if (original!=null && picker.value!=type && transfers.contains(type) && transfers.contains(picker.value)) {
				// Changing the target form keeps the behavior on arrival.
				final copy = clone(original);
				for (key in ["type","targetSlot","slot","levelIid","entityIid"]) Reflect.deleteField(copy,key);
				Object.assign(draft,copy);
			}
			final skip = ["type"].concat([for (branch in branches(draft)) branch.key]);
			if (draft.type=="ShowChoices")
				node(body,"p","hint","结果变量记录选项序号，从 0 开始。按 Esc 取消时为 -1。可在后续「条件分支」中用「变量等于」判断。");
			final fields = SplitEventFields.render(body,draft,{
				db:ctx.db,skip:skip,sourceEntityIid:ctx.sourceEntityIid,program:ctx.program
			});
			if (skip.length>1) node(body,"p","hint","在执行内容列表中分别编辑各分支的指令。");
			else if (!fields.childElementCount) node(body,"p","hint","此指令无需参数。");
		}
		picker.onchange = draw;
		draw();
		form.onsubmit = (e:Dynamic)->{
			e.preventDefault();
			if (draft.type=="ShowText") {
				final text = body.querySelector("[name=text]");
				if (!text.value.trim()) {
					text.setCustomValidity("请填写内容");
					text.reportValidity();
					text.addEventListener("input",()->text.setCustomValidity(""),{once:true});
					return;
				}
				draft.text = text.value;
			}
			if (!form.reportValidity()) return;
			dialog.close();
			accept(draft);
		};
		EventUi.isolate(dialog);
		dialog.onkeydown = (e:Dynamic)->{
			if (!e.isComposing && (e.ctrlKey || e.metaKey) && ["s","Enter"].contains(e.key)) {
				e.preventDefault();
				form.requestSubmit();
			}
		};
		dialog.showModal();
		body.querySelector("textarea, input:not([type=search]), select")?.focus();
	}

	public static function render(parent:Dynamic,commands:Array<Dynamic>,ctx:Dynamic):Void {
		ctx = Object.assign({},ctx,{program:commands});
		final doc = parent.ownerDocument;
		final container = parent.closest("dialog") ?? parent;
		final bar = node(ctx.toolbar ?? parent,"div","toolbar");
		final list = node(parent,"div","list");
		list.tabIndex = 0;
		list.setAttribute("aria-label","执行内容");
		final entries:Array<CommandEntry> = [];
		final targets:Array<Dynamic> = [];
		var selected:CommandEntry = null;
		var pasteButton:Dynamic = null;
		function mutate(fn:Void->Dynamic) {
			ctx.change(()->{ selections.set(commands,fn()); });
			container.querySelector(".map-commands-list")?.focus({preventScroll:true});
		}
		function insert(items:Array<Dynamic>,index:Int,command:Dynamic):Dynamic {
			items.insert(index,command);
			return command;
		}
		function add(items:Array<Dynamic>,index:Int) {
			editor(doc,ctx,null,c->mutate(()->insert(items,index,c)));
		}
		function edit() {
			if (selected==null) return;
			final items = selected.items, index = selected.index;
			editor(doc,ctx,items[index],c->mutate(()->items[index]=c));
		}
		function move(step:Int) {
			if (selected==null) return;
			final items = selected.items, index = selected.index;
			if (index+step>=0 && index+step<items.length)
				mutate(()->insert(items,index+step,items.splice(index,1)[0]));
		}
		function remove() {
			if (selected==null) return;
			final items = selected.items, index = selected.index;
			mutate(()->{
				items.splice(index,1);
				return items[index] ?? items[index-1];
			});
		}
		function copy() {
			if (selected==null) return;
			clipboard = clone(selected.items[selected.index]);
			pasteButton.disabled = false;
			for (b in targets) b.hidden = false;
		}
		function paste() {
			if (pasteButton.disabled) return;
			mutate(()->insert(selected?.items ?? commands,selected!=null ? selected.index+1 : commands.length,clone(clipboard)));
		}
		button(bar,"add","＋ 指令",()->add(commands,commands.length),"blue").title = "在末尾添加指令";
		final editButton = button(bar,"edit","编辑",edit);
		final copyButton = button(bar,"copy","复制",copy);
		pasteButton = button(bar,"paste","粘贴",paste);
		pasteButton.disabled = clipboard==null;
		final up = button(bar,"up","↑",()->move(-1),"dark");
		final down = button(bar,"down","↓",()->move(1),"dark");
		up.title = "上移指令";
		down.title = "下移指令";
		final del = button(bar,"delete","删除",remove,"red");
		del.title = "删除指令及其子分支";

		function select(entry:CommandEntry) {
			selected?.row.classList.remove("is-selected");
			selected = entry;
			if (entry!=null) {
				selections.set(commands,entry.items[entry.index]);
				entry.row.classList.add("is-selected");
				entry.row.scrollIntoView({block:"nearest"});
			}
			editButton.disabled = copyButton.disabled = del.disabled = entry==null;
			up.disabled = entry==null || entry.index==0;
			down.disabled = entry==null || entry.index==entry.items.length-1;
		}

		function rows(items:Array<Dynamic>,depth:Int,?branch:Branch):Void {
			function line(cls:String):Dynamic {
				final row = node(list,"div",cls);
				row.style.paddingLeft = 12+depth*18+"px";
				return row;
			}
			for (index => c in items) {
				final row = line("row");
				final entry = {items:items,index:index,row:row};
				entries.push(entry);
				row.dataset.type = kind(c);
				node(row,"span","diamond","◆");
				node(row,"b",null,caption(kind(c)));
				final text = summary(c,ctx.db);
				node(row,"span","summary",text);
				row.title = text ?? "";
				row.onclick = ()->{ select(entry); list.focus({preventScroll:true}); };
				row.ondblclick = ()->{ select(entry); edit(); };
				button(row,"insert","插入",(e:Dynamic)->{
					e.stopPropagation();
					add(items,index);
				},"dark").title = "在当前指令之前插入 · Insert";
				final children = branches(c);
				for (child in children) {
					line("branch").textContent = "◇ "+child.label;
					rows(Reflect.field(child.owner,child.key) ?? [],depth+1,child);
				}
				if (children.length>0) line("branch").textContent = "◇ 结束";
			}
			final empty = line("empty");
			function append(c:Dynamic) {
				mutate(()->{
					if (branch!=null && Reflect.field(branch.owner,branch.key)==null) Reflect.setField(branch.owner,branch.key,items);
					return insert(items,items.length,c);
				});
			}
			button(empty,"append","◇  添加指令",()->editor(doc,ctx,null,append));
			if (branch!=null) {
				final b = button(empty,"paste-here","粘贴到此处",()->append(clone(clipboard)),"dark");
				b.hidden = pasteButton.disabled;
				targets.push(b);
			}
		}
		rows(commands,0);
		final last = selections.get(commands);
		select(entries.find(e->e.items[e.index]==last) ?? entries[0]);
		list.onkeydown = (e:Dynamic)->{
			if (e.target!=list || e.isComposing) return;
			final ctrl = e.ctrlKey || e.metaKey;
			if (ctrl && e.key.toLowerCase()=="c") copy();
			else if (ctrl && e.key.toLowerCase()=="v") paste();
			else if (e.key=="Insert") add(selected?.items ?? commands,selected?.index ?? 0);
			else if (e.key=="Delete") remove();
			else if (e.key=="Enter") selected!=null ? edit() : add(commands,0);
			else if (e.key=="ArrowUp" || e.key=="ArrowDown") {
				final step = e.key=="ArrowUp" ? -1 : 1;
				final next = entries[entries.indexOf(selected)+step];
				if (e.altKey) move(step);
				else if (next!=null) select(next);
			} else return;
			e.preventDefault();
			e.stopPropagation();
		};
	}
}
