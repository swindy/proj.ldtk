package rpg.playtest;

import haxe.Json;
import js.lib.Error;
import js.node.Fs;
import js.node.Path;

typedef PlaytestConfig = {
	final exe:String;
	final root:String;
}

/** One local profile per project path and IID, even for copies of the same map. */
class PlaytestSettings {
	final file:String;
	final key:String;
	final project:String;

	public static function settings(dir:String, iid:String, project:String):PlaytestSettings {
		return new PlaytestSettings(dir, iid, project);
	}

	function new(dir:String, iid:String, project:String) {
		this.project = project;
		file = Path.join(dir, "playtest.json");
		key = Json.stringify([iid, Path.resolve(project)]);
	}

	static function canonical(value:String, directory:Bool, label:String):String {
		if (!Path.isAbsolute(value)) throw new Error(label + "需要绝对路径");
		try {
			final full:String = rpg.storage.StorageTools.fs.realpathSync.native(value);
			final stat = Fs.statSync(full);
			if (directory ? stat.isDirectory() : stat.isFile()) return full;
		} catch (_:Dynamic) {}
		throw new Error(label + "不存在或无法访问：" + value);
	}

	public static function validate(project:String, exe:String, root:String):PlaytestConfig {
		exe = canonical(exe, false, "游戏程序");
		if (Path.basename(exe).toLowerCase() != "tun-game.exe") throw new Error("请选择 tun-game.exe");
		root = canonical(root, true, "地图根目录");
		final rel = Path.relative(root, canonical(project, false, "LDtk 工程"));
		if (Path.isAbsolute(rel) || rel.split(Path.sep)[0] == "..")
			throw new Error("工程不在指定的地图根目录下：" + project);
		return {exe:exe, root:root};
	}

	function read():Dynamic {
		return Fs.existsSync(file) ? Json.parse(Fs.readFileSync(file, "utf8")) : {};
	}

	public function get():Null<PlaytestConfig> {
		return Reflect.field(read(), key) ?? null;
	}

	public function set(exe:String, root:String):PlaytestConfig {
		final config = validate(project, StringTools.trim(exe), StringTools.trim(root));
		final all = read();
		Reflect.setField(all, key, config);
		Fs.mkdirSync(Path.dirname(file), cast {recursive:true});
		Fs.writeFileSync(file + ".tmp", Json.stringify(all, null, "  "));
		Fs.renameSync(file + ".tmp", file);
		return config;
	}
}
