package rpg.split;

import haxe.Json;
import js.Syntax;
import js.lib.Error;
import js.lib.Map;
import js.lib.Object;
import js.lib.Set;
import js.node.Fs;
import rpg.storage.ProjectEntities;
import rpg.storage.ProjectStorage;

using Lambda;

class SplitEventValidation {
	/** Empty levels are valid ReturnLevel destinations. Prefer the compact index,
	    unless an external edit introduced a binding that it doesn't contain. */
	public static function targets(db:Dynamic):Array<Dynamic> {
		final events = new Map<String,Dynamic>();
		for (event in (db.related("events/map-events"):Array<Dynamic>)) events.set(event.entityIid,event);
		final listed = new Map<String,Array<String>>();
		for (row in events) if (row.levelIid!=null && row.levelIid!="") {
			if (!listed.has(row.levelIid)) listed.set(row.levelIid,[]);
			listed.get(row.levelIid).push(row.entityIid);
		}
		final result:Array<Dynamic> = [];
		if (!db.path || !Fs.existsSync(db.path)) {
			for (levelIid => ids in listed) for (entityIid in ids) {
				final name:String = events.get(entityIid).name;
				result.push({levelIid:levelIid,entityIid:entityIid,levelName:levelIid,name:name!=null && name!="" ? name : entityIid});
			}
			return result;
		}

		final project:Dynamic = Json.parse(~/^\uFEFF/.replace(Fs.readFileSync(db.path,"utf8"),""));
		final levels:Array<Dynamic> = project.levels?.length > 0 ? project.levels :
			[for (world in (project.worlds ?? [] :Array<Dynamic>)) for (level in (world.levels:Array<Dynamic>)) level];
		final targetFields = new Map<String,Int>();
		for (entity in (project.defs?.entities ?? [] : Array<Dynamic>)) {
			final field:Dynamic = Lambda.find((entity.fieldDefs ?? [] : Array<Dynamic>),(f:Dynamic) -> f.identifier=="targets");
			targetFields.set(entity.identifier,field?.uid);
		}
		final slots = new Map<Dynamic,Array<String>>();
		for (level in levels) {
			final iid:String = level.iid;
			final title = level.identifier ? level.identifier : iid;
			var rows:Array<Dynamic> = ProjectStorage.entityRows(db.path,iid);
			if (rows == null || listed.has(iid) && listed.get(iid).exists(id -> !rows.exists(e -> e.iid==id))) {
				final body = ProjectStorage.readLevel(db.path,level);
				rows = ProjectStorage.entityRows(db.path,iid) ?? ProjectEntities.summarize(body) ?? [];
			}
			if (rows.length==0) result.push({levelIid:iid,levelName:title,entityIid:null,name:""});
			for (row in rows) {
				final event = events.get(row.iid);
				final anchors:Array<Dynamic> = Syntax.strictEq(event?.enabled,false) ? [] : event?.anchors ?? [];
				final spawn = row.__identifier=="SpawnPoint";
				final item:Dynamic = {
					levelIid:iid, levelName:title, entityIid:row.iid,
					name:event?.name ? event.name : row.__identifier ? row.__identifier : row.iid,
					spawn:spawn, landing:spawn || anchors.exists(a -> a.role=="landing"),
					returnKeys:[for (a in anchors) if (a.role=="return") a.key]
				};
				result.push(item);
				final field = targetFields.get(row.__identifier);
				if (field!=null && row.refs!=null && (row.refs.length==0 || row.refFields!=null))
					slots.set(item,[for (i => id in (row.refs:Array<String>)) if (row.refFields[i]==field) id]);
			}
		}
		final destinations = new Map<String,String>();
		for (row in result) destinations.set(row.entityIid,row.levelIid);
		for (row => ids in slots)
			row.slots = [for (id in ids) {entityIid:id,levelIid:destinations.get(id)}];
		return result;
	}

	/** Share a single snapshot of the reference indexes across all pages in a pass. */
	public static function createValidator(db:Dynamic):(Dynamic,Bool)->Void {
		return new EventValidator(db).validate;
	}

	public static function validate(event:Dynamic,common:Bool,db:Dynamic):Void {
		new EventValidator(db).validate(event,common);
	}
}

private class EventValidator {
	static inline final COMMON = "events/common-events";
	static inline final ACTORS = "actors/actors";
	static final spec:Dynamic = EventUi.asset("events-v1.json");
	// The game translates these table instructions before applying the protocol.
	static final commands:Dynamic = Object.assign({},spec.commands,{
		ShowDialogue:{dialogueId:"string"}, CallCommon:spec.commands.Common, SetFlag:{id:"string",value:"bool"}
	});
	static final conditions:Dynamic = Object.assign({},spec.conditions,{Flag:{id:"string",value:"bool"}});
	static final lists = [
		"commands"=>"command","conditions"=>"condition","branches"=>"conditions","choices"=>"string",
		"strings"=>"string","directions"=>"direction","returnPoints"=>"returnPoint"
	];
	static final references = [
		"itemId"=>"inventory/items","actorId"=>ACTORS,"troopId"=>"battle/troops","shopId"=>"inventory/shops"
	];

	final db:Dynamic;
	final indexes = new Map<String,Map<String,Dynamic>>();
	final entities = new Map<String,Dynamic>();
	var levels:Set<String>;
	var sourceIid:String;
	public function new(db:Dynamic) this.db = db;

	function reference(table:String,id:String,path:String):Dynamic {
		if (!indexes.has(table)) {
			final index = new Map<String,Dynamic>();
			for (row in (db.related(table):Array<Dynamic>)) index.set(row.id,row);
			indexes.set(table,index);
		}
		final row = indexes.get(table).get(id);
		if (row==null) throw new Error(path+" 引用无效 · "+table+" · "+id);
		return row;
	}

	function target(levelIid:String,entityIid:String,path:String):Dynamic {
		if (levels==null) {
			levels = new Set();
			for (row in SplitEventValidation.targets(db)) {
				levels.add(row.levelIid);
				if (row.entityIid) entities.set(row.entityIid,row);
			}
		}
		if (levels.size>0 && levelIid!=null && !levels.has(levelIid)) throw new Error(path+" 关卡不存在 · "+levelIid);
		final row = entities.get(entityIid);
		if (levels.size>0 && entityIid!=null && (row==null || levelIid!=null && row.levelIid!=levelIid))
			throw new Error(path+" 实体不存在或不属于目标关卡 · "+entityIid);
		return row;
	}

	function landing(ref:Dynamic,path:String) {
		final row = target(ref.levelIid,ref.entityIid,path);
		if (row==null || row.spawn || row.landing==null) return;
		if (ref.anchorKey==null ? !row.landing : !row.returnKeys.includes(ref.anchorKey))
			throw new Error(path+" 实体缺少已启用的落点或返回锚点 · "+row.name);
	}

	static inline function integer(n:Dynamic):Bool return Std.isOfType(n,Int);
	static inline function string(s:Dynamic):Bool return Syntax.typeof(s)=="string" && s.trim().length>0;
	static inline function array(v:Dynamic):Bool return Syntax.code("Array.isArray({0})",v);

	static function validScalar(v:Dynamic,type:String):Null<Bool> {
		return switch type {
			case "string": string(v);
			case "int": integer(v);
			case "nonnegative": integer(v) && v>=0;
			case "randomMax": integer(v) && v>=0 && v<2147483647;
			case "partyCount": integer(v) && v>=1 && v<=7;
			case "percent": integer(v) && v>=1 && v<=100;
			case "bool": Syntax.typeof(v)=="boolean";
			case "direction": ["up","down","left","right"].contains(v);
			case "effect": ["flash","shake","fadeIn","fadeOut","tint"].contains(v);
			case "color": string(v) && ~/^#[0-9A-Fa-f]{6}$/.match(v);
			case "duration": integer(v) && v>=1 && v<=36000;
			case "opacity": Syntax.typeof(v)=="number" && v>=0 && v<=1;
			case "picture":
				string(v) && v.endsWith(".png") && !~/[\\:\x00]/.match(v)
					&& !(v.split("/"):Array<String>).exists(s -> s=="" || s=="." || s=="..");
			default: null;
		}
	}

	function check(v:Dynamic,type:String,path:String,depth=0):Void {
		if (depth>32) throw new Error(path+" 嵌套超过 32 层");
		function child(key:String,t:String)
			check(Reflect.field(v,key),t,path+"."+key,depth+1);
		final scalar = validScalar(v,type);
		if (scalar!=null) {
			if (!scalar) throw new Error(path+" 值无效 · "+type);
			return;
		}
		if (lists.exists(type)) {
			if (!array(v) || v.length==0 && ["choices","directions","branches"].contains(type))
				throw new Error(path+" 列表无效");
			for (i in 0...v.length) child(Std.string(i),lists.get(type));
			return;
		}
		switch type {
			case "returnPoint":
				child("levelIid","string");
				if (v.point!=null) {
					check(v.point.x,"nonnegative",path+".point.x",depth+1);
					check(v.point.y,"nonnegative",path+".point.y",depth+1);
					check(v.point.direction,"direction",path+".point.direction",depth+1);
					target(v.levelIid,null,path);
				} else {
					child("entityIid","string");
					if (v.anchorKey!=null) child("anchorKey","string");
					landing(v,path);
				}
			case "window":
				for (key in ["x","y","width","height"]) child(key,"nonnegative");
				if (!v.width || !v.height || v.width+v.x>256 || v.height+v.y>240) throw new Error(path+" 对话框超出画面");
			case "command","condition":
				final shapes = type=="command" ? commands : conditions;
				if (!string(v?.type) || !Reflect.hasField(shapes,v.type)) {
					final name:String = v==null ? "undefined" : js.Lib.global.String(v.type);
					throw new Error(path+" 未支持的"+(type=="command"?"指令":"条件")+" · "+name);
				}
				final slot = v.type=="Transfer" && v.targetSlot!=null;
				final shape:Dynamic = slot ? commands.TransferSlot : Reflect.field(shapes,v.type);
				for (field in Object.keys(shape)) {
					var kind:String = Reflect.field(shape,field);
					if (StringTools.endsWith(kind,"?")) {
						if (!Reflect.hasField(v,field)) continue;
						kind = kind.substring(0,kind.length-1);
					}
					final key = slot && field=="slot" ? "targetSlot" : field;
					child(key,kind);
					if (references.exists(key)) reference(references.get(key),Reflect.field(v,key),path+"."+key);
				}
				checkReferences(v,slot,path,depth);
			default: throw new Error(path+" 未知事件参数类型 · "+type);
		}
	}

	function checkReferences(v:Dynamic,slot:Bool,path:String,depth:Int):Void {
		switch v.type {
			case "CallCommon","Common":
				if (v.args!=null) throw new Error(path+" 调用公共事件不支持参数");
				reference(COMMON,v.id,path+".id");
			case "ShowDialogue":
				final dialogue = reference("text/dialogues",v.dialogueId,path+".dialogueId");
				if (dialogue.eventId!=null) reference(COMMON,dialogue.eventId,path+".eventId");
				else check(dialogue.text,"string",path+".dialogue.text");
			case "Roster":
				if (v.protectedActors!=null) for (id in (v.protectedActors:Array<String>)) reference(ACTORS,id,path+".protectedActors");
			case "Flag","SetFlag": reference("events/flags",v.id,path+".id");
			case "SourceEntity": target(null,v.entityIid,path);
			case "ReturnLevel": target(v.levelIid,null,path);
			case "Transfer","TransferSlot","ReturnToParent":
				if (slot || v.type=="TransferSlot") {
					final index:Int = slot ? v.targetSlot : v.slot;
					if (index<0) throw new Error(path+" 传送目标需要非负整数槽位");
					if (v.levelIid!=null || v.entityIid!=null) throw new Error(path+" 传送槽位与指定实体不能同时设置");
					// Common events have no fixed source. Only check indexed targets fields.
					final slots:Array<Dynamic> = sourceIid==null ? null : target(null,sourceIid,path)?.slots;
					if (slots!=null) {
						if (slots[index]==null) throw new Error(path+" 地图实体未配置传送槽位 · "+index);
						landing(slots[index],path);
					}
				} else if (v.type=="Transfer") landing(v,path);
				transferRules(v,path,depth);
		}
	}

	function transferRules(command:Dynamic,path:String,depth:Int) {
		function switches(value:Dynamic,at:String) {
			if (value==null) return;
			if (Syntax.typeof(value)!="object" || array(value) ||
				Object.keys(value).exists(k -> !string(k) || Syntax.typeof(Reflect.field(value,k))!="boolean"))
				throw new Error(at+" 开关设置无效");
		}
		switches(command.setSwitches,path);
		if (command.arrivalRules==null) return;
		if (!array(command.arrivalRules)) throw new Error(path+" 到达规则需要列表");
		for (i => rule in (command.arrivalRules:Array<Dynamic>)) {
			final at = path+".arrivalRules."+i;
			if (rule==null || Syntax.typeof(rule)!="object" || array(rule)) throw new Error(at+" 到达规则无效");
			if (rule.conditions!=null) check(rule.conditions,"conditions",at+".conditions",depth+1);
			if (rule.toLevelIid!=null) {
				check(rule.toLevelIid,"string",at+".toLevelIid");
				target(rule.toLevelIid,null,at);
			}
			if (rule.redirect!=null) {
				check(rule.redirect.levelIid,"string",at+".redirect.levelIid");
				check(rule.redirect.entityIid,"string",at+".redirect.entityIid");
				landing(rule.redirect,at);
			}
			for (key in ["x","y","dx","dy","sourceYBelow"])
				if (Reflect.hasField(rule,key)) check(Reflect.field(rule,key),"int",at+"."+key);
			for (key in ["direction","entryDirection"])
				if (Reflect.hasField(rule,key)) check(Reflect.field(rule,key),"direction",at+"."+key);
			switches(rule.setSwitches,at);
			if (rule.deploy!=null) {
				final d:Dynamic = rule.deploy;
				check(d.entityIid,"string",at+".deploy.entityIid");
				check(d.direction,"direction",at+".deploy.direction");
				check(d.candidates,"choices",at+".deploy.candidates");
				target(null,d.entityIid,at+".deploy");
				for (id in (d.candidates:Array<String>)) target(null,id,at+".deploy");
			}
		}
	}

	function validatePage(page:Dynamic) {
		if (!spec.triggers.includes(page?.trigger)) throw new Error("触发条件无效");
		if (Reflect.hasField(page,"chanceOneIn") && (page.trigger!="PlayerStep" || !integer(page.chanceOneIn) || page.chanceOneIn<1))
			throw new Error("每步触发概率的分母必须是正整数，且仅适用于玩家移动一步");
		if (page.priority!=null && !["below","same","above"].contains(page.priority)) throw new Error("优先级无效");
		if (page.range!=null && !["self","front"].contains(page.range)) throw new Error("触发范围无效");
		if (page.facing!=null) check(page.facing,"direction","facing");
		if (page.entityDefUid!=null) check(page.entityDefUid,"nonnegative","entityDefUid");
		for (key in ["walkAnime","stepAnime","directionFix","through","enabled","pressOnly"])
			if (Reflect.hasField(page,key)) check(Reflect.field(page,key),"bool",key);
		final g = page.graphic;
		if (g?.tile!=null) {
			check(g.tile,"nonnegative","graphic.tile");
			if (g.source!="levelTileset" || g.characterId!=null) throw new Error("图块来源无效");
		} else if (g!=null) {
			if (!integer(g.characterId) || g.characterId<0 || g.characterId>239) throw new Error("角色图像应为 0 到 239");
			check(g.direction,"direction","graphic.direction");
			if (g.walkSheet!=null) check(g.walkSheet,"picture","graphic.walkSheet");
			if (g.partyIndex!=null && (!integer(g.partyIndex) || g.partyIndex<0 || g.partyIndex>=7)) throw new Error("队伍索引无效");
		}
		final m = page.movement;
		if (m!=null && m.type!="fixed") {
			if (!["random","approach","custom"].contains(m.type)) throw new Error("移动类型无效");
			if (!integer(m.speed) || m.speed<1 || m.speed>6 || !integer(m.frequency) || m.frequency<1 || m.frequency>5)
				throw new Error("移动速度或频率无效");
			if (m.type=="custom" || m.route?.length>0) check(m.route,"directions","movement.route");
		}
		check(page.conditions ?? [],"conditions","conditions");
		check(page.commands,"commands","commands");
	}

	public function validate(event:Dynamic,common:Bool):Void {
		sourceIid = common ? null : event.entityIid;
		if (common) {
			if (!string(event.id) || !~/^[a-zA-Z0-9_-]+$/.match(event.id)) throw new Error("公共事件编号无效");
			if (event.dialect!=null || event.mode=="query") throw new Error("不支持脚本或查询类公共事件");
			if (event.pages==null) return check(event.program,"commands","program");
			if (!array(event.pages) || event.program!=null || !(event.pages:Array<Dynamic>).exists(p->Syntax.strictNeq(p?.enabled,false)))
				throw new Error("分页公共事件需至少一个启用的事件页，且不能同时设置 program");
		} else {
			if (!string(event.entityIid) || !array(event.anchors) || !array(event.pages))
				throw new Error("地图事件缺少绑定、锚点或页面");
			if (!integer(event.order)) throw new Error("执行顺序应为整数");
			if (event.placement!=null) {
				check(event.placement.group,"string","placement.group");
				check(event.placement.order,"nonnegative","placement.order");
			}
		}
		for (i => page in (event.pages:Array<Dynamic>)) {
			try validatePage(page) catch (e:Dynamic) {
				e.pageIndex = i;
				e.message = "第 "+(i+1)+" 页 · "+e.message;
				throw e;
			}
		}
	}
}
