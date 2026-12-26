package ui.palette;

class TilePalette extends ui.ToolPalette {

	// NOTE: the picker is re-created on every render!
	public var picker : Null<ui.ts.TileToolPicker>;

	var jSlider : Null<js.jquery.JQuery>;
	var jColumnsValue : Null<js.jquery.JQuery>;
	var jFitButton : Null<js.jquery.JQuery>;
	var lastSyncedColumns = -1;
	var sliderDragging = false;

	public function new(t) {
		super(t);
		jContent.addClass("tilesetPalette");
	}

	override function needToPopOut():Bool {
		return !sliderDragging && ( super.needToPopOut() || picker!=null && !picker.isViewFitted() );
	}


	override function doRender() {
		super.doRender();

		var tool : tool.lt.TileTool = cast tool;
		var old = picker;
		picker = null;
		jSlider = null;
		jColumnsValue = null;
		jFitButton = null;
		lastSyncedColumns = -1;
		sliderDragging = false;
		App.ME.jDoc.off(".paletteSliderDrag");

		if( tool.curTilesetDef==null ) {
			jContent.addClass("invalid");
			jContent.append('<div class="warning">'+Lang.t._("This tile layer has no Tileset.")+'</div>');
			return;
		}

		jContent.removeClass("invalid");

		// Picker
		picker = new ui.ts.TileToolPicker(jContent, tool.curTilesetDef, tool, true);
		if( old!=null )
			picker.useOldTilesetPos(old);
		if( picker.isViewFitted() && App.ME.settings.hasUiState(TilesetColumnsPerRow) )
			picker.setColumnsPerRow( App.ME.settings.getUiStateInt(TilesetColumnsPerRow) );
		picker.onSelectAnything = ()->updateOptions();

		renderStatusBar();
		updateOptions();
	}


	function renderStatusBar() {
		if( picker==null )
			return;

		var maxCols = picker.getMaxColumnsPerRow();

		var jStatusBar = new J('<div class="tilesetStatusBar noPopOut"/>');
		jStatusBar.appendTo(jContent);

		var jIcon = new J('<span class="icon gridView"/>');
		jIcon.appendTo(jStatusBar);

		jSlider = new J('<input type="range" class="columnsSlider"/>');
		jSlider.appendTo(jStatusBar);
		jSlider.attr("min", "1");
		jSlider.attr("max", Std.string(maxCols));
		jSlider.attr("step", "1");
		if( maxCols<=1 )
			jSlider.prop("disabled", true);

		jColumnsValue = new J('<span class="columnsValue"/>');
		jColumnsValue.appendTo(jStatusBar);

		Tip.attachDynamic(jStatusBar, ()->{
			return picker==null ? "" : L.t._("Tiles per row: ::n::", { n:picker.getColumnsPerRow() });
		});

		jSlider.on("input", function(_) {
			if( picker==null || jSlider==null )
				return;
			var s = Std.parseInt( Std.string(jSlider.val()) );
			if( s==null )
				return;

			// Left of slider = more columns per row, right = fewer/larger tiles (Unity-like)
			picker.setColumnsPerRow( maxCols + 1 - s );
			syncStatusBar(true);
			if( jFitButton!=null )
				jFitButton.toggleClass("on", picker.isViewFitted());
		});

		jSlider.on("change", function(_) {
			if( picker!=null )
				App.ME.settings.setUiStateInt(TilesetColumnsPerRow, picker.getColumnsPerRow());
		});

		// Prevent auto pop-out while dragging and release input focus afterwards for tool hotkeys
		jSlider.on("mousedown", function(ev:js.jquery.Event) {
			if( ev.button!=0 )
				return;
			sliderDragging = true;
			App.ME.jDoc
				.off(".paletteSliderDrag")
				.on("mouseup.paletteSliderDrag", function(_) {
					sliderDragging = false;
					App.ME.jDoc.off(".paletteSliderDrag");
					if( jSlider!=null )
						jSlider.blur();
				});
		});

		syncStatusBar(true);
	}


	function syncStatusBar(force=false) {
		if( picker==null || jSlider==null || jColumnsValue==null )
			return;

		var n = picker.getColumnsPerRow();
		if( force || n!=lastSyncedColumns ) {
			lastSyncedColumns = n;
			jSlider.val( Std.string( picker.getMaxColumnsPerRow() + 1 - n ) );
			jColumnsValue.text( Std.string(n) );
		}
	}


	function updateOptions() {
		var tool : tool.lt.TileTool = cast tool;
		jPaletteOptions.empty();

		// Random mode
		var jRandom = new J('<button class="toggle"> <span class="icon random"></span> </button>');
		jRandom.appendTo(jPaletteOptions);
		Tip.attach(jRandom, "Enable random mode for current selection of tiles", [K.R]);
		if( tool.isRandomMode() )
			jRandom.addClass("on");
		jRandom.click(_->{
			tool.setMode( tool.isRandomMode() ? Stamp : Random );
			Editor.ME.ge.emit(ToolOptionChanged);
			render();
		});

		// Save selection
		var jSave = new J('<button class="gray"> <span class="icon save"></span> </button>');
		jSave.appendTo(jPaletteOptions);
		Tip.attach(jSave, "Memorize current selection of tiles", [K.S, K.SHIFT]);
		jSave.click( function(_) {
			tool.saveSelection();
		});

		// Fit view
		var jFit = new J('<button class="toggle"> <span class="icon fit"></span> </button>');
		jFitButton = jFit;
		jFit.appendTo(jPaletteOptions);
		Tip.attach(jFit, "Fit tileset view in the interface panel");
		if( picker!=null && picker.isViewFitted() )
			jFit.addClass("on");
		jFit.click(_->{
			if( picker==null )
				return;
			picker.setViewFit(!picker.isViewFitted());
			jFit.toggleClass("on", picker.isViewFitted());
			syncStatusBar(true);
		});
	}


	override function onHide() {
		super.onHide();
		sliderDragging = false;
		App.ME.jDoc.off(".paletteSliderDrag");
	}


	override function onNavigateSelection(dx:Int, dy:Int, pressed:Bool):Bool {
		if( picker!=null )
			picker.navigate(dx,dy);
		return true;
	}

	override function focusOnSelection(immediate=false) {
		super.focusOnSelection();
		if( picker!=null )
			picker.focusOnSelection(immediate);
	}

	override function update() {
		super.update();

		if( picker!=null ) {
			picker.update();
			syncStatusBar();
		}
	}
}
