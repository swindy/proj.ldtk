package rpg;

import rpg.split.SplitDatabase;
import rpg.split.SplitEvents;

import rpg.EventUi.node;
import rpg.EventUi.button;
import rpg.EventUi.clone;
import js.lib.Promise;
import js.lib.Error;

/** Project-level events and template bindings use the same page editor as map clicks. */
class EventLibrary {
	public final path:String;
	public var data(default,null):Dynamic;
	var history:Array<Dynamic> = [];
	var events(get,never):Array<Dynamic>;
	inline function get_events() return data.events;

	public static function model(p:String) return new EventLibrary(p);

	public function new(p:String) {
		path = p;
		data = clone(Events.current(p));
	}
	function checkpoint() {
		history.push(clone(data));
		if( history.length>100 ) history.shift();
	}
	public function undo() {
		if( history.length>0 ) data = history.pop();
	}
	public function save() Events.save(path,data);
	public function add(?source:Dynamic):Dynamic {
		checkpoint();
		var event:Dynamic = source==null ? {version:1,pages:[page([])]} : clone(source);
		event.id = "evt_"+StringTools.replace(Events.uuid(),"-","");
		events.push(event);
		return event;
	}
	public function move(list:Array<Dynamic>,i:Int,step:Int) {
		if( i<0 || i>=list.length || i+step<0 || i+step>=list.length ) return;
		checkpoint();
		list.insert(i+step,list.splice(i,1)[0]);
	}

	static function page(commands:Array<Dynamic>,?conditions:Array<Dynamic>):Dynamic {
		return {trigger:"ActionButton",conditions:conditions??[],commands:commands};
	}
	static function text(s:String):Dynamic return {type:"ShowText",text:s};

	public function village(rows:Array<Dynamic>) {
		var flag:Dynamic = {type:"SetSelfSwitch",key:"A",value:true};
		var used:Dynamic = {type:"SelfSwitch",key:"A",value:true};
		for( r in rows ) {
			if( Reflect.field(data.bindings,r.iid)!=null ) continue;
			var pages:Array<Dynamic> = switch r.__identifier {
				case "NPC": [page([text("村口的门需要一把钥匙。")])];
				case "Chest": [page([{type:"AddItem",itemId:"key",amount:1},flag,text("获得钥匙。")]),page([text("箱子已经空了。")],[used])];
				case "Door": [page([{type:"If",condition:{type:"Item",itemId:"key",amount:1},yes:[flag,text("门已打开。")],no:[text("需要钥匙。")]}]),page([],[used])];
				default: continue;
			}
			var event = add({version:1,name:r.__identifier+" "+r.__grid,pages:pages});
			Reflect.setField(data.bindings,r.iid,event.id);
		}
	}
	function merchant(rows:Array<Dynamic>) {
		var npc = Lambda.find(rows,r->r.__identifier=="NPC" && Reflect.field(data.bindings,r.iid)==null);
		if( npc==null ) throw new Error("请先放置尚未绑定事件的 NPC");
		var event = add();
		event.name = "商人和巡逻兵";
		function result(yes:String,no:String):Dynamic
			return {type:"If",condition:{type:"Variable",key:"result",value:1},yes:[text(yes)],no:[text(no)]};
		var commands:Array<Dynamic> = [
			{type:"Shop",shopId:"village",key:"result"},result("购买成功","未购买"),
			{type:"Battle",actorId:"hero",troopId:"scout",key:"result"},result("战斗胜利","未获胜")
		];
		event.pages[0].commands = commands;
		Reflect.setField(data.bindings,npc.iid,event.id);
	}

	public static function open(doc:js.html.Document,p:String,atlas:String->Null<String>,?onSaved:Void->Void,index=0) {
		if( Events.isSplit(p) ) {
			var db = SplitDatabase.create(p);
			var dialog = node(doc.body,"dialog");
			dialog.id = "rpgEvents";
			EventUi.attach(dialog);
			EventUi.isolate(dialog);
			EventUi.styles(doc,"split-events");
			try SplitEvents.library(dialog,db,
				(row:Dynamic,save:Dynamic->Void)->editSplit(doc,db,true,row,atlas,false,save),onSaved,index)
			catch( e:Dynamic ) {
				dialog.remove();
				throw e;
			}
			return;
		}
		var lib = new EventLibrary(p);
		lib.show(doc,atlas,onSaved,index);
	}

	/** The parent owns its draft. A dialog only publishes on Apply or OK. */
	public static function editSplit(doc:js.html.Document,db:Dynamic,common:Bool,row:Dynamic,atlas:String->Null<String>,
			database:Bool,accept:Dynamic->Void) {
		MapEventDialog.open(doc,{
			library:true, existing:true, split:db, common:common, event:row, atlas:atlas, database:database,
			save:(next:Dynamic)->{
				accept(next);
				return Promise.resolve(true);
			}
		});
	}

	function show(doc:js.html.Document,atlas:String->Null<String>,onSaved:Null<Void->Void>,index:Int) {
		var rows = Events.entities(path);
		var db = Events.database(path);
		var dialog = node(doc.body,"dialog");
		dialog.id = "rpgEvents";
		EventUi.attach(dialog);
		EventUi.isolate(dialog);
		dialog.setAttribute("aria-label","事件库");
		var status:Dynamic = null;
		var render:Void->Void = null;
		function action(parent:Dynamic,label:String,fn:Void->Void,cls="gray") {
			return button(parent,label,()->{
				try {
					fn();
					if( dialog.open ) render();
				} catch(e:Dynamic) status.textContent = Std.string(e);
			},cls);
		}
		function edit(e:Dynamic) {
			var slot = index;
			MapEventDialog.open(doc,{
				library:true,existing:true,event:e,db:db,rows:rows,events:events,atlas:atlas,
				level:"事件库",x:0,y:0,
				save:(next:Dynamic)->{
					checkpoint();
					events[slot] = next;
					return Promise.resolve(true);
				},
				onClose:()->render()
			});
		}
		render = ()->{
			dialog.replaceChildren();
			var title = node(dialog,"div","me-bar","事件库");
			EventUi.icon(title,"list");
			var head = node(dialog,"div","event-actions","事件");
			index = Std.int(Math.max(0,Math.min(index,events.length-1)));
			var select = node(head,"select");
			for( i in 0...events.length ) node(select,"option",null,events[i].name==null || events[i].name=="" ? events[i].id : events[i].name).value = i;
			select.value = index;
			select.onchange = _->{ index = select.selectedIndex; render(); };
			action(head,"新建",()->{ index=events.length; add(); },"blue");
			action(head,"商战示例",()->merchant(rows));
			action(head,"村庄模板",()->village(rows));
			action(head,"撤销",undo).disabled = history.length==0;
			action(head,"保存",()->{ save(); dialog.close(); if( onSaved!=null ) onSaved(); },"confirm");
			action(head,"取消",()->{ Events.drafts.remove(path); dialog.close(); });
			status = node(dialog,"p","event-error");
			var e:Dynamic = events[index];
			if( e==null ) {
				node(dialog,"p",null,"新建公共事件，或从已放置的实体生成模板。");
				return;
			}
			action(head,"复制事件",()->{ index=events.length; add(e); });
			action(head,"删除事件",()->{
				checkpoint();
				events.splice(index,1);
				for( key in Reflect.fields(data.bindings) ) if( Reflect.field(data.bindings,key)==e.id ) Reflect.deleteField(data.bindings,key);
			},"red");
			var name = node(dialog,"input");
			name.type="text";
			name.placeholder="名称";
			name.value=e.name??"";
			name.onchange = _->{ checkpoint(); e.name=name.value; select.options[index].textContent=e.name==""?e.id:e.name; };
			node(dialog,"small",null,e.id);
			var bind = node(dialog,"div","event-bindings","绑定实体");
			for( r in rows ) {
				var label = node(bind,"label");
				var check = node(label,"input");
				check.type="checkbox";
				check.checked=Reflect.field(data.bindings,r.iid)==e.id;
				check.onchange = _->{
					checkpoint();
					if( check.checked ) Reflect.setField(data.bindings,r.iid,e.id);
					else Reflect.deleteField(data.bindings,r.iid);
					render();
				};
				node(label,"span",null,r.level+" / "+r.__identifier+" "+r.__grid);
			}
			var bar = node(dialog,"div","event-pages","事件页");
			button(bar,"编辑事件页",()->edit(e),"blue");
			node(bar,"small",null,"编辑后请在事件库点击保存");
			var pages:Array<Dynamic> = e.pages;
			for( i in 0...pages.length ) {
				var pg:Dynamic = pages[i];
				var line = node(dialog,"div","event-entry");
				node(line,"strong",null,"第 "+(i+1)+" 页");
				node(line,"span",null,Std.string(pg.trigger)+" · "+pg.conditions.length+" 个条件 · "+pg.commands.length+" 条指令");
				for( c in (pg.commands:Array<Dynamic>) ) node(line,"small",null,c.type=="ShowText" ? c.text : c.type);
			}
		};
		dialog.onclose = _->dialog.remove();
		render();
		dialog.showModal();
	}
}
