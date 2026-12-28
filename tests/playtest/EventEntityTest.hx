import rpg.Events;
import rpg.MapEvents;
import rpg.split.SplitEventValidation;

/** haxe -cp tests/playtest -cp src/rpg-editor -lib hxnodejs -D rpg_tools -main EventEntityTest -js output/event-entity-test.cjs
    node output/event-entity-test.cjs */
class EventEntityTest {
	static function page():Dynamic {
		return {trigger:"ActionButton", conditions:[], commands:[]};
	}

	static function rejectsUid(validate:Void->Void) {
		try validate() catch (error:Dynamic) {
			if (StringTools.contains(error.message,"entityDefUid")) return;
			throw error;
		}
		throw "Invalid entityDefUid accepted";
	}

	static function main() {
		final path = "event-entity-test.ldtk";
		final legacy = page(), entity = page();
		legacy.graphic = {characterId:17, direction:"left"};
		entity.entityDefUid = 0;
		final pages = [page(),entity,legacy];
		final v1 = {version:1, events:[
			{version:1, id:"new", pages:pages},
			{version:1, id:"old", pages:[legacy]}
		], bindings:{first:"new",second:"old"}};
		final v2 = {entityIid:"first", order:0, anchors:[], pages:pages};
		function validateV1() Events.validate(path,v1,[{iid:"first"},{iid:"second"}],{});
		function validateV2() SplitEventValidation.validate(v2,false,{});
		validateV1();
		validateV2();

		Events.drafts.set(path,v1);
		final frames = MapEvents.previews(path);
		if (frames.first.entityDefUid != 0 || frames.first.tile != null) throw "First configured page";
		if (frames.second.tile != 106 || !frames.second.flip || frames.second.entityDefUid != null) throw "Legacy graphic";
		entity.entityDefUid = 35;
		entity.graphic = legacy.graphic;
		validateV1();
		validateV2();
		final direct = MapEvents.previews(path,["second"=>"new"]).second;
		if (direct.entityDefUid != 35 || direct.tile != 106 || !direct.flip) throw "Direct binding and graphic fallback";
		entity.entityDefUid = null;
		validateV1();
		validateV2();
		if (MapEvents.previews(path).first.tile != 106) throw "Cleared entity lost graphic";
		Events.drafts.remove(path);

		for (uid in ([-1,1.5,"35"] : Array<Dynamic>)) {
			entity.entityDefUid = uid;
			rejectsUid(validateV1);
			rejectsUid(validateV2);
		}
		trace("PASS event entity previews, legacy graphics, direct bindings and V1/V2 UIDs");
	}
}
