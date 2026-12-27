package rpg.playtest;

import haxe.Json;
import js.Node;
import js.lib.Error;
import js.lib.Promise;
import js.node.Fs;
import js.node.Os;
import js.node.Path;
import js.node.Timers.Timeout;
import rpg.storage.ProjectStorage;
import rpg.storage.StorageTools;

private typedef RunningGame = {
	final child:Dynamic;
	final session:String;
	final dir:String;
	var ?stopping:Bool;
}

/** Own one child, including the interval between requesting termination and close. */
class PlaytestProcess {
	final dir:String;
	final launch:Dynamic;
	final timeout:Int;
	public var active(default,null):Null<RunningGame>;

	public function new(dir:String, ?launch:Dynamic, timeout = 30000) {
		this.dir = dir;
		this.launch = launch ?? js.Lib.require("node:child_process").spawn;
		this.timeout = timeout;
	}

	public function start(request:Dynamic, ?notify:Dynamic->Void):Promise<Dynamic> {
		if (active != null) throw new Error("试玩正在运行");
		final project:String = request.project;
		final config = PlaytestSettings.settings(dir, request.iid, project).get();
		if (config == null) throw new Error("请先在 Project 设置中保存本工程的试玩配置");
		final exe = PlaytestSettings.validate(project, config.exe, config.root).exe;
		final json:Dynamic = Json.parse(ProjectStorage.readMain(project));
		if (js.Syntax.strictNeq(json.iid, request.iid)) throw new Error("工程 IID 不匹配");
		final mode:String = request.mode ?? "level";
		if (mode == "level" && !Lambda.exists(StorageTools.allLevels(json), l -> js.Syntax.strictEq(l.identifier, request.level)))
			throw new Error("找不到关卡 " + request.level);
		final session = StorageTools.uuid();
		final temp = Fs.mkdtempSync(Path.join(Os.tmpdir(), "ldtk-play-"));
		final file = Path.join(temp, "request.json");
		var child:Dynamic;
		try {
			Fs.writeFileSync(file, Json.stringify({
				version:1, session:session, project:project, mode:mode, level:request.level, spawn:request.spawn
			}));
			child = launch(exe, ["--ldtk-playtest", file], {cwd:Path.dirname(exe), stdio:"ignore"});
		} catch (error:Dynamic) {
			StorageTools.fs.rmSync(temp, {recursive:true, force:true});
			throw error;
		}

		final state:RunningGame = {child:child, session:session, dir:temp};
		active = state;
		final result = Path.join(temp, "runtime.json");
		return new Promise((resolve, reject) -> {
			var settled = false;
			var timer:Timeout = null, deadline:Timeout = null;
			function finish(error:Dynamic, ?data:Dynamic) {
				if (settled) return;
				settled = true;
				Node.clearInterval(timer);
				Node.clearTimeout(deadline);
				if (error != null) {
					reject(error);
					if (active == state) stop();
				} else resolve(data);
			}
			timer = Node.setInterval(() -> {
				if (!Fs.existsSync(result)) return;
				try {
					final r:Dynamic = Json.parse(Fs.readFileSync(result, "utf8"));
					if (js.Syntax.strictNeq(r.session, session)) return;
					if (js.Syntax.strictNeq(r.version, 1) || r.status != "ready" ||
						(request.level != null && request.level != "" && r.level != request.level))
						throw new Error(r.message ?? "试玩回执与请求不一致");
					finish(null, r);
				} catch (error:Dynamic) finish(error);
			}, 80);
			deadline = Node.setTimeout(() -> finish(new Error("等待试玩窗口超时")), timeout);
			child.once("error", error -> finish(error));
			child.once("close", code -> {
				if (active == state) active = null;
				finish(new Error("试玩窗口提前退出 " + code));
				StorageTools.fs.rm(temp, {recursive:true, force:true, maxRetries:4}, () -> {});
				if (notify != null) notify({session:session, code:code});
			});
		});
	}

	public function stop():Bool {
		final state = active;
		if (state == null) return false;
		if (state.stopping != true) {
			state.stopping = true;
			state.child.kill();
		}
		return true;
	}

	function stopAndWait():Promise<Bool> {
		final state = active;
		if (state == null) return Promise.resolve(false);
		return new Promise((resolve, _) -> {
			state.child.once("close", () -> resolve(true));
			stop();
		});
	}

	public static function install(app:Dynamic, ipc:Dynamic, dir:String) {
		final manager = new PlaytestProcess(dir);
		ipc.handle("playtest:stop", manager.stopAndWait);
		ipc.handle("playtest:start", (ev:Dynamic, req:Dynamic) -> {
			function run() {
				return manager.start(req, data -> {
					if (!ev.sender.isDestroyed()) ev.sender.send("playtest:exit", data);
				});
			}
			try {
				if (req.restart && manager.active != null) {
					final config = PlaytestSettings.settings(dir, req.iid, req.project).get();
					if (config == null) throw new Error("Missing project settings");
					PlaytestSettings.validate(req.project, config.exe, config.root);
					return manager.stopAndWait().then(_ -> run());
				}
				return run();
			} catch (error:Dynamic) return Promise.reject(error);
		});
		app.on("will-quit", manager.stop);
		app.on("before-quit", manager.stop);
	}
}
