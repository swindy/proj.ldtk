import PlaytestSave;

class SaveTest {
	static function main() {
		for( scenario in ["success","cancel","failure","saveAs"] ) {
			var path = "original.ldtk";
			var writes = 0;
			var results = [];
			var dialog = scenario=="cancel" || scenario=="saveAs";
			PlaytestSave.run(dialog ? cb -> cb(scenario=="cancel" ? null : "copy.ldtk") : null,
				(target, finish) -> {
					writes++;
					if( target!=null ) path = target;
					finish(scenario!="failure");
				}, ()->path, result -> results.push(result));
			var expected = switch scenario {
				case "cancel": Cancelled;
				case "failure": Failed;
				case "saveAs": Saved("copy.ldtk");
				case _: Saved("original.ldtk");
			}
			if( writes!=(scenario=="cancel"?0:1) || results.length!=1 || !Type.enumEq(results[0],expected) )
				throw scenario;
		}
		trace("4 playtest save scenarios passed");
	}
}
