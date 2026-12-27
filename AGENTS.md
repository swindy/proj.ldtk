# AGENTS.md

## Project
- LDtk is a Haxe (4.3.x in CI) + Electron desktop 2D level editor.
- The renderer is a Heaps app and the main process is Electron. Run `npm --prefix app test` from the repo root to build the Node API and run the playtest suite.

## Haxe implementation rule
- Implement all new or changed project logic in Haxe (`.hx`), including editor UI, Electron main-process behavior, storage, playtesting, tools, and tests. Do not write logic directly in `.js`, `.cjs`, `.mjs`, or inline JavaScript.
- Use Haxe externs and typed bindings such as `hxnodejs` for Node.js, Electron, and third-party APIs. Keep any unavoidable JavaScript interop minimal. Never embed application logic in `js.Syntax.code` or similar escape hatches.
- Keep the Node API for tools and tests outside `app/assets`. Maintain exports in `src/rpg-editor/RpgApi.hx` and rebuild with `haxe rpg.hxml`. Do not add per-module JavaScript wrappers to the editor assets.
- Never hand-edit generated JavaScript such as `app/assets/main.js`, `app/assets/js/renderer.js`, or `tools/rpg-api.cjs`. Change the Haxe source and recompile.

## Setup / build commands
- Install Haxe libs from repo root: `haxe setup.hxml` (installs git haxelibs, including `ldtk-haxe-api`).
- Install Node deps from `app/`: `npm i` (or `npm install`).
- Debug compile (from repo root): `haxe main.debug.hxml` then `haxe renderer.debug.hxml`.
  - Outputs: `app/assets/main.js`, `app/assets/js/renderer.js` (both gitignored).
- Release compile: `haxe main.hxml` and `haxe renderer.hxml`, or from `app/`: `npm run compile` (runs both from `..`).
- Run app: from `app/`: `npm run start`.
- Docs/JSON schema (from `ldtk-haxe-api` `ldtk/Json.hx`): from `app/`: `npm run doc` (runs `haxe doc.hxml` from root) -> regenerates `docs/json_doc.xml`, `docs/JSON_DOC.md`, `docs/JSON_SCHEMA.json`, `docs/MINIMAL_JSON_SCHEMA.json`.
- Packaging scripts are in `app/package.json` (`pack-*`/`publish-*`); `pack-prepare` = doc + compile.

## CI / verification
- CI (`.github/workflows/test-windows.yml`) only verifies compile on Windows with Haxe 4.3.3 (`cd app && npm run compile`). No lint/formatter configured.
- CI installs libs manually and tries to install `ldtk-haxe-api` from the same branch name as the current branch (fallback: master). Packaging workflows use `haxe setup.hxml`.

## Architecture (real entrypoints/boundaries)
- `src/electron.main/ElectronMain.hx`: Electron main-process entry (`main.hxml`).
- `src/electron.renderer/Boot.hx` -> `App.hx`: renderer entry (`renderer.hxml`, Heaps/js). Main editor logic lives under `src/electron.renderer/` (`data/`, `display/`, `ui/`, `tool/`, `page/`, `importer/`, `exporter/`, etc.).
- `src/electron.renderer/data/def/` vs `data/inst/`: project definitions vs instance data (`Project`/`World`/`Level`/`Definitions` compose them).
- `src/electron.common/`: shared code/macros (`Settings.hx`, `MacroTools.hx`). `src/externs/`: externs. `src/docGenerator/DocGenerator.hx`: doc/schema generator.
- `src/electron.renderer/import.hx` provides common renderer imports/aliases (`J`, `dn.*`, `EditorTypes`, `App.LOG`, etc.) when not macro.

## Repo-specific quirks
- App version source of truth is `app/package.json`; macros read it (`MacroTools.getAppVersion()`). `renderer.hxml` macros also dump `lastBuildVersion.txt` and build `app/buildAssets/release-notes.md`, and embed changelog/JSON docs at compile time.
- `renderer.hxml` currently has `-dce full` commented out; keep build behavior consistent with existing hxmls unless intentionally changing it.
- When working on a `dev-x.y.z` branch, align the `ldtk-haxe-api` haxelib to the matching branch (see README/CI pattern) or builds may mismatch JSON/API expectations.
- `npm` commands that build/package are intended to run from `app/` (they `cd ..` for Haxe where needed).
- Hide plugin build: `haxe hide-plugin.hxml` -> `app/nwjs/hide-plugin.js`. NW.js run: `nw app/nwjs`.
