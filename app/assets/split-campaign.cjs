'use strict'

// These optional tables really can be empty. Link to the runtime sources
// without materializing substitute rows in a user's project.
const emptyTables = {
  enemies:['暂无可配置的敌人。可在「角色与武将」中添加角色。',['actors/actors']],
  'actors/classes':['当前战役使用武将、兵力表和角色技能配置。自定义职业表为空，试玩不读取该表。',
    ['actors/actors','actors/soldier-curves','skills/assignments','system/types']],
  'skills/states':['战役中的状态效果由游戏逻辑处理，解毒持续时间等参数在「战斗参数」中配置。试玩不读取自定义状态表。',
    ['skills/skills','battle/rules']],
  'battle/troops':['当前工程没有自定义敌群。请选择战役使用的战斗数据。',['enemies','battle/battles','battle/rift-troops','battle/encounters']],
  'text/terms':['当前工程没有自定义用语。界面用语和菜单文本分别保存。',['text/ui-strings','text/menus','text/dialogues']],
  'resources/animations':['当前工程没有自定义动画。请选择攻击或战败动作，完整配置中包含素材与备用动作。',
    ['attack-clips','defeat-profiles','resources/attack-animations','resources/defeat-poses','resources/battle-graphics']]
}
function empty(table,view) {
  return emptyTables[view || table] ?? ['当前表暂无记录。',[]]
}

const inputs = {move_left:'向左',move_right:'向右',move_up:'向上',move_down:'向下',
  fc_confirm:'确定',fc_cancel:'取消',fc_start:'开始',fc_select:'选择'}
function name(db,table,row) {
  if (row.name) return null
  switch (table) {
    case 'battle/formations': return db.find('skills/skills',row.skillId)?.name || row.code
    case 'system/input': return Object.hasOwn(inputs,row.action) ? inputs[row.action] : null
    case 'actors/roster-rules': return row.kind==='limits' ? '队伍人数与栏位上限' : null
    default: return null
  }
}

const SETUP='system/new-game', MAP='events/map-events', TEXT='text/ui-strings'
function commander(db) {
  return db.related(TEXT).find(r=>r.source==='campaignText' && r.sourceKey==='commander')
}

function anchors(db) {
  const points = []
  for (const row of db.related(MAP)) for (const a of row.anchors ?? [])
    if (a.key && (a.role==='start' || a.role==='return'))
      points.push({key:a.key,role:a.role,name:row.name || a.key})
  return points
}

// Game/src/campaign/map-events.mjs builds openingParty in formation order.
// Slots and equipment are looked up by actor, independent of that order.
function setMember(setup,member,id) {
  const old = member.actorId
  const other = setup.party.find(p=>p.actorId===id)
  if (other) other.actorId = old
  member.actorId = id
  setup.formation = setup.formation.map(key=>key===old ? id : key===id ? old : key)
}

function renderStart(db,row,ui,{left,right,base,node,section,control,fold,group,changed}) {
  const source = SETUP
  const used = new Set(['name','id','label','text'])
  function take(...keys) {
    for (const k of keys) used.add(k)
    return keys
  }
  const points = anchors(db)
  function pick(parent,label,path,options,current,change) {
    const wrap = node(parent,'label','db-field')
    node(wrap,'span',null,label)
    const el = node(wrap,'select')
    el.name = path
    for (const {key,name} of options) node(el,'option',null,name===key ? name : name+' · '+key).value = key
    if (!options.some(o=>o.key===current)) node(el,'option',null,current).value = current
    el.value = current
    el.onchange = ()=>{ change(el.value); changed(source) }
  }
  if (points.length && row.startId!=null) {
    take('startId')
    pick(base,'开局起点','startId',points.filter(a=>a.role==='start'),row.startId,id=>row.startId=id)
    if (Array.isArray(row.returnPoints)) {
      take('returnPoints')
      const returns = points.filter(a=>a.role==='return')
      row.returnPoints.forEach((id,i)=>pick(base,'返回点 '+(i+1),'returnPoints.'+i,returns,id,v=>row.returnPoints[i]=v))
    }
  } else group(base,row,take('startId','returnPoints'))
  const leader = commander(db)
  if (leader) {
    take('commanderName')
    control(base,leader,'text','commanderName',TEXT,'主将姓名','commanderName')
    node(base,'small','db-shared','主将姓名与「界面用语」中的剧情文本共用。')
  }
  group(base,row,take('level','chapter','gold','food','sp','maximumSp'))
  if (Array.isArray(row.formation)) {
    take('formation')
    const lineup = section(right,'出场顺序')
    const choices = row.party.map(m=>({key:m.actorId,name:db.find('actors/actors',m.actorId)?.name || m.actorId}))
    row.formation.forEach((id,i)=>pick(lineup,'位置 '+(i+1),'formation.'+i,choices,id,next=>{
      const j = row.formation.indexOf(next)
      if (j>=0) row.formation[j] = id
      row.formation[i] = next
      ui.refresh()
    }))
  }
  take('party')
  const box = section(right,'开局队伍')
  const shared = row.party[0]?.equipment
  const common = ['armor','helmet','shield']
  if (shared && common.some(k=>Object.hasOwn(shared,k))) {
    const equip = section(left,'开局共用防具')
    group(equip,shared,common,source,'party.0.equipment.')
    node(equip,'small','db-shared','游戏以队伍首条记录的防具作为全队开局装备。')
  }
  row.party.forEach((m,i)=>{
    const path = 'party.'+i, actor = db.find('actors/actors',m.actorId)
    fold(box,path,actor?.name || m.actorId,'位置 '+m.slot,p=>{
      group(p,m,['actorId','slot'],source,path+'.')
      control(p,m,'soldiers',path+'.soldiers',source,'开局兵力')
      if (m.minimumSoldiers==null) node(p,'small','db-shared','当前使用默认兵力，填写后单独设置。')
      if (m.equipment) group(p,m.equipment,['weapon'],source,path+'.equipment.')
      group(p,m,['unequippedInventory'],source,path+'.')
      const extras = Object.keys(m).filter(k=>!['actorId','slot','soldiers','minimumSoldiers','equipment','unequippedInventory'].includes(k))
      group(p,m,extras,source,path+'.')
    })
  })
  group(section(right,'默认配置与标志'),row,take('defaults','initialFlags'))
  const other = Object.keys(row).filter(k=>!used.has(k))
  if (other.length) {
    const extra = section(left,'其他记录')
    node(extra,'small','db-shared','当前战役从零经验、剧情阶段 1 开局，随机种子在新游戏时生成。')
    group(extra,row,other)
  }
}

function validate(db) {
  if (!db.dirty.has(SETUP) && !db.dirty.has(MAP)) return
  const start = db.related(SETUP)[0]
  if (!start) return
  if (start.startId && db.tables.has(MAP)) {
    const points = anchors(db).map(a=>a.key)
    for (const key of [start.startId,...(start.returnPoints ?? [])])
      if (!points.includes(key)) throw Error('开局状态找不到起点或返回点 · '+key)
  }
  if (!db.dirty.has(SETUP) || !Array.isArray(start.party) || !Array.isArray(start.formation)) return
  const limit = db.related('actors/roster-rules').find(r=>r.kind==='limits')?.restrictions?.party ?? Infinity
  const ids = new Set(start.formation), slots = new Set()
  if (!ids.size || ids.size!==start.formation.length || ids.size>limit)
    throw Error('开局出场顺序不能为空、重复或超出队伍人数上限')
  for (const id of ids) {
    const members = start.party.filter(m=>m.actorId===id)
    if (members.length!==1 || db.tables.has('actors/actors') && !db.find('actors/actors',id))
      throw Error('开局出场成员缺失或重复 · '+id)
    const m = members[0], soldiers = m.minimumSoldiers ?? start.defaults?.soldiers
    if (!Number.isInteger(m.slot) || m.slot<0 || m.slot>=limit || slots.has(m.slot))
      throw Error('开局队伍位置无效或重复 · '+id)
    slots.add(m.slot)
    if (!Number.isInteger(soldiers) || soldiers<1) throw Error('开局兵力须为正整数 · '+id)
  }
}

module.exports = {empty,name,commander,anchors,setMember,renderStart,validate}
