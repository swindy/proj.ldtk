'use strict'

// The campaign indexes assignments by the numeric actor code. Equipment and
// drops, in contrast, refer to the shared item and actor rows by string ID.
const ACTORS = 'actors/actors', LOADS = 'actors/loadouts', PROGRESSION = 'actors/progression'
const ASSIGN = 'skills/assignments', SKILLS = 'skills/skills', SCHOOLS = 'skills/schools', PROFILES = 'skills/enemy-profiles'
const ITEMS = 'inventory/items', WEAPONS = 'inventory/weapons', ARMORS = 'inventory/armors', ACCESSORIES = 'inventory/accessories'
const GROUPS = 'inventory/loot-groups', DROPS = 'inventory/loot-rules', TYPES = 'system/types'
const equipment = [WEAPONS,ARMORS,ACCESSORIES]
const use = {enemy:'敌方基础',signature:'专属武器',trophy:'战利品武器',recruit:'入队武器',
  fullArmor:'整套防具',boss:'首领武器',jade:'玉圭守军'}
const roster = {protected_from_storage:'不可寄存',protected_from_dismissal:'不可解雇',xuzhou_recruits:'徐州招募',
  changsha_officers:'长沙武将',sima_recruits:'司马家招募',lu_bu_identities:'吕布身份',
  adviser:'军师候选',assassinationImmune:'免疫暗杀'}

function assignment(db,actor) {
  return db.related(ASSIGN).find(r=>Number.isInteger(actor.legacyId) ? r.actorCode===actor.legacyId : r.actorId===actor.id)
}

function name(db,table,row) {
  if (row.name || row.label || row.text) return null
  const who = a=>a?.name || a?.id
  const item = id=>db.find(ITEMS,id)?.name || id
  const battle = row.battleId ? ' · '+row.battleId : ''
  switch (table) {
    case ASSIGN: {
      const actor = db.related(ACTORS).find(a=>a.legacyId===row.actorCode)
      return who(actor) || (row.actorId ?? '预留编号 '+row.actorCode)
    }
    case LOADS: return (who(db.find(ACTORS,row.actorId)) || row.actorId)+' · '+
      (Object.hasOwn(use,row.usage) ? use[row.usage] : row.usage)+battle
    case 'actors/roster-rules': return Object.hasOwn(roster,row.kind) ? roster[row.kind] : null
    case 'actors/soldier-curves': return row.mode==='officer' ? '武将曲线 '+row.code+' · 初始 '+row.initial
      : row.mode==='fixed' ? '固定兵力' : row.mode==='growth' ? '兵力成长' : null
    case SCHOOLS: case PROFILES: {
      const list = row.orderedSkillIds ?? []
      const names = list.slice(0,3).map(id=>db.find(SKILLS,id)?.name || id)
      return (table===SCHOOLS?'流派 ':'组合 ')+row.sourceSlot+' · '+(names.join('、') || '未配置')+(list.length>3?'…':'')
    }
    case GROUPS: return '掉落组 '+row.legacyId+' · '+(row.slots?.filter(Boolean).map(item).join('、') || '无物品')
    case DROPS:
      if (row.kind==='parameters') return '掉落参数'
      if (row.kind==='accessory') return '饰品 · '+item(row.rewardItemId)
      if (row.kind==='boss') return '首领 · '+(who(db.find(ACTORS,row.actorId)) || row.actorId)+' · '+item(row.rewardItemId)+battle
      break
  }
  return null
}

// Extended items use their kind both for equipability and for attack poses.
// Original numbered items have their own kind/pose conventions.
const weapons = {1:['sword',7],2:['blade',9],4:['spear',4],8:['axe',3],16:['bow',8]}
const armor = {1:'armor',2:'helmet',3:'shield'}
function syncEquipment(db,table,row) {
  const item = db.find(ITEMS,row.itemId)
  if (!item || item.legacyId<256) return
  const type = db.find(TYPES,row.typeId)
  if (table===WEAPONS && type?.kind==='weapon' && Object.hasOwn(weapons,type.code)) {
    const [kind,pose] = weapons[type.code]
    item.kind = kind
    row.pose = pose
  } else if (table===ARMORS && type?.kind==='equipmentSlot' && Object.hasOwn(armor,type.code)) {
    item.kind = item.slot = row.slot = armor[type.code]
  } else return
  db.touch(ITEMS)
}

function fixed(db,source,path,obj) {
  if (source===ASSIGN && path==='actorId') return true
  if (source===PROGRESSION)
    return path==='experience' && obj.level===1 || path==='nextExperience' && obj.nextExperience==null
  if (source===SKILLS && path==='category') return db.find(TYPES,obj.typeId)?.kind==='skill'
  if (source===ITEMS && (path==='slot' || path==='kind')) return obj.slot!=null
  if ((source===ARMORS || source===ACCESSORIES) && path==='slot') return true
  if (source===ARMORS && path==='typeId') return db.find(ITEMS,obj.itemId)?.legacyId<256
  if (source===DROPS && path==='guaranteedItemId' && obj.kind==='boss') return true
  return false
}

// Boss drops are keyed by battle, not actor. Two fights against the same boss
// can have different weapons. Never replace custom, non-matching conditions.
function syncBoss(db,source,obj,path,value) {
  const row = source===LOADS && path==='slotItems.weapon'
    ? db.related(LOADS).find(r=>r.slotItems===obj) : obj
  if (row?.usage!=='boss' && row?.kind!=='boss') return false
  const toLoad = source===DROPS
  const other = toLoad ? LOADS : DROPS
  const match = db.related(other).find(r=>r.battleId===row.battleId && (toLoad ? r.usage : r.kind)==='boss')
  if (!match || match.actorId!==row.actorId) return false
  const drop = toLoad ? row : match
  const gear = toLoad ? match : row
  if (path==='actorId') match.actorId = value
  else if (path==='battleId') match.battleId = value
  else if (path==='slotItems.weapon' || path==='rewardItemId') {
    const prior = drop.rewardItemId
    if (!prior || gear.slotItems?.weapon!==prior) return false
    gear.slotItems.weapon = drop.rewardItemId = value
    if (drop.guaranteedItemId===prior) drop.guaranteedItemId = value
    if (drop.condition?.equippedItemId===prior) drop.condition.equippedItemId = value
  } else return false
  db.touch(other)
  return true
}

function update(db,source,obj,key,path,value) {
  const prior = obj[key]
  const linked = (source===LOADS || source===DROPS) && syncBoss(db,source,obj,path,value)
  obj[key] = value
  if (linked) return true
  if (source===PROGRESSION && (path==='experience' || path==='nextExperience')) {
    // The threshold for level N+1 is read from the preceding row.
    const next = path==='nextExperience'
    const adjacent = db.rows(PROGRESSION).find(r=>r.level===obj.level+(next?1:-1))
    const field = next ? 'experience' : 'nextExperience'
    if (adjacent && Object.is(adjacent[field],prior)) adjacent[field] = value
  }
  if (path==='typeId') {
    if (source===SKILLS) {
      const type = db.find(TYPES,value)
      if (type?.kind==='skill') obj.category = type.code
      return true
    }
    if (source===WEAPONS || source===ARMORS) {
      syncEquipment(db,source,obj)
      return true
    }
  }
  return false
}

// Preserve preallocated, unassigned skill slots on undoing an addition.
// A preconfigured slot is not free storage for a different actor's skills.
const newAssignments = new WeakMap()
function addActor(db,source,base) {
  const skills = source && assignment(db,source)
  const changed = new Set(db.dirty)
  const actor = base()
  const slot = assignment(db,actor)
  const schoolId = db.related(SCHOOLS).find(r=>r.sourceSlot===0)?.id ?? db.related(SCHOOLS)[0]?.id
  const enemyProfileId = db.related(PROFILES).find(r=>r.sourceSlot===0)?.id ?? db.related(PROFILES)[0]?.id
  if (!slot && !skills && (!schoolId || !enemyProfileId)) return actor
  const record = {actorCode:actor.legacyId,actorId:actor.id}
  if (slot) {
    if (slot.actorId!=null || skills && (slot.schoolId!==schoolId || slot.enemyProfileId!==enemyProfileId
      || slot.budget!==0 || slot.orderedSkillIds!=null || slot.learnset!=null)) {
      // No assignment has been changed. Revert just the two records created by base().
      const data = db.rows(ACTORS)
      data.splice(data.indexOf(actor),1)
      const loads = db.related(LOADS)
      const last = loads.at(-1)
      if (last?.actorId===actor.id && last.usage==='enemy') loads.pop()
      for (const key of [ACTORS,LOADS]) if (!changed.has(key)) db.dirty.delete(key)
      throw Error('角色技能编号 '+actor.legacyId+' 已有配置，无法覆盖')
    }
    newAssignments.set(actor,structuredClone(slot))
    if (skills) for (const key of ['schoolId','enemyProfileId','budget','learnset','orderedSkillIds'])
      if (Object.hasOwn(skills,key)) record[key] = structuredClone(skills[key])
    Object.assign(slot,record)
    db.touch(ASSIGN)
  } else {
    db.append(ASSIGN,{...structuredClone(skills ?? {schoolId,enemyProfileId,budget:0}),...record})
    newAssignments.set(actor,null)
  }
  return actor
}

function add(db,table,source,base) {
  if (table===ACTORS && db.tables.has(ASSIGN)) return addActor(db,source,base)
  if (table===ITEMS && source) {
    for (const key of equipment) {
      const equip = db.related(key).find(r=>r.itemId===source.id)
      if (equip) return db.find(ITEMS,db.add(key,equip).itemId)
    }
    if (source.slot) throw Error('缺少物品对应的装备记录 · '+source.id)
  }
  if (equipment.includes(table) && source && !db.find(ITEMS,source.itemId))
    throw Error('缺少装备对应的物品 · '+source.itemId)
  const row = base()
  if (table===ITEMS && row.legacyId>=256 && (!source || source.legacyId<256)) row.kind = 'consumable'
  if (table===SKILLS && !source) row.typeId = db.related(TYPES).find(r=>r.kind==='skill' && r.code===row.category)?.id ?? null
  if (equipment.includes(table) && (!source || db.find(ITEMS,source.itemId).legacyId<256)) syncEquipment(db,table,row)
  return row
}

function remove(db,table,row,base) {
  if (table!==ACTORS || !newAssignments.has(row)) return base()
  const slot = assignment(db,row)
  if (!slot || slot.actorId!==row.id) return base()
  // Retain all the normal checks for references from any other record.
  slot.actorId = null
  try { base() } catch (e) { slot.actorId = row.id; throw e }
  const previous = newAssignments.get(row)
  if (previous) {
    for (const key of Object.keys(slot)) if (!Object.hasOwn(previous,key)) delete slot[key]
    Object.assign(slot,previous)
  } else {
    const rows = db.rows(ASSIGN)
    rows.splice(rows.indexOf(slot),1)
  }
  db.touch(ASSIGN)
  newAssignments.delete(row)
}

function validate(db) {
  const changed = table=>db.dirty.has(table)
  if (changed(PROGRESSION)) {
    for (const r of db.rows(PROGRESSION)) if (r.nextExperience!=null &&
        (!Number.isSafeInteger(r.nextExperience) || r.nextExperience<r.experience))
      throw Error('第 '+r.level+' 级的升级经验不能低于本级经验')
  }
  if (changed(DROPS)) for (const r of db.rows(DROPS)) {
    if (r.chance && (r.kind==='officerGroup' || r.kind==='accessory')) {
      const {numerator:n,denominator:d} = r.chance
      if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || n<0 || d<=0 || n>d)
        throw Error('请检查掉落概率的分子和分母 · '+r.id)
    }
    if (r.kind==='officerGroup' && db.tables.has(GROUPS) && !db.find(GROUPS,r.groupId))
      throw Error('找不到掉落组 · '+r.groupId)
  }
  if (changed(GROUPS)) for (const r of db.rows(GROUPS))
    if (r.weights.some(w=>!Number.isSafeInteger(w) || w<0)) throw Error('掉落权重应为非负整数 · '+r.id)
  if (changed(ITEMS) || equipment.some(changed)) {
    const seen = new Set()
    for (const key of equipment) for (const gear of db.related(key)) {
      const item = db.find(ITEMS,gear.itemId)
      if (!item) throw Error('找不到对应的物品 · '+gear.itemId)
      if (seen.has(gear.itemId)) throw Error('多个装备记录使用了同一物品 · '+gear.itemId)
      seen.add(gear.itemId)
      if (key===WEAPONS && db.tables.has(TYPES) && db.find(TYPES,gear.typeId)?.kind!=='weapon')
        throw Error('请选择武器类型 · '+gear.itemId)
    }
  }
  for (const table of [LOADS,DROPS]) if (changed(table)) {
    const battles = new Set()
    for (const r of db.rows(table)) if (r.usage==='boss' || r.kind==='boss') {
      if (battles.has(r.battleId)) throw Error('首领配置重复 · '+r.battleId)
      battles.add(r.battleId)
    }
  }
  if (changed(ACTORS) || changed(ASSIGN)) for (const actor of db.related(ACTORS)) {
    if (actor.growth?.profiled && db.tables.has(ASSIGN) && !assignment(db,actor))
      throw Error('武将缺少技能配置 · '+actor.id)
  }
}

module.exports = {name,assignment,fixed,update,add,remove,validate}
