enum SaveOutcome {
	Saved(path:String);
	Cancelled;
	Failed;
}

class PlaytestSave {
	public static function run(choose:Null<(Null<String>->Void)->Void>, write:(Null<String>, Bool->Void)->Void,
			currentPath:Void->String, complete:SaveOutcome->Void) {
		var finished = false;
		function finish(result:SaveOutcome) {
			if( finished ) return;
			finished = true;
			complete(result);
		}
		function save(target:Null<String>) {
			if( choose!=null && target==null ) finish(Cancelled);
			else write(target, success -> finish(success ? Saved(currentPath()) : Failed));
		}
		if( choose==null ) save(null);
		else choose(save);
	}
}
