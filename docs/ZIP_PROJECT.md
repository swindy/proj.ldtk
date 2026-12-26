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

编辑器把工程展开到独立的临时工作目录，继续使用现有的全关卡编辑、文件监听和撤销流程。保存时在目标文件旁创建临时包，写入并同步后再替换。独立保存数据库和事件时也会更新包。第一次实现仍会重建整个包。

桌面游戏端在一次会话中保留 ZIP 目录及文件句柄，首次只按请求读取主工程、当前关卡及所需资源。换图时使用关卡 IID 查找目录，再读取目标条目。使用 HTTP 的 Web 端在服务器支持 Range 时按区间读取，否则先下载压缩包，再解压请求的条目。单关卡内部仍按完整 JSON 解析。需要校验所有剧情和实体引用的完整战役入口仍会读取全战役数据。

## 验证

在编辑器仓库根目录执行以下命令。最后一条使用本机工程和游戏程序路径，仅在临时目录中执行保存和试玩。

```powershell
node --test tests/playtest/*.test.cjs
haxe main.debug.hxml
haxe renderer.debug.hxml
node tests/playtest/archive-cli.cjs
node tests/playtest/archive-cli.cjs D:/workspace-unity/proj.tun D:/workspace-unity/proj.tun/Game/src-tauri/target/release/tun-game.exe
```

在游戏仓库的 Game 目录执行 `node tools/test-ldtk-package.mjs --desktop` 可验证随机读取和往返切图。测试包中存在一个损坏的未选关卡，选中其他关卡时应能正常运行。
