import game.Database;

/** Load the file saved by database.cjs using the game's own rules and new-game defaults. */
class DatabaseRuntimeTest {
	static function main() {
		var db = new Database(haxe.Json.parse(sys.io.File.getContent(Sys.args()[0])));
		var state = db.newGame();
		if( state.gold!=37 || state.party.join(",")!="hero" ) throw "New game";
		var hero = db.rules.actors.get(state.party[0]);
		if( hero.name!="虎卫" || hero.hp!=42 || hero.strength!=null ) throw "Actor";
		if( db.rules.skills.get(hero.skills[0]).name!="火计" ) throw "Skill";
		if( db.rules.items.get("key").name!="铜钥匙" || !db.rules.shops.get("village").items.contains("key") ) throw "Shop";
		trace("PASS runtime database, new game, hero, skill and shop");
	}
}
