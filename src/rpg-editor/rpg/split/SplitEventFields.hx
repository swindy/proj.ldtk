package rpg.split;

import js.Syntax;
import js.lib.Map;
import js.lib.Object;
import js.lib.Set;
import rpg.EventUi.node;

using Lambda;

private typedef Option = {id:Dynamic,text:String};
private typedef Modify = (Void->Void)->Void;

/** Edits the command or page in place. A render owns a lazy destination index
    shared by all of its nested controls. */
class SplitEventFields {
	static final labels:Dynamic = EventUi.asset("split-fields.json");
	static final protocol:Dynamic = EventUi.asset("events-v1.json");
	static final words:Dynamic = {
		min:"最少", max:"最多", branches:"任一条件组", condition:"条件", conditions:"同时满足",
		to:"终点", face:"朝向", selection:"选取规则", includeExtraCells:"包含附加格", tile:"图块编号",
		parentPlace:"上级地点", globalX:"全局 X", troopId:"敌群", shopId:"商店或旅店",
		choices:"选项", result:"结果变量", randomMax:"额外随机上限", percent:"百分比",
		reserve:"加入后备", protectedActors:"不可移除角色", useParty:"全队出战", defeatRecovery:"战败恢复（%）",
		hz:"频率（Hz）", frames:"帧数", color:"颜色", strength:"强度", dialogueWindow:"对话窗口",
		directions:"按键顺序", clearReturns:"清空返回记录", returnPoint:"返回点", returnPoints:"返回点列表",
		arrivalRules:"抵达规则", setSwitches:"设置开关", anchorKey:"锚点", point:"位置",
		toLevelIid:"目标关卡限制", redirect:"改为传送到", deploy:"部署角色", entryDirection:"进入方向",
		dx:"X 偏移", dy:"Y 偏移", sourceYBelow:"出发点 Y 小于", chanceOneIn:"触发概率分母", pressOnly:"仅按下时",
		facing:"面向", walkSheet:"行走图", partyIndex:"队伍序号", levelIid:"关卡", entityIid:"实体"
	};
	static final references:Dynamic = {
		actorId:"actors/actors", itemId:"inventory/items", dialogueId:"text/dialogues", flagId:"events/flags",
		shopId:"inventory/shops", troopId:"battle/troops", protectedActors:"actors/actors",
		eventId:"events/common-events", commonEventId:"events/common-events", skillId:"skills/skills"
	};
	static final ids:Dynamic = {Common:"events/common-events", CallCommon:"events/common-events", Flag:"events/flags", SetFlag:"events/flags"};
	static final directions:Dynamic = {down:"下",left:"左",right:"右",up:"上"};
	public static final effects:Dynamic = {flash:"闪光",shake:"震动",fadeIn:"淡入",fadeOut:"淡出",tint:"着色"};
	static final choices:Dynamic = {
		direction:directions, directions:directions, facing:directions, entryDirection:directions,
		range:{self:"脚下",front:"前方"}, phase:{beforeStep:"移动前",afterStep:"移动后"},
		returnFacing:{entry:"进入方向",opposite:"反向"}
	};
	static final limits:Dynamic = {
		int:[-2147483648,2147483647], nonnegative:[0,2147483647], randomMax:[0,2147483646],
		duration:[1,36000], percent:[1,100], partyCount:[1,7], opacity:[0,1]
	};
	static final resultTypes = ["ShowChoices","Battle","Roster","Shop","InputSequence"];
	static final variableKeys = resultTypes.concat(["SetVariable","AddVariable","Variable","VariableAtLeast"]);
	static final transferOptions:Dynamic = {arrivalRules:[],setSwitches:{}};
	static final optional:Dynamic = {
		AddActor:{reserve:false}, AddGold:{randomMax:0,result:"gain"}, Roster:{protectedActors:[]},
		Battle:{useParty:true,defeatRecovery:100}, ScreenEffect:{color:"#ffffff",strength:0.5},
		ShowPicture:{dialogueWindow:{x:0,y:160,width:256,height:80}},
		ReturnToParent:transferOptions,
		Transfer:{mode:"entry",returnFacing:"entry",clearReturns:true,returnPoint:null,returnPoints:[],arrivalRules:[],setSwitches:{}}
	};

	static final ruleOptions:Dynamic = {
		conditions:[],toLevelIid:null,entryDirection:"down",sourceYBelow:1,redirect:null,
		x:0,y:0,dx:0,dy:0,direction:"down",setSwitches:{},deploy:null
	};
	static final lists = ["tags","anchors","candidates","branches","conditions","choices",
		"directions","protectedActors","returnPoints","arrivalRules"];
	static var nextId = 0;

	final root:Dynamic;
	final db:Dynamic;
	final sourceEntityIid:String;
	final program:Array<Dynamic>;
	final skip:Array<String>;
	final change:Dynamic;
	var index:Array<Dynamic>;

	public static function render(parent:Dynamic,draft:Dynamic,?ctx:Dynamic):Dynamic {
		final editor = new SplitEventFields(parent,ctx);
		editor.draw(editor.root,draft,ctx?.prefix ?? "","",0);
		return editor.root;
	}

	function new(parent:Dynamic,ctx:Dynamic) {
		root = node(parent,"div","se-fields");
		db = ctx?.db;
		sourceEntityIid = ctx?.sourceEntityIid;
		program = ctx?.program;
		skip = ctx?.skip ?? ([]:Array<String>);
		change = ctx?.change ?? ((fn:Void->Void)->fn());
	}

	static function lookup(map:Dynamic,key:String):Dynamic
		return map!=null && Reflect.hasField(map,key) ? Reflect.field(map,key) : null;

	static function title(key:String):String return lookup(words,key) ?? lookup(labels,key) ?? key;

	static function button(p:Dynamic,label:String,tip:String,fn:Void->Void):Dynamic {
		final b:Dynamic = node(p,"button","dark",label);
		b.type = "button";
		b.title = tip;
		b.setAttribute("aria-label",tip);
		b.onclick = fn;
		return b;
	}

	function rows(table:String):Array<Dynamic> return table!=null && db!=null ? db.related(table) : [];
	function targets():Array<Dynamic> return index ??= SplitEventValidation.targets(db);
	function entity(iid:String):Dynamic return targets().find((t:Dynamic)->t.entityIid==iid);

	// Searching never changes the bound reference. Keep unknown values visible.
	function picker(p:Dynamic,entries:Array<Option>,value:Dynamic,label:String,edit:(Dynamic,Dynamic)->Void):Dynamic {
		var search:Dynamic = null;
		if (entries.length>40) {
			search = node(p,"input");
			search.type = "search";
			search.placeholder = "搜索"+label+"或编号";
			search.setAttribute("aria-label",search.placeholder);
		}
		final select:Dynamic = node(p,"select");
		select.required = true;
		var current:Dynamic = value;
		function filter() {
			final q:String = search?.value.trim().toLowerCase() ?? "";
			final fragment:Dynamic = root.ownerDocument.createDocumentFragment();
			var found = false;
			for (entry in entries) {
				if (q!="" && !StringTools.contains(entry.text.toLowerCase(),q)) continue;
				if (Syntax.strictEq(entry.id,current)) found = true;
				node(fragment,"option",null,entry.text).value = entry.id;
			}
			if (!found) {
				final choice = node(fragment,"option",null,q!="" ? "请选择匹配项" : current ? current : "请选择");
				choice.value = q!="" ? "" : current ?? "";
				fragment.prepend(choice);
			}
			select.replaceChildren(fragment);
			select.value = !found && q!="" ? "" : current ?? "";
		}
		select.onchange = ()->{
			if (select.value=="") return;
			current = Syntax.typeof(value)=="number" ? Std.parseFloat(select.value) : select.value;
			edit(current,select);
		};
		if (search!=null) search.oninput = filter;
		filter();
		return select;
	}

	// Switches and result variables can be created by an event. Offer project
	// names without restricting free input to rows from the reference tables.
	function suggestions(el:Dynamic,table:String) {
		final list:Dynamic = node(el.parentElement,"datalist");
		list.id = "se-suggestions-"+(++nextId);
		el.setAttribute("list",list.id);
		el.onfocus = ()->{
			if (list.childElementCount) return;
			if (table=="events/variables") {
				final names = new Set<String>();
				function scan(value:Dynamic):Void {
					if (value==null || Syntax.typeof(value)!="object") return;
					if (variableKeys.contains(value.type) && value.key) names.add(value.key);
					if (value.type=="AddGold" && value.result) names.add(value.result);
					for (item in Object.values(value)) scan(item);
				}
				// Include result keys introduced on the open, unsaved command page.
				scan(program);
				scan(rows("events/common-events"));
				scan(rows("events/map-events"));
				for (key in names) node(list,"option").value = key;
				return;
			}
			for (row in rows(table)) {
				final value:String = table=="resources/images" ? row.path : row.id;
				if (value==null || value=="" || (table=="resources/images" && !StringTools.endsWith(value,".png"))) continue;
				node(list,"option",null,row.name).value = value;
			}
		};
	}

	static function validTarget(t:Dynamic,obj:Dynamic,field:String):Bool {
		if (field=="returnPoint") return obj.point!=null || Syntax.strictNeq(t.landing,false) || t.returnKeys?.length>0;
		return (obj.type!="Transfer" && field!="redirect") || Syntax.strictNeq(t.landing,false);
	}

	static function setEntity(obj:Dynamic,t:Dynamic,field:String) {
		obj.entityIid = t?.entityIid ?? "";
		Reflect.deleteField(obj,"anchorKey");
		if (field=="returnPoint" && t!=null && !t.landing && t.returnKeys?.length>0) obj.anchorKey = t.returnKeys[0];
	}

	function selectFirst(obj:Dynamic,field:String) {
		final first:Dynamic = targets().find((t:Dynamic)->t.levelIid==obj.levelIid && t.entityIid && validTarget(t,obj,field));
		setEntity(obj,first,field);
	}

	function destinations(obj:Dynamic,key:String,field:String):Array<Option> {
		final result:Array<Option> = [];
		if (sourceEntityIid!=null && sourceEntityIid!="" && (key=="targetSlot" || obj.type=="TransferSlot" && key=="slot")) {
			final slots:Array<Dynamic> = entity(sourceEntityIid)?.slots ?? [];
			for (i => target in slots) {
				final t = entity(target?.entityIid);
				result.push({id:i,text:[i,t?.levelName,t?.name ?? target?.entityIid].join(" · ")});
			}
		} else if (key=="levelIid" || key=="toLevelIid") {
			final levels = new Map<String,String>();
			for (t in targets()) if (validTarget(t,obj,field)) levels.set(t.levelIid,(t.levelName ?? "")+" · "+t.levelIid);
			for (id => text in levels) result.push({id:id,text:text});
		} else if (key=="entityIid" || key=="candidates") {
			for (t in targets()) if (t.entityIid && (!obj.levelIid || t.levelIid==obj.levelIid) && validTarget(t,obj,field))
				result.push({id:t.entityIid,text:[t.levelName,t.name,t.entityIid].filter(s->s!=null && s!="").join(" · ")});
		} else if (key=="anchorKey") {
			final keys:Array<String> = entity(obj.entityIid)?.returnKeys ?? ([]:Array<String>);
			for (k in keys) result.push({id:k,text:k});
		}
		return result;
	}

	function scalar(p:Dynamic,obj:Dynamic,key:String,path:String,label:String,field:String,modify:Modify) {
		final value:Dynamic = Reflect.field(obj,key);
		final wrap = node(p,"div","se-field");
		final caption:Dynamic = node(wrap,"span",null,label);
		caption.title = path;
		final body:Dynamic = node(wrap,"div","se-input");
		function showDialogue() {
			final r:Dynamic = db.find("text/dialogues",Reflect.field(obj,key));
			final preview:Dynamic = body.querySelector("small") ?? node(body,"small");
			if (r?.eventId) {
				final name:Dynamic = db.find("events/common-events",r.eventId)?.name;
				preview.textContent = "实际调用公共事件 · "+(name ? name : r.eventId);
			} else preview.textContent = r?.text ?? "";
		}
		function edit(next:Dynamic,input:Dynamic):Void {
			// Direct transfers and return points store a pair. Keep the selectors
			// consistent without mutating an untouched source record.
			if (key=="levelIid" && Reflect.hasField(obj,"entityIid")) return modify(()->{
				obj.levelIid = next;
				selectFirst(obj,field);
			});
			if (key=="entityIid" && field=="returnPoint") return modify(()->setEntity(obj,entity(next),field));
			change(()->Reflect.setField(obj,key,next),input);
			if (key=="dialogueId") showDialogue();
		}
		final numeric = Syntax.typeof(value)=="number";
		final isString = Syntax.typeof(value)=="string";
		final isBool = Syntax.typeof(value)=="boolean";
		final ref = Std.isOfType(obj,Array) ? field : key;
		final table:String = key=="id" ? lookup(ids,obj.type) : lookup(references,ref);
		final shape = lookup(protocol.commands,obj.type) ?? lookup(protocol.conditions,obj.type);
		final spec:String = lookup(shape,key);
		final dataType = spec==null ? null : ~/\?$/.replace(spec,"");
		var variants:Dynamic = lookup(choices,ref);
		if (key=="key" && ["SelfSwitch","SetSelfSwitch"].contains(obj.type)) variants = {A:"A",B:"B",C:"C",D:"D"};
		if (key=="kind" && obj.type=="ScreenEffect") variants = effects;
		if (key=="mode" && ["Transfer","TransferSlot"].contains(obj.type)) variants = {entry:"进入并记录返回点",stair:"楼梯",direct:"直接传送"};
		var entries:Array<Option> = isBool ? [] : destinations(obj,ref,field);
		if (table!=null && rows(table).length>0 && isString) {
			final idKey = db.key(table);
			entries = [];
			for (r in rows(table)) {
				final id:Dynamic = Reflect.field(r,idKey);
				if (id==null) continue;
				final text = ~/\s+/g.replace(db.name(table,r)," ");
				entries.push({id:id,text:Syntax.strictEq(text,id) ? text : text+" · "+id});
			}
		}
		var el:Dynamic = null;
		if (entries.length>0) {
			el = picker(body,entries,value,label,edit);
		} else if (variants!=null && isString) {
			el = picker(body,[for (k in Object.keys(variants)) {id:k,text:Reflect.field(variants,k)}],value,label,edit);
		} else if (isBool) {
			el = node(body,"input");
			el.type = "checkbox";
			el.checked = value;
			el.onchange = ()->edit(el.checked,el);
		} else {
			final multi = key=="text" || key=="note" || (isString && (value.length>72 || value.includes("\n")));
			el = node(body,multi?"textarea":"input");
			if (!multi) el.type = numeric?"number":dataType=="color"?"color":"text";
			if (numeric) {
				el.step = dataType=="opacity" ? "any" : "1";
				final range:Array<Int> = obj.type=="Wait" ? [0,36000] : lookup(limits,dataType);
				if (range!=null) {
					el.min = range[0];
					el.max = range[1];
				}
				if (key=="targetSlot" || obj.type=="TransferSlot" && key=="slot") el.min = 0;
			}
			el.required = numeric || dataType!=null || field=="choices" || table!=null;
			el.value = value ?? "";
			if (value==null) el.placeholder = "未设置";
			el.oninput = ()->{
				if (numeric && !Math.isFinite(el.valueAsNumber)) return;
				edit(numeric ? el.valueAsNumber : value==null && el.value=="" ? null : el.value,el);
			};
			if (key=="key" && ["Switch","SetSwitch"].contains(obj.type)) suggestions(el,"events/flags");
			if (key=="key" && variableKeys.contains(obj.type) || key=="result" && obj.type=="AddGold") suggestions(el,"events/variables");
			if (key=="path" && obj.type=="ShowPicture") suggestions(el,"resources/images");
		}
		el.name = path;
		el.setAttribute("aria-label",label);
		caption.onclick = ()->el.focus();
		if (key=="dialogueId" && obj.type=="ShowDialogue") showDialogue();
	}

	function initial(field:String,index=0):Dynamic {
		return switch field {
			case "tags": "";
			case "anchors": {role:"return",key:"",direction:"down",isDefault:false};
			case "conditions": SplitCommands.condition("Switch",db);
			case "branches": [SplitCommands.condition("Switch",db)];
			case "choices": "选项 "+(index+1);
			case "directions": "down";
			case "protectedActors": rows("actors/actors")[0]?.id ?? "";
			case "arrivalRules": {conditions:[],direction:"down"};
			case "returnPoints","returnPoint","redirect": SplitCommands.target(db);
			case "toLevelIid": SplitCommands.target(db,false).levelIid;
			case "candidates": SplitCommands.target(db,false).entityIid;
			case "deploy":
				final entityIid = SplitCommands.target(db,false).entityIid;
				{entityIid:entityIid,direction:"down",candidates:[entityIid]};
			default: null;
		}
	}

	function conditionPicker(p:Dynamic,obj:Dynamic,base:String,modify:Modify) {
		final labels = SplitCommands.conditionLabels;
		final badge:Dynamic = p.parentElement?.querySelector(":scope > summary > .se-condition");
		if (badge!=null) badge.textContent = " · "+(Reflect.field(labels,obj.type) ?? obj.type);
		final row = node(p,"label","se-field");
		node(row,"span",null,"条件类型");
		final tests:Array<Option> = [for (type in Object.keys(labels))
			if (!StringTools.startsWith(base,"arrivalRules.") || Reflect.hasField(protocol.conditions,type))
				{id:type,text:Reflect.field(labels,type)}];
		final select = picker(row,tests,obj.type,"条件类型",(type,_)->{
			if (type==obj.type) return;
			modify(()->{
				for (k in Object.keys(obj)) Reflect.deleteField(obj,k);
				Object.assign(obj,SplitCommands.condition(type,db));
			});
		});
		select.name = base+"type";
	}

	function switchPicker(p:Dynamic,obj:Dynamic,modify:Modify) {
		final row = node(p,"div","se-row");
		final input:Dynamic = node(row,"input");
		input.placeholder = "选择或输入开关键名";
		input.setAttribute("aria-label",input.placeholder);
		suggestions(input,"events/flags");
		input.oninput = ()->input.setCustomValidity("");
		button(row,"＋ 开关","添加开关",()->{
			final key:String = input.value.trim();
			if (key=="" || Reflect.hasField(obj,key)) {
				input.setCustomValidity(key!="" ? "开关已存在" : "请输入开关键名");
				input.reportValidity();
				return;
			}
			modify(()->Object.defineProperty(obj,key,{value:true,writable:true,enumerable:true,configurable:true}));
		});
	}

	function draw(p:Dynamic,obj:Dynamic,base:String,field:String,depth:Int):Void {
		final list = Std.isOfType(obj,Array);
		final nestedTest = field=="condition";
		final keys = Object.keys(obj).filter(k->(depth!=0 || !skip.contains(k)) && !(nestedTest && k=="type"));
		final variable = list && lists.contains(field);
		final returnKeys = field=="returnPoint" && obj.point==null ? destinations(obj,"anchorKey",field) : [];
		final options:Dynamic = field=="rule" ? ruleOptions : returnKeys.length>0
			? {anchorKey:returnKeys[0].id} : lookup(optional,obj.type=="TransferSlot" ? "Transfer" : obj.type) ?? {};
		final count:Dynamic = p.parentElement?.querySelector(":scope > summary > .se-count");
		if (count!=null) count.textContent = Std.string(keys.length);
		// Page edits may rebuild the entire dialog. In a command popup refresh
		// just the local parameter list.
		function modify(fn:Void->Void):Void {
			change(fn);
			if (!root.isConnected) return;
			p.replaceChildren();
			draw(p,obj,base,field,depth);
		}
		if (nestedTest) conditionPicker(p,obj,base,modify);
		if (field=="returnPoint") {
			button(p,obj.point!=null?"切换到实体":"切换到坐标","切换返回点定位方式",()->modify(()->{
				if (obj.point!=null) {
					Reflect.deleteField(obj,"point");
					selectFirst(obj,field);
				} else {
					Reflect.deleteField(obj,"anchorKey");
					Reflect.deleteField(obj,"entityIid");
					obj.point = {x:0,y:0,direction:"down"};
				}
			}));
		}
		if (field=="setSwitches") switchPicker(p,obj,modify);
		final unused = Object.keys(options).filter(k->!Reflect.hasField(obj,k));
		if (unused.length>0) {
			final line = node(p,"div","se-row se-optional");
			final select:Dynamic = node(line,"select");
			select.setAttribute("aria-label","可选参数");
			for (k in unused) node(select,"option",null,title(k)).value = k;
			button(line,"＋ 参数","添加可选参数",()->modify(()->{
				final key = select.value;
				Reflect.setField(obj,key,clone(Reflect.field(options,key) ?? initial(key)));
			}));
		}

		var offset = 0;
		function more():Void {
			final end = Std.int(Math.min(keys.length,offset+16));
			while (offset<end) {
				final k = keys[offset++], value:Dynamic = Reflect.field(obj,k), path = base+k;
				var label = list ? "第 "+(Std.parseInt(k)+1)+" 项" : title(k);
				if (field=="choices") label = "选项 "+k;
				if (field=="branches") label = "条件组 "+(Std.parseInt(k)+1);
				if (field=="setSwitches") {
					final name:Dynamic = db.find("events/flags",k)?.name;
					label = name ? name : k;
				}
				if (k=="key" && resultTypes.contains(obj.type)) label = "结果变量";
				final line = node(p,"div","se-row");
				if (value!=null && Syntax.typeof(value)=="object") {
					final child = list ? switch field {
						case "branches": "conditions";
						case "conditions": "condition";
						case "returnPoints": "returnPoint";
						case "arrivalRules": "rule";
						default: k;
					} : k;
					final details:Dynamic = node(line,"details","se-fold");
					final summary = node(details,"summary");
					summary.title = path;
					final hint:Dynamic = !list || child=="condition" ? null : value.name ? value.name : value.itemId ? value.itemId : value.key;
					node(summary,"span",null,label+(hint?" · "+Std.string(hint).substring(0,36):""));
					if (child=="condition") node(summary,"span","se-condition"," · "+(Reflect.field(SplitCommands.conditionLabels,value.type) ?? value.type));
					final n = Object.keys(value).length;
					node(summary,"span","se-count",Std.string(n));
					final body:Dynamic = node(details,"div","se-children");
					function expand() {
						if (details.open && !body.childElementCount) draw(body,value,path+".",child,depth+1);
					}
					details.ontoggle = expand;
					if (depth<2 && (n<=5 || ["directions","choices","protectedActors"].contains(child))) {
						details.open = true;
						expand();
					}
				} else scalar(line,obj,k,path,label,field,modify);
				if (variable) {
					final buttons = node(line,"div","se-actions");
					final index = Std.parseInt(k);
					final array:Array<Dynamic> = obj;
					button(buttons,"↑","上移"+label,()->modify(()->array.insert(index-1,array.splice(index,1)[0]))).disabled = index==0;
					button(buttons,"＋","复制"+label,()->modify(()->array.insert(index+1,clone(array[index]))));
					final remove = button(buttons,"×","移除"+label,()->modify(()->array.splice(index,1)));
					remove.disabled = array.length==1 && ["choices","directions","branches","candidates"].contains(field);
				} else if (field=="setSwitches" || Reflect.hasField(options,k)) {
					button(node(line,"div","se-actions"),"×","移除"+label,()->modify(()->Reflect.deleteField(obj,k)));
				}
			}
			if (end<keys.length) {
				var next:Dynamic = null;
				next = button(p,"显示更多 · 剩余 "+(keys.length-end)+" 项","显示更多",()->{ next.remove(); more(); });
			} else if (variable) {
				button(p,"＋ 添加","添加"+title(field),()->modify(()->obj.push(initial(field,obj.length))));
			} else if (keys.length==0 && depth>0 && !p.childElementCount) node(p,"small",null,"暂无内容");
		}
		more();
	}

	static inline function clone(value:Dynamic):Dynamic return Syntax.code("structuredClone({0})",value);
}
