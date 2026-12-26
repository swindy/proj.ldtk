package ui;

enum LoadingError {
	ProjectNotFound;
	FileRead(err:String);
	JsonParse(err:String);
	ProjectInit(err:String);
	UnsupportedWinNetDrive;
}

class ProjectLoader {
	public var log : dn.Log;
	var tag = "load";

	var progress : ui.modal.Progress;
	var onLoad : data.Project -> Void;
	var onError : LoadingError->Void;
	var archive : Null<misc.ProjectStorage.EditorArchive>;

	public function new(filePath:String, onLoad, onError, ?levelIndex:Int) {
		log = new dn.Log();
		log.tagColors.set(tag, "#ff43b7");
		log.onAdd = (e)->App.LOG.addLogEntry(e);

		this.onLoad = onLoad;
		this.onError = onError;
		var fp = dn.FilePath.fromFile(filePath);
		var fileName = fp.fileWithExt;

		if( fp.isWindowsNetworkDrive ) {
			error(UnsupportedWinNetDrive);
			return;
		}

		if( !NT.fileExists(filePath) ) {
			error(ProjectNotFound);
			return;
		}

		progress = new ui.modal.Progress( L.t._("::file::: Project...", {file:fileName}) );

		var json : ldtk.Json.ProjectJson = null;
		var raw : String = null;
		var p : data.Project = null;

		// Mount the ZIP before parsing its main JSON.
		progress.addOp({
			label: 'Reading $fileName...',
			cb: ()->{
				log.add(tag, 'Loading project $fileName...');
				raw = try {
					archive = ProjectStorage.create(filePath);
					NT.readFileString(archive.workPath);
				}
				catch(err:Dynamic) {
					error( FileRead( Std.string(err) ) );
					null;
				}
			}
		});

		// Parse main JSON
		progress.addOp({
			label: "Parsing JSON...",
			cb: ()->{
				json = try haxe.Json.parse(raw)
					catch(err:Dynamic) {
						error( JsonParse( Std.string(err) ) );
						null;
					}

				if( json==null ) {
					if( !progress.destroyed ) error(JsonParse("Empty project"));
					return;
				}

				log.add(tag, "  Project appBuildId="+json.appBuildId+" appJsonVersion="+Const.getJsonVersion()+" jsonVersion="+json.jsonVersion);
			}
		});


		// Create Project instance
		progress.addOp({
			label: "Reading project...",
			cb: ()->{
				p = try data.Project.fromJson(filePath, json, archive)
					catch(err:Dynamic) {
						error( ProjectInit( Std.string(err) ) );
						null;
					}
			}
		});

		// Only the initial level needs its layer data at startup.
		progress.addOp({
			label: "Loading levels...",
			cb: ()->{
				p.resetQuickLevelAccesses();
				var initial = page.Editor.initialLevel(p,levelIndex);
				if( initial!=null ) {
					try initial.ensureLoaded() catch(e:Dynamic) {
						error(ProjectInit(Std.string(e)));
						return;
					}
				}
				done(p);
			}
		});
	}


	function done(p:data.Project) {
		log.add(tag, "Loading complete.");

		// Custom commands
		ui.modal.dialog.CommandRunner.runMultipleCommands( p, p.getCustomCommmands(AfterLoad), ()->{
			// Done
			onLoad(p);

			// Error log
			if( log.containsAnyCriticalEntry() )
				new ui.modal.dialog.LogPrint(log, L.t._("Project errors"));
		});
	}

	function error(err:LoadingError) {
		if( archive!=null ) archive.close();
		if( progress!=null )
			progress.cancel();

		log.error( switch err {
			case ProjectNotFound: "Project file not found";
			case FileRead(err): err;
			case JsonParse(err): err;
			case ProjectInit(err): err;
			case UnsupportedWinNetDrive: "Unsupported Windows Network Drive";
		});

		onError(err);
		switch err {
			case ProjectNotFound:
				N.error("Project file not found");

			case UnsupportedWinNetDrive:
				new ui.modal.dialog.Message( L._UnsupportedWinNetDir() );

			case FileRead(_), JsonParse(_), ProjectInit(_):
				new ui.modal.dialog.LogPrint(log, L.t._("Project errors"));
		}
	}
}
