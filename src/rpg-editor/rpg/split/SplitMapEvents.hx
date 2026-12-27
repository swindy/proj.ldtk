package rpg.split;

import haxe.Json;
import js.Syntax;
import js.lib.Error;
import js.lib.Object;
import js.lib.Promise;
import js.lib.Set;
import rpg.storage.ProjectStorage;

using Lambda;

class SplitMapEvents {
	static inline final MAP = "events/map-events";

	/** LDtk checks EntityRefs. Programs and origin tables may also link to an
	    instance directly or through its named anchors. */
	static function checkRemoval(db:Dynamic,iid:String,event:Dynamic) {
		final refs = new Set<String>([iid]);
		final prose = ["name","label","text","description","note","originalName","styleName"];
		for (anchor in (event?.anchors ?? [] :Array<Dynamic>)) if (anchor.key) refs.add(anchor.key);
		function linked(value:Dynamic):Bool {
			if (Syntax.typeof(value)=="string") return refs.has(value);
			if (value==null || Syntax.typeof(value)!="object") return false;
			return Object.keys(value).exists(key -> key==iid || !prose.contains(key) && linked(Reflect.field(value,key)));
		}
		for (table in (db.tables:Set<String>))
			if ((db.rows(table):Array<Dynamic>).exists(row -> row!=event && linked(row)))
				throw new Error("请先解除 "+table+" 中对该事件或锚点的引用");
	}

	/** Direct map edits bypass batch validation. Recheck incoming transfers
	    against the proposed anchors before publishing. */
	static function checkTransfers(db:Dynamic,rows:Array<Dynamic>,previous:Dynamic,draft:Dynamic) {
		if (previous?.anchors==null || !(previous.anchors:Array<Dynamic>).exists(a->a.role=="landing" || a.role=="return")) return;
		final enabled = draft?.enabled;
		if (Syntax.strictEq(previous.enabled,enabled) && Json.stringify(previous.anchors)==Json.stringify(draft?.anchors)) return;
		final preview = {path:db.path,related:(key:String)->key==MAP ? rows : db.related(key)};
		final check = SplitEventValidation.createValidator(preview);
		for (common in [false,true]) {
			final records:Array<Dynamic> = common ? db.related("events/common-events") : rows;
			for (row in records) {
				try check(row,common) catch (e:Dynamic) {
					throw new Error((row.name ? row.name : row.id ? row.id : row.entityIid)+" · "+e.message);
				}
			}
		}
	}

	/** An existing, unconfigured MapEvent already owns an IID. First Apply
	    must reuse it without placing a second entity. */
	public static function session(o:Dynamic):Dynamic {
		final db:Dynamic = o.split, iid:String = o.iid;
		final file:Dynamic = db.file(MAP);
		if (iid==null || iid=="" || !Syntax.code("Array.isArray({0})",file.data.rows)) throw new Error("地图事件实例或分表无效");
		var existing:Bool = o.ids.includes(iid);
		var index = (file.rows:Array<Dynamic>).findIndex(r -> r.entityIid==iid);
		if (!existing && index>=0) throw new Error("地图事件编号已被使用");
		if (index>=0) for (i in index+1...file.rows.length)
			if (file.rows[i].entityIid==iid) throw new Error("地图事件编号重复 · "+iid);
		final event:Dynamic = index>=0 ? EventUi.clone(file.rows[index]) : {
			entityIid:iid, name:"新地图事件", note:"", tags:[], enabled:true,
			order:0, anchors:[], pages:[SplitEvents.blankPage()]
		};

		function commit(draft:Dynamic):Promise<Bool> {
			try {
				if (draft!=null) {
					if (draft.entityIid!=iid) throw new Error("地图事件的实体编号不能修改");
					SplitEventValidation.validate(draft,false,db);
				} else {
					if (!existing) throw new Error("地图事件尚未创建");
					checkRemoval(db,iid,file.rows[index]);
				}
				final rows = (file.rows:Array<Dynamic>).copy();
				final action = draft==null ? "remove" : existing ? "update" : "create";
				if (draft==null) {
					if (index>=0) rows.splice(index,1);
				} else if (index<0) rows.push(draft);
				else rows[index] = draft;
				SplitCampaign.validateAnchors(db,rows);
				checkTransfers(db,rows,file.rows[index],draft);
				final newText = Json.stringify(Object.assign({},file.data,{rows:rows}),null,"  ")+"\n";
				final table = {table:MAP,originalText:file.originalText,newText:newText};
				return ProjectStorage.saveMapEvent(db.path,table,action,published->o.persist(iid,action,published)).then(_ -> {
					file.data.rows = file.rows = rows;
					file.originalText = newText;
					existing = draft!=null;
					if (existing) db.keys.set(draft,iid);
					if (existing && index<0) index = rows.length-1;
					return true;
				});
			} catch (e:Dynamic) {
				return Promise.reject(e);
			}
		}
		return {
			split:db, common:false, event:event, existing:existing, level:o.level, x:o.x, y:o.y,
			atlas:o.atlas, save:commit, remove:()->commit(null), onClose:o.onClose
		};
	}
}
