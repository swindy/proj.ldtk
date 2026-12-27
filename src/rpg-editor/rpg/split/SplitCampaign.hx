package rpg.split;

import js.lib.Error;
import js.lib.Object;
import js.lib.Set;
import rpg.split.SplitTables.TableValues.*;

class SplitCampaign {
	static inline final SETUP = "system/new-game";
	static inline final MAP = "events/map-events";
	static inline final ACTORS = "actors/actors";
	static inline final PARTY_LIMIT = 7;
	static final inputs = {move_left:"向左",move_right:"向右",move_up:"向上",move_down:"向下",
		fc_confirm:"确定",fc_cancel:"取消",fc_start:"开始",fc_select:"选择"};

	// Link to runtime sources without adding substitute rows to empty optional tables.
	public static function empty(table:String,?view:String):Array<Dynamic> {
		return switch orElse(view,table) {
			case "actors/classes": ["当前职业表为空。可在角色记录中编辑出战技能。",[ACTORS,"skills/skills"]];
			case "skills/states": ["当前状态表为空。事件可通过开关和变量记录状态。",[MAP,"events/common-events"]];
			case "battle/troops": ["暂无敌人和敌群。新建后可通过战斗指令引用。",["events/common-events"]];
			case "text/terms": ["当前工程没有自定义用语。界面用语和菜单文本分别保存。",["text/ui-strings","text/menus","text/dialogues"]];
			case "resources/animations": ["当前工程没有自定义动画。请选择攻击或战败动作，完整配置中包含素材与备用动作。",
				["attack-clips","defeat-profiles","resources/attack-animations","resources/defeat-poses","resources/battle-graphics"]];
			default: ["当前表暂无记录。",[]];
		}
	}

	public static function rowName(db:SplitDatabase,table:String,row:Dynamic):Null<String> {
		if( truth(row.name) ) return null;
		return switch table {
			case "battle/formations": orElse(db.find("skills/skills",row.skillId)?.name,row.code);
			case "system/input": Reflect.hasField(inputs,row.action) ? Reflect.field(inputs,row.action) : null;
			case "actors/roster-rules": row.kind=="limits" ? "队伍人数与栏位上限" : null;
			default: null;
		}
	}

	public static function anchors(db:SplitDatabase,?rows:Array<Dynamic>):Array<Dynamic> {
		final points = [];
		for( row in rows ?? db.related(MAP) ) {
			if( same(row.enabled,false) ) continue;
			for( a in list(row.anchors) )
				if( truth(a.key) && (a.role=="start" || a.role=="return") )
					points.push({key:a.key,role:a.role,name:orElse(row.name,a.key)});
		}
		return points;
	}

	public static function validateAnchors(db:SplitDatabase,?rows:Array<Dynamic>):Void {
		if( !db.tables.has(MAP) ) return;
		final start = db.related(SETUP)[0];
		final points = anchors(db,rows);
		final returns = new Set<String>();
		for( a in points ) if( a.role=="return" ) {
			if( returns.has(a.key) ) throw new Error("返回点重复 · "+a.key);
			returns.add(a.key);
		}
		if( start?.startId!=null && !Lambda.exists(points,a -> a.role=="start" && same(a.key,start.startId)) )
			throw new Error("开局状态找不到启用的起点 · "+start.startId);
		for( key in list(start?.returnPoints) ) if( !returns.has(key) )
			throw new Error("开局状态找不到启用的返回点 · "+key);
	}

	public static function soldiers(db:SplitDatabase,start:Dynamic,m:Dynamic):Dynamic {
		final actor = db.find(ACTORS,m.actorId);
		return m.soldiers ?? actor?.hp ?? actor?.stats?.hp ?? start.defaults?.soldiers;
	}

	// Swapping two members must also preserve formation references.
	public static function setMember(setup:Dynamic,member:Dynamic,id:String):Void {
		final old = member.actorId;
		final other = findRow(setup.party,p -> same(p.actorId,id));
		if( other!=null ) other.actorId = old;
		member.actorId = id;
		setup.formation = list(setup.formation).map(key -> same(key,old) ? id : same(key,id) ? old : key);
	}

	public static function renderStart(db:SplitDatabase,row:Dynamic,ui:Dynamic,form:Dynamic):Void {
		final left = form.left, right = form.right, base = form.base;
		final node:Dynamic = form.node, section:Dynamic = form.section, control:Dynamic = form.control, fold:Dynamic = form.fold;
		final group:Dynamic = form.group, changed:Dynamic = form.changed, button:Dynamic = form.button;
		final used = new Set<String>(["name","id","label","text"]);
		function take(...keys:String):Array<String> {
			for( key in keys ) used.add(key);
			return keys.toArray();
		}
		function pick(parent:Dynamic,label:String,path:String,options:Array<Dynamic>,current:String,change:String->Void) {
			final wrap = node(parent,"label","db-field");
			node(wrap,"span",null,label);
			final el = node(wrap,"select");
			el.name = path;
			for( option in options ) {
				final name = option.name, key = option.key;
				node(el,"option",null,!truth(key) || same(name,key) ? name : name+" · "+key).value = key;
			}
			if( !Lambda.exists(options,o -> same(o.key,current)) ) node(el,"option",null,current).value = current;
			el.value = current;
			el.onchange = () -> {
				change(el.value);
				changed(SETUP);
			};
		}
		function refresh() {
			changed(SETUP);
			ui.refresh();
		}
		final points = anchors(db);
		final starts = points.filter(a -> a.role=="start");
		final returns = points.filter(a -> a.role=="return");
		if( starts.length>0 ) {
			take("startId");
			starts.unshift({key:"",name:"自动选择"});
			pick(base,"开局起点","startId",starts,row.startId ?? "",id -> {
				if( id!="" ) row.startId = id;
				else Reflect.deleteField(row,"startId");
			});
		}
		else group(base,row,take("startId"));
		if( returns.length>0 || row.returnPoints?.length>0 ) {
			take("returnPoints");
			final stack = section(left,"开局返回点");
			node(stack,"small","db-shared","从下往上返回，排在末尾的地点最先使用。");
			for( i => id in list(row.returnPoints) ) {
				final line = node(stack,"div","db-reference");
				pick(line,"返回点 "+(i+1),"returnPoints."+i,returns,id,v -> row.returnPoints[i]=v);
				button(line,"↑",() -> {
					row.returnPoints.splice(i-1,0,row.returnPoints.splice(i,1)[0]);
					refresh();
				}).disabled = i==0;
				button(line,"×",() -> { row.returnPoints.splice(i,1); refresh(); }).title = "删除返回点";
			}
			if( returns.length>0 ) button(stack,"添加返回点",() -> {
				(row.returnPoints ??= []).push(returns[0].key);
				refresh();
			});
		}
		group(base,row,take("gold","food","experience","sp","maximumSp","battleSeed"));
		take("introEvent");
		control(base,row,"introEvent","introEvent",SETUP,"开场公共事件");
		node(base,"small","db-shared","新游戏读取这里的经验值和战斗随机种子。开场公共事件只在新游戏时播放。");
		final bag = section(left,"初始物品与开关");
		for( pair in [["initialItems","物品"],["initialFlags","开关"]] ) {
			final key = pair[0];
			take(key);
			if( Std.isOfType(Reflect.field(row,key),Array) ) group(bag,row,[key]);
			else button(bag,"设置初始"+pair[1],() -> { Reflect.setField(row,key,[]); refresh(); });
		}
		take("initialVariables");
		final vars = section(left,"初始变量");
		for( key in Object.keys(row.initialVariables ?? {}) ) {
			final line = node(vars,"div","db-key-value");
			control(line,row.initialVariables,key,"initialVariables."+key,SETUP,key,"variableValue");
			button(line,"×",() -> { Reflect.deleteField(row.initialVariables,key); refresh(); }).title = "删除变量";
		}
		final line = node(vars,"div","db-key-value");
		final keyInput = node(line,"input");
		keyInput.placeholder = "新变量名称";
		keyInput.name = "newVariable";
		button(line,"添加",() -> {
			final key = keyInput.value.trim();
			if( key=="" || Reflect.hasField(row.initialVariables ?? {},key) ) {
				keyInput.setCustomValidity(key!="" ? "变量名称重复" : "请填写变量名称");
				keyInput.reportValidity();
				return;
			}
			Object.defineProperty(row.initialVariables ??= {},key,{value:0,writable:true,configurable:true,enumerable:true});
			refresh();
		});
		keyInput.oninput = () -> keyInput.setCustomValidity("");

		final party:Array<Dynamic> = row.party;
		if( Std.isOfType(row.formation,Array) ) {
			take("formation");
			final lineup = section(right,"出场顺序");
			final choices = party.map(m -> ({key:m.actorId,name:orElse(db.find(ACTORS,m.actorId)?.name,m.actorId)}));
			for( i => id in list(row.formation) ) pick(lineup,"位置 "+(i+1),"formation."+i,choices,id,next -> {
				final j = row.formation.indexOf(next);
				if( j>=0 ) row.formation[j] = id;
				row.formation[i] = next;
				ui.refresh();
			});
		}
		take("party");
		final box = section(right,"开局队伍");
		node(box,"small","db-shared","兵力与装备按成员独立设置。武器和防具会计入该成员开局攻防。");
		for( i => m in party ) {
			final path = "party."+i;
			final actor = db.find(ACTORS,m.actorId);
			fold(box,path,orElse(actor?.name,m.actorId),"兵力 "+(soldiers(db,row,m) ?? "未设置")+" · 位置 "+m.slot,(p:Dynamic) -> {
				group(p,m,["actorId","slot"],SETUP,path+".");
				control(p,m,"soldiers",path+".soldiers",SETUP,"开局兵力");
				if( m.soldiers==null ) node(p,"small","db-shared","兵力来自角色属性或默认配置，填写后单独设置。");
				if( m.equipment!=null ) {
					final labels = {weapon:"武器",armor:"防具",helmet:"头盔",shield:"盾牌",accessory:"饰品（参考）"};
					for( key in ["weapon","armor","helmet","shield","accessory"] )
						control(p,m.equipment,key,path+".equipment."+key,SETUP,Reflect.field(labels,key));
				}
				else button(p,"设置个人装备",() -> { m.equipment={}; refresh(); });
				if( m.unequippedInventory!=null ) group(p,m,["unequippedInventory"],SETUP,path+".");
				else button(p,"单独设置随身物品",() -> {
					m.unequippedInventory = list(row.defaults?.unequippedInventory).copy();
					refresh();
				});
				if( party.length>1 ) button(p,"移出开局队伍",() -> {
					party.splice(i,1);
					row.formation = list(row.formation).filter(id -> !same(id,m.actorId));
					refresh();
				});
				final extras = Object.keys(m).filter(k -> !["actorId","slot","soldiers","minimumSoldiers","equipment","unequippedInventory"].contains(k));
				group(p,m,extras,SETUP,path+".");
			});
		}
		final available = findRow(db.related(ACTORS),a -> !Lambda.exists(party,m -> same(m.actorId,a.id)));
		if( available!=null && party.length<PARTY_LIMIT ) button(box,"添加开局成员",() -> {
			var slot = 0;
			while( Lambda.exists(party,m -> same(m.slot,slot)) ) slot++;
			final m:Dynamic = {actorId:available.id,slot:slot,equipment:{}};
			m.soldiers = soldiers(db,row,m) ?? 100;
			party.push(m);
			row.formation.push(m.actorId);
			refresh();
		});
		if( row.defaults!=null ) {
			take("defaults");
			group(section(right,"默认配置"),row.defaults,Object.keys(row.defaults),SETUP,"defaults.");
		}
		final other = Object.keys(row).filter(k -> !used.has(k));
		if( other.length>0 ) {
			final extra = section(left,"参考字段");
			node(extra,"small","db-shared","试玩的队长由出场顺序决定，章节和剧情进度请在初始变量中设置。");
			group(extra,row,other);
		}
	}

	public static function validate(db:SplitDatabase):Void {
		if( !db.dirty.has(SETUP) && !db.dirty.has(MAP) ) return;
		validateAnchors(db);
		final start = db.related(SETUP)[0];
		if( start==null || !db.dirty.has(SETUP) || !Std.isOfType(start.party,Array) ) return;
		final party:Array<Dynamic> = start.party;
		final formation = start.formation ?? party.map(m -> m.actorId);
		final ids = new Set<String>(formation);
		final slots = new Set<Int>();
		final seen = new Set<String>();
		if( ids.size==0 || ids.size!=formation.length || ids.size>PARTY_LIMIT )
			throw new Error("开局出场顺序不能为空、重复或超出队伍人数上限");
		for( m in party ) {
			final id = m.actorId;
			if( !truth(id) || seen.has(id) || db.tables.has(ACTORS) && db.find(ACTORS,id)==null )
				throw new Error("开局出场成员缺失或重复 · "+id);
			seen.add(id);
			if( m.slot!=null ) {
				if( !integer(m.slot) || m.slot<0 || m.slot>=PARTY_LIMIT || slots.has(m.slot) )
					throw new Error("开局队伍位置无效或重复 · "+id);
				slots.add(m.slot);
			}
			final hp = soldiers(db,start,m);
			if( !integer(hp) || hp<1 || hp>65535 ) throw new Error("开局兵力须为 1 到 65535 的整数 · "+id);
		}
		for( id in ids ) if( !seen.has(id) ) throw new Error("开局出场成员缺失 · "+id);
	}
}
