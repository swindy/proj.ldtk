'use strict'

const fs = require('node:fs')
const path = require('node:path')
const storage = require('./project-storage.cjs')
const {registry, title, groups, keyFields} = require('./split-tables.cjs')
const content = require('./split-content.cjs')
const character = require('./split-character.cjs')
const campaign = require('./split-campaign.cjs')

const ACTORS = 'actors/actors', LOADS = 'actors/loadouts', ITEMS = 'inventory/items'
const VISUALS = 'resources/actor-visuals', SKILLS = 'skills/skills'
const ENCOUNTERS = 'battle/encounters', BATTLES = 'battle/battles', RIFTS = 'battle/rift-troops'
const TROOPS = 'battle/troops', SHOPS = 'inventory/shops'
const gear = {
  'inventory/weapons': {slot:'weapon',stats:{attack:0,defense:0,coefficient:0,doubleHit:false,traits:[],pose:1}},
  'inventory/armors': {slot:'armor',stats:{typeId:'slot_armor',slot:'armor',attack:0,defense:0,traits:[]}},
  'inventory/accessories': {slot:'accessory',stats:{slot:'accessory',bonuses:{},effect:'',traits:[]}}
}
const parse = text => JSON.parse(text.replace(/^\uFEFF/,''))
const order = ['actors','inventory','skills','battle','events','system','text','scenes','resources','compat']
const battleOrder = [TROOPS,BATTLES,RIFTS,ENCOUNTERS,'battle/formations','battle/rules']
const groupOf = table => table.split('/')[0]
const rank = (list,key) => list.includes(key) ? list.indexOf(key) : list.length
const tabOrder = (a,b) => rank(order,groupOf(a))-rank(order,groupOf(b))
  || rank(battleOrder,a)-rank(battleOrder,b)

// These tables have a writable record schema. A map event, an atlas entry or
// a fixed lookup slot cannot be created by inventing an ID in the database.
const templates = {
  [ACTORS]: {name:'新角色',originalName:'',styleName:'',classId:null,visualId:null,chapter:0,npcTemplate:false,
    stats:{strength:1,intelligence:1,agility:1,attack:1,defense:0},
    growth:{curveId:null,profiled:false,enemyLevel:1},skillIds:[],tacticProfile:0,levelRange:[1,99],
    recruit:{enabled:0,initialEncounter:0},allySoldierCode:0,enemySoldierCode:0,weaponTypeId:null,terrainAffinity:null},
  'actors/classes': {name:'新职业',description:'',skillIds:[]},
  [ITEMS]: {name:'新物品',originalName:'',kind:'item',price:0,displayPrice:0,heal:0,sellable:true,description:'',slot:null},
  [SHOPS]: {name:'新商店',items:[],sell:false,acceptAll:false,repeat:true},
  [SKILLS]: {name:'新技能',typeId:null,cost:0,power:0,category:0,priority:0,scope:0,cursor:0,
    recovery:0,groupSelectable:false,minimumIntelligence:0,learnedAtLevels:[]},
  'skills/states': {name:'新状态',duration:1,description:''},
  'skills/schools': {orderedSkillIds:[]},
  'skills/enemy-profiles': {orderedSkillIds:[]},
  [TROOPS]: {name:'新敌人',level:1,hp:100,attack:10,defense:0,members:[]},
  'events/common-events': {name:'新公共事件',program:[]},
  'text/terms': {name:'新用语',value:''},
  'text/dialogues': {label:'新对白',text:'',revised:true},
  'system/types': {name:'新类型',kind:'weapon',code:0},
  'resources/animations': {name:'新动画',frames:1,fps:12,asset:''}
}

function next(rows,key) {
  return rows.reduce((n,r)=>Number.isSafeInteger(r[key]) ? Math.max(n,r[key]+1) : n,0)
}

function unique(rows,field,label) {
  const keys = new Set()
  for (const row of rows) {
    const id = row[field]
    if (id==null || String(id).trim()==='' || keys.has(id)) throw Error(label+' 的 '+field+' 为空或重复 · '+id)
    keys.add(id)
  }
  return keys
}

function validateNumbers(value,at) {
  if (typeof value==='number' && !Number.isFinite(value)) throw Error(at+' 需要有效数字')
  if (value && typeof value==='object')
    for (const key of Object.keys(value)) validateNumbers(value[key],at+'.'+key)
}

// Shop and troop IDs are scoped to their tables. For example, shop_food
// names both a store and its public event. Follow the actual reference
// fields, including member IDs in arrays and commands in nested branches.
const linkFields = {[SHOPS]:new Set(['shopId']), [TROOPS]:new Set(['members','troopId'])}
function references(value,id,keys,field) {
  if (!value || typeof value!=='object') return value===id && (!keys || keys.has(field))
  for (const key of Object.keys(value)) {
    if (field==null && key==='id') continue
    if (['name','label','text','description','note','originalName','styleName'].includes(key)) continue
    if (references(value[key],id,keys,Array.isArray(value) ? field : key)) return true
  }
  return false
}

class SplitDatabase {
  constructor(workPath) {
    this.path = workPath
    const {root,tables} = registry(workPath)
    this.root = root
    this.tables = new Set(tables)
    this.files = new Map()
    this.dirty = new Set()
    this.keys = new WeakMap()
  }

  get tabs() {
    if (this._tabs) return this._tabs
    const used = new Set(['entities','tilesets'])
    const tabs = [...this.tables].sort(tabOrder).map(table=>{
      const group = groupOf(table)
      let id = table.split('/')[1]
      if (used.has(id)) id = table
      used.add(id)
      return {table,id,label:title(table),group:Object.hasOwn(groups,group) ? groups[group] : group}
    })
    // Views reference real table drafts. They never become runtime tables.
    function insert(index,entry) {
      if (index<0 || used.has(entry.id)) return
      used.add(entry.id)
      tabs.splice(index,0,{...entry,view:true})
    }
    for (const entry of content.views)
      insert(tabs.findIndex(t=>t.table===entry.table),{...entry,group:groups.resources})
    this._tabs = tabs
    return tabs
  }

  // Keep the envelope (artSource, version, other extension fields) intact.
  // A reference from a different tab always edits this same copy.
  file(table) {
    if (!this.tables.has(table)) throw Error('未登记的数据表 · '+table)
    if (!this.files.has(table)) {
      const originalText = fs.readFileSync(path.join(this.root,table+'.json'),'utf8')
      const data = parse(originalText)
      const rows = data.rows ?? [data.data]
      if (data.rows) for (const row of rows) this.keys.set(row,row[this.key(table)])
      this.files.set(table,{originalText,data,rows})
    }
    return this.files.get(table)
  }

  rows(table) { return this.file(table).rows }
  viewRows(id) { return content.rows(id,this) }
  empty(table,view) {
    const [message,links] = campaign.empty(table,view)
    return {message,links:this.tabs.filter(t=>links.includes(t.view ? t.id : t.table))}
  }
  related(table) { return this.tables.has(table) ? this.rows(table) : [] }
  find(table,id) { return this.related(table).find(r=>r.id===id) }
  key(table) { return keyFields[table] ?? 'id' }

  enemyRows() {
    // Zero denotes an empty slot. Availability in a particular encounter
    // depends on the chapter and party state, not on the recruit switch.
    return this.related(ACTORS).filter(a=>a.legacyId!==0 && !a.npcTemplate)
  }

  // Battle event troop IDs are distinct from the actor slots in the
  // reference tables. Always resolve a member in its owning table's domain.
  memberActor(member,table) {
    if (!member) return null
    if (table===TROOPS) return this.find(TROOPS,member)
    return member.mode==='createTroop'
      ? this.related(ACTORS).find(a=>a.legacyId===member.troopCode)
      : this.find(ACTORS,member.actorId ?? member)
  }

  memberName(member,table) {
    if (!member) return ''
    const actor = this.memberActor(member,table)
    const name = actor?.name || actor?.originalName || actor?.id || member.actorId || member.troopCode || member.id || member
    return member.mode==='createTroop' ? '第'+member.chapter+'章'+name : String(name)
  }

  name(table,row,view) {
    // Several hundred soldiers and stores share their display names. Include
    // enough context to distinguish them in the list and event pickers.
    if (table===TROOPS && row.name) {
      if (row.members?.length) return row.name+' · '+(row.members.length+1)+' 人'
      const owner = this.rows(TROOPS).find(r=>r.members?.includes(row.id))
      if (owner) return row.name+' · '+(owner.name || owner.id)+' #'+(owner.members.indexOf(row.id)+1)
    }
    if (table===SHOPS && row.name) {
      if (row.items?.length) {
        const stock = row.items.slice(0,2).map(id=>this.find(ITEMS,id)?.name || id)
        return row.name+' · '+stock.join('、')+(row.items.length>2?'…':'')
      }
      if (row.restPerMember!=null) return row.name+' · '+(row.restPerMember ? '每人 '+row.restPerMember+' 金' : '免费')
      if (row.rest>0) return row.name+' · 全队 '+row.rest+' 金'
    }
    const label = content.name(table,row,this,view) ?? character.name(this,table,row) ?? campaign.name(this,table,row)
    if (label) return label
    if (!this.file(table).data.rows) return title(table)
    const id = row[this.key(table)]
    const name = row.name || row.text || row.label
    if (name) return String(name).slice(0,120)
    if (table===BATTLES || table===RIFTS || table===TROOPS) {
      const members = row.memberSlots ?? row.members
      if (Array.isArray(members)) {
        const names = members.map(m=>this.memberName(m,table)).filter(Boolean)
        if (names.length) return names.join('、')
      }
    }
    if (table===ENCOUNTERS) {
      if (row.kind==='chapter') return '第 '+row.chapter+' 章 · '+(row.groups ?? []).map(g=>this.memberName(g)).join('、')
      if (row.kind==='chapterLookup') return '世界地图章节分布'
      if (row.kind==='surfaceRate') return '地形遇敌率'
    }
    if (row.itemId && table!==ITEMS) return this.find(ITEMS,row.itemId)?.name || row.itemId
    if (row.actorId && table!==ACTORS) {
      const who = this.find(ACTORS,row.actorId)?.name || row.actorId
      return row.usage ? who+' · '+row.usage : who
    }
    if (table===VISUALS && row.walk?.name) return row.walk.name
    if (table==='actors/progression') return '等级 '+row.level
    if (table==='resources/glyphs' && Number.isInteger(row.codePoint) && row.codePoint>=0 && row.codePoint<=0x10ffff)
      return String.fromCodePoint(row.codePoint)+' · '+row.codePoint
    const file = typeof row.path==='string' ? row.path.split('/').pop() : null
    return String(file || row.originalName || row.key || id || row.action || '未命名')
  }

  touch(table) { this.dirty.add(table) }
  changed() { return this.dirty.size>0 }
  updateEvent(table,row,next) {
    const key = this.key(table)
    if (!this.rows(table).includes(row) || row[key]!==next[key]) throw Error('事件绑定已改变，请重新打开')
    if (JSON.stringify(row)===JSON.stringify(next)) return
    for (const k of Object.keys(row)) if (!Object.hasOwn(next,k)) delete row[k]
    for (const k of Object.keys(next)) Object.defineProperty(row,k,{value:next[k],writable:true,enumerable:true,configurable:true})
    this.touch(table)
  }
  canAdd(table) {
    return !!this.file(table).data.rows && (Object.hasOwn(templates,table) ||
      Object.hasOwn(gear,table) && this.tables.has(ITEMS))
  }

  append(table,row) {
    this.rows(table).push(row)
    this.keys.set(row,row[this.key(table)])
    this.touch(table)
    return row
  }

  add(table,source) {
    if (!this.canAdd(table)) throw Error('此表使用固定记录')
    return character.add(this,table,source,()=>this.addBase(table,source))
  }

  addBase(table,source) {
    if (Object.hasOwn(gear,table)) {
      const {slot,stats} = gear[table]
      const item = this.addBase(ITEMS,source && this.find(ITEMS,source.itemId))
      const record = parse(JSON.stringify(source ?? stats))
      record.itemId = item.id
      if (!source) {
        item.name = '新'+title(table)
        item.kind = item.slot = slot
        if (slot==='weapon') record.typeId = this.related('system/types').find(t=>t.kind==='weapon')?.id ?? null
      }
      return this.append(table,record)
    }
    const rows = this.rows(table)
    const row = parse(JSON.stringify(source ?? templates[table]))
    const prefix = table==='actors/classes' ? 'class' : table.split('/')[1].replace(/s$/,'')
    const ids = new Set(rows.map(r=>r.id))
    let n = next(rows,'legacyId') || 1
    do { row.id = prefix+'_'+String(n++).padStart(3,'0') } while (ids.has(row.id))
    if (source?.name) row.name += ' 副本'
    if (table===ACTORS || table===ITEMS || table===SKILLS || table==='text/dialogues')
      row.legacyId = n-1
    if ([SKILLS,'skills/schools','skills/enemy-profiles'].includes(table)) row.sourceSlot = next(rows,'sourceSlot')
    if (table==='system/types') row.code = next(rows,'code')
    if (table===SHOPS && !source) {
      const stock = this.related(ITEMS)
      const item = stock.find(i=>i.price>0) ?? stock[0]
      if (item) row.items.push(item.id)
      else row.restPerMember = 0
    }
    if (table===ACTORS) {
      row.visualId ??= this.related(VISUALS)[0]?.id ?? null
      if (row.hp==null && row.stats?.hp==null && this.related('system/new-game')[0]?.defaults?.soldiers==null)
        row.hp = 100
      // The campaign resolves one enemy loadout per actor, even for allies.
      if (this.tables.has(LOADS)) {
        const loads = this.rows(LOADS)
        const enemy = loads.find(r=>r.usage==='enemy' && r.actorId===source?.id)
        const load = enemy ? parse(JSON.stringify(enemy)) : {usage:'enemy',weaponIndex:0,defenseIndex:0,
          slotItems:{weapon:null,armor:null,helmet:null,shield:null,accessory:null}}
        this.append(LOADS,{...load,id:'enemy_'+row.id,actorId:row.id})
      }
    }
    return this.append(table,row)
  }

  remove(table,row) {
    if (!this.canAdd(table) || !this.rows(table).includes(row)) throw Error('此表使用固定记录')
    return character.remove(this,table,row,()=>this.removeBase(table,row))
  }

  removeBase(table,row) {
    // References occur inside event programs and arrays as well as named fields.
    // Only remove an actor's dependent default loadout, never cascade to events.
    const linked = new Map([[table,row]])
    if (table===ACTORS) {
      const load = this.related(LOADS).find(r=>r.actorId===row.id && r.usage==='enemy')
      if (load) linked.set(LOADS,load)
    }
    if (Object.hasOwn(gear,table)) {
      const item = this.find(ITEMS,row.itemId)
      if (!item) throw Error('找不到对应的物品 · '+row.itemId)
      linked.set(ITEMS,item)
    }
    const id = row.id ?? row.itemId
    for (const other of this.tables) {
      for (const r of this.rows(other)) {
        if (r!==linked.get(other) && references(r,id,linkFields[table]))
          throw Error('「'+title(other)+'」中的 '+this.name(other,r)+' 正在引用 '+id)
      }
    }
    for (const [key,record] of linked) {
      const rows = this.rows(key)
      rows.splice(rows.indexOf(record),1)
      this.touch(key)
    }
  }

  validate() {
    for (const table of this.dirty) {
      const {data,rows} = this.file(table)
      const label = title(table)
      const key = this.key(table)
      if (data.rows && (key!=='id' || rows.some(r=>r.id!=null))) unique(rows,key,label)
      for (const k of ['legacyId','sourceSlot'])
        if (Object.hasOwn(templates,table) && rows.some(r=>r[k]!=null)) unique(rows,k,label)
      for (const row of rows) {
        const at = label+' · '+(row[key] ?? '')
        if (data.rows && row[key]!==this.keys.get(row)) throw Error(at+' 的固定编号不能修改')
        validateNumbers(row,at)
        const nonnegative = table===ITEMS ? ['price','displayPrice','heal'] : table===SKILLS ? ['cost','power']
          : table==='system/new-game' ? ['gold','food','experience','sp','maximumSp'] : []
        for (const field of nonnegative) if (row[field]!=null && (!Number.isSafeInteger(row[field]) || row[field]<0))
          throw Error(at+' 的 '+field+' 需要非负整数')
        if (table===ACTORS) {
          for (const [k,n] of Object.entries(row.stats ?? {}))
            if (['strength','intelligence','agility'].includes(k) && (!Number.isInteger(n) || n<0 || n>255))
              throw Error(at+' 的武力、智力和敏捷应为 0 到 255 的整数')
          if (row.levelRange?.[0]>row.levelRange?.[1]) throw Error(at+' 的最低等级不能超过最高等级')
          if (this.tables.has(VISUALS) && !this.find(VISUALS,row.visualId)) throw Error(at+' 请选择角色图像')
          if (row.growth?.profiled && (!row.referenceProfile || !this.find('actors/soldier-curves',row.growth.curveId)))
            throw Error(at+' 缺少成长曲线或参考属性')
        }
        if (table==='inventory/loot-groups' && (row.weights?.length!==row.slots?.length ||
            row.weights?.reduce((a,b)=>a+b,0)!==64)) throw Error(at+' 的权重应与掉落栏一一对应，合计为 64')
        if (table==='events/map-events' && (!Array.isArray(row.pages) || !Array.isArray(row.anchors)))
          throw Error(at+' 缺少事件页或锚点')
      }
    }
    if (this.tables.has(LOADS) && (this.dirty.has(ACTORS) || this.dirty.has(LOADS))) {
      const enemies = unique(this.rows(LOADS).filter(r=>r.usage==='enemy'),'actorId','敌方装备')
      for (const row of this.related(ACTORS)) if (!enemies.has(row.id)) throw Error(row.id+' 缺少敌方装备')
    }
    character.validate(this)
    campaign.validate(this)
    require('./split-validate.cjs').validate(this)
  }

  save() {
    this.validate()
    const edits = []
    for (const table of this.dirty) {
      const {originalText,data} = this.file(table)
      if (JSON.stringify(parse(originalText))!==JSON.stringify(data))
        edits.push({table,originalText,newText:JSON.stringify(data,null,2)+'\n'})
    }
    storage.saveTables(this.path,edits)
    for (const {table,newText} of edits) this.file(table).originalText = newText
    this.dirty.clear()
  }
}

module.exports = {create:workPath=>new SplitDatabase(workPath)}
