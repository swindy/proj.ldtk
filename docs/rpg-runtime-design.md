# LDtk 与 Three.js RPG 主循环设计

**目标**　策划在 LDtk 修改地图，按 F6 保存，独立游戏窗口进入当前关卡。玩家能走动、交谈、取得钥匙、开门、换图并读档。关闭游戏后，编辑器仍停留在原关卡和视角。暂缓绘图工具改造。

**首个可玩版本**　先在一个测试关卡实现保存、独立启动、出生、四向移动、阻挡与镜头跟随。此时可以验证核心工作流，后续再引入剧情工具、战斗和发布。

## 1. 已核对的工程边界

| 位置 | 现状 | 设计职责 |
|---|---|---|
| `D:\workspace-ldtk\proj.ldtk`，基线 `e534fc93` | Haxe、Electron、Heaps | 编辑数据、保存、校验、启动与停止试玩 |
| `D:\workspace-unity\proj.tun\Arts\Maps` | `TunShiTianDi.ldtk` 引用 121 个外部关卡，文件均存在。当前只有 16 px 的 Terrain 图块层，实体定义为零 | 地图、实体及与地图相关的事件源数据 |
| `D:\workspace-unity\proj.tun\Game`，基线 `75af9d2` 加本地窗口版改动 | Haxe、Three.js、WebGL2、Vite、Tauri 2。Main 驱动镜头和渲染，LdtkWorld 直接读取工程、外部关卡和图集 | 独立运行游戏，维护模拟、渲染、界面和玩家进度 |

地图数据以 Runtime 仓库下的 Arts/Maps 为准。保留现有 HD-2D 解析透视、立面、水面和遮挡算法以及 Demo 回归入口。运行时不依赖 Godot，LDtk 内不嵌入游戏画面。

## 2. 从保存到游戏首帧

1. 编辑器记录项目 IID、当前 Level IID 和可选出生格。F5 从正常入口启动，F6 从当前关卡启动，Shift+F6 从指定格启动，Shift+F5 停止。先检查快捷键冲突。
2. [Editor.onSave](../src/electron.renderer/page/Editor.hx) 的现有完成回调在失败时也会执行。新增显式成功、失败、取消结果，兼容已有调用方。另存后重新取文件路径，项目已切换或关卡已删除时中止。备份不自动覆盖源文件。
3. 保存成功后校验工程在配置的地图根目录内，主文件、目标外部文件、图集和关卡标识可解析。F6 找不到目标时显示文件与关卡，禁止回退到默认地图。
4. [Electron 主进程](../src/electron.main/ElectronMain.hx) 的 PlaytestProcess 直接以参数数组启动本机配置的 `Game/src-tauri/target/release/tun-game.exe`。保存可执行文件、地图根和项目关联，不再配置浏览器、端口或地图服务器。若文件缺失，提示在 Game 执行 `npm run build:win`。
5. Tauri 宿主解析启动请求，把校验后的配置传给 desktop.html 共用的 Main.hx。LDtk 传主工程及按 IID 解析后的关卡名。Runtime 通过受限的 Tauri 读取接口加载工程、目标 .ldtkl、图集和事件文件。相对路径以主工程目录为基准，规范化后限制在允许的地图根内。沿用 LdtkWorld 的数据解析，替换其文件获取入口。仅改地图无需重新构建，不复制进 dist。
6. 游戏完成地图解析和首帧绘制后回报会话、实际关卡和出生坐标。编辑器区分启动中、就绪、失败、超时和已退出。进程创建成功仅代表启动中。窗口关闭以该子进程退出为准，超时保留诊断信息并允许重试。
7. 启动中忽略重复按键。再次试玩先保存和校验，成功后关闭原实例再启动。停止及退出编辑器只清理本次拥有的子进程，保留手动启动的其他游戏实例。现有 [CommandRunner](../src/electron.renderer/ui/modal/dialog/CommandRunner.hx) 会保持模态，试玩改用非阻塞管理器。

### 现有 Windows 桌面入口

在 Runtime 仓库的 Game 目录执行。试玩和端到端验收均使用独立 Tauri 窗口，不启动外部浏览器。开发模式由 Tauri 管理 Vite，LDtk 日常启动直接使用已构建的 EXE。

| 已有命令 | 用途 |
|---|---|
| `npm run dev:win` | 打开开发窗口，调试 Runtime 源码 |
| `npm run build:win` | 编译桌面 EXE，不生成安装包 |
| `npm run test:win` | 运行真实 EXE，现有脚本仅对测试进程启用 WebView2 CDP。证据位于 Game/build/evidence/desktop |
| `npm run bundle:win` | 构建 Windows NSIS 安装包，用于发布验收 |

**当前入口**　开发 EXE 无参数时保留原 Demo。F5、F6 均走独立进程，均使用试玩档。带 production 特性的安装包无参数进入标题，加载安装目录 maps/project.ldtk，拒绝测试参数。生产打包需使用第 7 节的完整命令。

### 两端 CLI 约定

编辑器 CLI 仅在 debug 编译中启用。开发环境以 app/node_modules/electron/dist/electron.exe app 代替表中的 LDtk.exe。编辑器请求需提供 version、session、project 和 level，playtest 还需提供 exe。npc-create 和 village-create 供隔离夹具创建实体。

| 调用方 | 入口 | 观察结果 |
|---|---|---|
| LDtk 或独立测试 | `tun-game.exe --ldtk-playtest "<请求文件绝对路径>"` | 打开真实窗口，写入首帧状态，继续运行到用户关闭 |
| Runtime 回归 | `tun-game.exe --ldtk-playtest "<请求文件绝对路径>" --test-case map-load` | 在测试构建中运行指定用例，输出结果后退出。后续按需加入 spawn、npc、transfer、save-load |
| LDtk 回归 | `LDtk.exe --test-case validate --request "<请求文件绝对路径>"` | 编辑器加载隔离副本，验证目标关卡、外部文件、图集与实体引用。无需启动游戏 |
| 两端联调 | `LDtk.exe --test-case playtest --request "<请求文件绝对路径>"` | 复用 F6 流程，等待子进程 ready，核对关卡及测试格，关闭本次实例并汇总结果 |

**请求 v1**　每次调用创建独立临时目录，传入其中的 request.json。普通玩法使用 mode=normal，当前地图用 level，指定格时附加 spawn。示例坐标仅演示结构，测试时从夹具选择可走格。

```json
{
  "version": 1,
  "session": "run-001",
  "project": "D:/workspace-unity/proj.tun/Arts/Maps/TunShiTianDi.ldtk",
  "mode": "level",
  "level": "place_127",
  "spawn": {"x": 12, "y": 8, "direction": "down"}
}
```

- 以 UTF-8 读写，坐标为左上原点的格索引，向右和向下递增。spawn 可省略，指定时 x 和 y 必须成对，朝向限 up、down、left、right。F5 省略 level 和 spawn。拒绝未知协议版本与未登记的测试名。
- 窗口程序不依赖终端捕获标准输出。各端在本次临时目录内先写临时文件再原子改名为 runtime.json 或 editor.json。按 session 匹配，忽略旧结果。下例为首帧回执，后续验收按需增加地形采样值、实体 IID、位置及断言结果。

```json
{"version":1,"session":"run-001","status":"ready","level":"place_127","spawn":{"x":12,"y":8,"direction":"down"}}
```

- ready 表示在运行，自动化最终结果为 passed 或 failed。失败结果包含 code、message 和相关文件或实体。测试退出码为 0 通过、2 参数错误、3 加载失败、4 断言失败、5 超时。启动等待 30 秒，编辑器 CLI 等待 60 秒，超时或未收到匹配的最终结果即判失败，保存诊断文件。普通试玩收到 ready 后继续运行。
- 测试仅允许预定义用例，自动修改限于隔离副本，存档使用独立命名空间。生产安装包不开放测试指令。既有 test:win 继续直接验证发布窗口，新增 CLI 用例独立执行。

## 3. 游戏运行与地图

- **状态切换**　Boot → Loading → Title → NewGame 或 LoadGame → Map。直接试玩从 Loading 进入 Map。Map 可暂停进入 Dialogue、Menu、Battle，返回时恢复输入。Transfer 先验证目标与落点，再替换地图。失败保留原关和玩家。
- **每帧更新**　采集输入 → 固定时间步更新玩家、实体和事件 → 相机跟随 → HD-2D 渲染 → UI。每秒 60 次模拟，限制后台恢复后的补帧，失焦清除按键。交互键一次按下只消费一次。
- **渲染边界**　复用 Game/src/LdtkWorld.hx 与 TilemapWorld.hx。游戏逻辑持有格坐标和朝向，平滑插值得到地图像素坐标，再交给现有 Shader。将 Main.hx 中按时间生成的演示角色和自由镜头限定在 Demo，避免每帧覆盖玩家与相机。
- **大地图**　已移除 LDtk 关卡单边 4096 px 的限制。以 256 px 分块索引图块，镜头移动时复用最多 768 × 768 px 的底图和浮雕纹理，并同步水面遮罩。关卡、角色和存档仍使用全图坐标。无需手工拆分关卡，实际容量取决于工程 JSON、图集和图块索引的内存占用。
- **换图**　保留主工程索引，按需读取目标 .ldtkl。Transfer 期间拒绝第二个换图请求。成功后释放旧纹理、监听和实体，保留共享资源。传送落点离开触发区后再允许触发，避免往返死循环。

| 数据 | 首版规则 |
|---|---|
| Terrain / Tiles | 兼容现有单层地图。按层名和类型识别，新增逻辑层不改变地形绘制顺序 |
| Collision / IntGrid | 0 继承地形，1 禁行，2 强制允许地形通行，3 水域，4 特殊。3、4 暂按禁行处理。边界始终阻挡，动态实体独立判断。未标注地形暂可通行，禁止从视觉高度推断 |
| Entities / Entities | PlayerStart、SpawnPoint、NPC、Chest、Door。出生优先级为指定格、目标出生点、唯一默认出生点。旧图缺失时寻找首个可走格并警告 |
| Events / Entities | Transfer.destination 指向跨关 SpawnPoint，其他实体可按格触发事件页。校验目标类型、关卡及落点 |
| Regions / IntGrid | 后续按需用于遇敌与区域规则 |

## 4. 事件、数据与存档

实体引用沿用 LDtk IID。地图保存对象位置和 eventId。工程包内的 `game/events.json` 保存 version、events 和 bindings，也可以通过 levels 为地形关卡补充实体和通行规则。bindings 以实体 IID 关联事件 ID，实体的字符串 eventId 优先。战役 StoryEvent 的整数 eventId 由剧情系统处理。公共事件也从 events 按 ID 读取。事件文件与地图保存全部成功后才启动。

事件包含有序 pages，每页含 conditions、trigger、graphic、commands。由后向前选择首个全部条件成立的页，无匹配页时停用。全局开关跨对象共享，独立开关按项目、关卡、实体 IID 和键名隔离。

```json
{
  "version": 1,
  "id": "chest_key",
  "pages": [
    {"conditions": [], "trigger": "ActionButton", "commands": [
      {"type": "AddItem", "itemId": "key", "amount": 1},
      {"type": "SetSelfSwitch", "key": "A", "value": true},
      {"type": "ShowText", "text": "获得钥匙。"}
    ]},
    {"conditions": [{"type": "SelfSwitch", "key": "A", "value": true}],
     "trigger": "ActionButton", "commands": [{"type": "ShowText", "text": "箱子已经空了。"}]}
  ]
}
```

- 支持确认、玩家接触、事件接触、自动执行以及消息、选项、变量、开关、分支、等待、道具、传送。支持移动、短提示音、公共事件、商店、战斗与并行。解释器保存指令位置和等待原因，限制每帧执行量，禁止重复进入。异常、退出和换图必须释放输入锁。
- 存档记录协议版本、工程 IID、当前关卡和玩家、队伍、道具、开关与实体变化。初版只在稳定的地图状态保存。试玩和正式进度分开，试玩跨会话可恢复。缺失实体或版本不兼容应提示且保留原存档。
- 「事件库」保留工程级事件、绑定管理与村庄模板。关卡内的「事件」工具负责放置和编辑地图事件，两者共用事件协议和数据库。

### 4.1 地图事件模式

事件编辑器、事件库及选图、路线、指令和确认窗口沿用 LDtk 的深色表单、灰蓝标题栏和按钮图标。当前事件页与选中的指令均以黄色标明。小窗口下可在左栏滚动查看属性，底部保存操作始终可见。

#### V2 分表工程

- 在关卡内选择「事件」工具，单击空白格新建事件，单击已有事件或附加触发格编辑。多个事件共用位置时可选择目标。新建页默认使用「调查」。只有锚点的事件允许保留零页。
- 在「数据库」选择「地图事件」或「公共事件」，双击记录或点击预览区的编辑按钮。「事件库」也可以管理公共事件。「调用来源」列出地图页、其他公共事件、对白和开场入口。
- 地图事件按实体 IID 关联。可编辑页面条件、图像、移动、触发方式、执行指令及锚点。「玩家移动一步」可设置触发概率分母。传送支持直接选择目标关卡与实体，或指定当前实体的目标槽位。
- 公共事件按 ID 关联，可以是指令列表 `program` 或条件分页 `pages`。单击「转为分页事件」会将已有指令保留在第一页。按条件区分的商店可在不同页引用不同货架。
- 「条件分支」直接编辑 `yes` 与 `no`。选项结果写入变量，后续用条件分支判断。公共事件使用 `Common.id`，不传脚本参数。「显示对白」若指向含 `eventId` 的记录，实际内容由关联公共事件执行。
- 从地图打开时，「应用」或「确定」将实体和 `game/events/map-events.json` 一次写入工程包。从数据库或事件库打开时，事件窗口只更新外层草稿，在数据库点「应用」「确定」或在事件库点「保存」才写入分表。取消外层窗口可放弃尚未保存的草稿。公共事件保存在 `game/events/common-events.json`。

#### V1 单表工程

1. 进入关卡，点击 Editing 工具栏最下方的「事件」旗帜。鼠标高亮当前 16 × 16 像素格。单击空白格创建草稿，单击角色或菱形编辑该格的已有事件。可以继续平移、缩放，按 Esc 返回绘制。
2. 输入名称和备注。左侧设置出现条件、图像、行走或踏步动画、固定朝向、穿透、移动方式、速度、频率、优先级和触发条件。右侧点蓝色「指令」按钮或下方「添加指令」行，双击已有行修改。条件分支可分别插入成立和不成立的指令。
3. 事件页支持新建、复制、粘贴、清空、删除和左右排序。粘贴在当前页后插入副本，至少保留一页。Ctrl+Z 撤销，Ctrl+Y 重做。每页内所有条件同时成立才有效。开关、变量等于或至少、独立开关、持有物品和队伍角色均可作为条件。
4. 「应用」保存并留在窗口，「确定」或 Ctrl+S 保存后关闭。「取消」放弃上次应用以后的编辑。新建事件在首次保存时才写入地图。首次在未存盘的工程使用该工具时，先选择工程保存位置。
5. 最小验证可选择「在人物下方」和「确定键」，添加一条「显示文字」，保存后将鼠标指向这一格并按 Shift+F6，在独立窗口按 Enter。对话 NPC 通常选「与人物同层」，从相邻格面向 NPC 按 Enter。试走时还可选择「玩家接触」「事件接触」「自动执行」或「并行处理」。

**地图和图集**　工具使用关卡内的坐标，按 16 像素网格换算并处理图层偏移，不依赖当前地形笔刷。首次确认时自动补齐 Entities 类型的 Events 层和 MapEvent 定义。Events 层已有不兼容类型或网格时会提示。已有 Events 或 Entities 层上的 NPC、Chest、Door 可以原地编辑。首次显示角色时按工程中 `Actors` 图块集定义的路径读取图片。请在图块集面板中导入 1536 × 240 的 PNG 并设置 16 像素网格。地图预览取第一个配置图像的事件页，没有图像时显示金色菱形。游戏根据实际条件选择事件页，再决定图像、碰撞和移动。

**存储和隔离**　地图存放 MapEvent 的 IID 和位置。事件库以 IID 绑定事件，保留名称、备注和有序页。编辑器依据当前工程实例校验并预写事件文件，在地图保存成功后替换 game/events.json。重复应用复用同一 IID。检测到其他窗口已更新事件库时，需重新打开事件。编辑被多个实体或公共事件复用的绑定时，为当前实例复制事件。删除 MapEvent 会移除该实例及其绑定，解除 NPC 等已有实体的绑定会保留原实体。直接设置了 eventId 字段的实体须先在属性中解除该引用才能解绑。

**运行规则**　每页可设固定、随机、接近玩家或自定义循环方向序列。移动时预留目标格，按速度插值，按频率决定下一步等待时间。与人物同层且未穿透时阻挡玩家，其他优先级允许重叠。事件接触支持移动事件主动碰到玩家，持续接触时抑制重复触发。角色位置跟随存档恢复。

### 4.2 数据库与实体编辑

点击 LDtk 左侧「数据库」打开角色表，按 E 直达「实体」。在左栏切换分类，中栏可搜索名称或 ID，右栏编辑当前记录。四位数字仅为行号，引用使用右栏的 ID。

#### V2 分表工程

左栏按模块列出 `game/runtime.json` 登记的表，支持中文分类名或表路径筛选。蓝点表示当前通用播放器直接读取的表，输入「试玩读取」可只看这些分类。辅助表仍可保存，修改辅助表不会自动改写其他表中的实战配置。中栏能搜索记录内容。右栏可以展开数组和子项，指向字段标签可查看字段路径。

- 「角色与武将」的「出战技能」直接修改角色的技能列表。可从「角色技能配置」或习得流派追加缺少的技能，原有顺序保留。选择形象会切换关联的角色图像。修改共用图像会影响所有引用者。
- 「敌人与敌群」直接编辑 `battle/troops`。领队和至多 6 位同行成员都取自同表，允许重复。点击成员图像可跳到该成员。新建时填入基础兵力和攻击。通过战斗指令的 `troopId` 选择敌群。固定战斗、特殊区域敌群的参考编队保留各自的角色槽位。
- 「商店与旅店」直接编辑 `inventory/shops` 的商品、旅费、收购规则和兵粮套餐。免费住宿可设置每人收费 0。商店与敌群都能展开调用来源并跳到相应事件。物品价格和允许出售开关在「物品」里设置。
- 「开局状态」从已启用的地图事件中选择起点和返回点，设置出场顺序、成员装备、初始物品、经验、战斗种子、开关、变量与开场公共事件。成员兵力按 `soldiers`、角色兵力、默认兵力顺序读取。武器和防具按成员折算为攻防。试玩的队长取出场顺序中的第一位。
- 在「对白」选择公共事件后，游戏运行该事件。解除关联后显示文本。
- 「界面用语」和「菜单文本与布局」分别读取用语及菜单条目。「攻击动作」「战败动作」直接编辑动画配置中的动作，完整配置保留原有的单位、素材和备用动作。
- 自定义职业、状态、用语和动画是可选表。空表提供相关分类入口，保留原有空表。
- 「物品」可直接编辑关联的装备属性。武器、防具和饰品表也可编辑物品名称、价格和说明。在装备表新建、复制或确认删除时，同时处理对应物品。
- 可增删的表用列表上方的「＋」新建记录。右键单击记录或点行尾菜单，可复制、剪切、粘贴、生成副本或删除。复制和剪切只在同一张表内生效，粘贴到所选记录之后。清空搜索后可拖动排序。固定编号只读，地图事件的实例由地图工具创建。删除前检查表内和跨表引用。
- 切换分类会保留草稿。「应用」或 Ctrl+S 一次写入所有有改动的分表。「确定」保存并关闭，「取消」放弃尚未应用的数据库修改。实体、图块集的即时修改独立于数据库草稿。保存冲突或写入失败时保留草稿。

面板由 `DatabaseEditor.hx` 驱动，`split-form.cjs` 生成字段控件，`split-database.cjs` 管理工作副本，通过 `project-storage.cjs` 的 `saveTables` 一次打包。保存和试玩前检查必填属性、数值范围、嵌套指令和跨表引用。可用 `tests/playtest/split-runtime.test.cjs` 调用当前 Game 的 Haxe 加载器，用 `tests/playtest/database-v2.cjs` 在临时副本中验证 Campaign117 的三栏编辑和保存。

#### V1 单表工程

新建和复制会分配新 ID，修改已有 ID 时需同步更新引用。

| 分类 | 编辑和保存 | 当前试玩读取 |
| --- | --- | --- |
| 角色 | 名称、昵称、职业、等级、简介、图像、初始装备、能力、技能、特性、备注 | 名称、基础能力及成长、技能 |
| 技能、物品、商店 | 消耗、威力、范围、价格、回复量、货架、住宿、回收 | 技能消耗与伤害、全体标记、物品价格与回复、商店配置 |
| 敌人、敌群 | 共享 troops 表。敌人页编辑等级、能力和技能，敌群页编辑额外成员、掉落、奖励、章节、攻城 | 同一条记录的战斗配置，最多 6 位额外成员 |
| 系统 1 | 初始队伍、金币、战斗随机种子、标题、货币单位 | 最多 7 人的初始队伍、初始金币、随机种子 |
| 职业、武器、防具、状态、动画、系统 2、类型、用语 | 可编辑并保存，供配置关联、画面和文本使用 | 暂未接入 |
| 实体、图块集、公共事件 | 实体表单内嵌，图块集转到原生面板，公共事件选中后可打开事件库编辑事件页 | 继续使用 LDtk 工程和 game/events.json |

**工程文件**　V1 工程同时包含 `game/database.json` 和 `game/events.json`。新建工程时写入默认数据库和空事件库。打开或发布缺少任一文件的旧包会提示升级，不会从同目录或内置模板补数据。

**旧工程升级**　在编辑器仓库根目录执行 `node tools/upgrade-ldtk.cjs 旧工程.ldtk 新工程.ldtk`。脚本只向新文件写入结果，保留原件及已有数据。支持的格式和资源收集规则见[升级旧工程](ZIP_PROJECT.md#升级旧工程)。

**保存范围**　切换分类保留工作副本。「应用」保存并继续编辑，「确定」保存并关闭，「取消」丢弃上次应用之后的数据库草稿。实体定义、字段和预设仍按 LDtk 原有方式即时修改工程，取消数据库草稿不会撤销实体修改。「确定」和「应用」也会保存有改动的 LDtk 工程。公共事件在事件库中单独保存，打开前先应用数据库修改。

**校验**　写入前检查必填项、重复 ID、数值范围、队伍、商品、掉落、技能、装备和事件分支中的引用。检查文件是否被外部修改后，通过同目录的临时文件替换目标文件。失败时保留草稿和原数据库文件。LDtk 工程和数据库各自保存，数据库写入失败时不回滚已经保存的工程。

**图像**　角色和敌人可选择 0–239 号脸图、行走图和战斗图。脸图读取工程的 `Portraits` 图块集，要求 768 × 720，网格为 48 像素。行走图按第 4.1 节查找，战斗图使用行走图侧向帧。缺少资源时可直接输入编号。数据库只保存编号，图片由工程图块集管理。

**实现**　renderer.hxml 编译 src/rpg-editor/rpg 下的 Haxe 代码。DatabaseEditor、DatabaseForm、DatabaseImages 和 DatabaseModel 分别负责面板、表单、选图和存储。EditEntityDefs 承载原生实体定义。EventLibrary 与 MapEvents 共享 MapEventDialog、MapCommandList 和 Events，地图工具和事件库使用同一套事件页、指令及校验。Node 测试临时编译这些 Haxe 源码，测试脚本不参与编辑器运行。

## 5. 用现有行走图集测试实体创建

先在工程图块集列表中检查 `Actors` 和 `Portraits`。导入方式和旧工程迁移步骤见[单文件工程说明](ZIP_PROJECT.md#英雄敌人和事件的图集)。保存 ZIP 后只需分发工程文件。

**帧布局**　依据同项目 `game/rendering/rom_sprite_animator.gd`。角色编号 0–239，每行 16 个角色，每个角色横排 6 帧，每帧 16 × 16。向下用 0、1，向上用 2、3，向右用 4、5，向左复用向右并水平翻转。以左上角为原点，像素坐标如下。

```text
x = (characterId % 16) * 96 + frame * 16
y = floor(characterId / 16) * 16
```

**最小夹具**　在隔离的 ZIP 测试工程内注册 16 px 的 Actors 图集和 Entities 层，定义 16 × 16 的 NPC，左上锚点，字段为 characterId 和 direction。先用编号 17、向下静止帧，LDtk 预览选择源矩形 (96,16,16,16)。放置到空地格 (4,3)，零偏移下地图像素位置应为 (64,48)。成功保存并重开后记录实例 IID。编辑器只需静态预览，试玩时再验证四向两帧、透明背景和镜像时脚底位置。

**边界检查**　编号 15 的末帧从 (1520,0) 开始，编号 16 首帧从 (0,16) 开始，编号 239 末帧从 (1520,224) 开始。越界编号要报告实体位置。换图往返后相同 IID 只生成一次。测试副本和素材不随文档提交。

## 6. 贯穿验收

用测试工程副本布置村庄与民居。玩家出生后与 NPC 对话，先试门被拒绝，开箱取得钥匙，重复开箱不发奖。开门进入民居再返回，保存退出后读档，门和宝箱状态保留。关闭试玩后编辑器关卡与视角不变，正式存档不受影响。仅改地图再试玩，画面必须反映刚才的修改。

## 7. 本机复现与交付

验证基线为 E 1b9901b3 与 R 2769880。最终验收脚本和本节随 E 的 P9.4 提交。保留 R 工作区已有的 Tauri、Vite 和构建脚本修改，单独检出已提交文件不能复现全部窗口环境。原 Arts/Maps 未写入剧情，夹具在 Game/build/village 下，生成时会使用第 5 节的本地图集。换一套实体 IID 前请使用新的夹具目录或先备份旧事件。

### 生成并验证

在 E 根执行 `haxe main.debug.hxml` 和 `haxe renderer.debug.hxml`，在 R 的 Game 目录依次运行以下命令。重新生成地图后请确认包内事件绑定使用当前关卡的 IID。

```powershell
npm.cmd test
npm.cmd run build:win
node tools/playtest-fixture.mjs --village
node tools/create-npc.mjs --village
```

回到 E 根运行以下命令。village.cjs 在隔离副本上点击「事件库 → 村庄模板 → 保存」，执行两次 F6。设置环境变量 TUN_MERCHANT=1 时改为商店和战斗示例。window.cjs 另验地图修改、F5 和指定格试玩。

```powershell
node --test tests/playtest/*.test.cjs
app/node_modules/electron/dist/electron.exe tests/playtest/village.cjs D:/workspace-unity/proj.tun
app/node_modules/electron/dist/electron.exe tests/playtest/window.cjs D:/workspace-unity/proj.tun
```

database.cjs 另用临时工程验证数据库操作，然后调用 R 的 Game/src/game/Database.hx 加载保存结果并初始化队伍。设置 MAP_DB_CAPTURE 为本地 PNG 绝对路径可以保存角色、实体和窄窗口截图。设置 MAP_DB_PLAYTEST=1 会在编辑后按 F6 启动开发版 tun-game.exe，检查独立窗口里的队伍和初始金币。

单独回归地图事件时，先确保 LDtk 主进程和渲染进程均按 debug 编译，二者需使用相同的设置目录。在 R 的 Game 目录运行 `haxe -cp src -cp test-src --run MapEventTest` 并构建开发窗口。回到 E 根目录执行以下命令。设置 MAP_EVENT_EXTERNAL=1 可测试外部关卡，两种模式都使用临时地图、配置和 WebView2 用户目录。

```powershell
app/node_modules/electron/dist/electron.exe tests/playtest/map-event.cjs D:/workspace-unity/proj.tun
app/node_modules/electron/dist/electron.exe tests/playtest/database.cjs D:/workspace-unity/proj.tun
```

### 手动试玩与打包

1. 在 LDtk 打开 Game/build/village/fixture.ldtk。在 Project 里关联 Game/src-tauri/target/release/tun-game.exe，地图根选择 Game/build/village。首次使用时在「事件库」中选择「村庄模板」并保存。当前本机样例已有绑定。选择 place_127 后按 F6。
2. 用方向键或 WASD 行走，Enter 或空格确认。面前 NPC 在 (4,3)，宝箱在 (5,3)，门在 (6,3)，传送格在 (7,3)。开门后走入传送格，室内向左返回。K 保存，L 读档，F9 切换调试面板，Shift+F5 停止。存档按项目 IID、WebView2 配置和试玩或正式命名空间区分，当前各一个槽。
3. 商店和战斗结果写入指令指定的变量，1 为购买成功或胜利，0 为取消或撤退，-1 为余额不足或战败。使用 If 和 Variable 条件接后续对白。普通试玩读取包内 `game/database.json`，可在编辑器数据库面板修改。
4. 打包前在 R 的 Game 目录运行下列命令。最后一行将共享输出路径恢复成可供 LDtk 启动的开发 EXE。安装包在 src-tauri/target/release/bundle/nsis 下，仅供本地验证，素材未提交。

```powershell
node tools/stage-game.mjs build/village/fixture.ldtk
npm.cmd run bundle:win -- --features production --config build/standalone.json
npm.cmd run build:win
```

### 当前限制

- 绘制沿用 4 个角色槽位，最多显示玩家和最近的 3 个实体。宝箱与门在夹具中使用角色帧占位。事件切页会更新角色外观和碰撞。
- 战斗是单角色对单敌的轮流攻击，商店每次购买一件。并行事件不可打开阻塞界面或传送。自动页在本次入图每实体每页触发一次。
- 地图和事件分别保存。事件文件使用临时文件替换，校验或写入失败时阻止试玩。读档核对当前恢复地图的实体，其他地图的全量引用迁移尚未实现。
