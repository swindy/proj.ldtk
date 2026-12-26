# 单文件 LDtk 工程

## 使用方法

- 新建工程默认保存为 ZIP 格式的 `.ldtk`。复制这一份文件即可带走已保存的关卡和工程资源。
- 打开原有 JSON 工程后，Ctrl+S 沿用原格式。使用 Ctrl+Shift+S 另存为新的 `.ldtk`，或在 Project 设置中选择“另存为 ZIP 工程”。转换时保留原有的外置关卡和资源。建议首次转换选用新文件名。
- 在 ZIP 工程的 Project 设置中选择“导出标准 JSON 工程”，选择目标目录。编辑器先保存再创建 `<工程名>-json/`，已有同名目录时会停止。原版 LDtk 和只支持 JSON 的工具可打开其中的主文件。
- 工程包中的图片和外部枚举是导入时的副本。需要更新时，使用编辑器重新选择源文件。移动工程后，若要使用 F6，请在新路径下配置本机试玩程序和地图根目录。

## 包结构

文件头为 ZIP 本地文件头，根目录包含 UTF-8 编码的 `manifest.json`。

```json
{
  "format": "ldtk-zip",
  "version": 1,
  "project": "project.ldtk"
}
```

包内主文件是标准 LDtk JSON，`externalLevels` 为 true。单世界用 `levels`，多世界用 `worlds[].levels`。每个关卡的 `layerInstances` 为 null，`externalRelPath` 指向独立的 `.ldtkl` 条目。所有相对路径以主文件所在目录为基准。内嵌关卡转换时使用 `levels/<iid>.ldtkl`。

收集范围包括工程引用的图集、背景、外部枚举、文件字段和数组、RPG 事件、数据库及动画资源、角色和头像图集，以及 `baked/` 下的烘焙数据。包外引用会复制到包内并更新路径。缺失的必需引用会阻止保存。内置 LDtk 图标由编辑器提供。备份、生成工具、本机试玩配置和玩家存档独立保存。

ZIP32 使用 STORE 或 DEFLATE。编辑器上限为 65,534 个条目、单条目 512 MiB、解压后合计 2 GiB。工程清单不超过 64 KiB。读包时检查路径、重名、大小和 CRC。拒绝加密、分卷、符号链接和 ZIP64。

## 读写行为

### 编辑器

打开 ZIP 工程时，编辑器读取主工程、关卡目录、实体索引和工程级资源，恢复上次编辑的关卡。没有上次记录时使用第一关。切换关卡时按 IID 读取相应的 `.ldtkl`，关卡文件无需解压到临时目录。世界视图按需读取屏幕内关卡来生成预览。原有 JSON 工程仍沿用原来的加载和保存方式。

编辑器默认保留最近使用的 4 个关卡的图层数据。超过上限时，先卸载最久未使用且已保存的关卡。当前关卡、未保存的改动和实体连线操作正在使用的关卡会保留，必要时允许暂时超过上限。可在关卡列表右键选择“卸载关卡缓存”。卸载保留关卡名称、位置、尺寸、自定义字段和编辑历史，再次选择时会重新读取图层。

包内可选的 `editor/entities.json` 保存跨关卡实体引用、连线端点和事件面板需要的字段。旧包缺少索引时，访问关卡后逐步补齐并随下次保存写入。需要全局实体信息的操作可能首次读取多个未索引关卡。导出标准 JSON 时会移除这个编辑器内部文件。

### 增量保存

只序列化有改动的关卡。其余关卡直接复制原压缩数据，未打开关卡引用的资源也会保留。保存仍需在目标文件旁写出完整临时 ZIP，写入并同步成功后整体替换原文件，因此需要容纳新包的磁盘空间。独立保存数据库和事件时也会复用原关卡。若工程被其他进程改写，编辑器会停止保存以防覆盖。

修改全局定义或自动图层规则、升级旧 JSON 版本、全量导出等操作可能处理全部关卡。关卡内容的 CRC 和资源引用随读取校验。新包另存压缩数据校验值，复制时无需解压即可检查传输错误。未打开的旧关卡若缺少该校验值，将在首次读取或标准导出时发现正文错误。

桌面游戏端在一次会话中保留 ZIP 目录及文件句柄，首次只按请求读取主工程、当前关卡及所需资源。换图时使用关卡 IID 查找目录，再读取目标条目。使用 HTTP 的 Web 端在服务器支持 Range 时按区间读取，否则先下载压缩包，再解压请求的条目。单关卡内部仍按完整 JSON 解析。需要校验所有剧情和实体引用的完整战役入口仍会读取全战役数据。

## 验证

在编辑器仓库根目录执行以下命令。最后一条使用本机工程和游戏程序路径，仅在临时目录中执行保存和试玩。

```powershell
node --test tests/playtest/*.test.cjs
haxe main.debug.hxml
haxe renderer.debug.hxml
node tests/playtest/archive-cli.cjs
node tests/playtest/archive-cli.cjs app/extraFiles/samples/WorldMap_Free_layout.ldtk --cache-only
node tests/playtest/archive-cli.cjs D:/workspace-unity/proj.tun --cache-only
node tests/playtest/archive-cli.cjs D:/workspace-unity/proj.tun D:/workspace-unity/proj.tun/Game/src-tauri/target/release/tun-game.exe
```

在游戏仓库的 Game 目录执行 `node tools/test-ldtk-package.mjs --desktop` 可验证随机读取和往返切图。测试包中存在一个损坏的未选关卡，选中其他关卡时应能正常运行。
