package rpg.split;

import haxe.Json;
import js.lib.Error;
import js.lib.Map;
import js.lib.Object;
import js.lib.Set;
import js.lib.WeakMap;
import js.node.Fs;
import js.node.Path;
import rpg.split.SplitTables;
import rpg.split.SplitTables.TableValues.*;
import rpg.split.SplitTables.title;
import rpg.storage.ProjectStorage;

typedef TableTab = {
	id:String, group:String, label:String, table:String, ?view:Bool
}

private typedef TableFile = {
	var originalText:String;
	final data:Dynamic;
	var rows:Array<Dynamic>;
}

/** One editable draft for each table, shared by all forms and related records. */
@:keep
class SplitDatabase {
	static inline final ACTORS = "actors/actors";
	static inline final LOADS = "actors/loadouts";
	static inline final ITEMS = "inventory/items";
	static inline final VISUALS = "resources/actor-visuals";
	static inline final SKILLS = "skills/skills";
	static inline final ENCOUNTERS = "battle/encounters";
	static inline final BATTLES = "battle/battles";
	static inline final RIFTS = "battle/rift-troops";
	static inline final TROOPS = "battle/troops";
	static inline final SHOPS = "inventory/shops";

	static final gear:Dynamic = {
		'inventory/weapons': {slot:'weapon',stats:{attack:0,defense:0,coefficient:0,doubleHit:false,traits:[],pose:1}},
		'inventory/armors': {slot:'armor',stats:{typeId:'slot_armor',slot:'armor',attack:0,defense:0,traits:[]}},
		'inventory/accessories': {slot:'accessory',stats:{slot:'accessory',bonuses:{},effect:'',traits:[]}}
	};
	static final order = ["actors","inventory","skills","battle","events","system","text","scenes","resources","compat"];
	static final battleOrder = [TROOPS,BATTLES,RIFTS,ENCOUNTERS,"battle/formations","battle/rules"];

	// These tables have a writable record schema. A map event, an atlas entry or
	// a fixed lookup slot cannot be created by inventing an ID in the database.
	static final templates:Dynamic = {
		'actors/actors': {name:'新角色',originalName:'',styleName:'',classId:null,visualId:null,chapter:0,npcTemplate:false,
		  stats:{strength:1,intelligence:1,agility:1,attack:1,defense:0},
		  growth:{curveId:null,profiled:false,enemyLevel:1},skillIds:[],tacticProfile:0,levelRange:[1,99],
		  recruit:{enabled:0,initialEncounter:0},allySoldierCode:0,enemySoldierCode:0,weaponTypeId:null,terrainAffinity:null},
		'actors/classes': {name:'新职业',description:'',skillIds:[]},
		'inventory/items': {name:'新物品',originalName:'',kind:'item',price:0,displayPrice:0,heal:0,sellable:true,description:'',slot:null},
		'inventory/shops': {name:'新商店',items:[],sell:false,acceptAll:false,repeat:true},
		'skills/skills': {name:'新技能',typeId:null,cost:0,power:0,category:0,priority:0,scope:0,cursor:0,
		  recovery:0,groupSelectable:false,minimumIntelligence:0,learnedAtLevels:[]},
		'skills/states': {name:'新状态',duration:1,description:''},
		'skills/schools': {orderedSkillIds:[]},
		'skills/enemy-profiles': {orderedSkillIds:[]},
		'battle/troops': {name:'新敌人',level:1,hp:100,attack:10,defense:0,members:[]},
		'events/common-events': {name:'新公共事件',program:[]},
		'text/terms': {name:'新用语',value:''},
		'text/dialogues': {label:'新对白',text:'',revised:true},
		'system/types': {name:'新类型',kind:'weapon',code:0},
		'resources/animations': {name:'新动画',frames:1,fps:12,asset:''}
	};

	public final path:String;
	public final root:String;
	public final tables:Set<String>;
	public final files = new Map<String,TableFile>();
	public final dirty = new Set<String>();
	public final keys = new WeakMap<Dynamic>();
	public var tabs(default,null):Array<TableTab>;

	public static function create(workPath:String):SplitDatabase return new SplitDatabase(workPath);

	function new(workPath:String) {
		path = workPath;
		final registry = SplitTables.registry(workPath);
		root = registry.root;
		tables = new Set<String>(registry.tables);
		// Also expose a native getter to the CommonJS and dynamic UI callers.
		var cached:Array<TableTab> = null;
		Object.defineProperty(this,"tabs",{get:() -> cached ??= buildTabs()});
	}

	static function rank(list:Array<String>,key:String):Int {
		final i = list.indexOf(key);
		return i<0 ? list.length : i;
	}

	function buildTabs():Array<TableTab> {
		final used = new Set<String>(["entities","tilesets"]);
		final ordered = [for( table in tables ) table];
		ordered.sort((a,b) -> {
			final diff = rank(order,a.split("/")[0]) - rank(order,b.split("/")[0]);
			return diff!=0 ? diff : rank(battleOrder,a)-rank(battleOrder,b);
		});
		final tabs:Array<TableTab> = [];
		for( table in ordered ) {
			final parts = table.split("/");
			final group = parts[0];
			final id = used.has(parts[1]) ? table : parts[1];
			used.add(id);
			final label = Reflect.hasField(SplitTables.groups,group) ? Reflect.field(SplitTables.groups,group) : group;
			tabs.push({table:table,id:id,label:title(table),group:label});
		}
		// Views always reference a real draft. Do not register runtime tables for them.
		for( view in SplitContent.views ) {
			if( used.has(view.id) ) continue;
			final index = Lambda.findIndex(tabs,t -> t.table==view.table);
			if( index<0 ) continue;
			used.add(view.id);
			tabs.insert(index,{table:view.table,id:view.id,label:view.label,group:SplitTables.groups.resources,view:true});
		}
		return tabs;
	}

	// Keep version, artSource and other extension fields in the original envelope.
	public function file(table:String):TableFile {
		if( !tables.has(table) ) throw new Error("未登记的数据表 · "+table);
		if( !files.has(table) ) {
			final originalText = Fs.readFileSync(Path.join(root,table+".json"),"utf8");
			final data = SplitTables.parse(originalText);
			final rows:Array<Dynamic> = data.rows ?? [data.data];
			if( data.rows!=null ) for( row in rows ) keys.set(row,Reflect.field(row,key(table)));
			files.set(table,{originalText:originalText,data:data,rows:rows});
		}
		return files.get(table);
	}

	public function rows(table:String):Array<Dynamic> return file(table).rows;
	public function viewRows(id:String):Array<Dynamic> return SplitContent.rows(id,this);
	public function empty(table:String,?view:String):Dynamic {
		final info = SplitCampaign.empty(table,view);
		final links:Array<String> = info[1];
		return {message:info[0],links:tabs.filter(t -> links.contains(t.view ? t.id : t.table))};
	}
	public function related(table:String):Array<Dynamic> return tables.has(table) ? rows(table) : [];
	public function find(table:String,id:Dynamic):Dynamic return findRow(related(table),r -> same(r.id,id));
	public function key(table:String):String return Reflect.field(SplitTables.keyFields,table) ?? "id";

	public function enemyRows():Array<Dynamic> {
		// Zero is the empty slot. Recruit status does not determine battle availability.
		return related(ACTORS).filter(a -> !same(a.legacyId,0) && !truth(a.npcTemplate));
	}

	// Event troop IDs and the actor slots used by encounter tables are distinct.
	public function memberActor(member:Dynamic,?table:String):Dynamic {
		if( !truth(member) ) return null;
		if( table==TROOPS ) return find(TROOPS,member);
		return member.mode=="createTroop"
			? findRow(related(ACTORS),a -> same(a.legacyId,member.troopCode))
			: find(ACTORS,member.actorId ?? member);
	}

	public function memberName(member:Dynamic,?table:String):String {
		if( !truth(member) ) return "";
		final actor = memberActor(member,table);
		var label = member;
		for( value in [actor?.name,actor?.originalName,actor?.id,member.actorId,member.troopCode,member.id] )
			if( truth(value) ) { label = value; break; }
		return member.mode=="createTroop" ? "第"+member.chapter+"章"+label : js.Lib.global.String(label);
	}

	public function name(table:String,row:Dynamic,?view:String):String {
		// Include context to disambiguate soldiers and stores with the same display name.
		if( table==TROOPS && truth(row.name) ) {
			if( row.members?.length>0 ) return row.name+" · "+(row.members.length+1)+" 人";
			final owner = findRow(rows(TROOPS),r -> r.members!=null && r.members.includes(row.id));
			if( owner!=null ) return row.name+" · "+orElse(owner.name,owner.id)+" #"+(owner.members.indexOf(row.id)+1);
		}
		if( table==SHOPS && truth(row.name) ) {
			if( row.items?.length>0 ) {
				final stock = list(row.items).slice(0,2).map(id -> orElse(find(ITEMS,id)?.name,id));
				return row.name+" · "+stock.join("、")+(row.items.length>2 ? "…" : "");
			}
			if( row.restPerMember!=null ) return row.name+" · "+(truth(row.restPerMember) ? "每人 "+row.restPerMember+" 金" : "免费");
			if( row.rest>0 ) return row.name+" · 全队 "+row.rest+" 金";
		}
		final label = SplitContent.rowName(table,row,this,view) ?? SplitCharacter.rowName(this,table,row) ?? SplitCampaign.rowName(this,table,row);
		if( truth(label) ) return label;
		if( file(table).data.rows==null ) return title(table);
		final id = Reflect.field(row,key(table));
		final value = orElse(row.name,orElse(row.text,row.label));
		if( truth(value) ) return js.Lib.global.String(value).slice(0,120);
		if( table==BATTLES || table==RIFTS || table==TROOPS ) {
			final members = row.memberSlots ?? row.members;
			if( Std.isOfType(members,Array) ) {
				final names = list(members).map(m -> memberName(m,table)).filter(s -> s!="");
				if( names.length>0 ) return names.join("、");
			}
		}
		if( table==ENCOUNTERS ) switch row.kind {
			case "chapter": return "第 "+row.chapter+" 章 · "+list(row.groups).map(g -> memberName(g)).join("、");
			case "chapterLookup": return "世界地图章节分布";
			case "surfaceRate": return "地形遇敌率";
		}
		if( truth(row.itemId) && table!=ITEMS ) return orElse(find(ITEMS,row.itemId)?.name,row.itemId);
		if( truth(row.actorId) && table!=ACTORS ) {
			final who = orElse(find(ACTORS,row.actorId)?.name,row.actorId);
			return truth(row.usage) ? who+" · "+row.usage : who;
		}
		if( table==VISUALS && truth(row.walk?.name) ) return row.walk.name;
		if( table=="actors/progression" ) return "等级 "+row.level;
		if( table=="resources/glyphs" && integer(row.codePoint) && row.codePoint>=0 && row.codePoint<=0x10ffff )
			return js.Lib.global.String.fromCodePoint(row.codePoint)+" · "+row.codePoint;
		final filename = Std.isOfType(row.path,String) ? row.path.split("/").pop() : null;
		for( s in [filename,row.originalName,row.key,id,row.action] ) if( truth(s) ) return js.Lib.global.String(s);
		return "未命名";
	}

	public function touch(table:String):Void dirty.add(table);
	public function changed():Bool return dirty.size>0;

	public function updateEvent(table:String,row:Dynamic,next:Dynamic):Void {
		final field = key(table);
		if( !rows(table).contains(row) || !same(Reflect.field(row,field),Reflect.field(next,field)) )
			throw new Error("事件绑定已改变，请重新打开");
		if( Json.stringify(row)==Json.stringify(next) ) return;
		for( k in Object.keys(row) ) if( !Reflect.hasField(next,k) ) Reflect.deleteField(row,k);
		for( k in Object.keys(next) )
			Object.defineProperty(row,k,{value:Reflect.field(next,k),writable:true,enumerable:true,configurable:true});
		touch(table);
	}

	public function canAdd(table:String):Bool {
		return file(table).data.rows!=null && (Reflect.hasField(templates,table) || Reflect.hasField(gear,table) && tables.has(ITEMS));
	}

	public function append(table:String,row:Dynamic):Dynamic {
		rows(table).push(row);
		keys.set(row,Reflect.field(row,key(table)));
		touch(table);
		return row;
	}

	static function next(rows:Array<Dynamic>,key:String):Float {
		var n = 0.;
		for( row in rows ) {
			final value = Reflect.field(row,key);
			if( safeInt(value) ) n = Math.max(n,value+1);
		}
		return n;
	}

	public function add(table:String,?source:Dynamic):Dynamic {
		if( !canAdd(table) ) throw new Error("此表使用固定记录");
		return SplitCharacter.add(this,table,source,() -> addBase(table,source));
	}

	public function addBase(table:String,?source:Dynamic):Dynamic {
		if( Reflect.hasField(gear,table) ) {
			final spec = Reflect.field(gear,table);
			final item = addBase(ITEMS,source==null ? null : find(ITEMS,source.itemId));
			final record:Dynamic = EventUi.clone(source ?? spec.stats);
			record.itemId = item.id;
			if( source==null ) {
				item.name = "新"+title(table);
				item.kind = item.slot = spec.slot;
				if( spec.slot=="weapon" ) record.typeId = findRow(related("system/types"),t -> t.kind=="weapon")?.id ?? null;
			}
			return append(table,record);
		}
		final records = rows(table);
		final row:Dynamic = EventUi.clone(source ?? Reflect.field(templates,table));
		final prefix = table=="actors/classes" ? "class" : ~/s$/.replace(table.split("/")[1],"");
		final ids = new Set<String>(records.map(r -> r.id));
		var n = Math.max(1,next(records,"legacyId"));
		do row.id = prefix+"_"+StringTools.lpad(Std.string(n++),"0",3) while( ids.has(row.id) );
		if( truth(source?.name) ) row.name += " 副本";
		if( [ACTORS,ITEMS,SKILLS,"text/dialogues"].contains(table) ) row.legacyId = n-1;
		if( [SKILLS,"skills/schools","skills/enemy-profiles"].contains(table) ) row.sourceSlot = next(records,"sourceSlot");
		if( table=="system/types" ) row.code = next(records,"code");
		if( table==SHOPS && source==null ) {
			final stock = related(ITEMS);
			final item = findRow(stock,i -> i.price>0) ?? stock[0];
			if( item!=null ) row.items.push(item.id);
			else row.restPerMember = 0;
		}
		if( table==ACTORS ) {
			row.visualId ??= related(VISUALS)[0]?.id ?? null;
			if( row.hp==null && row.stats?.hp==null && related("system/new-game")[0]?.defaults?.soldiers==null ) row.hp = 100;
			// Resolve an enemy loadout for every actor, including allies.
			if( tables.has(LOADS) ) {
				final sourceId = source==null ? js.Lib.undefined : source.id;
				final enemy = findRow(rows(LOADS),r -> r.usage=="enemy" && same(r.actorId,sourceId));
				final load:Dynamic = enemy!=null ? EventUi.clone(enemy) : {usage:"enemy",weaponIndex:0,defenseIndex:0,
					slotItems:{weapon:null,armor:null,helmet:null,shield:null,accessory:null}};
				load.id = "enemy_"+row.id;
				load.actorId = row.id;
				append(LOADS,load);
			}
		}
		return append(table,row);
	}

	public function remove(table:String,row:Dynamic):Void {
		if( !canAdd(table) || !rows(table).contains(row) ) throw new Error("此表使用固定记录");
		SplitCharacter.remove(this,table,row,() -> removeBase(table,row));
	}

	// Store and troop IDs are scoped to the respective tables. Consider only
	// reference fields for them, including nested commands and member arrays.
	static final prose = new Set<String>(["name","label","text","description","note","originalName","styleName"]);
	static function references(value:Dynamic,id:Dynamic,fields:Null<Array<String>>,?field:String):Bool {
		if( value==null || js.Syntax.typeof(value)!="object" ) return same(value,id) && (fields==null || fields.contains(field));
		for( k in Object.keys(value) ) {
			if( field==null && k=="id" || prose.has(k) ) continue;
			if( references(Reflect.field(value,k),id,fields,Std.isOfType(value,Array) ? field : k) ) return true;
		}
		return false;
	}

	public function removeBase(table:String,row:Dynamic):Void {
		// Remove dependent gear too, but never cascade deletion to events.
		final linked = new Map<String,Dynamic>();
		linked.set(table,row);
		if( table==ACTORS ) {
			final load = findRow(related(LOADS),r -> same(r.actorId,row.id) && r.usage=="enemy");
			if( load!=null ) linked.set(LOADS,load);
		}
		if( Reflect.hasField(gear,table) ) {
			final item = find(ITEMS,row.itemId);
			if( item==null ) throw new Error("找不到对应的物品 · "+row.itemId);
			linked.set(ITEMS,item);
		}
		final id = row.id ?? row.itemId;
		final fields = switch table {
			case SHOPS: ["shopId"];
			case TROOPS: ["members","troopId"];
			default: null;
		}
		for( other in tables ) for( r in rows(other) ) {
			if( r!=linked.get(other) && references(r,id,fields) )
				throw new Error("「"+title(other)+"」中的 "+name(other,r)+" 正在引用 "+id);
		}
		for( key => record in linked ) {
			rows(key).remove(record);
			touch(key);
		}
	}

	static function unique(rows:Array<Dynamic>,field:String,label:String):Set<Dynamic> {
		final keys = new Set<Dynamic>();
		for( row in rows ) {
			final id = Reflect.field(row,field);
			if( id==null || js.Lib.global.String(id).trim()=="" || keys.has(id) )
				throw new Error(label+" 的 "+field+" 为空或重复 · "+id);
			keys.add(id);
		}
		return keys;
	}

	static function validateNumbers(value:Dynamic,at:String):Void {
		if( js.Syntax.typeof(value)=="number" && !Math.isFinite(value) ) throw new Error(at+" 需要有效数字");
		if( value!=null && js.Syntax.typeof(value)=="object" )
			for( key in Object.keys(value) ) validateNumbers(Reflect.field(value,key),at+"."+key);
	}

	public function validate():Void {
		for( table in dirty ) {
			final draft = file(table);
			final rows = draft.rows;
			final label = title(table);
			final field = key(table);
			if( draft.data.rows!=null && (field!="id" || Lambda.exists(rows,r -> r.id!=null)) ) unique(rows,field,label);
			for( k in ["legacyId","sourceSlot"] )
				if( Reflect.hasField(templates,table) && Lambda.exists(rows,r -> Reflect.field(r,k)!=null) ) unique(rows,k,label);
			final nonnegative = switch table {
				case ITEMS: ["price","displayPrice","heal"];
				case SKILLS: ["cost","power"];
				case "system/new-game": ["gold","food","experience","sp","maximumSp"];
				default: [];
			}
			for( row in rows ) {
				final id = Reflect.field(row,field);
				final at = label+" · "+(id ?? "");
				if( draft.data.rows!=null && !same(id,keys.get(row)) ) throw new Error(at+" 的固定编号不能修改");
				validateNumbers(row,at);
				for( k in nonnegative ) {
					final n = Reflect.field(row,k);
					if( n!=null && (!safeInt(n) || n<0) ) throw new Error(at+" 的 "+k+" 需要非负整数");
				}
				if( table==ACTORS ) {
					for( k in Object.keys(row.stats ?? {}) ) {
						final n = Reflect.field(row.stats,k);
						if( ["strength","intelligence","agility"].contains(k) && (!integer(n) || n<0 || n>255) )
							throw new Error(at+" 的武力、智力和敏捷应为 0 到 255 的整数");
					}
					if( row.levelRange!=null && row.levelRange[0]>row.levelRange[1] ) throw new Error(at+" 的最低等级不能超过最高等级");
					if( tables.has(VISUALS) && find(VISUALS,row.visualId)==null ) throw new Error(at+" 请选择角色图像");
					if( truth(row.growth?.profiled) && (!truth(row.referenceProfile) || find("actors/soldier-curves",row.growth.curveId)==null) )
						throw new Error(at+" 缺少成长曲线或参考属性");
				}
				if( table=="inventory/loot-groups" && (row.weights?.length!=row.slots?.length ||
					row.weights==null || !same(row.weights.reduce((a:Dynamic,b:Dynamic) -> a+b,0),64)) )
					throw new Error(at+" 的权重应与掉落栏一一对应，合计为 64");
				if( table=="events/map-events" && (!Std.isOfType(row.pages,Array) || !Std.isOfType(row.anchors,Array)) )
					throw new Error(at+" 缺少事件页或锚点");
			}
		}
		if( tables.has(LOADS) && (dirty.has(ACTORS) || dirty.has(LOADS)) ) {
			final enemies = unique(rows(LOADS).filter(r -> r.usage=="enemy"),"actorId","敌方装备");
			for( row in related(ACTORS) ) if( !enemies.has(row.id) ) throw new Error(row.id+" 缺少敌方装备");
		}
		SplitCharacter.validate(this);
		SplitCampaign.validate(this);
		SplitValidate.validate(this);
	}

	public function save():Void {
		validate();
		final edits = [];
		for( table in dirty ) {
			final draft = file(table);
			if( Json.stringify(SplitTables.parse(draft.originalText))!=Json.stringify(draft.data) )
				edits.push({table:table,originalText:draft.originalText,newText:Json.stringify(draft.data,null,"  ")+"\n"});
		}
		ProjectStorage.saveTables(path,edits);
		for( edit in edits ) file(edit.table).originalText = edit.newText;
		dirty.clear();
	}
}
