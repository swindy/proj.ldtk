package rpg.split;

class SplitTroops {
	static inline final TROOPS = "battle/troops";
	static inline final ACTORS = "actors/actors";

	public static function preview(box:Dynamic, db:Dynamic, table:String, row:Dynamic, ui:Dynamic, node:Dynamic) {
		box.replaceChildren();
		final troop = table == TROOPS;
		final members:Array<Dynamic> = troop ? row.members ?? [] : row.memberSlots ?? row.members;
		for (index => member in members) {
			final unit = db.memberActor(member, table);
			final name = SplitForm.firstText([db.memberName(member, table), "空位"]);
			final cell = node(box, "button", "db-member");
			cell.type = "button";
			cell.title = (index + 1) + " · " + name + (unit != null ? " · " + unit.id : "");
			if (unit != null) {
				cell.dataset.enemyId = unit.id;
				cell.onclick = () -> ui.showMember(troop ? TROOPS : ACTORS, unit);
			} else cell.disabled = true;
			final sprite = node(cell, "span", "db-member-sprite");
			if (unit != null) ui.battler(sprite, troop ? unit.battlerId :
				db.find("resources/actor-visuals", unit.visualId)?.battlerId ?? unit.legacyId);
			if (sprite.childElementCount == 0) sprite.textContent = index + 1;
			node(cell, "span", null, name);
		}
	}

	public static function render(db:Dynamic, row:Dynamic, ui:Dynamic, form:Dynamic) {
		final c = SplitCatalogControls.controls(db, TROOPS, row, ui, form);
		final node:Dynamic = form.node;
		function pair(parent:Dynamic):Dynamic return node(parent, "div", "db-pair");
		form.take("level", "levelOffset", "portraitId", "characterId", "battlerId");
		final levels = pair(form.base);
		final mode = node(levels, "label", "db-field");
		node(mode, "span", null, "等级方式");
		final select = node(mode, "select");
		select.name = "levelMode";
		node(select, "option", null, "固定等级").value = "level";
		node(select, "option", null, "跟随队伍等级").value = "levelOffset";
		select.value = row.levelOffset == null ? "level" : "levelOffset";
		select.onchange = () -> {
			if (select.value == "levelOffset") row.levelOffset = 0;
			else {
				Reflect.deleteField(row, "levelOffset");
				row.level ??= 1;
			}
			c.update(true);
		};
		if (row.levelOffset == null) c.number(levels, "level", "等级", {min:1, max:99, fallback:1});
		else c.number(levels, "levelOffset", "队伍等级偏移", {min:-98, max:98});
		ui.images(form.section(form.left, "敌人图像"), row, () -> c.update());

		final stats = form.section(form.left, "战斗能力");
		var line = pair(stats);
		c.number(line, "hp", "兵力", {min:1});
		c.number(line, "sp", "策略点", {fallback:0});
		line = pair(stats);
		c.number(line, "attack", "攻击力");
		c.number(line, "defense", "防御力", {fallback:0});
		line = pair(stats);
		c.number(line, "strength", "武力", {max:255, optional:true});
		c.number(line, "intelligence", "智力", {max:255, optional:true});
		line = pair(stats);
		c.number(line, "hpGrowth", "兵力成长", {fallback:0});
		c.number(line, "attackGrowth", "攻击成长", {fallback:0});
		c.references(form.section(form.left, "技能与计策"), "skills", "技能", "skills/skills");

		// Each member follows the leader once per occurrence. Groups are not nested.
		final count:Int = row.members?.length ?? 0;
		final members = form.section(form.right, '同行成员 · $count/6');
		node(members, "small", "db-shared", "当前敌人领队出战。可重复添加成员，成员自身的编队不随行。");
		if (count > 0) preview(node(members, "div", "db-troop"), db, TROOPS, row, ui, node);
		c.references(members, "members", "成员", TROOPS, {duplicates:true, max:6});

		final rewards = form.section(form.right, "战斗奖励");
		final amounts = pair(rewards);
		c.number(amounts, "gold", "金钱", {max:0xffffff, fallback:0});
		c.number(amounts, "experience", "经验值", {max:0xffffff, fallback:0});
		final battle = pair(rewards);
		c.number(battle, "chapter", "章节", {max:8, fallback:0});
		c.flag(battle, "siege", "攻城");
		node(rewards, "small", "db-shared", "领队章节为 1–8 时，按章节、兵力和等级额外计算战斗经验。");
		final drop = node(rewards, "label", "db-field");
		node(drop, "span", null, "掉落物品");
		form.take("drop");
		c.picker(drop, "drop", "掉落物品", "inventory/items", row.drop, "无", id -> {
			if (id != "") row.drop = id;
			else Reflect.deleteField(row, "drop");
			c.update();
		});
		final owners = (db.rows(TROOPS):Array<Dynamic>).filter(t -> t.members?.includes(row.id) == true);
		if (owners.length > 0) {
			final source = form.section(form.right, "所属敌群");
			for (unit in owners) form.button(source, unit.name + " · " + unit.id, () -> ui.showMember(TROOPS, unit));
		}
		c.callers(form.right, "Battle", "troopId");
	}
}
