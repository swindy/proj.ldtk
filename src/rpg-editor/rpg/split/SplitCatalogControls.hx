package rpg.split;

private typedef NumberOptions = {
	?min:Int, ?max:Int, ?fallback:Int, ?optional:Bool, ?record:Dynamic, ?path:String
}

/** Bind only edited fields. A displayed default must not turn missing prices into free lodging. */
class SplitCatalogControls {
	public static function controls(db:Dynamic, table:String, row:Dynamic, ui:Dynamic, form:Dynamic) {
		final node:Dynamic = form.node, button:Dynamic = form.button;
		function update(redraw = false) {
			form.changed(table);
			if (redraw) ui.refresh();
		}

		function number(parent:Dynamic, key:String, label:String, ?options:NumberOptions) {
			final record = options?.record ?? row;
			if (record == row) form.take(key);
			final field = node(parent, "label", "db-field");
			node(field, "span", null, label);
			final input = node(field, "input");
			input.name = options?.path ?? key;
			input.type = "number";
			input.min = options?.min ?? 0;
			input.max = options?.max ?? 65535;
			input.step = 1;
			final value:Dynamic = Reflect.field(record, key) ?? options?.fallback;
			input.value = value ?? "";
			if (options?.optional == true) input.placeholder = "未设置";
			input.oninput = () -> {
				if (options?.optional == true && js.Syntax.strictEq(input.value, "") && !input.validity?.badInput) Reflect.deleteField(record, key);
				else Reflect.setField(record, key, input.valueAsNumber);
				update();
			};
		}

		function flag(parent:Dynamic, key:String, label:String, ?edit:Bool->Void):Dynamic {
			form.take(key);
			final field = node(parent, "label", "db-flag");
			final input = node(field, "input");
			input.name = key;
			input.type = "checkbox";
			input.checked = js.Syntax.code("!!{0}", Reflect.field(row, key));
			node(field, "span", null, label);
			input.onchange = () -> {
				Reflect.setField(row, key, input.checked);
				if (edit != null) edit(input.checked);
				update(edit != null);
			};
			return input;
		}

		function actions(line:Dynamic, key:String, index:Int) {
			final list:Array<Dynamic> = Reflect.field(row, key);
			final up = button(line, "↑", () -> {
				list.insert(index - 1, list.splice(index, 1)[0]);
				update(true);
			});
			up.title = "上移第 " + (index + 1) + " 项";
			up.disabled = index == 0;
			button(line, "×", () -> {
				list.splice(index, 1);
				update(true);
			}).title = "移除第 " + (index + 1) + " 项";
		}

		function picker(parent:Dynamic, name:String, label:String, target:String, current:String,
			empty:String, edit:String->Void, ?exclude:Array<String>):Dynamic {
			final select = node(parent, "select");
			select.setAttribute("aria-label", label);
			select.name = name;
			if (empty != null) node(select, "option", null, empty).value = "";
			var count = 0;
			for (item in (db.related(target):Array<Dynamic>)) {
				if (item.id != current && exclude != null && exclude.contains(item.id)) continue;
				final extra = target == "inventory/items" && item.price != null ? " · " + item.price + " 金" : "";
				final title = SplitForm.firstText([item.name, item.originalName, "未命名"]) + " · " + item.id + extra;
				node(select, "option", null, title).value = item.id;
				count++;
			}
			final selected = current != null && current != "";
			if (selected && db.find(target, current) == null) node(select, "option", null, "缺失 · " + current).value = current;
			select.value = current ?? "";
			select.disabled = !selected && count == 0;
			select.onchange = () -> edit(select.value);
			return select;
		}

		function references(parent:Dynamic, key:String, label:String, target:String, ?options:{?duplicates:Bool, ?max:Int}) {
			form.take(key);
			final list:Array<String> = (Reflect.field(row, key):Array<String>) ?? [];
			final exclude = options?.duplicates == true ? [] : list;
			for (i in 0...list.length) {
				final line = node(parent, "div", "db-reference");
				picker(line, key + "." + i, label + " " + (i + 1), target, list[i], null, id -> {
					list[i] = id;
					update(true);
				}, exclude);
				actions(line, key, i);
			}
			if (options?.max == null || list.length < options.max)
				picker(parent, key, "添加" + label, target, null, "＋ 添加" + label, id -> {
					if (id != "") {
						list.push(id);
						Reflect.setField(row, key, list);
						update(true);
					}
				}, exclude);
		}

		function callers(parent:Dynamic, type:String, key:String) {
			final details = node(parent, "details", "db-fold");
			details.dataset.dbPath = "callers";
			node(details, "summary", null, "调用此记录的事件");
			final body = node(details, "div", "db-section-fields");
			function uses(value:Dynamic):Bool {
				if (value == null || js.Syntax.typeof(value) != "object") return false;
				if (value.type == type && Reflect.field(value, key) == row.id) return true;
				for (child in js.lib.Object.values(value)) if (uses(child)) return true;
				return false;
			}
			details.ontoggle = () -> {
				if (!details.open || body.childElementCount > 0) return;
				for (source in ["events/common-events", "events/map-events"])
					for (event in (db.related(source):Array<Dynamic>)) if (uses(event)) {
						final title = (event.id != null ? "公共 · " : "地图 · ") + SplitForm.firstText([event.name,event.id,event.entityIid]);
						button(body, title, () -> ui.showMember(source, event));
					}
				if (body.childElementCount == 0) node(body, "small", null, "暂无直接调用。");
			};
		}

		return {update:update, number:number, flag:flag, actions:actions, picker:picker, references:references, callers:callers};
	}
}
