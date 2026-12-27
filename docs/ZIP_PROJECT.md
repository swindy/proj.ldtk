# 单文件 LDtk 工程

## 使用方法

- 新建工程默认保存为 ZIP 格式的 `.ldtk`。复制这一份文件即可带走已保存的关卡和工程资源。
- `ldtk-zip` V2 工程通过 `game/runtime.json` 登记分表。直接打开「数据库」即可[在三栏面板编辑分表](rpg-runtime-design.md#42-数据库与实体编辑)。V1 工程使用 `game/database.json` 和 `game/events.json`，两种存储格式在同一个包中不能混用。
- 在 ZIP 工程的 Project 设置中选择“导出标准 JSON 工程”，选择目标目录。编辑器先保存再创建 `<工程名>-json/`，已有同名目录时会停止。原版 LDtk 和只支持 JSON 的工具可打开其中的主文件。
- 工程包中的图片和外部枚举是导入时的副本。需要更新时，使用编辑器重新选择源文件。移动工程后，若要使用 F6，请在新路径下配置本机试玩程序和地图根目录。

## 升级旧工程

在编辑器仓库根目录运行以下命令。首次使用独立工具或修改 Haxe 源码后，先用 `haxe rpg.hxml` 编译 Node 接口。编译渲染器时也会自动执行这一步。升级命令的第一个参数是旧工程的主文件，第二个参数是尚不存在的目标文件。路径可以包含空格和中文。

```powershell
haxe rpg.hxml
node tools/upgrade-ldtk.cjs "D:/Maps/旧工程.ldtk" "D:/Maps/新工程.ldtk"
```

- 支持标准 JSON 主文件（含独立关卡）、`ldtk-zip-prototype` 和缺少游戏数据的 v1 ZIP。升级时保留源文件，目标已存在就停止。
- 标准 JSON 请保留原有的关卡和资源目录。脚本会收集引用的资源、已有的游戏数据、烘焙文件和由清单标识的战役资源。只有升级标准 JSON 时才会读取这些工程旁的文件。
- 升级 ZIP 只使用包内文件，保留自定义数据库、事件绑定、图集、战役和其他扩展条目。仅在缺失时写入 v1 数据库模板或空事件库。脚本校验关卡、资源路径、JSON 和条目 CRC 后才写出新文件。
- 新建工程会直接创建两份游戏数据。正常打开、保存、另存和发布都不会自动升级旧包。需要把标准 JSON 导出结果带回本编辑器时，按同样的命令运行一次升级。

## 包结构

文件头为 ZIP 本地文件头，根目录包含 UTF-8 编码的 `manifest.json`。

```json
{
  "format": "ldtk-zip",
  "version": 1,
  "project": "project.ldtk"
}
```

包内主文件是标准 LDtk JSON。编辑器保存时将 `externalLevels` 设为 true。游戏工具也可以创建内嵌关卡的 ZIP 工程。单世界用 `levels`，多世界用 `worlds[].levels`。每个关卡的 `layerInstances` 为 null，`externalRelPath` 指向独立的 `.ldtkl` 条目。所有相对路径以主文件所在目录为基准。内嵌关卡转换时使用 `levels/<iid>.ldtkl`。

收集范围包括工程引用的图集、背景、外部枚举、文件字段和数组、RPG 事件、数据库及动画资源、角色和头像图集，以及 `baked/` 下的烘焙数据。包外引用会复制到包内并更新路径。缺失的必需引用会阻止保存。内置 LDtk 图标由编辑器提供。备份、生成工具、本机试玩配置和玩家存档独立保存。

ZIP32 使用 STORE 或 DEFLATE。编辑器上限为 65,534 个条目、单条目 512 MiB、解压后合计 2 GiB。工程清单不超过 64 KiB。读包时检查路径、重名、大小和 CRC。拒绝加密、分卷、符号链接和 ZIP64。

## 读写行为

### 编辑器

打开 ZIP 工程时，编辑器读取主工程、关卡目录、实体索引和工程级资源，恢复上次编辑的关卡。没有上次记录时使用第一关。切换关卡时按 IID 读取相应的 `.ldtkl`，关卡文件无需解压到临时目录。世界视图按需读取屏幕内关卡来生成预览。

编辑器默认保留最近使用的 4 个关卡的图层数据。超过上限时，先卸载最久未使用且已保存的关卡。当前关卡、未保存的改动和实体连线操作正在使用的关卡会保留，必要时允许暂时超过上限。可在关卡列表右键选择“卸载关卡缓存”。卸载保留关卡名称、位置、尺寸、自定义字段和编辑历史，再次选择时会重新读取图层。

包内可选的 `editor/entities.json` 保存跨关卡实体引用、连线端点和事件面板需要的字段。缺少索引时，访问关卡后逐步补齐并随下次保存写入。需要全局实体信息的操作可能首次读取多个未索引关卡。导出标准 JSON 时会移除这个编辑器内部文件。

### 图集缓存

编辑器按需解码包内图集。打开 ZIP 时会检查图集路径，读取关卡 JSON 不会触发图集解压。可见图层、绘制工具、实体、图块集预览和 RPG 面板首次用到图片时才读取。编辑器首次解码为同步操作，大图可能有短暂停顿。世界预览优先使用已保存的图块平均色，缺少颜色数据时再读取图片。

每个工程按资源路径共享缓存，多个图块集可共用同一张纹理。图集缓存与关卡缓存独立，默认最多缓存 4 张图集、64 MiB 解码像素。任一超限时优先释放最久未使用的空闲图集。当前画面、编辑工具或预览仍在使用的图集会保留，可以暂时超限。容量统计包括编辑器缓存的子图像素，不包括 GPU 纹理、压缩文件或浏览器自身的缓存。

在图块集列表中右键选择“卸载图集缓存”可手动释放空闲图集，下次使用时会重新加载。若显示“使用中”，先切换预览和使用该图集的图层。卸载会释放对应的像素、纹理和切片缓存。未修改的 ZIP 图集临时副本也可移除。作为背景、文件字段或动画资源共用的文件可能提前解压并保留。新导入或尚未保存的修改会保留。

### 战役地形图集

在 **Project Tilesets** 中管理 `maps_0` 至 `maps_6`，每张为 256 × 256 的 8 位 RGB 或 RGBA 非隔行 PNG，网格 16 × 16，边距和间距均为 0。保留图块集标识符和地块编号即可更换包内路径。战役按当前地点引用的图块集读取工程中的 `relPath`，不会从 `campaign/assets.bin` 或工程目录补读旧图。

地形和角色共用游戏会话的图集缓存。变更地砖像素后，保存并重新启动试玩即可查看。游戏会跳过该格的旧拼接图，保留相邻未改动地块的拼接、水岸和立面效果。

旧战役 ZIP 若仍在 `campaign/assets.bin` 中内嵌地形图片，请在游戏仓库的 `Game/` 目录运行 `node tools/migrate-campaign-atlases.mjs 旧战役.ldtk 新战役.ldtk`。输出文件必须尚未存在。对于标准 JSON 和缺少游戏数据的旧包，先按上文升级为 ZIP。普通地图无需战役迁移。

### 英雄、敌人和事件的图集

在 **Project Tilesets** 中选择或新建以下两个图块集。两张图都使用 8 位 RGB 或 RGBA 非隔行 PNG，间距和边距均为 0。

| 图块集标识符 | 默认包内路径 | 图片尺寸 | 网格 | 编号对应内容 |
| --- | --- | --- | --- | --- |
| `Actors` | `atlas/actors.png` | 1536 × 240 | 16 × 16 | 每人横排 6 帧，战斗图取侧向帧 |
| `Portraits` | `atlas/portraits.png` | 768 × 720 | 48 × 48 | 每人 1 张头像 |

每行排 16 人，共 15 行。英雄和敌人数据中 `characterId`、`portraitId`、`battlerId` 分别保存 0–239 的行走图、头像、战斗图编号。可以在图块集面板重新选择文件。请保留两个标识符，大小写可随工程风格变化。编辑器和游戏按定义的 `relPath` 读取，允许自定义包内路径。缺失时编辑器会提示配置并保留编号，不会从环境变量、试玩目录或其他工程寻找图片。

只有显式升级才会为工程中旧版默认路径的图片补齐图块集定义。带有 `rpgTilesets: true` 的清单表示已经完成迁移。编辑器和游戏只使用已注册的图块集，删除定义后不会自动补回。

若原工程依赖其他目录里的图片，可通过图块集面板导入，或在关闭工程后从编辑器仓库根目录运行以下一次性命令。它保留原文件备份，把两张图片注册并写入原位置的 ZIP 工程。已存在不同的同名资源或同名备份时会停止。

```powershell
node tools/import-rpg-atlases.cjs "地图.ldtk" "行走图.png" "头像.png" "地图.ldtk.bak"
```

### 增量保存

只序列化有改动的关卡。其余关卡直接复制原压缩数据，未打开关卡引用的资源也会保留。保存仍需在目标文件旁写出完整临时 ZIP，写入并同步成功后整体替换原文件，因此需要容纳新包的磁盘空间。独立保存数据库和事件时也会复用原关卡。若工程被其他进程改写，编辑器会停止保存以防覆盖。

修改全局定义或自动图层规则、升级旧 JSON 版本、全量导出等操作可能处理全部关卡。关卡内容的 CRC 和资源引用随读取校验。新包另存压缩数据校验值，复制时无需解压即可检查传输错误。未打开的旧关卡若缺少该校验值，将在首次读取或标准导出时发现正文错误。

### 游戏端

Web 与桌面版均检查工程格式和两个必需的游戏数据文件。请用升级脚本输出的新文件执行 F6 试玩。

桌面游戏端在一次会话中保留 ZIP 目录及文件句柄，首次只按请求读取主工程、当前关卡及所需资源。换图时使用关卡 IID 查找目录，再读取目标条目。使用 HTTP 的 Web 端在服务器支持 Range 时按区间读取，否则先下载压缩包，再解压请求的条目。单关卡内部仍按完整 JSON 解析。

LDtk 地图运行时按可见且有图块的图层读取地形图集。普通试玩在显示人物时请求 `Actors`，在商店或战斗需要头像时请求 `Portraits`。完整战役的默认行走、战斗帧和头像也从当前工程按需读取。战役包中的 `campaign/assets.bin` 不再保留这两张图的副本。

游戏按工程会话复用异步请求和已解码的像素，也采用 4 张、64 MiB 的默认上限。传送期间保留当前关卡和目标关卡所需的图集。成功切换后释放旧关卡的引用，传送失败时保留原地图。关闭会话会清空缓存。调试时可用 `window.__hd2d.atlasCache.stats()` 查看驻留路径、使用中的路径、字节数、读取、命中和淘汰次数，调用 `window.__hd2d.atlasCache.clearIdle()` 释放全部空闲图集。

## 验证

工程存储、试玩和分表编辑的源码分别在 `src/rpg-editor/rpg/` 下的 `storage`、`playtest` 和 `split` 目录。主进程与渲染器直接编译所需的 Haxe 类。独立工具和测试统一使用 `RpgApi.hx` 生成的 `tools/rpg-api.cjs`，该文件不随编辑器打包。原先引用 `app/assets/project-zip.cjs` 的外部脚本可改为从新接口读取 `ProjectZip`，其他模块的导出名见 `RpgApi.hx`。

在编辑器仓库根目录执行以下命令。最后一条使用本机工程和游戏程序路径，仅在临时目录中执行保存和试玩。

```powershell
npm --prefix app test
haxe main.debug.hxml
haxe renderer.debug.hxml
node tests/playtest/archive-cli.cjs
node tests/playtest/archive-cli.cjs app/extraFiles/packedSamples/WorldMap_Free_layout.ldtk --cache-only
node tests/playtest/archive-cli.cjs D:/workspace-unity/proj.tun --cache-only
node tests/playtest/archive-cli.cjs D:/workspace-unity/proj.tun --atlas-only
node app/node_modules/electron/cli.js tests/playtest/database.cjs D:/workspace-unity/proj.tun
node app/node_modules/electron/cli.js tests/playtest/database.cjs D:/workspace-unity/proj.tun --missing
node app/node_modules/electron/cli.js tests/playtest/database-v2.cjs D:/workspace-unity/proj.tun
node app/node_modules/electron/cli.js tests/playtest/map-event-v2.cjs D:/workspace-unity/proj.tun
node tests/playtest/archive-cli.cjs D:/workspace-unity/proj.tun D:/workspace-unity/proj.tun/Game/src-tauri/target/release/tun-game.exe
```

图集测试在临时工程中检查首次读取、共用纹理、缓存淘汰、释放后重载和保存后图片完整性。

在游戏仓库的 Game 目录依次执行以下命令，构建 Windows 版并生成 ZIP 测试工程。桌面和 Web 端会检查按需读取、往返切图、缓存复用与卸载。测试包中包含损坏的未选关卡或缺失的未用图集，当前关卡应能正常运行。

```powershell
npm run build:win
node tools/playtest-fixture.mjs
node tools/test-ldtk-package.mjs --desktop
npm run test:ldtk:game
npm run test:campaign:project
```
