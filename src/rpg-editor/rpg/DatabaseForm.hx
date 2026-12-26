package rpg;

import rpg.EventUi.node;
import rpg.EventUi.button;

/** Data-bound fields edit the draft only. Reference controls always store stable IDs. */
class DatabaseForm {
	final db:DatabaseModel;
	final row:Dynamic;
	final change:Void->Void;
	final refresh:Void->Void;

	public function new(db:DatabaseModel,row:Dynamic,change:Void->Void,refresh:Void->Void) {
		this.db=db;
		this.row=row;
		this.change=change;
		this.refresh=refresh;
	}

	function section(parent:Dynamic,title:String,extra=""):Dynamic {
		var el=node(parent,"section","db-section "+extra);
		node(el,"h3",null,title);
		return el;
	}
	function pair(parent:Dynamic):Dynamic return node(parent,"div","db-pair");
	function field(p:Dynamic,title:String):Dynamic {
		var el=node(p,"label","db-field");
		node(el,"span",null,title);
		return el;
	}
	function set(key:String,v:Dynamic) {
		if( v==null ) Reflect.deleteField(row,key);
		else Reflect.setField(row,key,v);
		change();
	}
	function text(p:Dynamic,key:String,title:String,multi=false):Dynamic {
		var el=node(field(p,title),multi?"textarea":"input");
		if( !multi ) el.type="text";
		el.name=key;
		el.value=Reflect.field(row,key)??"";
		el.oninput=_->set(key,el.value);
		return el;
	}
	function number(p:Dynamic,key:String,title:String,fallback=0,min=0,max=65535,optional=false) {
		var el:Dynamic=node(field(p,title),"input");
		el.type="number";
		el.name=key;
		el.min=min;
		el.max=max;
		var value:Dynamic=Reflect.field(row,key);
		if( optional ) el.placeholder="默认";
		el.value=value!=null ? Std.string(value) : optional ? "" : Std.string(fallback);
		el.oninput=_->set(key,el.value=="" ? null : el.valueAsNumber);
	}
	function flag(p:Dynamic,key:String,title:String) {
		var label=node(p,"label","db-flag");
		var el=node(label,"input");
		el.type="checkbox";
		el.name=key;
		el.checked=Reflect.field(row,key)==true;
		el.onchange=_->set(key,el.checked);
		node(label,"span",null,title);
	}
	function choices(p:Dynamic,key:String,title:String,records:Array<Dynamic>,empty=true) {
		var select=node(field(p,title),"select");
		select.name=key;
		if( empty ) node(select,"option",null,"无").value="";
		for( r in records ) node(select,"option",null,r.name+" · "+r.id).value=r.id;
		var current=Reflect.field(row,key);
		if( current!=null && current!="" && !Lambda.exists(records,r->r.id==current) )
			node(select,"option",null,"失效 · "+current).value=current;
		select.value=current??"";
		select.onchange=_->set(key,select.value==""?null:select.value);
	}
	function ref(p:Dynamic,key:String,title:String,table:String) choices(p,key,title,db.rows(table));

	function refs(p:Dynamic,key:String,table:String,?fallback:Array<String>,limit=0,duplicates=false) {
		var keys:Array<String> = (Reflect.field(row,key)??fallback??[]).copy();
		var items=db.rows(table);
		function update() {
			set(key,keys);
			refresh();
		}
		for( i in 0...keys.length ) {
			var line=node(p,"div","db-reference");
			var record:Dynamic=Lambda.find(items,(r:Dynamic)->r.id==keys[i]);
			node(line,"span",null,(record==null?"失效":record.name)+" · "+keys[i]);
			button(line,"↑",()->{ var value=keys.splice(i,1)[0]; keys.insert(i-1,value); update(); },"dark").disabled=i==0;
			button(line,"×",()->{ keys.splice(i,1); update(); },"red").title="移除";
		}
		if( limit>0 && keys.length>=limit ) return;
		var list=node(p,"select","db-add-reference");
		list.name=key;
		node(list,"option",null,"＋ 添加"+DatabaseModel.label(table)).value="";
		for( r in items ) if( duplicates || !keys.contains(r.id) )
			node(list,"option",null,r.name+" · "+r.id).value=r.id;
		if( list.options.length==1 ) {
			list.options[0].textContent=items.length==0?"尚无"+DatabaseModel.label(table):"已全部添加";
			list.disabled=true;
		}
		list.onchange=_->{
			if( list.value!="" ) { keys.push(list.value); update(); }
		};
	}

	function traits(parent:Dynamic) {
		var area=section(parent,"特性");
		var traits:Array<Dynamic>=row.traits??[];
		for( i in 0...traits.length ) {
			var line=node(area,"div","db-trait");
			var r=traits[i];
			for( key in ["type","value"] ) {
				var input=node(line,"input");
				input.type="text";
				input.placeholder=key=="type"?"类型":"内容";
				input.value=Reflect.field(r,key)??"";
				input.oninput=_->{
					Reflect.setField(r,key,input.value);
					change();
				};
			}
			button(line,"×",()->{ traits.splice(i,1); change(); refresh(); },"red");
		}
		button(area,"＋ 添加特性",()->{
			traits.push({type:"",value:""});
			set("traits",traits);
			refresh();
		},"dark","add-trait");
	}

	function stats(parent:Dynamic) {
		var stats=section(parent,"基础能力");
		var line=pair(stats);
		number(line,"hp","生命值",10,1);
		number(line,"sp","策略点");
		line=pair(stats);
		number(line,"attack","攻击力",1,1);
		number(line,"defense","防御力");
		line=pair(stats);
		number(line,"strength","武力",0,0,255,true);
		number(line,"intelligence","智力",0,0,255,true);
		line=pair(stats);
		number(line,"hpGrowth","生命成长");
		number(line,"attackGrowth","攻击成长");
	}

	public function render(p:Dynamic,category:String,atlas:Null<String>) {
		var left=node(p,"div","db-stack");
		var right=node(p,"div","db-stack");
		var base=section(left,"基本设置");
		if( category=="system" || category=="display" ) {
			if( category=="system" ) {
				text(base,"title","游戏标题");
				number(base,"gold","初始金币",10,0,DatabaseModel.MAX_REWARD);
				number(base,"battleSeed","战斗随机种子",0,-2147483647-1,2147483647,true);
				var first:Dynamic=Lambda.find(db.rows("actors"),a->a.id=="hero")??db.rows("actors")[0];
				refs(section(right,"初始队伍 · 最多 7 名"),"party","actors",first==null?[]:[first.id],7);
				text(base,"currency","货币单位");
			}
			else {
				var line=pair(base);
				number(line,"screenWidth","画面宽度",256,1,16384);
				number(line,"screenHeight","画面高度",240,1,16384);
				text(base,"font","主字体");
				text(base,"numberFont","数字字体");
				flag(base,"showTitle","显示游戏标题");
				text(section(right,"界面设置"),"windowColor","窗口颜色");
			}
			return;
		}
		var identity=pair(base);
		text(identity,"name","名称");
		text(identity,"id","ID").title="已被引用的 ID 修改后，需要同步修改引用";
		switch category {
			case "actors":
				var line=pair(base);
				text(line,"nickname","昵称");
				ref(line,"classId","职业","classes");
				line=pair(base);
				number(line,"initialLevel","初始等级",1,1,99);
				number(line,"maxLevel","最高等级",99,1,99);
				text(base,"description","简介",true);
				DatabaseImages.render(section(left,"图像"),row,atlas,db.path,change);
				var equip=section(left,"初始装备","db-equipment");
				ref(equip,"weaponId","武器","weapons");
				for( slot in [{key:"shieldId",label:"盾牌"},{key:"helmetId",label:"头盔"},{key:"armorId",label:"身体"},{key:"accessoryId",label:"饰品"}] )
					ref(equip,slot.key,slot.label,"armors");
				stats(right);
				refs(section(right,"初始技能"),"skills","skills");
				traits(right);
			case "classes":
				text(base,"description","简介",true);
				number(base,"hpGrowth","生命成长");
				number(base,"attackGrowth","攻击成长");
				refs(section(left,"可习得技能"),"skills","skills");
				traits(right);
			case "skills":
				ref(base,"typeId","类型","types");
				var line=pair(base);
				number(line,"cost","消耗 SP");
				number(line,"power","威力",1,1);
				flag(base,"group","作用于全体");
				ref(base,"animationId","动画","animations");
				ref(base,"stateId","附加状态","states");
				text(base,"description","说明",true);
			case "items":
				number(base,"price","价格",1,1);
				number(base,"heal","回复量");
				ref(base,"stateId","附加状态","states");
				ref(base,"animationId","动画","animations");
				text(base,"description","说明",true);
			case "weapons","armors":
				ref(base,"typeId","类型","types");
				number(base,"price","价格");
				number(base,"attack","攻击力");
				number(base,"defense","防御力");
				text(base,"description","说明",true);
				traits(right);
			case "enemies":
				number(base,"level","等级",1,1,99);
				stats(left);
				refs(section(right,"可用技能"),"skills","skills");
				DatabaseImages.render(section(right,"图像"),row,atlas,db.path,change);
			case "troops":
				number(base,"chapter","章节",0,0,8);
				flag(base,"siege","攻城战");
				var rewards=section(left,"战斗奖励");
				ref(rewards,"drop","掉落物品","items");
				number(rewards,"gold","金币",0,0,DatabaseModel.MAX_REWARD);
				number(rewards,"experience","经验值",0,0,DatabaseModel.MAX_REWARD);
				refs(section(right,"额外成员 · 最多 6 名"),"members","enemies",null,6,true);
			case "shops":
				number(base,"rest","住宿价格");
				flag(base,"sell","允许出售物品");
				refs(section(right,"出售商品"),"items","items");
			case "states":
				number(base,"duration","持续回合",1);
				text(base,"description","说明",true);
				traits(right);
			case "animations":
				text(base,"asset","资源路径");
				number(base,"frames","帧数",1,1);
				number(base,"fps","每秒帧数",12,1);
			case "types":
				choices(base,"kind","用途",[{id:"element",name:"属性"},{id:"skill",name:"技能"},{id:"weapon",name:"武器"},{id:"armor",name:"防具"}],false);
			case "terms":
				text(base,"value","显示文本",true);
			case _:
		}
		text(section(right,"备注","db-notes"),"note","编辑器备注",true);
	}
}
