package rpg.split;

import rpg.EventUi.node;
import js.lib.Object;

private typedef Choice = {table:String, id:Dynamic, row:Dynamic}

/** Bind the V2 record and linked sections directly to the database drafts. */
class SplitForm {
	static inline final ACTORS = "actors/actors";
	static inline final ITEMS = "inventory/items";
	static inline final VISUALS = "resources/actor-visuals";
	static inline final NEW_GAME = "system/new-game";
	static inline final COMMON = "events/common-events";
	static inline final TROOPS = "battle/troops";
	static final labels:Dynamic = EventUi.asset("split-fields.json");
	static final equipment = ["weapon","armor","helmet","shield","accessory"];
	static final many = ["skillIds","skills","orderedSkillIds","actorIds","initialFlags","initialItems","dialogueIds","unequippedInventory","clipIds"];
	static final refs:Dynamic = {
		actorId:ACTORS, actorIds:ACTORS, memberSlots:ACTORS, initialCandidateActorIds:ACTORS,
		classId:"actors/classes", visualId:VISUALS, curveId:"actors/soldier-curves",
		weaponTypeId:"system/types", typeId:"system/types",
		skillId:"skills/skills", skills:"skills/skills", skillIds:"skills/skills", orderedSkillIds:"skills/skills",
		initialItems:ITEMS, introEvent:COMMON, schoolId:"skills/schools", enemyProfileId:"skills/enemy-profiles",
		itemId:ITEMS, itemIds:ITEMS, unequippedInventory:ITEMS, guaranteedItemId:ITEMS, rewardItemId:ITEMS,
		groupId:"inventory/loot-groups", battleId:"battle/battles", fromBattleId:"battle/battles",
		ownershipFlagId:"events/flags", initialFlags:"events/flags", callbackEventId:COMMON,
		dialogueIds:"text/dialogues", dialogueId:"text/dialogues", textureId:"resources/images", atlasId:"resources/images",
		paletteId:"resources/palettes", font:"resources/fonts", clipIds:"resources/audio-clips",
		immuneSkillIds:"skills/skills", equippedItemId:ITEMS, suppressedBattles:"battle/battles",
		veteranWeapons:ITEMS, veteranShield:ITEMS, backgroundId:"resources/images", referenceFont:"resources/images",
		assetId:"resources/files", mainId:"resources/audio-clips", introId:"resources/audio-clips", loopId:"resources/audio-clips"
	};

	final db:SplitDatabase;
	final table:String;
	final row:Dynamic;
	final ui:Dynamic;
	final left:Dynamic;
	final right:Dynamic;
	final base:Dynamic;
	final remaining:Array<String>;
	var previewMembers:Void->Void;

	public static function render(parent:Dynamic, db:SplitDatabase, table:String, row:Dynamic, ui:Dynamic) {
		new SplitForm(parent, db, table, row, ui).build();
	}

	function new(parent:Dynamic, db:SplitDatabase, table:String, row:Dynamic, ui:Dynamic) {
		this.db = db;
		this.table = table;
		this.row = row;
		this.ui = ui;
		left = node(parent, "div", "db-stack");
		right = node(parent, "div", "db-stack");
		base = section(left, "基本设置");
		remaining = Object.keys(row);
	}

	static inline function nested(v:Dynamic):Bool return v != null && js.Syntax.typeof(v) == "object";
	static inline function caption(key:String):String return Reflect.hasField(labels,key) ? Reflect.field(labels,key) : key;

	public static function firstText(values:Array<Dynamic>):String {
		for (v in values) if (v != null && v != "") return Std.string(v);
		return "";
	}

	static function section(stack:Dynamic, label:String):Dynamic {
		final box = node(stack, "section", "db-section");
		node(box, "h3", null, label);
		return box;
	}

	static function button(p:Dynamic, label:String, action:Void->Void):Dynamic {
		return EventUi.button(p,label,action,"dark");
	}

	function take(...keys:String):Array<String> {
		return [for (k in keys) if (remaining.remove(k)) k];
	}

	function changed(source:String) {
		db.touch(source);
		ui.changed();
	}

	function select(p:Dynamic, choices:Array<Choice>, current:Dynamic, empty:String, edit:String->Void):Dynamic {
		final el = node(p, "select");
		if (empty != null) node(el, "option", null, empty).value = "";
		var found = false;
		for (r in choices) {
			final label:String = db.name(r.table, r.row);
			node(el, "option", null, label == r.id ? label : label + " · " + r.id).value = r.id;
			if (js.Syntax.strictEq(r.id, current)) found = true;
		}
		if (current && !found) node(el, "option", null, Std.string(current)).value = current;
		el.value = current ? current : "";
		el.onchange = () -> edit(el.value);
		return el;
	}

	function options(target:String, key:String, source:String):Array<Choice> {
		var rows:Array<Dynamic> = db.related(target);
		if (target == ACTORS && key == "memberSlots") rows = db.enemyRows();
		if (target == ITEMS && equipment.contains(key)) rows = rows.filter(r -> r.slot == key);
		if (target == ITEMS && source == "inventory/loot-rules" && key == "rewardItemId") {
			if (row.kind == "boss") rows = rows.filter(r -> r.slot == "weapon");
			if (row.kind == "accessory") rows = rows.filter(r -> r.slot == "accessory");
		}
		if (key == "veteranShield") rows = rows.filter(r -> r.slot == "shield");
		if (key == "veteranWeapons") rows = rows.filter(r -> r.slot == "weapon");
		if (target == "system/types") {
			if (key == "weaponTypeId" || source == "inventory/weapons" || (source == "battle/rules" && key == "typeId"))
				rows = rows.filter(r -> r.kind == "weapon");
			if (source == "skills/skills") rows = rows.filter(r -> r.kind == "skill");
			if (source == "inventory/armors") rows = rows.filter(r -> r.kind == "equipmentSlot" && [1,2,3].contains(r.code));
		}
		if (key == "curveId") rows = rows.filter(r -> r.mode == "officer");
		return [for (item in rows) if (item.id != null) {table:target,id:item.id,row:item}];
	}

	static function reference(key:String, path:String, source:String):Null<String> {
		if (key == "eventId" && source == "text/dialogues") return COMMON;
		if (~/\b(slotItems|equipment|guardArmor)\./.match(path) && equipment.contains(key)) return ITEMS;
		if (key == "slots" && source == "inventory/loot-groups") return ITEMS;
		if (key == "continuation" && source == "scenes/opening") return "text/dialogues";
		if (source == "system/settings" && StringTools.startsWith(path,"pixelFonts.")) return "resources/fonts";
		return Reflect.hasField(refs,key) ? Reflect.field(refs,key) : null;
	}

	function control(p:Dynamic, obj:Dynamic, key:String, path:String, source:String, label:String, ?field:String) {
		field ??= key;
		final party = source == NEW_GAME && StringTools.startsWith(path, "party.");
		final soldierCount = party && field == "soldiers";
		var value:Dynamic = soldierCount ? SplitCampaign.soldiers(db,row,obj) : Reflect.field(obj,key);
		if (source == ITEMS && key == "sellable") value ??= true;
		final fixed = SplitCharacter.fixed(db,source,path,obj) ||
			(source == "resources/attack-animations" && ~/^(?:clips|fallbackClips)\.\d+\.id$/.match(path)) ||
			(source == "resources/defeat-poses" && ~/^profiles\.\d+\.group$/.match(path)) ||
			(path == field && (field == db.key(source) || ["legacyId","sourceSlot"].contains(field) ||
				(ui.view == "defeat-profiles" && field == "group")));
		final flagCode = source == ACTORS && path == "recruit.enabled" && (js.Syntax.strictEq(value,0) || js.Syntax.strictEq(value,1));
		final boolean = js.Syntax.typeof(value) == "boolean" || flagCode;
		final wrap = node(p, "label", boolean ? "db-flag" : "db-field");
		wrap.title = path;
		if (!boolean) node(wrap, "span", null, label);
		function update(next:Dynamic) {
			var redraw:Bool;
			if (party && field == "actorId" && Std.isOfType(row.formation, Array)) {
				SplitCampaign.setMember(row,obj,next);
				redraw = true;
			} else redraw = SplitCharacter.update(db,source,obj,key,path,next);
			changed(source);
			if (soldierCount || source == NEW_GAME && field == "slot") {
				final count = p.closest(".db-fold")?.querySelector("summary .db-count");
				final soldiers:Dynamic = SplitCampaign.soldiers(db,row,obj);
				if (count != null) count.textContent = "兵力 " + (soldiers ?? "未设置") + " · 位置 " + obj.slot;
			}
			if (previewMembers != null && ["actorId","memberSlots","troopCode","chapter"].contains(field)) previewMembers();
			if (redraw) ui.refresh();
		}

		final ref = reference(field,path,source);
		var el:Dynamic = null;
		if (!fixed && db.tables.has(ref) && (js.Syntax.typeof(value) == "string" || value == null || field == "memberSlots")) {
			final optional = value == null || equipment.contains(field) ||
				["classId","weaponTypeId","slots","memberSlots","eventId","introEvent","callbackEventId","veteranShield"].contains(field);
			el = select(wrap, options(ref,field,source), value, optional ? "无" : null, v -> {
				final empty:Dynamic = field == "memberSlots" ? 0 : null;
				update(v != "" ? v : empty);
				if (["visualId","eventId","introEvent"].contains(field)) ui.refresh();
			});
		} else if (boolean) {
			el = node(wrap, "input");
			el.type = "checkbox";
			el.checked = value;
			el.onchange = () -> update(flagCode ? (el.checked ? 1 : 0) : el.checked);
			node(wrap, "span", null, label);
		} else {
			final stat = ["hp","sp","hpGrowth","attackGrowth"].contains(field);
			final numeric = js.Syntax.typeof(value) == "number" || soldierCount || (value == null && (stat || field == "terrainAffinity"));
			final multi = !numeric && (["description","text","note","value"].contains(field) ||
				(js.Syntax.typeof(value) == "string" && (value.length > 80 || value.includes("\n"))));
			el = node(wrap, multi ? "textarea" : "input");
			if (!multi) el.type = numeric ? "number" : "text";
			if (numeric) el.step = "any";
			el.value = value ?? "";
			el.readOnly = fixed;
			if (fixed) el.title = "固定编号，用于关联其他数据";
			if (value == null) el.placeholder = "未设置";
			final optionalNumber = soldierCount || field == "terrainAffinity" || source == ACTORS && stat;
			if (!fixed) el.oninput = () -> update(js.Syntax.strictEq(el.value, "") && !el.validity?.badInput && (value == null || optionalNumber)
				? null : numeric ? el.valueAsNumber : el.value);
		}
		el.name = path;
	}

	// Large text/layout records can exceed a megabyte. Mount nested fields on demand.
	function fold(p:Dynamic, path:String, label:String, length:Dynamic, build:Dynamic->Void, open = false) {
		final details = node(p,"details","db-fold");
		details.dataset.dbPath = path;
		final summary = node(details,"summary",null,label);
		node(summary,"span","db-count",Std.string(length));
		final body = node(details,"div","db-fold-body");
		function expand() {
			if (details.open && !body.hasChildNodes()) build(body);
		}
		details.ontoggle = expand;
		if (open) {
			details.open = true;
			expand();
		}
	}

	function collection(p:Dynamic, obj:Dynamic, path:String, source:String) {
		final array = Std.isOfType(obj,Array);
		final keys = Object.keys(obj);
		final field = path.split(".").pop();
		final ref = reference(field,path,source);
		final variable = array && many.contains(field) && db.tables.has(ref);
		var cursor = 0;
		function rebuild() {
			changed(source);
			p.replaceChildren();
			collection(p,obj,path,source);
			p.parentElement.querySelector("summary .db-count").textContent = obj.length;
		}
		function page() {
			final end = Std.int(Math.min(cursor + 24, keys.length));
			while (cursor < end) {
				final index = cursor++;
				final key = keys[index];
				final value = Reflect.field(obj,key);
				final label = array ? Std.string(index + 1) : caption(key);
				final child = path + "." + key;
				if (nested(value)) {
					final hint:String = field == "members" && source == "battle/rift-troops"
						? db.memberName(value) : firstText([value.name,value.type,value.actorId,value.key]);
					final extra = array && hint != null && hint != "" ? " · " + hint.substr(0,60) : "";
					fold(p,child,label + extra,Object.keys(value).length,body -> collection(body,value,child,source));
				} else if (variable) {
					final line = node(p,"div","db-reference");
					control(line,obj,key,child,source,label,field);
					button(line,"↑",() -> {
						obj.splice(index - 1,0,obj.splice(index,1)[0]);
						rebuild();
					}).disabled = index == 0;
					button(line,"×",() -> { obj.splice(index,1); rebuild(); }).title = "移除";
				} else control(p,obj,key,child,source,label,array ? field : key);
			}
			if (cursor < keys.length) {
				var more:Dynamic = null;
				more = button(p,"继续显示 · 剩余 " + (keys.length - cursor) + " 项",() -> { more.remove(); page(); });
			} else if (variable) {
				final choices = options(ref,field,source).filter(r -> field == "initialItems" || field == "unequippedInventory" || !obj.includes(r.id));
				final add = select(p,choices,null,"＋ 添加" + ~/列表|顺序/.replace(caption(field),""),id -> {
					if (id != "") { obj.push(id); rebuild(); }
				});
				add.name = path;
				add.disabled = choices.length == 0;
			} else if (keys.length == 0) node(p,"span","db-count","暂无内容");
		}
		page();
	}

	function group(p:Dynamic, obj:Dynamic, keys:Array<String>, ?source:String, prefix = "") {
		source ??= table;
		var pair:Dynamic = null;
		for (key in keys) {
			if (!Reflect.hasField(obj,key)) continue;
			final value:Dynamic = Reflect.field(obj,key);
			final path = prefix + key;
			if (nested(value)) {
				final length = Object.keys(value).length;
				fold(p,path,caption(key),length,body -> collection(body,value,path,source),length <= 5 && many.contains(key));
				pair = null;
			} else {
				final wide = ["description","text","note","value","path","sha256","sourceSha256"].contains(key) ||
					(js.Syntax.typeof(value) == "string" && value.length > 30);
				if (wide) pair = null;
				else if (pair == null || pair.childElementCount == 2) pair = node(p,"div","db-pair");
				control(wide ? p : pair,obj,key,path,source,caption(key));
			}
		}
	}

	function images(p:Dynamic, visual:Dynamic) {
		ui.images(p,visual,() -> changed(VISUALS));
	}

	// Editing a reference table must not implicitly rewrite the runtime event.
	function links() {
		if (table == "text/dialogues" && db.tables.has(COMMON)) {
			take("eventId");
			control(base,row,"eventId","eventId",table,"由公共事件处理");
			if (row.eventId) {
				node(base,"small","db-shared","这条对白会执行下方公共事件。上方文本只在解除关联后显示。");
				final event = db.find(COMMON,row.eventId);
				if (event != null) button(base,"前往 " + firstText([event.name,event.id]),() -> ui.showMember(COMMON,event));
			}
		}
		if (["events/flags","events/variables","system/settings","actors/loadouts","scenes/opening"].contains(table)) {
			final setup:Dynamic = db.related(NEW_GAME)[0];
			if (setup != null) {
				if (table == "events/flags" && row.id) {
					final wrap = node(base,"label","db-flag");
					final check = node(wrap,"input");
					check.name = "enabledAtStart";
					check.type = "checkbox";
					check.checked = setup.initialFlags?.includes(row.id) ?? false;
					check.onchange = () -> {
						setup.initialFlags = (setup.initialFlags ?? [] : Array<Dynamic>).filter(id -> id != row.id);
						if (check.checked) setup.initialFlags.push(row.id);
						changed(NEW_GAME);
					};
					node(wrap,"span",null,"新游戏时开启（写入开局状态）");
				}
				if (table == "scenes/opening") {
					final event = db.find(COMMON,setup.introEvent);
					if (event != null) button(base,"编辑开场公共事件 · " + firstText([event.name,event.id]),() -> ui.showMember(COMMON,event));
				}
				button(base,table == "events/variables" ? "编辑开局初始变量" : "编辑开局状态",() -> ui.showMember(NEW_GAME,setup));
			}
		}
		if (table == "battle/encounters") {
			final map = "events/map-events";
			for (event in (db.related(map):Array<Dynamic>)) if (event.pages?.some((p:Dynamic) -> p.trigger == "PlayerStep"))
				button(base,"查看步行触发事件 · " + firstText([event.name,event.entityIid]),() -> ui.showMember(map,event));
		}
		if (["battle/battles","battle/encounters","battle/rift-troops"].contains(table)) {
			node(base,"small","db-shared","战斗由事件里的敌群编号决定。这里的编队仅作参考。");
			final id = table == "battle/battles" && ~/^battle_\d+$/.match(row.id) ? ~/^battle_/.replace(row.id,"troop_") : null;
			final troop = id == null ? null : db.find(TROOPS,id);
			if (troop != null) button(base,"查看同编号敌群 · " + db.name(TROOPS,troop),() -> ui.showMember(TROOPS,troop));
			else if (db.related(TROOPS).length > 0) button(base,"查看敌人与敌群",() -> ui.showMember(TROOPS,db.rows(TROOPS)[0]));
		}
		if (table == "skills/assignments") {
			final actor = db.find(ACTORS,row.actorId);
			if (actor != null) {
				node(base,"small","db-shared","试玩使用角色记录中的技能列表。可在角色面板导入此处的技能顺序。");
				button(base,"编辑" + firstText([actor.name,actor.id]) + "的技能",() -> ui.showMember(ACTORS,actor));
			}
		}
		if (table == "inventory/loot-rules" && row.kind == "boss")
			node(base,"small","db-shared","首领武器由对应战斗的「默认装备」记录决定。已匹配的掉落和武器将同步更新。");
	}

	function actor() {
		final runtime = section(right,"战斗属性");
		var pair:Dynamic = null;
		for (k in ["hp","sp","hpGrowth","attackGrowth"]) {
			take(k);
			if (Reflect.field(row,k) == null && row.stats != null && Reflect.field(row.stats,k) != null) continue;
			if (pair == null || pair.childElementCount == 2) pair = node(runtime,"div","db-pair");
			control(pair,row,k,k,table,caption(k));
		}
		final start:Dynamic = db.related(NEW_GAME)[0];
		final member = start?.party?.find((m:Dynamic) -> m.actorId == row.id);
		if (member != null) button(runtime,"开局兵力 " + SplitCampaign.soldiers(db,start,member) + " · 编辑开局装备",() -> ui.showMember(NEW_GAME,start));
		node(runtime,"small","db-shared","开局成员优先使用开局兵力。留空时使用角色属性或开局默认值。");
		group(base,row,take("styleName","originalName","classId","chapter","weaponTypeId","terrainAffinity","npcTemplate","legacyId"));
		final picture = section(left,"角色图像");
		group(picture,row,take("visualId"));
		final visual = db.find(VISUALS,row.visualId);
		if (visual != null) {
			final count = (db.rows(ACTORS):Array<Dynamic>).filter(a -> a.visualId == visual.id).length;
			if (count > 1) node(picture,"span","db-shared","修改这组图像会影响共用它的 " + count + " 名角色");
			images(picture,visual);
		}
		final loads = (db.related("actors/loadouts"):Array<Dynamic>).filter(r -> r.actorId == row.id);
		final load:Dynamic = Lambda.find(loads,(r:Dynamic) -> r.usage == "enemy");
		if (load != null) {
			final equip = section(left,"敌方装备");
			group(equip,load,["weaponIndex","defenseIndex"],"actors/loadouts");
			node(equip,"small","db-shared","参考配装。试玩的开局装备在「开局状态」中按成员设置。");
			if (load.slotItems != null) group(equip,load.slotItems,Object.keys(load.slotItems),"actors/loadouts","slotItems.");
		}
		for (other in loads) if (other != load && other.slotItems != null) {
			final box = section(left,db.name("actors/loadouts",other));
			group(box,other.slotItems,Object.keys(other.slotItems),"actors/loadouts","slotItems.");
			if (other.usage == "jade") node(box,"small","db-shared","触发条件由战斗和守军决定，饰品编号仅供参考。");
		}
		final assignment = SplitCharacter.assignment(db,row);
		for (k in take("stats","growth","recruit")) {
			final area = section(right,caption(k));
			final value = Reflect.field(row,k);
			if (nested(value)) group(area,value,Object.keys(value),table,k + ".");
			else group(area,row,[k]);
			if (k == "growth") {
				if (Std.isOfType(row.levelRange,Array) && row.levelRange.length == 2) {
					take("levelRange");
					final line = node(area,"div","db-pair");
					control(line,row.levelRange,"0","levelRange.0",table,"最低等级");
					control(line,row.levelRange,"1","levelRange.1",table,"最高等级");
				}
				group(area,row,take("levelRange","allySoldierCode","enemySoldierCode"));
			}
		}
		final skills = section(right,"出战技能");
		final field = row.skillIds != null || row.skills == null ? "skillIds" : "skills";
		take(field);
		if (Std.isOfType(Reflect.field(row,field),Array)) group(skills,row,[field]);
		else button(skills,"设置技能列表",() -> { Reflect.setField(row,field,[]); changed(ACTORS); ui.refresh(); });
		if (assignment != null) {
			node(skills,"small","db-shared","下方参考配置不会自动授予技能。导入时保留已有技能，按顺序追加缺少的技能。");
			button(skills,"从配置追加缺少的技能",() -> {
				final plan = assignment.orderedSkillIds ?? db.find("skills/schools",assignment.schoolId)?.orderedSkillIds;
				final current:Array<String> = (Reflect.field(row,field):Array<String>) ?? [];
				final missing = [for (id in new js.lib.Set<String>(plan ?? []))
					if (!current.contains(id) && db.find("skills/skills",id) != null) id];
				if (missing.length == 0) return;
				Reflect.setField(row,field,current.concat(missing));
				changed(ACTORS);
				ui.refresh();
			});
		}
		if (assignment != null || remaining.contains("tacticProfile")) {
			final planBox = section(right,"技能配置参考");
			if (assignment != null) group(planBox,assignment,["schoolId","enemyProfileId","budget","learnset","orderedSkillIds"],"skills/assignments");
			group(planBox,row,take("tacticProfile"));
		}
		if (remaining.length > 0) group(section(left,"其他属性"),row,remaining);
	}

	function build() {
		group(base,row,take("name",db.key(table),"label","text"));
		if (table == NEW_GAME && Std.isOfType(row.party,Array) && Std.isOfType(row.formation,Array)) {
			SplitCampaign.renderStart(db,row,ui,{
				left:left,right:right,base:base,node:node,section:section,control:control,fold:fold,
				group:group,changed:changed,button:button
			});
			return;
		}
		links();
		if (table == ACTORS) {
			actor();
			return;
		}
		if (table == VISUALS) {
			images(base,row);
			take("portraitId","characterId","battlerId");
		}
		if (table == TROOPS || table == "inventory/shops") {
			final form = {base:base,left:left,right:right,section:section,node:node,button:button,changed:changed,take:take};
			if (table == TROOPS) SplitTroops.render(db,row,ui,form);
			else SplitShops.render(db,row,ui,form);
			if (remaining.length > 0) group(section(left,"其他属性"),row,remaining);
			return;
		}
		if (["battle/battles","battle/rift-troops"].contains(table) && Std.isOfType(row.memberSlots ?? row.members,Array)) {
			final box = node(section(left,"敌群成员"),"div","db-troop");
			previewMembers = () -> SplitTroops.preview(box,db,table,row,ui,node);
			previewMembers();
		}
		final item = row.itemId != null && row.itemId != "" ? db.find(ITEMS,row.itemId) : null;
		if (item != null && db.key(table) == "itemId")
			group(section(right,"关联物品"),item,["name","price","displayPrice","description"],ITEMS);
		if (table == ITEMS) {
			take("sellable");
			control(base,row,"sellable","sellable",table,"允许出售");
			for (key in ["inventory/weapons","inventory/armors","inventory/accessories"]) {
				final equip = Lambda.find(db.related(key),(r:Dynamic) -> r.itemId == row.id);
				if (equip != null) group(section(right,"装备属性"),equip,Object.keys(equip).filter(k -> k != "itemId"),key);
			}
		}
		final values = take(...remaining.filter(k -> !nested(Reflect.field(row,k))));
		final first = base.childElementCount == 1 ? 8 : 6;
		group(base,row,values.slice(0,first));
		if (values.length > first) group(section(right,"其他属性"),row,values.slice(first));
		for (key in remaining) {
			final obj = Reflect.field(row,key);
			final keys = Object.keys(obj);
			final stack = right.childElementCount <= left.childElementCount ? right : left;
			if (!Std.isOfType(obj,Array) && keys.length > 0 && keys.length <= 18) {
				group(section(stack,caption(key)),obj,keys,table,key + ".");
			} else {
				final box = base.childElementCount == 1 ? base : node(stack,"section","db-section");
				fold(box,key,caption(key),keys.length,body -> collection(body,obj,key,table),keys.length <= 8);
			}
		}
		if (base.childElementCount == 1) base.remove();
	}
}
