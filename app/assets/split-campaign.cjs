'use strict'

// These optional tables really can be empty. Link to the runtime sources
// without materializing substitute rows in a user's project.
const emptyTables = {
  'actors/classes':['当前职业表为空。可在角色记录中编辑出战技能。',['actors/actors','skills/skills']],
  'skills/states':['当前状态表为空。事件可通过开关和变量记录状态。',['events/map-events','events/common-events']],
  'battle/troops':['暂无敌人和敌群。新建后可通过战斗指令引用。',['events/common-events']],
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

const SETUP='system/new-game', MAP='events/map-events'
const partyLimit = 7

function anchors(db,rows=db.related(MAP)) {
  const points = []
  for (const row of rows) {
    if (row.enabled===false) continue
    for (const a of row.anchors ?? []) {
      if (a.key && (a.role==='start' || a.role==='return'))
        points.push({key:a.key,role:a.role,name:row.name || a.key})
    }
  }
  return points
}

function validateAnchors(db,rows=db.related(MAP)) {
  if (!db.tables.has(MAP)) return
  const start = db.related(SETUP)[0]
  const points = anchors(db,rows)
  const returns = new Set()
  for (const a of points) if (a.role==='return') {
    if (returns.has(a.key)) throw Error('返回点重复 · '+a.key)
    returns.add(a.key)
  }
  if (start?.startId!=null && !points.some(a=>a.role==='start' && a.key===start.startId))
    throw Error('开局状态找不到启用的起点 · '+start.startId)
  for (const key of start?.returnPoints ?? []) if (!returns.has(key))
    throw Error('开局状态找不到启用的返回点 · '+key)
}

function soldiers(db,start,m) {
  const actor = db.find('actors/actors',m.actorId)
  return m.soldiers ?? actor?.hp ?? actor?.stats?.hp ?? start.defaults?.soldiers
}

// Swapping two members must also preserve the formation references.
function setMember(setup,member,id) {
  const old = member.actorId
  const other = setup.party.find(p=>p.actorId===id)
  if (other) other.actorId = old
  member.actorId = id
  setup.formation = setup.formation.map(key=>key===old ? id : key===id ? old : key)
}

function renderStart(db,row,ui,{left,right,base,node,section,control,fold,group,changed,button}) {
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
    for (const {key,name} of options) node(el,'option',null,!key || name===key ? name : name+' · '+key).value = key
    if (!options.some(o=>o.key===current)) node(el,'option',null,current).value = current
    el.value = current
    el.onchange = ()=>{ change(el.value); changed(source) }
  }
  function refresh() {
    changed(source)
    ui.refresh()
  }
  const starts = points.filter(a=>a.role==='start')
  const returns = points.filter(a=>a.role==='return')
  if (starts.length) {
    take('startId')
    pick(base,'开局起点','startId',[{key:'',name:'自动选择'},...starts],row.startId ?? '',id=>{
      if (id) row.startId=id
      else delete row.startId
    })
  } else group(base,row,take('startId'))
  if (returns.length || row.returnPoints?.length) {
    take('returnPoints')
    const stack = section(left,'开局返回点')
    node(stack,'small','db-shared','从下往上返回，排在末尾的地点最先使用。')
    for (const [i,id] of (row.returnPoints ?? []).entries()) {
      const line = node(stack,'div','db-reference')
      pick(line,'返回点 '+(i+1),'returnPoints.'+i,returns,id,v=>row.returnPoints[i]=v)
      button(line,'↑',()=>{row.returnPoints.splice(i-1,0,row.returnPoints.splice(i,1)[0]);refresh()}).disabled=i===0
      button(line,'×',()=>{row.returnPoints.splice(i,1);refresh()}).title='删除返回点'
    }
    if (returns.length) button(stack,'添加返回点',()=>{ (row.returnPoints ??= []).push(returns[0].key); refresh() })
  }
  group(base,row,take('gold','food','experience','sp','maximumSp','battleSeed'))
  take('introEvent')
  control(base,row,'introEvent','introEvent',source,'开场公共事件')
  node(base,'small','db-shared','新游戏读取这里的经验值和战斗随机种子。开场公共事件只在新游戏时播放。')
  const bag = section(left,'初始物品与开关')
  for (const [key,label] of [['initialItems','物品'],['initialFlags','开关']]) {
    take(key)
    if (Array.isArray(row[key])) group(bag,row,[key])
    else button(bag,'设置初始'+label,()=>{row[key]=[]; refresh()})
  }
  take('initialVariables')
  const vars = section(left,'初始变量')
  for (const key of Object.keys(row.initialVariables ?? {})) {
    const line = node(vars,'div','db-key-value')
    control(line,row.initialVariables,key,'initialVariables.'+key,source,key,'variableValue')
    button(line,'×',()=>{delete row.initialVariables[key]; refresh()}).title='删除变量'
  }
  const line = node(vars,'div','db-key-value')
  const keyInput = node(line,'input')
  keyInput.placeholder='新变量名称'
  keyInput.name='newVariable'
  button(line,'添加',()=>{
    const key = keyInput.value.trim()
    if (!key || Object.hasOwn(row.initialVariables ?? {},key)) {
      keyInput.setCustomValidity(key ? '变量名称重复' : '请填写变量名称')
      keyInput.reportValidity()
      return
    }
    Object.defineProperty(row.initialVariables ??= {},key,{value:0,writable:true,configurable:true,enumerable:true})
    refresh()
  })
  keyInput.oninput=()=>keyInput.setCustomValidity('')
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
  node(box,'small','db-shared','兵力与装备按成员独立设置。武器和防具会计入该成员开局攻防。')
  row.party.forEach((m,i)=>{
    const path = 'party.'+i, actor = db.find('actors/actors',m.actorId)
    fold(box,path,actor?.name || m.actorId,'兵力 '+(soldiers(db,row,m) ?? '未设置')+' · 位置 '+m.slot,p=>{
      group(p,m,['actorId','slot'],source,path+'.')
      control(p,m,'soldiers',path+'.soldiers',source,'开局兵力')
      if (m.soldiers==null) node(p,'small','db-shared','兵力来自角色属性或默认配置，填写后单独设置。')
      if (m.equipment) {
        for (const key of ['weapon','armor','helmet','shield','accessory'])
          control(p,m.equipment,key,path+'.equipment.'+key,source,{weapon:'武器',armor:'防具',helmet:'头盔',shield:'盾牌',accessory:'饰品（参考）'}[key])
      } else button(p,'设置个人装备',()=>{m.equipment={};refresh()})
      if (m.unequippedInventory) group(p,m,['unequippedInventory'],source,path+'.')
      else button(p,'单独设置随身物品',()=>{m.unequippedInventory=[...(row.defaults?.unequippedInventory ?? [])]; refresh()})
      if (row.party.length>1) button(p,'移出开局队伍',()=>{
        row.party.splice(i,1)
        row.formation=row.formation.filter(id=>id!==m.actorId)
        refresh()
      })
      const extras = Object.keys(m).filter(k=>!['actorId','slot','soldiers','minimumSoldiers','equipment','unequippedInventory'].includes(k))
      group(p,m,extras,source,path+'.')
    })
  })
  const available=db.related('actors/actors').find(a=>!row.party.some(m=>m.actorId===a.id))
  if (available && row.party.length<partyLimit) button(box,'添加开局成员',()=>{
    const slot=Array.from({length:partyLimit},(_,i)=>i).find(n=>!row.party.some(m=>m.slot===n))
    const m={actorId:available.id,slot,equipment:{}}
    m.soldiers=soldiers(db,row,m) ?? 100
    row.party.push(m)
    row.formation.push(m.actorId)
    refresh()
  })
  if (row.defaults) {
    take('defaults')
    group(section(right,'默认配置'),row.defaults,Object.keys(row.defaults),source,'defaults.')
  }
  const other = Object.keys(row).filter(k=>!used.has(k))
  if (other.length) {
    const extra = section(left,'参考字段')
    node(extra,'small','db-shared','试玩的队长由出场顺序决定，章节和剧情进度请在初始变量中设置。')
    group(extra,row,other)
  }
}

function validate(db) {
  if (!db.dirty.has(SETUP) && !db.dirty.has(MAP)) return
  validateAnchors(db)
  const start = db.related(SETUP)[0]
  if (!start || !db.dirty.has(SETUP) || !Array.isArray(start.party)) return
  const limit = partyLimit
  const formation = start.formation ?? start.party.map(m=>m.actorId)
  const ids = new Set(formation), slots = new Set(), seen = new Set()
  if (!ids.size || ids.size!==formation.length || ids.size>limit)
    throw Error('开局出场顺序不能为空、重复或超出队伍人数上限')
  for (const m of start.party) {
    const id = m.actorId
    if (!id || seen.has(id) || db.tables.has('actors/actors') && !db.find('actors/actors',id))
      throw Error('开局出场成员缺失或重复 · '+id)
    seen.add(id)
    if (m.slot!=null) {
      if (!Number.isInteger(m.slot) || m.slot<0 || m.slot>=limit || slots.has(m.slot))
        throw Error('开局队伍位置无效或重复 · '+id)
      slots.add(m.slot)
    }
    const hp=soldiers(db,start,m)
    if (!Number.isInteger(hp) || hp<1 || hp>65535) throw Error('开局兵力须为 1 到 65535 的整数 · '+id)
  }
  for (const id of ids) if (!seen.has(id)) throw Error('开局出场成员缺失 · '+id)
}
module.exports = {empty,name,anchors,validateAnchors,soldiers,setMember,renderStart,validate}
