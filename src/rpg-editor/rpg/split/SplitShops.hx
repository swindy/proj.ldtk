package rpg.split;

/** Goods, food and lodging can coexist. Changing the rate mode only changes lodging. */
class SplitShops {
	public static function render(db:Dynamic, row:Dynamic, ui:Dynamic, form:Dynamic) {
		final c = SplitCatalogControls.controls(db, "inventory/shops", row, ui, form);
		final node:Dynamic = form.node;
		c.flag(form.base, "repeat", "交易后继续营业");
		c.flag(form.base, "sell", "允许玩家出售物品", enabled -> {
			if (!enabled) row.acceptAll = false;
		});
		c.flag(form.base, "acceptAll", "收购所有可出售物品").disabled = !row.sell;
		if (row.sell && !row.acceptAll) node(form.base, "small", "db-shared", "仅收购货架上的可出售物品。");

		final lodging = form.section(form.left, "住宿服务");
		form.take("rest", "restPerMember");
		final mode = node(lodging, "select");
		mode.name = "restMode";
		mode.setAttribute("aria-label", "住宿计价方式");
		node(mode, "option", null, "不提供住宿").value = "none";
		node(mode, "option", null, "按人数收费").value = "restPerMember";
		node(mode, "option", null, "全队固定收费").value = "rest";
		mode.value = row.restPerMember != null ? "restPerMember" : row.rest > 0 ? "rest" : "none";
		mode.onchange = () -> {
			final price:Int = row.restPerMember ?? row.rest ?? 0;
			Reflect.deleteField(row, "rest");
			Reflect.deleteField(row, "restPerMember");
			if (mode.value == "rest") row.rest = Math.max(1, price);
			if (mode.value == "restPerMember") row.restPerMember = price;
			c.update(true);
		};
		if (mode.value == "rest") c.number(lodging, "rest", "全队费用", {min:1});
		if (mode.value == "restPerMember") c.number(lodging, "restPerMember", "每人费用（0 为免费）");

		final stock = form.section(form.right, "商品列表 · " + (row.items?.length ?? 0));
		c.references(stock, "items", "商品", "inventory/items");
		node(stock, "small", "db-shared", "售价来自「物品」，列表顺序即上架顺序。");

		form.take("food");
		final food = form.section(form.right, "兵粮套餐 · " + (row.food?.length ?? 0));
		for (i => record in (row.food ?? [] : Array<Dynamic>)) {
			final line = node(food, "div", "db-reference");
			final pair = node(line, "div", "db-pair");
			c.number(pair, "cost", "售价", {record:record, path:'food.$i.cost', max:0xffffff});
			c.number(pair, "amount", "兵粮数量", {record:record, path:'food.$i.amount', min:1, max:0xffffff});
			c.actions(line, "food", i);
		}
		form.button(food, "＋ 添加兵粮套餐", () -> {
			row.food ??= [];
			row.food.push({cost:100, amount:300});
			c.update(true);
		}).name = "food";
		c.callers(form.left, "Shop", "shopId");
	}
}
