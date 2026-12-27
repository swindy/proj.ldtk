'use strict'
// Table names and stable record keys shared by the V2 database and event editor.
const fs = require('node:fs')
const path = require('node:path')
const MAP = 'events/map-events'
const groups = {
  system:'系统与开局', actors:'角色与成长', inventory:'物品与装备', skills:'技能与状态',
  battle:'战斗与敌军', events:'事件与进度', scenes:'演出与流程', text:'用语与排版',
  resources:'资源', compat:'旧存档兼容'
}
const labels = {
  settings:'系统设置', 'new-game':'开局状态', input:'按键', types:'类型字典',
  actors:'角色与武将', classes:'自定义职业', loadouts:'默认装备', 'roster-rules':'招募与队伍限制',
  'soldier-curves':'兵力表', progression:'升级与奖励',
  items:'物品', shops:'商店与旅店', weapons:'武器', armors:'防具', accessories:'饰品', 'loot-groups':'掉落组', 'loot-rules':'掉落分配',
  skills:'技能与计策', schools:'习得流派', 'enemy-profiles':'敌方技能组合', assignments:'角色技能配置', states:'自定义状态',
  troops:'敌人与敌群', battles:'固定战斗', formations:'阵型', encounters:'区域遇敌', 'rift-troops':'特殊区域敌群', rules:'战斗参数',
  'map-events':'地图事件', 'common-events':'公共事件', flags:'开关与标志', variables:'变量',
  stages:'演出参数', cues:'演出片段', director:'演出调度', title:'标题画面', opening:'开场流程', ending:'结局流程',
  dialogues:'对白', terms:'自定义用语', 'ui-strings':'界面用语', menus:'菜单文本与布局', layout:'文字布局',
  images:'图像', 'actor-visuals':'角色图像', animations:'自定义动画', 'attack-animations':'攻击动画配置',
  'defeat-poses':'战败姿势', 'battle-graphics':'战斗图形', palettes:'调色板', 'indexed-textures':'索引纹理',
  'audio-clips':'音频文件', 'audio-tracks':'播放曲目', fonts:'字体', glyphs:'字形映射', files:'其他资源',
  'save-layout':'旧存档布局', 'map-origins':'原始位置记录', 'source-tables':'原始编号与参考表'
}
const keyFields = {
  [MAP]:'entityIid', 'system/input':'action', 'actors/progression':'level', 'skills/assignments':'actorCode',
  'inventory/weapons':'itemId', 'inventory/armors':'itemId', 'inventory/accessories':'itemId',
  'scenes/cues':'key', 'scenes/stages':'key'
}
const read = file => fs.readFileSync(file,'utf8')
const parse = text => JSON.parse(text.replace(/^\uFEFF/,''))

function registry(workPath) {
  const root = path.join(path.dirname(workPath),'game')
  const {tables} = parse(read(path.join(root,'runtime.json')))
  if (!Array.isArray(tables) ||
      !tables.every(t => typeof t === 'string' && /^[\w-]+\/[\w-]+$/.test(t)))
    throw Error('game/runtime.json 中的表名无效')
  return {root,tables}
}
function title(name) {
  const short = name.split('/')[1]
  return Object.hasOwn(labels,short) ? labels[short] : short
}

// ProjectData.read selects these tables in TableDatabase.names and TableEvents.names.
const runtimeTables = new Set([
  'system/new-game','actors/actors','resources/actor-visuals',
  'inventory/items','inventory/weapons','inventory/armors','inventory/shops',
  'skills/skills','battle/troops',MAP,'events/common-events','text/dialogues'
])
module.exports = {registry,title,groups,keyFields,runtimeTables}
