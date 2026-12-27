import game.Database;
import game.GameApplication;
import game.TableDatabase;
import game.TableEvents;
import rpg.maps.LdtkLayers;

/** Run from the Game checkout via split-runtime.test.cjs. No rendering or EXE needed. */
class SplitRuntimeCheck {
	static function main() {
		final args = Sys.args();
		final pack = new TestPackage(args[0]);
		final runtime = pack.json("game/runtime.json");
		final tables = {};
		final names = TableDatabase.names.concat(TableEvents.names);
		for (key in names) if ((runtime.tables:Array<String>).contains(key))
			Reflect.setField(tables,key,pack.json('game/$key.json'));
		final database = new Database(TableDatabase.normalize(tables));
		final events = TableEvents.bundle(tables,LdtkLayers.levels(pack.project));
		final app = new GameApplication(null,database,events,GameDefaults.json("events"));
		final rules = database.rules;
		final actor = rules.actors.get("actor_169");
		final troop = rules.troops.get(args[1]);
		final shop = rules.shops.get(args[2]);
		Sys.println(haxe.Json.stringify({
			tables:names, warnings:events.warnings, party:app.state.party,
			soldiers:actor.hp, defense:actor.defense, skills:actor.skills,
			gold:app.state.gold, experience:app.state.experience,
			troop:troop.members, items:shop.items, shop:shop.name,
			pages:[for (e in (events.events:Array<Dynamic>)) if (e.id=="shop_dispatch") e.pages.length]
		}));
	}
}
