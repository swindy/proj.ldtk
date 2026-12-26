package rpg;

import js.html.ButtonElement;
import js.html.DialogElement;
import js.html.Element;
import js.html.InputElement;
import js.node.Fs;
import js.node.Path;

/** Database images are references to frames. Choosing one only changes the draft. */
class DatabaseImages {
	static inline var COUNT = 240;
	static final fields = [
		{key:"portraitId", label:"脸图"},
		{key:"characterId", label:"行走图"},
		{key:"battlerId", label:"战斗图"}
	];

	static function portraits(path:String):Null<String> {
		try EventUi.prepareAtlas(path,"atlas/portraits.png")
		catch (_:Dynamic) return null;
		final sources = [
			Path.join(Path.dirname(path),"atlas/portraits.png"),
			js.Node.process.env["TUN_PORTRAITS"],
			Path.resolve(EventUi.assetsDir(),"../../../TunShiTianDi.Godot/assets/resources/Rom/characters_portraits.png")
		];
		for (file in sources) {
			if (file == null || file == "") continue;
			try {
				if (!Fs.existsSync(file) || !Fs.statSync(file).isFile()) continue;
				final data = Fs.readFileSync(file);
				if (data.length >= 24 && data.readUInt16BE(0) == 0x8950 && data.readUInt16BE(2) == 0x4e47
					&& data.readUInt32BE(16) == 768 && data.readUInt32BE(20) == 720)
					return EventUi.url(file);
			}
			catch (_:Dynamic) {} // An unavailable optional atlas must not prevent editing IDs.
		}
		return null;
	}

	public static function render(parent:Dynamic, row:Dynamic, atlas:Null<String>, path:String, changed:Void->Void):Void {
		EventUi.styles(parent.ownerDocument,"database-images");
		final box = EventUi.node(parent,"div","db-images");
		for (field in fields) {
			final key = field.key;
			final source = key == "portraitId" ? portraits(path) : atlas;
			final tile:ButtonElement = EventUi.node(box,"button","db-image");
			tile.type = "button";
			tile.dataset.dbImage = key;
			tile.setAttribute("aria-haspopup","dialog");
			final caption = EventUi.node(tile,"span","db-image-caption",field.label);
			final value = EventUi.node(caption,"span","db-image-number");
			final view = EventUi.node(tile,"span","db-image-view");
			function refresh() {
				final id:Null<Int> = Reflect.field(row,key);
				view.textContent = "";
				value.textContent = id == null ? "" : "#"+id;
				tile.title = "选择"+field.label+(id == null ? "" : " · #"+id);
				if (source != null && id != null && id >= 0 && id < COUNT)
					frame(view,key,source,id,true);
				else
					EventUi.node(view,"span","db-image-empty",id == null ? "＋ 选择" : "编号 "+id);
			}
			refresh();
			tile.onclick = () -> pick(tile,key,field.label,source,Reflect.field(row,key),id -> {
				if (Reflect.field(row,key) == id) return;
				Reflect.setField(row,key,id);
				refresh();
				changed();
			});
		}
	}

	static function frame(parent:Element, key:String, url:String, id:Int, preview:Bool) {
		final face = key == "portraitId";
		final side = key == "battlerId";
		final size = preview ? (face ? 72 : 64) : (face ? 48 : 32);
		final cols = face ? 16 : 96;
		final col = (id%16) * (face ? 1 : 6) + (side ? 4 : 0);
		final style = EventUi.node(parent,"span","db-image-sprite").style;
		style.width = style.height = size+"px";
		style.backgroundImage = "url("+haxe.Json.stringify(url)+")";
		style.backgroundSize = cols*size+"px "+15*size+"px";
		style.backgroundPosition = -col*size+"px "+(-Std.int(id/16)*size)+"px";
		if (side) style.transform = "scaleX(-1)";
	}

	static function pick(tile:ButtonElement, key:String, label:String, url:Null<String>, current:Null<Int>, commit:Null<Int>->Void) {
		final pop:DialogElement = EventUi.node(tile.ownerDocument.body,"dialog","db-image-picker");
		EventUi.attach(pop);
		EventUi.isolate(pop);
		pop.setAttribute("aria-label","选择"+label);
		pop.onclose = () -> pop.remove();
		function choose(id:Null<Int>) {
			pop.close();
			commit(id);
		}

		final title = EventUi.node(pop,"div","me-bar");
		EventUi.icon(title,"entity");
		EventUi.node(title,"strong",null,"选择"+label);
		EventUi.button(title,"×",() -> pop.close(),"gray","close-popup").title = "关闭";
		final tools = EventUi.node(pop,"div","db-image-tools");
		EventUi.button(tools,"清空",() -> choose(null),"gray","clear-image");
		final name = EventUi.node(tools,"label",null,"编号");
		final id:InputElement = EventUi.node(name,"input");
		id.name = key;
		id.type = "number";
		id.required = true;
		id.min = "0";
		id.max = Std.string(COUNT-1);
		id.step = "1";
		id.value = current == null ? "" : Std.string(current);
		id.placeholder = "0–239";
		function confirm() {
			if (id.reportValidity()) choose(Std.int(id.valueAsNumber));
		}
		id.onkeydown = (e:js.html.KeyboardEvent) -> {
			if (e.key == "Enter" && !e.isComposing) {
				e.preventDefault();
				confirm();
			}
		};
		EventUi.button(tools,"确定",confirm,"confirm","confirm-image");
		if (url == null) {
			EventUi.node(pop,"p","db-image-info","未找到图集，可输入 0–239 之间的编号。");
		}
		else {
			final grid = EventUi.node(pop,"div","db-image-grid");
			if (key == "portraitId") grid.classList.add("db-image-faces");
			for (i in 0...COUNT) {
				final item:ButtonElement = EventUi.button(grid,"",() -> choose(i),"db-image-cell");
				item.dataset.imageId = Std.string(i);
				item.title = label+" #"+i;
				item.setAttribute("aria-label",item.title);
				item.setAttribute("aria-pressed",Std.string(i == current));
				frame(item,key,url,i,false);
			}
		}
		pop.showModal();
		final selected:Dynamic = pop.querySelector("[aria-pressed=true]");
		if (selected != null) {
			selected.focus();
			selected.scrollIntoView({block:"center"});
		}
		else id.focus();
	}
}
