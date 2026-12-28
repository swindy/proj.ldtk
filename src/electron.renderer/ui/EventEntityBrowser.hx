package ui;

import js.html.ButtonElement;
import js.html.DialogElement;
import js.html.Element;
import js.html.InputElement;
import js.html.KeyboardEvent;
import rpg.EventUi;

private typedef EntityRow = {
	final def:data.def.EntityDef;
	final item:ButtonElement;
	final text:String;
}

private typedef EntityGroup = {
	var header:Null<ButtonElement>;
	var expanded:Bool;
	final rows:Array<EntityRow>;
}

/** Select a definition without changing the active layer, placement tool or event binding. */
class EventEntityBrowser {
	static function preview(parent:Element, def:data.def.EntityDef, size:Int) {
		var icon = JsTools.createEntityPreview(Editor.ME.project, def, size);
		icon.attr("aria-hidden", "true");
		parent.appendChild(icon.get(0));
	}

	public static function renderSelection(view:Element, uid:Int) {
		var def = Editor.ME.project.defs.getEntityDef(uid);
		if (def == null) {
			EventUi.node(view, "span", "me-missing-entity", "实体已缺失 #" + uid);
			return;
		}
		preview(view, def, 48);
		EventUi.node(view, "span", "me-entity-name", def.identifier);
		view.title = def.identifier + " · 点击更换实体";
		view.setAttribute("aria-label", view.title);
	}

	public static function show(pop:DialogElement, selected:Null<Int>, choose:Null<Int>->Void) {
		pop.classList.add("me-entity-browser");
		pop.setAttribute("aria-label", "实体浏览器");
		var body = EventUi.node(pop, "div", "me-entity-columns");
		var left = EventUi.node(body, "div", "me-entity-sidebar");
		var tools = EventUi.node(left, "div", "me-entity-search");
		var search:InputElement = EventUi.node(tools, "input");
		search.type = "search";
		search.placeholder = "搜索名称、标签或说明";
		search.setAttribute("aria-label", "搜索实体");
		var count:Element = EventUi.node(tools, "span");
		count.setAttribute("role", "status");
		var list:Element = EventUi.node(left, "div", "me-entity-list");
		var detail:Element = EventUi.node(body, "div", "me-entity-detail");
		detail.setAttribute("aria-live", "polite");
		var footer = EventUi.node(pop, "div", "me-actions");
		EventUi.button(footer, "清除实体", () -> choose(null), "gray", "clear-entity").disabled = selected == null;
		EventUi.node(footer, "span", "me-hint", "实体用于地图预览，试玩外观由「角色图」设置。");
		EventUi.button(footer, "取消", () -> pop.close(), "gray", "cancel-entity");
		var project = Editor.ME.project;
		var settings = App.ME.settings;
		var groups:Array<EntityGroup> = [];
		var rowsByUid = new Map<Int, Array<EntityRow>>();
		var results:Array<EntityRow> = [];
		var current:Null<EntityRow> = null;
		function confirm() {
			if (current != null) choose(current.def.uid);
		}
		var ok:ButtonElement = EventUi.button(footer, "确定", confirm, "confirm", "confirm-entity");

		function highlight(row:Null<EntityRow>, reveal = true) {
			if (current != null) {
				for (copy in rowsByUid[current.def.uid]) copy.item.setAttribute("aria-pressed", "false");
				current.item.tabIndex = -1;
			}
			current = row;
			ok.disabled = row == null;
			detail.textContent = "";
			var image = EventUi.node(detail, "div", "me-entity-preview");
			if (row == null) {
				EventUi.node(image, "span", "me-empty", "暂无预览");
				return;
			}
			row.item.tabIndex = 0;
			for (copy in rowsByUid[row.def.uid]) copy.item.setAttribute("aria-pressed", "true");
			if (reveal) row.item.scrollIntoView({block:js.html.ScrollLogicalPosition.NEAREST});
			var def = row.def;
			preview(image, def, 144);
			var info = EventUi.node(detail, "div", "me-entity-info");
			var heading = EventUi.node(info, "div", "me-entity-heading");
			EventUi.node(heading, "strong", null, def.identifier);
			EventUi.node(heading, "span", null, def.width + " × " + def.height + " px");
			if (def.doc != null && def.doc != "") EventUi.node(info, "div", "me-entity-doc", def.doc);
			detail.scrollTop = 0;
		}

		var empty:Element = EventUi.node(list, "div", "me-entity-empty", project.defs.entities.length == 0
			? "当前工程还没有实体。请先在数据库的「实体」中创建。"
			: "没有匹配的实体");
		function filter(toggling = false) {
			var query = StringTools.trim(search.value);
			var searching = query != "";
			var matches = new Map<Int, Bool>();
			results = [];
			for (group in groups) {
				if (group.header != null) {
					group.header.hidden = searching;
					group.header.setAttribute("aria-expanded", Std.string(group.expanded));
				}
				for (row in group.rows) {
					// Search across collapsed groups and list each definition only once.
					row.item.hidden = searching
						? matches.exists(row.def.uid) || !JsTools.searchStringMatches(query, row.text)
						: !group.expanded;
					if (!row.item.hidden) {
						results.push(row);
						if (searching) matches.set(row.def.uid, true);
					}
				}
			}
			var total = searching ? results.length : project.defs.entities.length;
			empty.hidden = total > 0;
			count.textContent = total + " 个实体";
			if (!toggling) list.scrollTop = 0;
			var uid = current == null ? selected : current.def.uid;
			var row = results.contains(current) ? current : Lambda.find(results, r -> r.def.uid == uid);
			// Collapsing a group must not silently change the event's selection on reopen.
			if (row == null && !searching && uid != null && rowsByUid.exists(uid)) row = rowsByUid[uid][0];
			if (toggling && current != null && row == current) return;
			highlight(row ?? results[0], !toggling);
		}

		var tagGroups = project.defs.groupUsingTags(project.defs.entities, def -> def.tags);
		for (source in tagGroups) {
			var group:EntityGroup = {header:null, expanded:true, rows:[]};
			groups.push(group);
			if (tagGroups.length > 1) {
				var tag = source.tag;
				var key = settings.makeStateId(EventEntityGroup, tag == null ? "untagged" : "tag_" + tag);
				group.expanded = settings.getUiStateInt(key, project, 1) != 0;
				group.header = EventUi.button(list, tag == null ? L._Untagged() : tag, () -> {
					group.expanded = !group.expanded;
					settings.setUiStateBool(key, group.expanded, project);
					filter(true);
				}, "me-entity-group", "toggle-entity-group");
			}
			for (def in source.all) {
				var item:ButtonElement = EventUi.node(list, "button", "gray");
				item.type = "button";
				item.tabIndex = -1;
				item.dataset.action = "choose-entity";
				item.dataset.defUid = Std.string(def.uid);
				item.style.setProperty("--entity-color", C.intToHex(def.color));
				item.setAttribute("aria-pressed", "false");
				item.title = def.doc == null || def.doc == "" ? def.identifier : def.identifier + "\n" + def.doc;
				preview(item, def, 28);
				EventUi.node(item, "span", "me-entity-name", def.identifier);
				var row:EntityRow = {def:def, item:item, text:item.title + " " + def.tags.toArray().join(" ")};
				group.rows.push(row);
				if (!rowsByUid.exists(def.uid)) rowsByUid[def.uid] = [];
				rowsByUid[def.uid].push(row);
				item.onclick = _ -> highlight(row);
				item.ondblclick = _ -> choose(def.uid);
			}
		}
		function navigate(e:KeyboardEvent) {
			if (e.isComposing || current == null || (e.target != search && e.target != current.item)) return;
			switch e.key {
				case "Enter":
					e.preventDefault();
					confirm();
				case "ArrowUp", "ArrowDown":
					e.preventDefault();
					var index = results.indexOf(current);
					if (index < 0 && e.key == "ArrowUp") index = results.length;
					var next = index + (e.key == "ArrowUp" ? -1 : 1);
					if (next < 0 || next >= results.length) return;
					highlight(results[next]);
					if (e.target != search) current.item.focus();
				case _:
			}
		}
		search.onkeydown = list.onkeydown = navigate;
		search.oninput = _ -> filter();
		filter();
		search.focus();
	}
}
