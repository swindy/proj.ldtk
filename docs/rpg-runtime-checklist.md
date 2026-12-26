# LDtk × Three.js 主循环实施清单

[设计文档](rpg-runtime-design.md) · **47/47 已验证**，共 44 项功能和 3 项 CLI 任务。使用 Markdown 的 `[ ]` 代表待办，`[x]` 代表已验证。按清单顺序逐条实施，每项独立提交。地图绘制工具不在本轮范围内。

## 执行与自动提交约定

- E 指本仓库，R 指 `D:\workspace-unity\proj.tun`，运行时代码在 R/Game，地图在 R/Arts/Maps。执行前检查两仓的 AGENTS.md、分支和工作区，保留已有修改。
- 每次仅处理一个编号。完成该行验收及下方相应回归，记录实际命令、结果和必要的人工观察。失败时保持未勾选，修复后重测。不将文档设计、已有代码或仅能编译视作试玩通过。
- 验收通过后由执行任务的代理立即将本项改成 `[x]`，写入验证记录，按文件或按块暂存本项，检查 `git diff --cached --check` 和暂存差异，执行 `git commit`，提交主题包含编号，例如 `feat(P1.1): configure local Three.js playtest`。无需等到阶段结束。提交后检查 HEAD 与工作区，不自动推送。
- E 项将代码、测试和清单一起提交。R 项先在 R 提交对应代码和测试，再在 E 勾选并记录 R 短哈希。跨仓步骤无法原子提交，第二仓失败时保留第一仓提交并记录待补项。不要提交无关更改、本机设置、试玩档案、生成物或临时素材。
- 此约定由实施者在每步通过后执行，不安装 Git hook，也不在每次 LDtk 保存地图时提交。若只完成部分步骤，下一次从首个未勾选编号继续。

## 已完成的基线工作

- [x] D1 核对 LDtk 和 Three.js 入口、保存流程、协议及地图文件，写入设计文档。E `c273d09c`。121/121 外部文件存在，事件 JSON 示例可解析。
- [x] D2 核对行走图集和 NPC 用例。E `3c66745c`。两版各 1,440 个帧矩形坐标唯一且均在图内。尚未运行实体创建测试。
- [x] D3 核对 Runtime 工作区的 Tauri 宿主、桌面脚本和 EXE 路径，切换为窗口验收流程。E `ef68008d`。仅核对接口，未执行窗口回归。
- [x] D4 定义两端 CLI 请求、回执、退出码和测试边界。仅完成协议设计，下面的 CLI 项仍需实现。

## P1 独立试玩入口

- [x] P1.1 E 在本机设置保存 tun-game.exe 路径、地图根及项目关联。重开后能恢复，切换工程互不污染，无效路径给出具体提示。
- [x] P1.2 E 让 Editor.onSave 的试玩调用方区分成功、取消、失败和另存。分别模拟四种结果，仅成功后使用最新路径继续，已有保存功能保持正常。
- [x] P1.3 R 接入 Tauri 桌面启动请求和受限文件读取。验证无参数启动不变，指定主文件可解析外部关卡和 PNG，缺失文件、越界路径和未知关卡均报错。
- [x] CLI.1 R 按设计第 2 节实现 --ldtk-playtest 请求读取和 map-load 用例，写入 runtime.json。验证真实窗口加载指定关卡，错误版本、文件缺失和未知用例返回约定错误码。
- [x] P1.4 E 主进程增加 PlaytestProcess。验证带空格与中文的路径、EXE 缺失、进程异常及重复操作。只管理自己创建的实例。
- [x] P1.5 E 添加试玩按钮、F6 与停止。保存后按 IID 解析 identifier，向独立 tun-game.exe 传递启动请求。连续按键不重复打开，关闭后可重启，LDtk 保持可操作。
- [x] CLI.2 E 实现 --test-case validate 和 playtest，复用项目加载、保存及启动入口。验证隔离副本、中文路径、校验失败不启动、取消和超时均可追踪，editor.json 与进程结果一致。
- [x] P1.6 E 用地图副本修改一格后 F6。确认窗口展示本次改动和正确关卡，地图改动无需重新构建，取消保存不启动。此阶段只验收地图预览。

## P2 运行时生命周期

- [x] P2.1 R 在 Main 解析 PlaytestConfig，新增 normal、level 两种模式，校验坐标、朝向、目标地图。缺少试玩参数时默认桌面窗口行为保持不变，在 EXE 中回归外部关卡。
- [x] P2.2 R 提取 GameApplication、SceneManager 和固定步长 GameLoop。验证从 Boot 经过 Loading 进入标题或当前地图，暂停和失焦后不会补走或重复执行输入。
- [x] P2.3 R 在首帧、加载错误和退出时上报会话状态，用会话回执和子进程退出事件更新状态。错误关卡不得报告 ready，旧会话不能覆盖新会话。
- [x] P2.4 E 连接 F5、F6、Shift+F6、Shift+F5 与状态显示。检查快捷键冲突、窗口手动关闭、加载超时、异常退出、重复试玩，验证不会影响其他独立游戏实例。

- [x] CLI.3 R 扩展 map-load 回归，校验真实首帧的关卡和测试格值。与 E 联调并覆盖旧会话结果、缺少回执、关闭窗口及退出码。测试结束无遗留进程。

## P3 玩家与镜头

- [x] P3.1 R 创建隔离测试工程和角色图集映射，按设计第 5 节检查编号 15、16、17、239 及越界输入。测试资源使用相对路径。
- [x] P3.2 R 增加 PlayerStart 和出生点选择。验证指定格、唯一默认出生点、旧地图无出生点、不可走格和越界坐标，失败时给出地图及原因。
- [x] P3.3 R 增加四向输入、16 px 格移动、插值和朝向动画。相同输入在不同帧率下落到同一格，松键和失焦后停止。
- [x] P3.4 R 改造相机与现有角色绘制入口。玩家移动时镜头跟随，小地图和边界不抖动，试玩无演示角色残影，原 Demo 渲染回归通过。

## P4 碰撞与换图

- [x] P4.1 R 按层名与类型解析 Terrain、Collision、Entities、Events，保留关卡 IID、实例 IID 和偏移。批量检查所有现有关卡，添加逻辑层后原地形不变。
- [x] P4.2 R 实现 Collision 的 0、1、2 和地图边界规则。验证墙体、通道、强制通行、动态阻挡及无碰撞层旧图。至此验收第一版可走地图。
- [x] P4.3 R 在两张测试地图配置 Transfer 与 SpawnPoint，用跨图引用连通。验证落点、朝向和无效目标的错误定位。
- [x] P4.4 R 实现进程内换图和资源释放。往返 20 次检查纹理、监听器和实体计数趋稳，无立即反向传送。目标加载失败仍能在原地图行走。

## P5 实体与交互

- [x] P5.1 R 在测试工程使用 LDtk 创建 NPC，按设计第 5 节放置编号 17，保存重开并核对预览、IID 和导出坐标。记录相对图集路径。
- [x] P5.2 R 实现 EntityManager 与实体工厂。F6 验证同一 NPC 位置、朝向、横向镜像和遮挡，往返后实例不重复，删除后重新试玩不再显示。
- [x] P5.3 R 统一前方交互与输入锁。测试 NPC 对话期间玩家不能移动，结束恢复，按住确认键不会重复触发。
- [x] P5.4 R 实现 Chest、Door、道具和地图间状态。验证无钥匙拒绝、领取一次、开门通行、返回原图不重复发奖。

## P6 游戏状态与事件解释器

- [x] P6.1 R 固定版本化事件协议与有效、无效样例。实现全局开关、变量、按实体隔离的独立开关及最高有效页选择，覆盖无匹配页。
- [x] P6.2 R 实现确认、接触、自动触发、指令游标、等待、条件分支和执行预算。验证超限事件停止且输入解锁。
- [x] P6.3 R 接入消息、选项、道具、开关和传送，用设计文档的事件样例替代硬编码宝箱流程，两个箱子独立记忆。
- [x] P6.4 R 增加移动、音频、公共事件与并行调度。验证递归限制、换图取消和异常恢复，报错含地图、实体、页和指令位置。

## P7 可视化事件编辑

- [x] P7.1 E 实现事件文件及共享协议校验。用 R 的协议样例做读写往返，错误版本、失效引用和保存失败均阻止试玩。
- [x] P7.2 E 实现事件页、条件、触发、指令列表及参数表单。验证复制、排序、撤销、保存重开和独立事件 ID。
- [x] P7.3 E 仅用编辑器配置 NPC、钥匙、宝箱和门的完整流程，F6 运行验证，无需手改 JSON 或游戏代码。

- [x] P7.4 R 地图事件按条件选页，应用外观、动画、优先级、穿透、自主移动和五种触发。协议、运行代码和 MapEventTest 已核对包含在现有提交 184311b 中。
- [x] P7.5 E 关卡工具栏增加「事件」。单击格子新建或编辑，在首次确认时自动创建所需的层、定义与实例。验证取消、重复应用、重新打开、删除和 Esc。
- [x] P7.6 E 事件页编辑器支持角色图集、路线、条件、14 类指令和嵌套分支。用内嵌关卡和外部关卡副本完成事件编辑与独立窗口试玩验收。
- [x] P7.7 E 事件编辑器和事件库统一使用 LDtk 深色样式。验证 14 个桌面界面场景，覆盖主窗口、选图、路线、指令表单、删除确认和小窗口滚动。map-event.cjs 增加深色样式、水平溢出、事件页和指令选中颜色检查。

- [x] P7.8 E 事件编辑器、指令表单、事件库、协议校验与地图绑定迁移至 src/rpg-editor/rpg 的 Haxe 实现，移除原事件 CJS。用编译自相同 Haxe 源码的 Node 测试及 Electron 和独立窗口验证。

## P8 RPG 数据与系统

- [x] P8.1 R 建立道具、角色、敌群和商店的最小数据表，重复 ID 与缺失引用能定位到文件和字段。
- [x] P8.2 E 增加可搜索的数据表选择器，显示名称、保存 ID，删除被引用的数据后校验能发现。
- [x] P8.3 R 实现最小商店和战斗入口，支持结果分支，测试购买、取消、胜利与失败后事件恢复和输入状态。
- [x] P8.4 E 开放已支持的商店、战斗指令，验证从地图触发、执行与返回对话。
- [x] P8.5 E 在 Haxe 中实现数据库工作副本、版本与引用校验、外部修改检测和临时文件替换保存。运行 database.test.cjs 验证保存、撤销草稿、跨表与事件引用。
- [x] P8.6 E 集成 LDtk 风格三栏数据库、角色选图和关联表单。内嵌原生实体编辑器，接入图块集和公共事件，保留 E 快捷键。

## P9 存档、调试和交付

- [x] P9.1 R 实现版本化存档和试玩隔离，覆盖关卡、玩家、物品、开关、实体状态。关闭 EXE 后重新启动并恢复，旧版或损坏存档不覆盖原数据。
- [x] P9.2 R 增加开发调试面板，查看地图、坐标、事件、开关与变量。生产构建拒绝测试参数。
- [x] P9.3 R 打包独立运行所需地图与资源，执行 npm run bundle:win，关闭编辑器后在独立安装环境中验证生产入口、标题、新游戏、读档及外部关卡资源。
- [x] P9.4 E 按设计第 6 节执行贯穿验收，记录两仓版本、复现步骤、结果与遗留问题，确认编辑器视角和正式进度不变。

## 回归与记录

| 范围 | 验证方式 |
|---|---|
| E 源码 | 仓库根执行 `haxe main.debug.hxml` 和 `haxe renderer.debug.hxml`，再按该项操作验证。阶段交付在 app 执行 `npm run compile` |
| R 源码 | Game 内执行 `npm test` 和 `npm run build:win`。按变更范围补充输入、事件或渲染断言 |
| R 地图与渲染 | 构建后运行 `npm run test:win`，查看 Game/build/evidence/desktop。新增地图和交互断言均在独立 EXE 上执行。现有桌面渲染测试不代表外部地图或剧情已经通过 |
| 文档 | 检查链接、样例 JSON、步骤编号与勾选状态，运行 Git 差异检查 |

### 后续验证记录

每次勾选时追加一行，填写编号、验证命令或操作、实际结果、关联 R 提交（如有）。E 提交由本文件的 Git 历史追踪。

- P1.1 双端 debug Haxe 编译通过。node --test tests/playtest/*.test.cjs 验证临时中文目录、同 IID 不同工程、重新读盘与错误路径保护。

- P1.2 双端 debug 编译及 Node 回归通过，Haxe SaveTest 模拟成功、取消、失败、另存四条路径通过。

- P1.3 R 98e8e2d。npm test、build:win、test:win 通过。verify-desktop-project.mjs 在真实窗口加载 place_127 外部副本，验证未知关卡、缺失文件及越界路径均报错。

- CLI.1 R 743efd7。npm test、build:win、verify-playtest.mjs 通过，place_127 首帧 4 次绘制，错误版本、缺失工程、未知用例退出码 2/3/2。

- P1.4 双端 debug、SaveTest 和 Node 回归通过。模拟子进程验证中文空格路径、重复启动、只关闭自有实例、异常退出及程序缺失。

- P1.5 debug 编译、保存和进程测试通过。Electron 运行 tests/playtest/window.cjs，使用隔离 place_127 副本连续按 F6，真实 Tauri 窗口报告 ready，停止后按钮重启及再次停止通过。

- CLI.2 双端 debug 编译通过。node tests/playtest/cli.cjs D:/workspace-unity/proj.tun 实测未知关卡退出 3、校验和双窗口试玩退出 0，原工程未改。Node 测试覆盖取消与超时。

- P1.6 隔离副本替换首格后 F6，WebView2 实测 16×16 像素等于目标且不同于旧格，4 次绘制。保存取消模拟、Node 测试、debug 与 npm run compile 均通过。

- P2.1 R 028159a。npm test、build:win 通过。verify-playtest 覆盖两种模式、有效及越界出生点、非法朝向和未知关卡，test:win 回归通过。正常入口优先 place_127，显式指定的超限关卡仍报错。

- P2.2 R de79b58。npm test、build:win 通过。LoopTest 验证启动、标题、地图、失焦恢复和 30/60/144 Hz 的一致性，桌面 map-load 通过。

- P2.3 R 7cf5c9a。npm test、build:win 通过。真实窗口校验旧会话替换、首帧 IID、场景、绘制及三种加载失败。进程关闭沿用子进程通知，正常销毁另写 closed.json。

- P2.4 双端编译与 Node 进程用例通过，window.cjs 四轮真实启动覆盖 F6、F5、Shift+F6、Shift+F5 和按钮启停。未关联 Runtime 的工程保留图层快捷键。

- CLI.3 R ef4fe37。npm test、build:win 通过。两端 CLI 验证 place_127 首格 58 及实际绘制、旧回执超时和自有进程清理。

- P3.1 R 0c91f35。npm test、build:win 通过。build/fixture 隔离双图工程，Actors 引用 atlas/actors.png。AtlasTest 验证 15、16、17、239、负数与超限。

- P3.2 R 2d3972d。npm test、build:win 通过。SpawnTest 覆盖指定格、默认点、重复点、旧图、阻挡及越界。桌面测试通过。

- P3.3 R 423440d。npm test、build:win 通过。MoveTest 和 LoopTest 验证三种帧率、松键、方向、插值、步帧及暂停恢复。

- P3.4 R ab297a6。npm test、build:win 通过。CameraTest 边界、真实窗口单角色移动与镜头跟随、原 Demo 桌面回归通过。

- P4.1 R 0bb4b67。npm test、build:win 通过。MapTest 批量核对每份外部关卡的 IID、地形及加入偏移实体层的结果，窗口冒烟测试通过。

- P4.2 R 1a19b33。npm test、build:win 通过。CollisionTest、MoveTest 与桌面测试覆盖 Blocked 标签、0/1/2、动态阻挡、边界和旧图。

- P4.3 R 76e111c。npm test、build:win 通过。TransferTest 双向目标、坐标、朝向和无效引用定位通过。

- P4.4 R 8d98c7c。npm test、build:win 通过。verify-transfers 在独立窗口完成 20 次往返、纹理和实体计数及监听稳定性检查，坏目标保留原图。

- P5.1 R 16ccb7d。npm test、build:win 通过。LDtk debug CLI 创建编号 17，保存重开断言 IID、格 (4,3)、像素 (64,48) 和 atlas/actors.png 的预览坐标 (96,16)。

- P5.2 R 6c983aa。npm test、build:win 通过。verify-actors 在独立关卡实例断言 IID、脚点顺序、逐像素左右翻转、往返和删除。沿用 4 个着色器槽，玩家外显示最近 3 个实体。

- P5.3 R d623a10。npm test、build:win 通过。verify-dialogue 窗口按键测试覆盖前方 NPC、长按确认、对话锁定和恢复移动。

- P5.4 R 6fd442b。npm test、build:win 通过。ChestTest 验证无钥匙阻挡、两次领取只有一把、重建地图门可通过，窗口回归对话锁。

- P6.1 R 22cf672。npm test、build:win 通过。EventProtocolTest 通过设计样例、非法字段、开关变量、独立作用域、逆序选页及无有效页。

- P6.2 R bffdc55。npm test、build:win 通过。RunnerTest 通过三类触发、重入保护、等待、分支、每帧 32 条及 512 条总预算异常解锁。

- P6.3 R 7000eef。npm test、build:win 通过。ChestTest 用设计样例验证两个箱子独立发奖、选项和传送请求。verify-events 窗口读取 game/events.json，重复开箱仅一次发奖。

- P6.4 R e4ab636。npm test、build:win 通过。CommonTest 验证递归上限、异常定位与恢复、移动及音效分发和取消。窗口回归开箱和 20 次往返。并行任务拒绝阻塞 UI 与传送。

- P7.1 双 debug 编译、SaveTest 及 5 项 Node 测试通过。与 R 协议逐字段比对，覆盖保存重开、错误版本、引用和写入失败拦截。

- P7.2 新增工具栏事件按钮。双 debug 编译、SaveTest、6 项 Node 测试通过，模型验证页排序、撤销、复制独立 ID 和重开。

- P7.3 R 019c1bb。npm test、build:win 通过。LDtk village-create 建立三实体。village.cjs 点击事件窗口村庄模板，保存并按 F6，实测对话、拒绝入门、开箱、空箱和开门通行。

- P8.1 R 83990e6。npm test、build:win 通过。DatabaseTest 校验四表和重复 ID、缺失库存引用的文件字段定位，窗口开箱回归通过。

- P8.2 双 debug 编译、SaveTest 及 7 项 Node 测试通过。选择器按名称或 ID 搜索，验证保存 ID 与删除道具后拦截。

- P8.3 R 1f3de6b。npm test、build:win 通过。verify-encounters 在 EXE 验证购买、取消、两回合胜负结果分支、HUD 样式和恢复移动。

- P8.4 双 debug 编译、7 项 Node 测试与 TUN_MERCHANT=1 的 village.cjs 通过。编辑器生成示例，F6 实测商店 → 购买成功 → 战斗胜利 → 返回地图。

- P7.8 双 debug 编译及 SaveTest 通过。删除旧事件 CJS 后运行 map-event.cjs 和 village.cjs，独立游戏窗口通过事件放置与对话、宝箱、钥匙开门、换图、存读档。

- P8.5 Node 回归通过，含 6 项数据库测试。覆盖旧工程字段保留、增删复制、外部变更、嵌套事件引用、写入失败恢复。

- P8.6 npm run compile、双 debug 编译、4 条 SaveTest 和 19 项 Node 测试通过。database.cjs 在临时工程中通过取消与应用、18 个分类、选图及关联字段、公共事件编辑、实体创建保存、E 快捷键和 900 px 宽窗口回归。DatabaseRuntimeTest.hx 用 R 当前 Game/src 直接加载结果，确认 37 金币、42 生命、火计和商店库存。

- P8.6 独立窗口回归通过。设置 MAP_DB_PLAYTEST=1 运行 database.cjs，在数据库「系统 1」中将初始金币改为 37，应用后按 F6。tun-game.exe 进入 place_127，初始队伍为 hero，实测金币 37，停止试玩成功。

- P9.1 R 741760e。npm test、build:win 通过。verify-save 两次启动同一隔离 WebView2 配置，K 保存、L 读取，核对钥匙、已开箱、开关、正式档隔离和旧版/损坏档保护。

- P9.2 R 0c3de5e。npm test、build:win 通过。F9 面板开关和地图、事件、变量字段通过。production feature 构建拒绝三类测试参数，退出码 2。恢复开发用窗口构建。

- P9.3 R 2769880。npm test、build:win 通过。bundle:win -- --features production --config build/standalone.json 构建本地 Tun RPG 示例。临时目录安装，检查两份 .ldtkl，独立启动两次通过新游戏、读档、NPC 对话、禁用调试和测试参数。恢复开发构建并通过 test:win。

- P9.4 验收基线 E 1b9901b3、R 2769880。复现与遗留限制见设计第 7 节。npm run compile、双 debug 编译、SaveTest 和 7 项 Node 测试通过。village.cjs 两次 F6 验证村民提示、锁门、取钥匙、空箱、开门、进屋返回、K 保存退出、重新启动 L 读取，落在 (6,3)，门已打开、钥匙 1、箱子为空。隔离配置内正式档标记未变，关卡 IID 7b70d367-41af-562b-bfd1-6d06011b20b4、镜头 (6144,5760)、缩放 1.7660714285714285 前后一致。window.cjs 验证地图改动进入首帧和四次启动停止。

- [x] P1.1 回归修复。项目表单刷新曾移除试玩设置按钮的点击处理。window.cjs 不再预写本机配置，验证首次点击 ▶ 打开设置、地图未写入、实际填写 EXE 并保存成功，随后四次启动和停止通过。另从本机配置启动当前工程 F5 和三份工程的 place_127，均收到首帧回执。配置文件不入库。

- [x] 大地图试玩修复 R `2c1859a`。本机内嵌工程 8 张、外部工程 7 张原超限地图均收到 EXE 首帧回执，最长边 11280 px。在 Game 中执行 `node tools/verify-large-level.mjs`，另附加内嵌工程路径复测。两份 place_000（5376 × 6000）均验证首格、跨 4096 px 移动、换页像素一致、末格 (335,374) 角色可见，纹理保持 9 个。LdtkPageTest、npm test、build:win、test:win、20 次往返换图和宝箱回归通过。已更新本机开发 EXE，未重新打包旧安装程序。

- P7.4–P7.6 地图事件验收。LDtk 发布和调试构建、4 个保存场景与 10 项 Node 测试通过。MapEventTest 和运行时世界与着色器校验通过，已更新开发版 tun-game.exe。LDtk 测试脚本 tests/playtest/map-event.cjs 从只有 Terrain 的 place_127 副本开始，在 (16,15) 放置图集角色 17，核对地形未变、重复保存没有增加第二个实体，Shift+F6 在原格启动，按 Enter 显示“地图事件测试”。删除后事件和绑定均为空。外部关卡使用 MAP_EVENT_EXTERNAL=1。另以 village.cjs 验证已有 NPC、宝箱、门、换图、保存和重新进游戏读档。小窗口 800 × 600 下属性栏可滚动。操作说明见设计文档第 4.1 节。
