package rpg.storage;

/** Shared Node interop. hxnodejs 12 lacks bigint stat and throwIfNoEntry options. */
class StorageTools {
	public static final fs:Dynamic = js.Lib.require("node:fs");
	static final crypto:Dynamic = js.Lib.require("node:crypto");

	public static inline function uuid():String return crypto.randomUUID();
	public static inline function fingerprint(value:Dynamic):String return crypto.createHash("sha256").update(value).digest("hex");

	public static function revisionOf(stat:Dynamic):String {
		return ([stat.dev, stat.ino, stat.size, stat.mtimeNs]:Array<Dynamic>).join("-");
	}

	public static inline function pathKey(name:String):String {
		return (cast name:Dynamic).normalize("NFC").toUpperCase();
	}

	public static inline function isInt(value:Dynamic):Bool return js.Syntax.code("Number.isInteger({0})", value);
	public static inline function isString(value:Dynamic):Bool return js.Syntax.typeof(value) == "string";
	public static inline function isArray(value:Dynamic):Bool return js.Syntax.code("Array.isArray({0})", value);
	public static inline function present(value:Dynamic):Bool return js.Syntax.code("!!{0}", value);
	public static inline function list(value:Dynamic):Array<Dynamic> return value ?? [];
	public static inline function arrayFrom<T>(iterable:Dynamic):Array<T> return js.Syntax.code("Array.from({0})", iterable);
	public static inline function stripBom(text:String):String return StringTools.startsWith(text, "\uFEFF") ? text.substr(1) : text;

	public static function allLevels(project:Dynamic):Array<Dynamic> {
		final levels = list(project.levels).copy();
		for (world in list(project.worlds))
			for (level in list(world.levels)) levels.push(level);
		return levels;
	}

	/** Haxe 4 does not have finally. Release the resource once, including on failure. */
	public static function withCleanup<T>(run:Void->T, cleanup:Void->Void):T {
		var result:T;
		try result = run() catch (error:Dynamic) {
			cleanup();
			throw error;
		}
		cleanup();
		return result;
	}
}
