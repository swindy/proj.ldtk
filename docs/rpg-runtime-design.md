# LDtk 与 Three.js RPG 主循环设计

**目标**　策划在 LDtk 修改地图，按 F6 保存，独立游戏窗口进入当前关卡。玩家能走动、交谈、取得钥匙、开门、换图并读档。关闭游戏后，编辑器仍停留在原关卡和视角。暂缓绘图工具改造。

**首个可玩版本**　先在一个测试关卡实现保存、独立启动、出生、四向移动、阻挡与镜头跟随。此时可以验证核心工作流，后续再引入剧情工具、战斗和发布。

## 1. 已核对的工程边界

| 位置 | 现状 | 设计职责 |
|---|---|---|
| `D:\workspace-ldtk\proj.ldtk`，基线 `e534fc93` | Haxe、Electron、Heaps | 编辑数据、保存、校验、启动与停止试玩 |
| `D:\workspace-unity\proj.tun\Arts\Maps` | `TunShiTianDi.ldtk` 引用 121 个外部关卡，文件均存在。当前只有 16 px 的 Terrain 图块层，实体定义为零 | 地图、实体及与地图相关的事件源数据 |
| `D:\workspace-unity\proj.tun\Game`，仓库基线 `75af9d2` | Haxe、Three.js、WebGL2、Vite。Main 驱动镜头和渲染，LdtkWorld 直接读取工程、外部关卡和图集 | 独立运行游戏，维护模拟、渲染、界面和玩家进度 |

地图数据以 Runtime 仓库下的 Arts/Maps 为准。保留现有 HD-2D 解析透视、立面、水面和遮挡算法以及 Demo 回归入口。运行时不依赖 Godot，LDtk 内不嵌入游戏画面。

## 2. 从保存到游戏首帧

1. 编辑器记录项目 IID、当前 Level IID 和可选出生格。F5 从正常入口启动，F6 从当前关卡启动，Shift+F6 从指定格启动，Shift+F5 停止。先检查快捷键冲突。
2. [Editor.onSave](../src/electron.renderer/page/Editor.hx) 的现有完成回调在失败时也会执行。新增显式成功、失败、取消结果，兼容已有调用方。另存后重新取文件路径，项目已切换或关卡已删除时中止。备份不自动覆盖源文件。
3. 保存成功后校验工程在配置的地图根目录内，主文件、目标外部文件、图集和关卡标识可解析。F6 找不到目标时显示文件与关卡，禁止回退到默认地图。
4. [Electron 主进程](../src/electron.main/ElectronMain.hx) 管理本地服务和独立浏览器应用进程。运行目录、浏览器路径、端口和独立用户目录存于本机设置。仅允许预定义启动方式，以参数数组传递路径。项目文件不能指定任意可执行命令。
5. 复用 Game/tools/serve-with-maps.mjs，默认监听 127.0.0.1 的 4175 端口。Game/dist 对应站点根，Arts/Maps 对应 /maps/，地图直接读取磁盘。只改地图无需重编译。dist 缺失时提示在 Game 执行 npm run build。启动前检查服务身份与地图根，遇到未知占用提示更换端口。
6. 首版用 Chrome 或 Edge 应用模式创建外部窗口，使用专用配置目录与会话 ID。首帧完成后由游戏向本地服务报告 ready，包含会话、实际关卡和出生坐标。编辑器区分进程启动、地图加载成功和失败；超时允许重试。状态接口是待新增能力。
7. 同一项目同时只管理一个试玩实例。启动中重复按键忽略，运行中再次试玩先保存和校验，成功后重启实例。编辑器始终可操作。停止时只关闭本次管理的窗口，复用的外部服务保持运行。退出编辑器时清理自建服务和子进程。

现有 [CommandRunner](../src/electron.renderer/ui/modal/dialog/CommandRunner.hx) 会等待进程退出并保持模态，长时间试玩采用独立 PlaytestManager。浏览器可能转交窗口给已有进程，需用会话心跳配合退出通知判断存活，不能仅凭启动进程退出判定窗口关闭。

### 启动协议

现有地图预览入口可作为基线，在 Game 构建并运行 npm run serve:maps 后访问。

```text
http://127.0.0.1:4175/?world=ldtk&ldtk=/maps/TunShiTianDi.ldtk&level=place_127
```

拟新增的 F6 示例，参数通过 URLSearchParams 编码。

```text
http://127.0.0.1:4175/?world=ldtk&ldtk=/maps/TunShiTianDi.ldtk&level=place_127&playtest=1&mode=level&spawnX=12&spawnY=8&direction=down&session=demo01
```

| 参数 | 约定 |
|---|---|
| world、ldtk、level | 沿用现有接口。传主工程相对站点 URL 和关卡 identifier。编辑器用 IID 重新解析最新名称 |
| playtest、mode | 1 启用试玩，normal 进入标题，level 跳过标题。无试玩参数时保持原 Demo 行为，正式游戏另设生产入口 |
| spawnX、spawnY、direction | 可省略。坐标必须成对，左上为原点，向右、向下为正，单位为格。朝向取 up、down、left、right |
| session、debug | 临时会话标识和可选调试开关。调试能力只在开发构建生效，存档隔离不依赖 URL 中的自由路径 |

## 3. 游戏运行与地图

- **状态切换**　Boot → Loading → Title → NewGame 或 LoadGame → Map。直接试玩从 Loading 进入 Map。Map 可暂停进入 Dialogue、Menu、Battle，返回时恢复输入。Transfer 先验证目标与落点，再替换地图。失败保留原关和玩家。
- **每帧更新**　采集输入 → 固定时间步更新玩家、实体和事件 → 相机跟随 → HD-2D 渲染 → UI。初始建议每秒 60 次模拟，限制后台恢复后的补帧，失焦清除按键。交互键一次按下只消费一次。
- **渲染边界**　复用 Game/src/LdtkWorld.hx 与 TilemapWorld.hx。游戏逻辑持有格坐标和朝向，平滑插值得到地图像素坐标，再交给现有 Shader。将 Main.hx 中按时间生成的演示角色和自由镜头限定在 Demo，避免每帧覆盖玩家与相机。
- **换图**　保留主工程索引，按需读取目标 .ldtkl。加载请求带序号，丢弃过期响应。成功后释放旧纹理、监听和实体，保留共享资源。传送落点离开触发区后再允许触发，避免往返死循环。

| 数据 | 首版规则 |
|---|---|
| Terrain / Tiles | 兼容现有单层地图。按层名和类型识别，新增逻辑层不改变地形绘制顺序 |
| Collision / IntGrid | 0 继承地形，1 禁行，2 强制允许地形通行，3 水域，4 特殊。先实现 0–2。边界始终阻挡，动态实体独立判断。未标注地形暂可通行并提示，禁止从视觉高度推断 |
| Entities / Entities | PlayerStart、SpawnPoint、NPC、Chest、Door、Item、Enemy。出生优先级为指定格、目标出生点、唯一默认出生点。旧图缺失时仅试玩可寻找首个可走格并警告 |
| Events / Entities | Transfer.destination 指向跨关 SpawnPoint，Trigger 可配置范围与触发方式。校验目标类型、关卡及落点 |
| Regions / IntGrid | 后续按需用于遇敌与区域规则 |

## 4. 事件、数据与存档

实体引用沿用 LDtk IID。地图保存对象位置和 eventId。复杂事件建议放在 Arts/Maps/game/events，下设独立公共事件目录，业务 ID 与显示名称分离。事件文件与地图保存全部成功后才启动。两仓用版本化 JSON 样例验证协议，后续可提取共享 Haxe 类型，避免互相依赖源码绝对路径。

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

- 先实现确认、玩家接触、自动执行以及消息、选项、变量、开关、分支、等待、道具、传送。再增加移动、音频、公共事件、商店、战斗与并行。解释器保存指令位置和等待原因，限制每帧执行量，禁止重复进入。异常、退出和换图必须释放输入锁。
- 存档记录协议版本、工程 IID、当前关卡和玩家、队伍、道具、开关与实体变化。初版只在稳定的地图状态保存。试玩和正式进度分开，试玩跨会话可恢复。缺失实体或版本不兼容应提示且保留原存档。
- 编辑器最后接入事件页、指令参数表单和数据库引用选择。所有指令均须有运行端处理及错误定位后才开放配置。

## 5. 用现有行走图集测试实体创建

本机参考目录为 `D:\workspace-ldtk\TunShiTianDi.Godot\assets\resources\Rom`。已核对 `characters_walk.png` 与 `TrueColor/characters_walk.png` 均为 1536 × 240。先用普通版测试，头像图集留给对话。这里只读取素材和布局说明，运行游戏无需安装 Godot。

**帧布局**　依据同项目 `game/rendering/rom_sprite_animator.gd`。角色编号 0–239，每行 16 个角色，每个角色横排 6 帧，每帧 16 × 16。向下用 0、1，向上用 2、3，向右用 4、5，向左复用向右并水平翻转。以左上角为原点，像素坐标如下。

```text
x = (characterId % 16) * 96 + frame * 16
y = floor(characterId / 16) * 16
```

**最小夹具**　在 Arts/Maps 下的隔离测试工程使用本地图集副本，路径相对测试工程，不在工程中写入上述绝对路径。创建 16 px 的 Actors 图集和 Entities 层，定义 16 × 16 的 NPC，左上锚点，字段为 characterId 和 direction。先用编号 17、向下静止帧，LDtk 预览选择源矩形 (96,16,16,16)。放置到空地格 (4,3)，零偏移下地图像素位置应为 (64,48)。成功保存并重开后记录实例 IID。编辑器只需静态预览，试玩时再验证四向两帧、透明背景和镜像时脚底位置。

**边界检查**　编号 15 的末帧从 (1520,0) 开始，编号 16 首帧从 (0,16) 开始，编号 239 末帧从 (1520,224) 开始。越界编号要报告实体位置。换图往返后相同 IID 只生成一次。测试副本和素材不随文档提交。

## 6. 贯穿验收

用测试工程副本布置村庄与民居。玩家出生后与 NPC 对话，先试门被拒绝，开箱取得钥匙，重复开箱不发奖。开门进入民居再返回，保存退出后读档，门和宝箱状态保留。关闭试玩后编辑器关卡与视角不变，正式存档不受影响。仅改地图再试玩，画面必须反映刚才的修改。
