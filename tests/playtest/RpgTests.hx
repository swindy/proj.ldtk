import rpg.DatabaseModel;
import rpg.EventLibrary;
import rpg.Events;
import rpg.MapEvents;

/** Export the renderer's Haxe implementations for the Node integration tests. */
class RpgTests {
	static function main() {
		js.Node.module.exports = {
			Events: Events,
			MapEvents: MapEvents,
			EventLibrary: EventLibrary,
			DatabaseModel: DatabaseModel,
			hasDraft: (path:String) -> Events.drafts.exists(path)
		};
	}
}
