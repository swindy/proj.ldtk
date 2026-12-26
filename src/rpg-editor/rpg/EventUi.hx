package rpg;

import js.node.Fs;
import js.node.Path;

class EventUi {
	public static function assetsDir():String {
		#if editor
		return Path.dirname(js.Syntax.code("require.resolve('./playtest.cjs')"));
		#else
		return Path.resolve(js.Node.process.cwd(),"app/assets");
		#end
	}

	public static function asset(name:String):Dynamic {
		return js.Lib.require(Path.join(assetsDir(),name));
	}

	/** DOM previews read the image via a file: URL, without a Heaps texture. */
	public static function prepareAtlas(workPath:String, name:String) {
		if( asset("project-storage.cjs").materializeAtlas(workPath,name) ) {
			#if editor
			if( page.Editor.exists() && page.Editor.ME.project?.workPath==workPath )
				page.Editor.ME.project.atlases.touch(name);
			#end
		}
	}

	public static function styles(doc:Dynamic, name:String) {
		var id = "ldtk-"+name;
		if( doc.getElementById(id)!=null ) return;
		var style = doc.createElement("style");
		style.id = id;
		style.textContent = Fs.readFileSync(Path.join(assetsDir(),name+".css"),"utf8");
		doc.head.appendChild(style);
	}

	public static function attach(dialog:Dynamic) {
		styles(dialog.ownerDocument,"map-event-dialog");
		styles(dialog.ownerDocument,"map-command-list");
		dialog.classList.add("event-window");
	}

	public static function icon(element:Dynamic,name:String) {
		var image = element.ownerDocument.createElement("span");
		image.className = "icon "+name;
		image.setAttribute("aria-hidden","true");
		element.prepend(image);
	}

	public static function node(parent:Dynamic,tag:String,?cls:String,?text:String):Dynamic {
		var n = parent.ownerDocument.createElement(tag);
		if( cls!=null ) n.className = cls;
		if( text!=null ) n.textContent = text;
		parent.appendChild(n);
		return n;
	}

	public static function button(parent:Dynamic,label:String,cb:Void->Void,cls="gray",?action:String):Dynamic {
		var b = node(parent,"button",cls,label);
		b.type = "button";
		if( action!=null ) b.dataset.action = action;
		b.onclick = _ -> cb();
		return b;
	}

	public static function isolate(el:Dynamic) {
		for( name in ["keydown","keyup","keypress","mousedown","mouseup","wheel","pointerdown","pointerup","contextmenu"] )
			el.addEventListener(name,(e:Dynamic)->e.stopPropagation());
	}

	public static function url(file:Null<String>):Null<String> {
		return file==null ? null : js.Lib.require("node:url").pathToFileURL(file).href;
	}

	public static function clone<T>(value:T):T return haxe.Json.parse(haxe.Json.stringify(value));
}
