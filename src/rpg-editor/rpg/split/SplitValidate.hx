package rpg.split;

import js.lib.Error;
import js.lib.Map;
import js.lib.Object;
import js.lib.Set;
import rpg.split.SplitTables.TableValues.*;
import rpg.split.SplitTables.title;

/** Validate the fields read by TableDatabase.normalize and game.Database. */
class SplitValidate {
	static inline final ACTORS = "actors/actors";
	static inline final ITEMS = "inventory/items";
	static inline final SKILLS = "skills/skills";
	static inline final TROOPS = "battle/troops";
	static inline final SHOPS = "inventory/shops";
	static inline final START = "system/new-game";
	static inline final VISUALS = "resources/actor-visuals";
	static inline final MAP = "events/map-events";
	static inline final COMMON = "events/common-events";
	static inline final TEXT = "text/dialogues";
	static final GEAR = ["inventory/weapons","inventory/armors"];
	static inline final MAX = 0xffffff;

	static function number(value:Dynamic,field:String,min:Int=0,max:Int=65535):Void {
		if( !integer(value) || value<min || value>max ) throw new Error(field+" 需要 "+min+" 到 "+max+" 的整数");
	}

	static function flags(row:Dynamic,...keys:String):Void {
		for( key in keys ) {
			final value = Reflect.field(row,key);
			if( value!=null && js.Syntax.typeof(value)!="boolean" ) throw new Error(key+" 需要布尔值");
		}
	}

	static function text(value:Dynamic,field:String):Void {
		if( js.Syntax.typeof(value)!="string" || value.trim()=="" ) throw new Error(field+" 不能为空");
	}

	public static function validate(db:SplitDatabase):Void {
		function changed(...tables:String):Bool {
			for( table in tables ) if( db.dirty.has(table) ) return true;
			return false;
		}
		var runtimeChanged = false;
		for( table in db.dirty ) if( SplitTables.runtimeTables.has(table) ) {
			runtimeChanged = true;
			break;
		}
		if( !runtimeChanged ) return;
		final start:Dynamic = db.related(START)[0] ?? {};
		// Build transient indexes so references always see unsaved drafts.
		final indexes = new Map<String,Map<String,Dynamic>>();
		function find(table:String,key:String):Dynamic {
			if( !indexes.has(table) ) {
				final index = new Map<String,Dynamic>();
				for( row in db.related(table) ) index.set(row.id,row);
				indexes.set(table,index);
			}
			return indexes.get(table).get(key);
		}
		function each(table:String,check:Dynamic->Void):Void {
			for( i => row in db.related(table) ) {
				final at = title(table)+" · "+(Reflect.field(row,db.key(table)) ?? i+1);
				try check(row) catch( err:Dynamic ) {
					throw new Error(at+" · "+err.message);
				}
			}
		}
		function id(table:String,key:Dynamic,field:String):Void {
			text(key,field);
			if( find(table,key)==null ) throw new Error(field+" 引用了不存在的"+title(table)+" · "+key);
		}
		function ids(table:String,values:Dynamic,field:String,copies=false):Void {
			if( values==null ) return;
			if( !Std.isOfType(values,Array) ) throw new Error(field+" 应为列表");
			final seen = new Set<String>();
			for( key in list(values) ) {
				id(table,key,field);
				if( !copies && seen.has(key) ) throw new Error(field+" 重复 · "+key);
				seen.add(key);
			}
		}
		function unit(row:Dynamic):Void {
			for( key in ["characterId","portraitId","battlerId"] ) {
				final value = Reflect.field(row,key);
				if( value!=null ) number(value,key,0,239);
			}
			number(row.hp,"兵力 hp",1);
			number(row.attack,"攻击 attack");
			for( key in ["defense","sp","hpGrowth","attackGrowth"] ) number(Reflect.field(row,key) ?? 0,key);
			for( key in ["strength","intelligence"] ) {
				final value = Reflect.field(row,key);
				if( value!=null ) number(value,key,0,255);
			}
			ids(SKILLS,row.skills,"技能列表");
		}

		for( table in [ACTORS,ITEMS,SKILLS,TROOPS,SHOPS] ) if( changed(table) ) {
			if( table==ACTORS && db.rows(ACTORS).length==0 ) throw new Error("至少需要一名角色");
			each(table,row -> {
				text(row.id,"ID");
				text(table==ACTORS ? orElse(row.name,row.originalName ?? row.id) : row.name,"名称");
			});
		}
		if( changed(ITEMS) ) each(ITEMS,row -> {
			number(row.price,"价格");
			number(row.heal ?? 0,"恢复量");
			flags(row,"sellable");
		});
		if( changed(SKILLS) ) each(SKILLS,row -> {
			number(row.cost,"技能消耗");
			number(row.power,"技能威力");
			flags(row,"group","groupSelectable");
		});
		if( changed(START) ) each(START,row -> {
			for( key in ["gold","food","experience"] ) number(Reflect.field(row,key) ?? 0,key,0,MAX);
			for( key in ["sp","maximumSp"] ) number(Reflect.field(row,key) ?? 0,key);
			if( row.battleSeed!=null ) number(row.battleSeed,"战斗随机种子",-2147483648,2147483647);
			if( row.defaults?.soldiers!=null ) number(row.defaults.soldiers,"默认兵力",1);
			if( row.initialVariables!=null && (js.Syntax.typeof(row.initialVariables)!="object" || Std.isOfType(row.initialVariables,Array)) )
				throw new Error("初始变量应为键值表");
			for( entry in Object.entries(row.initialVariables ?? {}) ) {
				text(entry.key,"变量名");
				number(entry.value,"初始变量 "+entry.key,-2147483648,2147483647);
			}
			if( !Std.isOfType(row.initialFlags ?? [],Array) ) throw new Error("初始开关应为列表");
			for( key in list(row.initialFlags) ) text(key,"开关名");
		});
		if( changed(START,ACTORS,SKILLS,ITEMS,VISUALS) || changed(...GEAR) ) {
			final equipment = new Map<String,Dynamic>();
			for( table in GEAR ) each(table,row -> {
				if( equipment.has(row.itemId) ) throw new Error("装备编号重复");
				for( k in ["attack","defense"] ) number(Reflect.field(row,k) ?? 0,k);
				equipment.set(row.itemId,row);
			});
			final members = new Map<String,Dynamic>();
			ids(ITEMS,start.initialItems,"初始物品",true);
			ids(ITEMS,start.defaults?.unequippedInventory,"默认随身物品",true);
			ids(ACTORS,start.formation,"出场顺序");
			for( m in list(start.party) ) {
				id(ACTORS,m.actorId,"开局成员");
				members.set(m.actorId,m);
				ids(ITEMS,m.unequippedInventory,m.actorId+" 随身物品",true);
				for( entry in Object.entries(m.equipment ?? {}) ) if( entry.value!=null ) {
					id(ITEMS,entry.value,m.actorId+" "+entry.key);
					if( entry.key!="accessory" && !equipment.has(entry.value) ) throw new Error(m.actorId+" 缺少装备属性 · "+entry.value);
				}
			}
			each(ACTORS,(row:Dynamic) -> {
				final stats:Dynamic = row.stats ?? row;
				final member = members.get(row.id);
				final visual = find(VISUALS,row.visualId);
				final value:Dynamic = {
					hp:member?.soldiers ?? row.hp ?? stats.hp ?? start.defaults?.soldiers,
					attack:stats.attack ?? 0, defense:stats.defense ?? 0, strength:stats.strength, intelligence:stats.intelligence,
					sp:row.sp ?? stats.sp ?? start.maximumSp ?? start.sp, skills:row.skillIds ?? row.skills,
					hpGrowth:row.hpGrowth ?? stats.hpGrowth, attackGrowth:row.attackGrowth ?? stats.attackGrowth
				};
				for( k in ["characterId","portraitId","battlerId"] )
					Reflect.setField(value,k,Reflect.field(row,k) ?? (visual==null ? null : Reflect.field(visual,k)));
				for( k in ["attack","defense"] ) number(Reflect.field(value,k),k);
				for( key in Object.values(member?.equipment ?? {}) ) {
					final item = equipment.get(key);
					value.attack += item?.attack ?? 0;
					value.defense += item?.defense ?? 0;
				}
				unit(value);
			});
		}
		if( changed(TROOPS,ITEMS,SKILLS) ) each(TROOPS,row -> {
			unit(row);
			if( row.drop!=null ) id(ITEMS,row.drop,"掉落");
			ids(TROOPS,row.members,"敌群成员",true);
			if( row.members?.length>6 ) throw new Error("敌群最多可添加 6 名成员");
			number(row.level ?? 1,"等级",1,99);
			number(row.levelOffset ?? 0,"等级偏移",-98,98);
			number(row.chapter ?? 0,"章节",0,8);
			number(row.gold ?? 0,"金钱",0,MAX);
			number(row.experience ?? 0,"经验",0,MAX);
			flags(row,"siege");
		});
		if( changed(SHOPS,ITEMS) ) each(SHOPS,row -> {
			ids(ITEMS,row.items,"商品");
			flags(row,"sell","acceptAll","repeat");
			number(row.rest ?? 0,"住宿费");
			if( row.restPerMember!=null ) {
				number(row.restPerMember,"每人住宿费");
				if( truth(row.rest) ) throw new Error("固定房价和按人数收费不能同时启用");
			}
			if( !Std.isOfType(row.food ?? [],Array) ) throw new Error("粮食套餐应为列表");
			for( bundle in list(row.food) ) {
				number(bundle?.cost,"套餐价格",0,MAX);
				number(bundle?.amount,"粮食数量",1,MAX);
			}
			if( truth(row.acceptAll) && !truth(row.sell) ) throw new Error("收购全部可售物品需要开启出售");
			if( !truth(row.items?.length) && !truth(row.rest) && row.restPerMember==null && !truth(row.food?.length) && !truth(row.acceptAll) )
				throw new Error("请至少设置一种商品、住宿、粮食套餐或收购服务");
		});
		if( changed(TEXT,COMMON) ) each(TEXT,row -> {
			if( row.eventId!=null ) id(COMMON,row.eventId,"对白公共事件");
		});
		if( changed(START,COMMON) && start.introEvent!=null ) {
			id(COMMON,start.introEvent,"开场事件");
			final event = find(COMMON,start.introEvent);
			if( event.pages!=null && !Lambda.exists(list(event.pages),p -> !same(p.enabled,false) && p.trigger=="ActionButton") )
				throw new Error("开场事件需要可用的确定键触发页 · "+event.id);
		}
		if( changed(COMMON,MAP,TEXT,ITEMS,SHOPS,TROOPS,ACTORS) ) {
			final validateEvent = SplitEventValidation.createValidator(db);
			for( table in [COMMON,MAP] ) each(table,row -> validateEvent(row,table==COMMON));
		}
	}

	public static function beforePlay(db:SplitDatabase):Void {
		for( table in [ACTORS,MAP] ) if( !db.tables.has(table) ) throw new Error("缺少试玩数据表 · "+table);
		// A fresh read catches external edits made since closing the database dialog.
		for( table in SplitTables.runtimeTables ) if( db.tables.has(table) ) {
			if( !same(db.file(table).data.version,1) ) throw new Error("表版本无效 · "+table);
			db.touch(table);
		}
		db.validate();
	}
}
