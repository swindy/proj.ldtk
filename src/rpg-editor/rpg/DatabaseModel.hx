package rpg;

import js.lib.Error;
import js.node.Fs;
import js.node.Path;
import haxe.Json;

/** Editable copy of game/database.json. Keep unrecognized runtime data when saving. */
class DatabaseModel {
	public static final categories = [
		{id:"actors",label:"角色"}, {id:"classes",label:"职业"}, {id:"skills",label:"技能"},
		{id:"items",label:"物品"}, {id:"weapons",label:"武器"}, {id:"armors",label:"防具"},
		{id:"enemies",label:"敌人"}, {id:"troops",label:"敌群"}, {id:"shops",label:"商店"},
		{id:"states",label:"状态"}, {id:"animations",label:"动画"},
		{id:"entities",label:"实体"}, {id:"tilesets",label:"图块集"}, {id:"events",label:"公共事件"},
		{id:"system",label:"系统 1"}, {id:"display",label:"系统 2"},
		{id:"types",label:"类型"}, {id:"terms",label:"用语"}
	];
	public static final required = ["actors","items","troops","shops"];
	public static inline var MAX_REWARD = 0xffffff;
	public final path:String;
	public var data(default,null):Dynamic;
	var snapshot:String;
	var original:Null<String>;

	public static function label(id:String):String {
		for( category in categories ) if( category.id==id ) return category.label;
		return id;
	}

	public static function table(id:String):String return id=="enemies" ? "troops" : id;
	public static function isList(id:String):Bool return !["entities","tilesets","events","system","display","enemies"].contains(id);

	public function new(path:String) {
		this.path = path;
		original = read();
		data = original!=null ? Json.parse(original) : EventUi.clone(EventUi.asset("database-v1.json"));
		if( data==null || js.Syntax.strictNeq(data.version,1) ) throw new Error("不支持的数据库版本");
		for( c in categories ) if( isList(c.id) ) {
			var list = Reflect.field(data,c.id);
			if( list==null && !required.contains(c.id) ) Reflect.setField(data,c.id,[]);
			else if( !Std.isOfType(list,Array) ) throw new Error(c.label+" 表格式错误");
		}
		snapshot = Json.stringify(data);
	}

	function read():Null<String> {
		var file = Events.databaseFile(path);
		return Fs.existsSync(file) ? Fs.readFileSync(file,"utf8") : null;
	}

	public function rows(id:String):Array<Dynamic> return Reflect.field(data,table(id));
	public function changed():Bool return snapshot!=Json.stringify(data);
	public function discard() data = Json.parse(snapshot);

	public function add(id:String,?source:Dynamic):Dynamic {
		var list = rows(id);
		var base = table(id);
		if( base=="classes" ) base="class";
		else if( StringTools.endsWith(base,"s") ) base = base.substr(0,base.length-1);
		var n = 1;
		var key:String;
		do key = base+"_"+StringTools.lpad(Std.string(n++),"0",3) while( Lambda.exists(list,r->r.id==key) );
		var row:Dynamic = source==null ? {} : EventUi.clone(source);
		row.id = key;
		row.name = source==null ? "新"+label(id) : source.name+" 副本";
		if( source==null ) switch table(id) {
			case "actors","troops": row.hp=10; row.attack=1;
			case "skills": row.cost=0; row.power=1;
			case "items": row.price=1;
			case "shops": row.items=rows("items").length==0 ? [] : [rows("items")[0].id];
			case "types": row.kind="element";
			case "terms": row.value="";
			case _:
		}
		list.push(row);
		return row;
	}

	public function remove(id:String,row:Dynamic) {
		var list = rows(id);
		if( list.length<=1 && required.contains(table(id)) ) throw new Error(label(id)+"至少需要一条记录");
		list.remove(row);
	}

	public function validate() {
		var keys:Map<String,Map<String,Bool>> = [];
		for( c in categories ) if( isList(c.id) ) {
			var list = rows(c.id);
			if( required.contains(c.id) && list.length==0 ) throw new Error(c.label+"至少需要一条记录");
			var seen:Map<String,Bool> = [];
			for( i in 0...list.length ) {
				var r = list[i];
				var at = c.label+" 第 "+(i+1)+" 条";
				if( r==null || !Std.isOfType(r.id,String) || StringTools.trim(r.id)=="" || seen.exists(r.id) ) throw new Error(at+" 的 ID 为空或重复");
				if( !Std.isOfType(r.name,String) || StringTools.trim(r.name)=="" ) throw new Error(at+" 缺少名称");
				seen.set(r.id,true);
			}
			keys.set(c.id,seen);
		}

		function num(at:String,v:Dynamic,min:Int,max:Int,needed=false) {
			if( v==null && !needed ) return;
			if( !Std.isOfType(v,Int) || v<min || v>max ) throw new Error(at+" 需要 "+min+" 到 "+max+" 之间的整数");
		}
		function ref(at:String,value:Dynamic,t:String) {
			if( value!=null && value!="" && (!Std.isOfType(value,String) || !keys.get(t).exists(value)) )
				throw new Error(at+" 引用的"+label(t)+"不存在 · "+Std.string(value));
		}
		function refs(at:String,list:Dynamic,t:String,limit=0,repeat=false):Int {
			if( list==null ) return 0;
			if( !Std.isOfType(list,Array) ) throw new Error(at+" 必须是列表");
			var seen:Array<String> = [];
			for( id in (list:Array<String>) ) {
				if( id==null || id=="" || (!repeat && seen.contains(id)) ) throw new Error(at+" 有空值或重复引用");
				ref(at,id,t);
				seen.push(id);
			}
			if( limit>0 && seen.length>limit ) throw new Error(at+" 最多 "+limit+" 项");
			return seen.length;
		}
		for( name in ["actors","troops","skills","items","shops","classes","weapons","armors","states","animations"] )
			for( row in rows(name) ) {
				var at = label(name)+"「"+row.name+"」";
				function number(k:String,min=0,max=65535,needed=false) num(at+" "+k,Reflect.field(row,k),min,max,needed);
				number("characterId",0,239);
				number("portraitId",0,239);
				number("battlerId",0,239);
				switch name {
					case "actors","troops":
						number("hp",1,65535,true);
						number("attack",1,65535,true);
						for( k in ["defense","sp","hpGrowth","attackGrowth"] ) number(k);
						for( k in ["strength","intelligence"] ) number(k,0,255);
						refs(at,row.skills,"skills");
						if( name=="actors" ) {
							number("initialLevel",1,99);
							number("maxLevel",1,99);
							if( (row.initialLevel??1)>(row.maxLevel??99) ) throw new Error(at+" 初始等级不能超过最高等级");
							ref(at,row.classId,"classes");
							ref(at,row.weaponId,"weapons");
							for( k in ["shieldId","helmetId","armorId","accessoryId"] ) ref(at,Reflect.field(row,k),"armors");
						}
						else {
							number("level",1,99);
							number("gold",0,MAX_REWARD);
							number("experience",0,MAX_REWARD);
							number("chapter",0,8);
							if( row.drop=="" ) throw new Error(at+" 请重新选择掉落物品");
							ref(at,row.drop,"items");
							refs(at,row.members,"troops",6,true);
						}
					case "skills": number("cost",0,65535,true); number("power",1,65535,true);
					case "items": number("price",1,65535,true); number("heal");
					case "shops":
						number("rest");
						if( row.items==null || refs(at,row.items,"items")==0 && (row.rest??0)==0 ) throw new Error(at+" 请选择商品或设置住宿价格");
					case "classes": number("hpGrowth"); number("attackGrowth"); refs(at,row.skills,"skills");
					case "animations": number("frames",1); number("fps",1);
					case "states": number("duration");
					case "weapons","armors": number("price"); number("attack"); number("defense");
					case _:
				}
				var flag = switch name {
					case "skills": "group";
					case "shops": "sell";
					case "troops": "siege";
					default: null;
				};
				if( flag!=null && Reflect.field(row,flag)!=null && !Std.isOfType(Reflect.field(row,flag),Bool) )
					throw new Error(at+" "+flag+" 应为开关值");
				ref(at,row.typeId,"types");
				ref(at,row.animationId,"animations");
				ref(at,row.stateId,"states");
			}
		if( data.party!=null && refs("初始队伍",data.party,"actors",7)==0 ) throw new Error("初始队伍至少需要一名角色");
		num("战斗随机种子",data.battleSeed,-2147483647-1,2147483647);
		num("初始金币",data.gold,0,MAX_REWARD);
		num("画面宽度",data.screenWidth,1,16384);
		num("画面高度",data.screenHeight,1,16384);
		if( Fs.existsSync(Events.file(path)) || Events.drafts.exists(path) )
			Events.validate(path,Events.current(path),null,data);
	}

	public function save() {
		validate();
		if( original!=read() ) throw new Error("数据库已被其他窗口修改，请重新打开");
		var dest = Events.databaseFile(path);
		var dir = Path.dirname(dest);
		if( !Fs.existsSync(dir) ) Fs.mkdirSync(dir);
		var temp = dest+"."+Events.uuid()+".tmp";
		var output = Json.stringify(data,null,"  ")+"\n";
		try {
			Fs.writeFileSync(temp,output,{flag:"wx",encoding:"utf8"});
			EventUi.asset("project-storage.cjs").publish(path,temp,dest);
		}
		catch(e:Dynamic) {
			if( Fs.existsSync(temp) ) Fs.unlinkSync(temp);
			throw e;
		}
		original = output;
		snapshot = Json.stringify(data);
	}
}
