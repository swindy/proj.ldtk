'use strict'

// Mirror the fields consumed by TableDatabase.normalize and game.Database.
// Use transient indexes so references always see the current, unsaved draft.
const {title,runtimeTables} = require('./split-tables.cjs')
const {createValidator} = require('./split-events.cjs')
const ACTORS='actors/actors', ITEMS='inventory/items', SKILLS='skills/skills', TROOPS='battle/troops'
const SHOPS='inventory/shops', START='system/new-game', VISUALS='resources/actor-visuals'
const MAP='events/map-events', COMMON='events/common-events', TEXT='text/dialogues'
const GEAR=['inventory/weapons','inventory/armors']
const MAX=0xffffff

function validate(db) {
  const changed = (...tables)=>tables.some(t=>db.dirty.has(t))
  if (!changed(...runtimeTables)) return
  const start=db.related(START)[0] ?? {}
  const indexes=new Map()
  function find(table,key) {
    if (!indexes.has(table)) indexes.set(table,new Map(db.related(table).map(row=>[row.id,row])))
    return indexes.get(table).get(key)
  }
  function each(table,check) {
    for (const [i,row] of db.related(table).entries()) {
      const at=title(table)+' · '+(row[db.key(table)] ?? i+1)
      try { check(row) }
      catch (err) { throw Error(at+' · '+err.message) }
    }
  }
  function number(value,field,min=0,max=65535) {
    if (!Number.isInteger(value) || value<min || value>max)
      throw Error(field+' 需要 '+min+' 到 '+max+' 的整数')
  }
  function flags(row,...keys) {
    for (const key of keys) if (row[key]!=null && typeof row[key]!=='boolean') throw Error(key+' 需要布尔值')
  }
  function text(s,field) {
    if (typeof s!=='string' || !s.trim()) throw Error(field+' 不能为空')
  }
  function id(table,key,field) {
    text(key,field)
    if (!find(table,key)) throw Error(field+' 引用了不存在的'+title(table)+' · '+key)
  }
  function ids(table,values,field,copies=false) {
    if (values==null) return
    if (!Array.isArray(values)) throw Error(field+' 应为列表')
    const seen = new Set()
    for (const key of values) {
      id(table,key,field)
      if (!copies && seen.has(key)) throw Error(field+' 重复 · '+key)
      seen.add(key)
    }
  }
  function unit(row) {
    for (const key of ['characterId','portraitId','battlerId']) if (row[key]!=null) number(row[key],key,0,239)
    number(row.hp,'兵力 hp',1)
    number(row.attack,'攻击 attack')
    for (const key of ['defense','sp','hpGrowth','attackGrowth']) number(row[key] ?? 0,key)
    for (const key of ['strength','intelligence']) if (row[key]!=null) number(row[key],key,0,255)
    ids(SKILLS,row.skills,'技能列表')
  }
  for (const table of [ACTORS,ITEMS,SKILLS,TROOPS,SHOPS]) if (changed(table)) {
    if (table===ACTORS && !db.rows(ACTORS).length) throw Error('至少需要一名角色')
    each(table,row=>{
      text(row.id,'ID')
      text(table===ACTORS ? row.name || (row.originalName ?? row.id) : row.name,'名称')
    })
  }
  if (changed(ITEMS)) each(ITEMS,row=>{
    number(row.price,'价格')
    number(row.heal ?? 0,'恢复量')
    flags(row,'sellable')
  })
  if (changed(SKILLS)) each(SKILLS,row=>{
    number(row.cost,'技能消耗')
    number(row.power,'技能威力')
    flags(row,'group','groupSelectable')
  })
  if (changed(START)) each(START,row=>{
    for (const key of ['gold','food','experience']) number(row[key] ?? 0,key,0,MAX)
    for (const key of ['sp','maximumSp']) number(row[key] ?? 0,key)
    if (row.battleSeed!=null) number(row.battleSeed,'战斗随机种子',-2147483648,2147483647)
    if (row.defaults?.soldiers!=null) number(row.defaults.soldiers,'默认兵力',1)
    if (row.initialVariables!=null && (typeof row.initialVariables!=='object' || Array.isArray(row.initialVariables)))
      throw Error('初始变量应为键值表')
    for (const [key,value] of Object.entries(row.initialVariables ?? {})) {
      text(key,'变量名')
      number(value,'初始变量 '+key,-2147483648,2147483647)
    }
    if (!Array.isArray(row.initialFlags ?? [])) throw Error('初始开关应为列表')
    for (const key of row.initialFlags ?? []) text(key,'开关名')
  })
  if (changed(START,ACTORS,SKILLS,ITEMS,VISUALS,...GEAR)) {
    const equipment=new Map()
    for (const table of GEAR) each(table,row=>{
      if (equipment.has(row.itemId)) throw Error('装备编号重复')
      for (const k of ['attack','defense']) number(row[k] ?? 0,k)
      equipment.set(row.itemId,row)
    })
    const members=new Map()
    ids(ITEMS,start.initialItems,'初始物品',true)
    ids(ITEMS,start.defaults?.unequippedInventory,'默认随身物品',true)
    ids(ACTORS,start.formation,'出场顺序')
    for (const m of start.party ?? []) {
      id(ACTORS,m.actorId,'开局成员')
      members.set(m.actorId,m)
      ids(ITEMS,m.unequippedInventory,m.actorId+' 随身物品',true)
      for (const [slot,key] of Object.entries(m.equipment ?? {})) if (key!=null) {
        id(ITEMS,key,m.actorId+' '+slot)
        if (slot!=='accessory' && !equipment.has(key)) throw Error(m.actorId+' 缺少装备属性 · '+key)
      }
    }
    each(ACTORS,row=>{
      const stats=row.stats ?? row, member=members.get(row.id)
      const visual=find(VISUALS,row.visualId)
      const value={
        hp:member?.soldiers ?? row.hp ?? stats.hp ?? start.defaults?.soldiers,
        attack:stats.attack ?? 0, defense:stats.defense ?? 0, strength:stats.strength, intelligence:stats.intelligence,
        sp:row.sp ?? stats.sp ?? start.maximumSp ?? start.sp, skills:row.skillIds ?? row.skills,
        hpGrowth:row.hpGrowth ?? stats.hpGrowth,attackGrowth:row.attackGrowth ?? stats.attackGrowth
      }
      for (const k of ['characterId','portraitId','battlerId']) value[k]=row[k] ?? visual?.[k]
      for (const k of ['attack','defense']) number(value[k],k)
      for (const key of Object.values(member?.equipment ?? {})) {
        const item=equipment.get(key)
        value.attack+=item?.attack ?? 0
        value.defense+=item?.defense ?? 0
      }
      unit(value)
    })
  }
  if (changed(TROOPS,ITEMS,SKILLS)) each(TROOPS,row=>{
    unit(row)
    if (row.drop!=null) id(ITEMS,row.drop,'掉落')
    ids(TROOPS,row.members,'敌群成员',true)
    if (row.members?.length>6) throw Error('敌群最多可添加 6 名成员')
    number(row.level ?? 1,'等级',1,99)
    number(row.levelOffset ?? 0,'等级偏移',-98,98)
    number(row.chapter ?? 0,'章节',0,8)
    number(row.gold ?? 0,'金钱',0,MAX)
    number(row.experience ?? 0,'经验',0,MAX)
    flags(row,'siege')
  })
  if (changed(SHOPS,ITEMS)) each(SHOPS,row=>{
    ids(ITEMS,row.items,'商品')
    flags(row,'sell','acceptAll','repeat')
    number(row.rest ?? 0,'住宿费')
    if (row.restPerMember!=null) {
      number(row.restPerMember,'每人住宿费')
      if (row.rest) throw Error('固定房价和按人数收费不能同时启用')
    }
    if (!Array.isArray(row.food ?? [])) throw Error('粮食套餐应为列表')
    for (const bundle of row.food ?? []) {
      number(bundle?.cost,'套餐价格',0,MAX)
      number(bundle?.amount,'粮食数量',1,MAX)
    }
    if (row.acceptAll && !row.sell) throw Error('收购全部可售物品需要开启出售')
    if (!row.items?.length && !row.rest && row.restPerMember==null && !row.food?.length && !row.acceptAll)
      throw Error('请至少设置一种商品、住宿、粮食套餐或收购服务')
  })
  if (changed(TEXT,COMMON)) each(TEXT,row=>{
    if (row.eventId!=null) id(COMMON,row.eventId,'对白公共事件')
  })
  if (changed(START,COMMON) && start.introEvent!=null) {
    id(COMMON,start.introEvent,'开场事件')
    const event=find(COMMON,start.introEvent)
    if (event.pages && !event.pages.some(p=>p.enabled!==false && p.trigger==='ActionButton'))
      throw Error('开场事件需要可用的确定键触发页 · '+event.id)
  }
  if (changed(COMMON,MAP,TEXT,ITEMS,SHOPS,TROOPS,ACTORS)) {
    const validateEvent=createValidator(db)
    for (const table of [COMMON,MAP]) each(table,row=>validateEvent(row,table===COMMON))
  }
}

function beforePlay(db) {
  for (const table of [ACTORS,MAP]) if (!db.tables.has(table)) throw Error('缺少试玩数据表 · '+table)
  // A fresh read also catches external edits made since the database dialog closed.
  for (const table of runtimeTables) if (db.tables.has(table)) {
    if (db.file(table).data.version!==1) throw Error('表版本无效 · '+table)
    db.touch(table)
  }
  db.validate()
}

module.exports={validate,beforePlay}
