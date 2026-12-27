import rpg.*;
import rpg.playtest.*;
import rpg.split.*;
import rpg.storage.*;

/**
	Node entry point for the CLI tools and integration tests. All adapters use
	this one module so that mounted projects and raw ZIP handles stay shared.
**/
class RpgApi {
	// CommonJS consumers can destructure these callbacks and invoke them independently.
	static function settings(dir:String, iid:String, project:String) {
		final profile = PlaytestSettings.settings(dir, iid, project);
		return {get:profile.get, set:profile.set};
	}

	static function main() {
		js.Node.module.exports = {
			Playtest: {settings:settings, validate:PlaytestSettings.validate},
			PlaytestCli: {install:PlaytestCli.install, fixture:PlaytestCli.fixture},
			PlaytestProcess: {PlaytestProcess:PlaytestProcess, install:PlaytestProcess.install},

			ProjectAtlases: {roles:ProjectAtlases.roles, register:ProjectAtlases.register},
			ProjectBake: {generate:ProjectBake.generate},
			ProjectEntities: {ENTRY:ProjectEntities.ENTRY, summarize:ProjectEntities.summarize, open:ProjectEntities.open},
			ProjectResources: {
				collect:ProjectResources.collect, openArchive:ProjectResources.openArchive,
				validateArchive:ProjectResources.validateArchive, missingGameData:ProjectResources.missingGameData
			},
			ProjectStorage: {
				readMain:ProjectStorage.readMain, readLevel:ProjectStorage.readLevel, entityRows:ProjectStorage.entityRows,
				materializeAtlas:ProjectStorage.materializeAtlas, create:ProjectStorage.create, importProject:ProjectStorage.importProject,
				exportJson:ProjectStorage.exportJson, stageEvents:ProjectStorage.stageEvents, cancelEvents:ProjectStorage.cancelEvents,
				publish:ProjectStorage.publish, isSplit:ProjectStorage.isSplit, saveTable:ProjectStorage.saveTable,
				saveTables:ProjectStorage.saveTables, saveMapEvent:ProjectStorage.saveMapEvent
			},
			ProjectZip: ProjectZip.api,

			SplitCampaign: {
				empty:SplitCampaign.empty, name:SplitCampaign.rowName, anchors:SplitCampaign.anchors,
				validateAnchors:SplitCampaign.validateAnchors, soldiers:SplitCampaign.soldiers,
				setMember:SplitCampaign.setMember, renderStart:SplitCampaign.renderStart, validate:SplitCampaign.validate
			},
			SplitCatalogControls: {controls:SplitCatalogControls.controls},
			SplitCharacter: {
				name:SplitCharacter.rowName, assignment:SplitCharacter.assignment, fixed:SplitCharacter.fixed,
				update:SplitCharacter.update, add:SplitCharacter.add, remove:SplitCharacter.remove, validate:SplitCharacter.validate
			},
			SplitCommands: {
				render:SplitCommands.render, kind:SplitCommands.kind, caption:SplitCommands.caption, summary:SplitCommands.summary,
				branches:SplitCommands.branches, templates:SplitCommands.templates, conditionLabels:SplitCommands.conditionLabels,
				condition:SplitCommands.condition, target:SplitCommands.target
			},
			SplitContent: {views:SplitContent.views, rows:SplitContent.rows, name:SplitContent.rowName},
			SplitDatabase: {create:SplitDatabase.create},
			SplitEventFields: {render:SplitEventFields.render, effects:SplitEventFields.effects},
			SplitEventValidation: {
				validate:SplitEventValidation.validate, createValidator:SplitEventValidation.createValidator, targets:SplitEventValidation.targets
			},
			SplitEvents: {
				blankPage:SplitEvents.blankPage, setTrigger:SplitEvents.setTrigger, conditions:SplitEvents.conditions,
				pageOptions:SplitEvents.pageOptions, commonHeader:SplitEvents.commonHeader, commonDetails:SplitEvents.commonDetails,
				toPages:SplitEvents.toPages, validate:SplitEvents.validate, createValidator:SplitEvents.createValidator,
				targets:SplitEvents.targets, callers:SplitEvents.callers, summary:SplitEvents.summary, library:SplitEvents.library
			},
			SplitForm: {render:SplitForm.render},
			SplitMapEvents: {session:SplitMapEvents.session},
			SplitShops: {render:SplitShops.render},
			SplitTables: {
				registry:SplitTables.registry, title:SplitTables.title, groups:SplitTables.groups,
				keyFields:SplitTables.keyFields, runtimeTables:SplitTables.runtimeTables
			},
			SplitTroops: {render:SplitTroops.render, preview:SplitTroops.preview},
			SplitValidate: {validate:SplitValidate.validate, beforePlay:SplitValidate.beforePlay},

			Events:Events, MapEvents:MapEvents, EventLibrary:EventLibrary, DatabaseModel:DatabaseModel,
			hasDraft:(path:String) -> Events.drafts.exists(path)
		};
	}
}
