package rpg.split;

import js.lib.Map;
import js.lib.Set;
import rpg.split.SplitTables.TableValues.*;

/** Views into resources. Edits share the arrays of the complete resource form. */
class SplitContent {
	static inline final ATTACK = "resources/attack-animations";
	static inline final DEFEAT = "resources/defeat-poses";
	public static final views = [
		{id:"attack-clips",label:"攻击动作",table:ATTACK},
		{id:"defeat-profiles",label:"战败动作",table:DEFEAT}
	];

	public static function rows(id:String,db:SplitDatabase):Array<Dynamic> {
		final view = Lambda.find(views,v -> v.id==id);
		if( view==null ) return [];
		final data = db.related(view.table)[0];
		// fallbackClips has its own weapon index and can repeat normal clip IDs.
		final items = id=="attack-clips" ? data?.clips : data?.profiles;
		return Std.isOfType(items,Array) ? items : [];
	}

	static function movementName(id:String,row:Dynamic,db:SplitDatabase):String {
		final attack = id=="attack-clips";
		final units = list(db.related(attack ? ATTACK : DEFEAT)[0]?.units);
		// Both battle artwork tables use source IDs. Governors have a fallback clip.
		final clips = new Map<Int,Int>([[0x17,0x3e],[0x34,0x3e],[0x4e,0x3e]]);
		if( attack ) for( unit in units )
			if( unit!=null && unit.sourceId>=0 && unit.clip>0 ) clips.set(unit.sourceId,unit.clip);
		final actors = new Map<Int,String>();
		for( actor in db.related("actors/actors") ) actors.set(actor.legacyId,actor.name);
		final names = new Set<String>();
		// The walking filename can differ from art.sourceId. walk_nXX denotes an NPC.
		final walk = ~/^walk_([a-fA-F0-9]{2})$/;
		for( visual in db.related("resources/actor-visuals") ) {
			if( !walk.match(visual.art?.walking) ) continue;
			final source = Std.parseInt("0x"+walk.matched(1));
			final unit = units[source];
			if( attack ? !same(clips.get(source),row.id) : !same(orElse(unit?.walkingGroup,unit?.group),row.group) ) continue;
			final actor = orElse(actors.get(visual.characterId),visual.walk?.name);
			if( truth(actor) ) names.add(actor);
		}
		final key = attack ? row.id : row.group;
		final fallback = attack ? (row.poses?.length ?? 0)+" 个姿势" : "战败姿势";
		return "#"+key+" · "+(names.size>0 ? [for( name in names ) name].join("、") : fallback);
	}

	public static function rowName(table:String,row:Dynamic,?db:SplitDatabase,?view:String):Null<String> {
		if( view=="attack-clips" || view=="defeat-profiles" ) return movementName(view,row,db);
		if( truth(row.name) ) return null;
		switch table {
			case "text/menus":
				// Hide control bytes in the caption only, preserving the original layout.
				if( !Std.isOfType(row.entries,Array) ) return null;
				final labels = [];
				for( entry in list(row.entries) ) {
					final s = ~/<(?:F[0-9A-F]|BYTE)(?::[0-9A-F]+)?>/gi.replace(Std.string(entry),"");
					final label = StringTools.trim(~/\s+/g.replace(s," "));
					if( label!="" ) labels.push(label);
				}
				final title = labels.length>0 ? labels.join(" · ") : "布局与占位符";
				return ("菜单 "+(row.legacyId ?? row.id)+" · "+title).substr(0,120);
			case "text/ui-strings":
				if( row.source=="reference" && row.sourceMenuId!=null && truth(row.text) )
					return row.text+" · 菜单 "+row.sourceMenuId;
			case "text/dialogues":
				if( truth(row.text) && row.legacyId!=null )
					return row.legacyId+" · "+~/\s+/g.replace(row.text," ").substr(0,100);
			case "compat/source-tables":
				if( row.table=="weaponCoefficients" ) return "武器伤害系数";
				if( row.table=="defenseCoefficients" ) return "防御系数";
		}
		return null;
	}
}
