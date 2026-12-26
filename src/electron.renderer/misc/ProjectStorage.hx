package misc;

/** The public path stays the archive path for recent files, backups and F6. */
typedef EditorArchive = {
	final workPath:String;
	function readLevel(iid:String):ldtk.Json.LevelJson;
	function levelPath(iid:String):Null<String>;
	function levelHeader(iid:String):ldtk.Json.LevelJson;
	function entityRows(iid:String):Null<Array<Dynamic>>;
	function hasAtlas(path:String):Bool;
	function materializeAtlas(path:String):Bool;
	function releaseAtlas(path:String):Bool;
	function atlasStats():Dynamic;
	function stats():Dynamic;
	function importFile(file:String):String;
	function save(file:String, projectJson:String, ?copyOnly:Bool):Void;
	function close():Void;
}

@:jsRequire("./project-storage.cjs")
extern class ProjectStorage {
	static function isZip(path:String):Bool;
	static function readMain(path:String):String;
	static function create(?file:String):EditorArchive;
	static function convert(source:String, target:String, projectJson:String):Void;
	static function exportJson(file:String, parent:String):String;
}
