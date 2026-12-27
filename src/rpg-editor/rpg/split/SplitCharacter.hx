package rpg.split;

import js.lib.Error;
import js.lib.Object;
import js.lib.Set;
import js.lib.WeakMap;
import rpg.split.SplitTables.TableValues.*;

/** Keep numeric skill assignments and string-based equipment and drops in sync. */
class SplitCharacter {
	static inline final ACTORS = "actors/actors";
	static inline final LOADS = "actors/loadouts";
	static inline final PROGRESSION = "actors/progression";
	static inline final ASSIGN = "skills/assignments";
	static inline final SKILLS = "skills/skills";
	static inline final SCHOOLS = "skills/schools";
	static inline final PROFILES = "skills/enemy-profiles";
	static inline final ITEMS = "inventory/items";
	static inline final WEAPONS = "inventory/weapons";
	static inline final ARMORS = "inventory/armors";
	static inline final ACCESSORIES = "inventory/accessories";
	static inline final GROUPS = "inventory/loot-groups";
	static inline final DROPS = "inventory/loot-rules";
	static inline final TYPES = "system/types";
	static final equipment = [WEAPONS,ARMORS,ACCESSORIES];
	static final usageLabels = {enemy:"敌方基础",signature:"专属武器",trophy:"战利品武器",recruit:"入队武器",
		fullArmor:"整套防具",boss:"首领武器",jade:"玉圭守军"};
	static final roster = {protected_from_storage:"不可寄存",protected_from_dismissal:"不可解雇",xuzhou_recruits:"徐州招募",
		changsha_officers:"长沙武将",sima_recruits:"司马家招募",lu_bu_identities:"吕布身份",
		adviser:"军师候选",assassinationImmune:"免疫暗杀"};

	public static function assignment(db:SplitDatabase,actor:Dynamic):Dynamic {
		return findRow(db.related(ASSIGN),r -> integer(actor.legacyId) ? same(r.actorCode,actor.legacyId) : same(r.actorId,actor.id));
	}

	public static function rowName(db:SplitDatabase,table:String,row:Dynamic):Null<String> {
		if( truth(row.name) || truth(row.label) || truth(row.text) ) return null;
		function who(actor:Dynamic):String return orElse(actor?.name,actor?.id);
		function item(id:Dynamic):String return orElse(db.find(ITEMS,id)?.name,id);
		final battle = truth(row.battleId) ? " · "+row.battleId : "";
		switch table {
			case ASSIGN:
				final actor = findRow(db.related(ACTORS),a -> same(a.legacyId,row.actorCode));
				return orElse(who(actor),row.actorId ?? "预留编号 "+row.actorCode);
			case LOADS:
				final usage = Reflect.hasField(usageLabels,row.usage) ? Reflect.field(usageLabels,row.usage) : row.usage;
				return orElse(who(db.find(ACTORS,row.actorId)),row.actorId)+" · "+usage+battle;
			case "actors/roster-rules": return Reflect.hasField(roster,row.kind) ? Reflect.field(roster,row.kind) : null;
			case "actors/soldier-curves":
				return switch row.mode {
					case "officer": "武将曲线 "+row.code+" · 初始 "+row.initial;
					case "fixed": "固定兵力";
					case "growth": "兵力成长";
					default: null;
				}
			case SCHOOLS, PROFILES:
				final skills = list(row.orderedSkillIds);
				final names = skills.slice(0,3).map(id -> orElse(db.find(SKILLS,id)?.name,id));
				return (table==SCHOOLS ? "流派 " : "组合 ")+row.sourceSlot+" · "+orElse(names.join("、"),"未配置")+(skills.length>3 ? "…" : "");
			case GROUPS:
				final rewards = [for( id in list(row.slots) ) if( truth(id) ) item(id)];
				return "掉落组 "+row.legacyId+" · "+orElse(rewards.join("、"),"无物品");
			case DROPS:
				if( row.kind=="parameters" ) return "掉落参数";
				if( row.kind=="accessory" ) return "饰品 · "+item(row.rewardItemId);
				if( row.kind=="boss" ) return "首领 · "+orElse(who(db.find(ACTORS,row.actorId)),row.actorId)+" · "+item(row.rewardItemId)+battle;
		}
		return null;
	}

	// Extended items derive their attack pose or equipment slot from their kind.
	static final weapons = {
		"1":{kind:"sword",pose:7}, "2":{kind:"blade",pose:9}, "4":{kind:"spear",pose:4},
		"8":{kind:"axe",pose:3}, "16":{kind:"bow",pose:8}
	};
	static final armor = {"1":"armor","2":"helmet","3":"shield"};

	static function syncEquipment(db:SplitDatabase,table:String,row:Dynamic):Void {
		final item = db.find(ITEMS,row.itemId);
		if( item==null || item.legacyId<256 ) return;
		final type = db.find(TYPES,row.typeId);
		if( table==WEAPONS && type?.kind=="weapon" && Reflect.hasField(weapons,type.code) ) {
			final spec = Reflect.field(weapons,type.code);
			item.kind = spec.kind;
			row.pose = spec.pose;
		}
		else if( table==ARMORS && type?.kind=="equipmentSlot" && Reflect.hasField(armor,type.code) ) {
			item.kind = item.slot = row.slot = Reflect.field(armor,type.code);
		}
		else return;
		db.touch(ITEMS);
	}

	public static function fixed(db:SplitDatabase,source:String,path:String,obj:Dynamic):Bool {
		if( source==ASSIGN && path=="actorId" ) return true;
		if( source==PROGRESSION )
			return path=="experience" && same(obj.level,1) || path=="nextExperience" && obj.nextExperience==null;
		if( source==SKILLS && path=="category" ) return db.find(TYPES,obj.typeId)?.kind=="skill";
		if( source==ITEMS && (path=="slot" || path=="kind") ) return obj.slot!=null;
		if( (source==ARMORS || source==ACCESSORIES) && path=="slot" ) return true;
		if( source==ARMORS && path=="typeId" ) {
			final item = db.find(ITEMS,obj.itemId);
			return item!=null && item.legacyId<256;
		}
		if( source==DROPS && path=="guaranteedItemId" && obj.kind=="boss" ) return true;
		return false;
	}

	// The same boss can have different weapons across battles. Keep custom
	// conditions intact when they do not refer to the matched equipment.
	static function syncBoss(db:SplitDatabase,source:String,obj:Dynamic,path:String,value:Dynamic):Bool {
		final row = source==LOADS && path=="slotItems.weapon" ? findRow(db.related(LOADS),r -> r.slotItems==obj) : obj;
		if( row?.usage!="boss" && row?.kind!="boss" ) return false;
		final toLoad = source==DROPS;
		final other = toLoad ? LOADS : DROPS;
		final match:Dynamic = findRow(db.related(other),r -> same(r.battleId,row.battleId) && (toLoad ? r.usage : r.kind)=="boss");
		if( match==null || !same(match.actorId,row.actorId) ) return false;
		final drop:Dynamic = toLoad ? row : match;
		final gear:Dynamic = toLoad ? match : row;
		switch path {
			case "actorId": match.actorId = value;
			case "battleId": match.battleId = value;
			case "slotItems.weapon", "rewardItemId":
				final prior = drop.rewardItemId;
				if( !truth(prior) || !same(gear.slotItems?.weapon,prior) ) return false;
				gear.slotItems.weapon = drop.rewardItemId = value;
				if( same(drop.guaranteedItemId,prior) ) drop.guaranteedItemId = value;
				if( same(drop.condition?.equippedItemId,prior) ) drop.condition.equippedItemId = value;
			default: return false;
		}
		db.touch(other);
		return true;
	}

	public static function update(db:SplitDatabase,source:String,obj:Dynamic,key:Dynamic,path:String,value:Dynamic):Bool {
		final prior = Reflect.field(obj,key);
		final linked = (source==LOADS || source==DROPS) && syncBoss(db,source,obj,path,value);
		Reflect.setField(obj,key,value);
		if( linked ) return true;
		if( source==PROGRESSION && (path=="experience" || path=="nextExperience") ) {
			// The threshold for level N+1 is read from the preceding row.
			final next = path=="nextExperience";
			final adjacent = findRow(db.rows(PROGRESSION),r -> same(r.level,obj.level+(next ? 1 : -1)));
			final field = next ? "experience" : "nextExperience";
			if( adjacent!=null && Object.is(Reflect.field(adjacent,field),prior) ) Reflect.setField(adjacent,field,value);
		}
		if( path=="typeId" ) {
			if( source==SKILLS ) {
				final type = db.find(TYPES,value);
				if( type?.kind=="skill" ) obj.category = type.code;
				return true;
			}
			if( source==WEAPONS || source==ARMORS ) {
				syncEquipment(db,source,obj);
				return true;
			}
		}
		return false;
	}

	// Preserve preassigned skills and restore unassigned slots on undo.
	static final newAssignments = new WeakMap<Dynamic>();

	static function addActor(db:SplitDatabase,source:Dynamic,base:Void->Dynamic):Dynamic {
		final skills = source==null ? null : assignment(db,source);
		final changed = new Set<String>(db.dirty);
		final actor = base();
		final slot = assignment(db,actor);
		function firstId(table:String):Dynamic {
			final rows = db.related(table);
			return findRow(rows,r -> same(r.sourceSlot,0))?.id ?? rows[0]?.id;
		}
		final schoolId = firstId(SCHOOLS);
		final enemyProfileId = firstId(PROFILES);
		if( slot==null && skills==null && (!truth(schoolId) || !truth(enemyProfileId)) ) return actor;
		final record:Dynamic = {actorCode:actor.legacyId,actorId:actor.id};
		if( slot!=null ) {
			if( slot.actorId!=null || skills!=null && (!same(slot.schoolId,schoolId) || !same(slot.enemyProfileId,enemyProfileId)
				|| !same(slot.budget,0) || slot.orderedSkillIds!=null || slot.learnset!=null) ) {
				// Only roll back the two records created by base().
				db.rows(ACTORS).remove(actor);
				final loads = db.related(LOADS);
				final last = loads[loads.length-1];
				if( same(last?.actorId,actor.id) && last.usage=="enemy" ) loads.pop();
				for( key in [ACTORS,LOADS] ) if( !changed.has(key) ) db.dirty.delete(key);
				throw new Error("角色技能编号 "+actor.legacyId+" 已有配置，无法覆盖");
			}
			newAssignments.set(actor,js.Lib.global.structuredClone(slot));
			if( skills!=null ) for( key in ["schoolId","enemyProfileId","budget","learnset","orderedSkillIds"] )
				if( Reflect.hasField(skills,key) ) Reflect.setField(record,key,js.Lib.global.structuredClone(Reflect.field(skills,key)));
			Object.assign(slot,record);
			db.touch(ASSIGN);
		}
		else {
			final defaults = {schoolId:schoolId,enemyProfileId:enemyProfileId,budget:0};
			db.append(ASSIGN,Object.assign(js.Lib.global.structuredClone(skills ?? defaults),record));
			newAssignments.set(actor,null);
		}
		return actor;
	}

	public static function add(db:SplitDatabase,table:String,source:Dynamic,base:Void->Dynamic):Dynamic {
		if( table==ACTORS && db.tables.has(ASSIGN) ) return addActor(db,source,base);
		if( table==ITEMS && source!=null ) {
			for( key in equipment ) {
				final equip = findRow(db.related(key),r -> same(r.itemId,source.id));
				if( equip!=null ) return db.find(ITEMS,db.add(key,equip).itemId);
			}
			if( truth(source.slot) ) throw new Error("缺少物品对应的装备记录 · "+source.id);
		}
		if( equipment.contains(table) && source!=null && db.find(ITEMS,source.itemId)==null )
			throw new Error("缺少装备对应的物品 · "+source.itemId);
		final row = base();
		if( table==ITEMS && row.legacyId>=256 && (source==null || source.legacyId<256) ) row.kind = "consumable";
		if( table==SKILLS && source==null )
			row.typeId = findRow(db.related(TYPES),r -> r.kind=="skill" && same(r.code,row.category))?.id ?? null;
		if( equipment.contains(table) && (source==null || db.find(ITEMS,source.itemId).legacyId<256) ) syncEquipment(db,table,row);
		return row;
	}

	public static function remove(db:SplitDatabase,table:String,row:Dynamic,base:Void->Void):Void {
		if( table!=ACTORS || !newAssignments.has(row) ) return base();
		final slot = assignment(db,row);
		if( slot==null || !same(slot.actorId,row.id) ) return base();
		// Check all other references while excluding this actor's own slot.
		slot.actorId = null;
		try base() catch( e:Dynamic ) {
			slot.actorId = row.id;
			throw e;
		}
		final previous = newAssignments.get(row);
		if( previous!=null ) {
			for( key in Object.keys(slot) ) if( !Reflect.hasField(previous,key) ) Reflect.deleteField(slot,key);
			Object.assign(slot,previous);
		}
		else db.rows(ASSIGN).remove(slot);
		db.touch(ASSIGN);
		newAssignments.delete(row);
	}

	public static function validate(db:SplitDatabase):Void {
		function changed(table:String):Bool return db.dirty.has(table);
		if( changed(PROGRESSION) ) {
			for( r in db.rows(PROGRESSION) ) if( r.nextExperience!=null &&
				(!safeInt(r.nextExperience) || r.nextExperience<r.experience) )
				throw new Error("第 "+r.level+" 级的升级经验不能低于本级经验");
		}
		if( changed(DROPS) ) for( r in db.rows(DROPS) ) {
			if( r.chance!=null && (r.kind=="officerGroup" || r.kind=="accessory") ) {
				final n = r.chance.numerator;
				final d = r.chance.denominator;
				if( !safeInt(n) || !safeInt(d) || n<0 || d<=0 || n>d )
					throw new Error("请检查掉落概率的分子和分母 · "+r.id);
			}
			if( r.kind=="officerGroup" && db.tables.has(GROUPS) && db.find(GROUPS,r.groupId)==null )
				throw new Error("找不到掉落组 · "+r.groupId);
		}
		if( changed(GROUPS) ) for( r in db.rows(GROUPS) )
			if( Lambda.exists(list(r.weights),w -> !safeInt(w) || w<0) ) throw new Error("掉落权重应为非负整数 · "+r.id);
		if( changed(ITEMS) || Lambda.exists(equipment,changed) ) {
			final seen = new Set<String>();
			for( key in equipment ) for( gear in db.related(key) ) {
				final item = db.find(ITEMS,gear.itemId);
				if( item==null ) throw new Error("找不到对应的物品 · "+gear.itemId);
				if( seen.has(gear.itemId) ) throw new Error("多个装备记录使用了同一物品 · "+gear.itemId);
				seen.add(gear.itemId);
				if( key==WEAPONS && db.tables.has(TYPES) && db.find(TYPES,gear.typeId)?.kind!="weapon" )
					throw new Error("请选择武器类型 · "+gear.itemId);
			}
		}
		for( table in [LOADS,DROPS] ) if( changed(table) ) {
			final battles = new Set<String>();
			for( r in db.rows(table) ) if( r.usage=="boss" || r.kind=="boss" ) {
				if( battles.has(r.battleId) ) throw new Error("首领配置重复 · "+r.battleId);
				battles.add(r.battleId);
			}
		}
		if( changed(ACTORS) || changed(ASSIGN) ) for( actor in db.related(ACTORS) ) {
			if( truth(actor.growth?.profiled) && db.tables.has(ASSIGN) && assignment(db,actor)==null )
				throw new Error("武将缺少技能配置 · "+actor.id);
		}
	}
}
