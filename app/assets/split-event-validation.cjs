'use strict'

const fs = require('node:fs')
const storage = require('./project-storage.cjs')
const {summarize} = require('./project-entities.cjs')
const spec = require('./events-v1.json')
const MAP = 'events/map-events', COMMON = 'events/common-events'
const ACTORS = 'actors/actors', FLAGS = 'events/flags', DIALOGUES = 'text/dialogues'

// A level with no entities is still a valid ReturnLevel condition. Prefer the
// compact index. An external edit can add a bound event without updating it.
function targets(db) {
  const events = new Map(db.related(MAP).map(e=>[e.entityIid,e]))
  const listed = new Map()
  for (const row of events.values()) if (row.levelIid) {
    if (!listed.has(row.levelIid)) listed.set(row.levelIid,[])
    listed.get(row.levelIid).push(row.entityIid)
  }
  if (!db.path || !fs.existsSync(db.path))
    return [...listed].flatMap(([levelIid,ids])=>ids.map(entityIid=>({
      levelIid,entityIid,levelName:levelIid,name:events.get(entityIid).name || entityIid
    })))
  const project = JSON.parse(fs.readFileSync(db.path,'utf8').replace(/^\uFEFF/,''))
  const levels = project.levels?.length ? project.levels : (project.worlds ?? []).flatMap(w=>w.levels)
  const targetFields = new Map((project.defs?.entities ?? []).map(e=>[
    e.identifier,e.fieldDefs?.find(f=>f.identifier==='targets')?.uid
  ]))
  const result = []
  const slots = new Map()
  for (const level of levels) {
    const levelIid = level.iid, levelName = level.identifier || levelIid
    let rows = storage.entityRows(db.path,levelIid)
    if (!rows || listed.get(levelIid)?.some(id=>!rows.some(e=>e.iid===id))) {
      const body = storage.readLevel(db.path,level)
      rows = storage.entityRows(db.path,levelIid) ?? summarize(body) ?? []
    }
    if (!rows.length) result.push({levelIid,levelName,entityIid:null,name:''})
    for (const row of rows) {
      const event = events.get(row.iid)
      const name = event?.name || row.__identifier || row.iid
      const anchors = event?.enabled===false ? [] : event?.anchors ?? []
      const spawn = row.__identifier==='SpawnPoint'
      const landing = spawn || anchors.some(a=>a.role==='landing')
      const returnKeys = anchors.filter(a=>a.role==='return').map(a=>a.key)
      const item = {levelIid,levelName,entityIid:row.iid,name,spawn,landing,returnKeys}
      result.push(item)
      const field = targetFields.get(row.__identifier)
      if (field!=null && row.refs && (!row.refs.length || row.refFields))
        slots.set(item,row.refs.filter((id,i)=>row.refFields[i]===field))
    }
  }
  const destinations = new Map(result.map(r=>[r.entityIid,r.levelIid]))
  for (const [row,ids] of slots) row.slots = ids.map(entityIid=>({entityIid,levelIid:destinations.get(entityIid)}))
  return result
}

// V2 table instructions which the game converts before applying the event
// protocol. Keep the original objects intact, including both transfer shapes.
const commands = {...spec.commands,
  ShowDialogue:{dialogueId:'string'}, CallCommon:spec.commands.Common, SetFlag:{id:'string',value:'bool'}}
const conditions = {...spec.conditions,Flag:{id:'string',value:'bool'}}
const lists = {commands:'command',conditions:'condition',branches:'conditions',choices:'string',
  strings:'string',directions:'direction',returnPoints:'returnPoint'}
const references = {itemId:'inventory/items',actorId:ACTORS,troopId:'battle/troops',shopId:'inventory/shops'}
const integer = n=>Number.isInteger(n) && n>=-2147483648 && n<=2147483647
const string = s=>typeof s==='string' && !!s.trim()
const types = {
  string,int:integer,nonnegative:n=>integer(n) && n>=0,
  randomMax:n=>integer(n) && n>=0 && n<2147483647,
  partyCount:n=>integer(n) && n>=1 && n<=7,percent:n=>integer(n) && n>=1 && n<=100,
  bool:b=>typeof b==='boolean',direction:s=>['up','down','left','right'].includes(s),
  effect:s=>['flash','shake','fadeIn','fadeOut','tint'].includes(s),
  color:s=>string(s) && /^#[0-9A-Fa-f]{6}$/.test(s),duration:n=>integer(n) && n>=1 && n<=36000,
  opacity:n=>Number.isFinite(n) && n>=0 && n<=1,
  picture:s=>string(s) && s.endsWith('.png') && !/[\\:\x00]/.test(s) &&
    s.split('/').every(part=>part && part!=='.' && part!=='..')
}

// One snapshot per validation pass. Draft edits in any tab are visible on
// the next pass, and walking all pages requires only one entity index.
function createValidator(db) {
  const indexes = new Map()
  function reference(table,id,path) {
    if (!indexes.has(table)) indexes.set(table,new Map(db.related(table).map(row=>[row.id,row])))
    const row = indexes.get(table).get(id)
    if (!row) throw Error(path+' 引用无效 · '+table+' · '+id)
    return row
  }
  let levels,entities,sourceIid
  function target(levelIid,entityIid,path) {
    if (!levels) {
      const rows = targets(db)
      levels = new Set(rows.map(r=>r.levelIid))
      entities = new Map(rows.filter(r=>r.entityIid).map(r=>[r.entityIid,r]))
    }
    if (levels.size && levelIid!=null && !levels.has(levelIid)) throw Error(path+' 关卡不存在 · '+levelIid)
    if (levels.size && entityIid!=null && (!entities.has(entityIid) || levelIid!=null && entities.get(entityIid).levelIid!==levelIid))
      throw Error(path+' 实体不存在或不属于目标关卡 · '+entityIid)
    return entities.get(entityIid)
  }
  function landing(ref,path) {
    const row = target(ref.levelIid,ref.entityIid,path)
    if (!row || row.spawn || row.landing==null) return
    if (ref.anchorKey==null ? !row.landing : !row.returnKeys.includes(ref.anchorKey))
      throw Error(path+' 实体缺少已启用的落点或返回锚点 · '+row.name)
  }
  function check(v,type,path,depth=0) {
    if (depth>32) throw Error(path+' 嵌套超过 32 层')
    const child = (key,t)=>check(v?.[key],t,path+'.'+key,depth+1)
    if (Object.hasOwn(types,type)) {
      if (!types[type](v)) throw Error(path+' 值无效 · '+type)
    } else if (Object.hasOwn(lists,type)) {
      if (!Array.isArray(v) || (!v.length && ['choices','directions','branches'].includes(type)))
        throw Error(path+' 列表无效')
      v.forEach((_,i)=>child(i,lists[type]))
    } else if (type==='returnPoint') {
      child('levelIid','string')
      if (v.point!=null) {
        check(v.point.x,'nonnegative',path+'.point.x',depth+1)
        check(v.point.y,'nonnegative',path+'.point.y',depth+1)
        check(v.point.direction,'direction',path+'.point.direction',depth+1)
      } else {
        child('entityIid','string')
        if (v.anchorKey!=null) child('anchorKey','string')
      }
      if (v.point==null) landing(v,path)
      else target(v.levelIid,null,path)
    } else if (type==='window') {
      for (const key of ['x','y','width','height']) child(key,'nonnegative')
      if (!v.width || !v.height || v.width+v.x>256 || v.height+v.y>240) throw Error(path+' 对话框超出画面')
    } else if (type==='command' || type==='condition') {
      const shapes = type==='command' ? commands : conditions
      if (!string(v?.type) || !Object.hasOwn(shapes,v.type)) throw Error(path+' 未支持的'+(type==='command'?'指令':'条件')+' · '+v?.type)
      const slot = v.type==='Transfer' && v.targetSlot!=null
      const shape = slot ? commands.TransferSlot : shapes[v.type]
      for (let [key,kind] of Object.entries(shape)) {
        if (kind.endsWith('?')) {
          if (!Object.hasOwn(v,key)) continue
          kind = kind.slice(0,-1)
        }
        if (slot && key==='slot') key = 'targetSlot'
        child(key,kind)
        if (Object.hasOwn(references,key)) reference(references[key],v[key],path+'.'+key)
      }
      switch (v.type) {
        case 'CallCommon': case 'Common':
          if (v.args!=null) throw Error(path+' 调用公共事件不支持参数')
          reference(COMMON,v.id,path+'.id')
          break
        case 'ShowDialogue': {
          const dialogue = reference(DIALOGUES,v.dialogueId,path+'.dialogueId')
          if (dialogue.eventId!=null) reference(COMMON,dialogue.eventId,path+'.eventId')
          else check(dialogue.text,'string',path+'.dialogue.text')
          break
        }
        case 'Roster':
          for (const id of v.protectedActors ?? []) reference(ACTORS,id,path+'.protectedActors')
          break
        case 'Flag': case 'SetFlag': reference(FLAGS,v.id,path+'.id'); break
        case 'SourceEntity': target(null,v.entityIid,path); break
        case 'ReturnLevel': target(v.levelIid,null,path); break
        case 'Transfer': case 'TransferSlot': case 'ReturnToParent':
          if (slot || v.type==='TransferSlot') {
            const index = slot ? v.targetSlot : v.slot
            if (index<0) throw Error(path+' 传送目标需要非负整数槽位')
            if (v.levelIid!=null || v.entityIid!=null) throw Error(path+' 传送槽位与指定实体不能同时设置')
            // Common events have no fixed source. Resolve slots only when a
            // map event already has an indexed LDtk targets field.
            const slots = sourceIid && target(null,sourceIid,path)?.slots
            if (slots) {
              if (!slots[index]) throw Error(path+' 地图实体未配置传送槽位 · '+index)
              landing(slots[index],path)
            }
          } else if (v.type==='Transfer') landing(v,path)
          transferRules(v,path,depth)
          break
      }
    } else throw Error(path+' 未知事件参数类型 · '+type)
  }
  function transferRules(command,path,depth) {
    function switches(value,at) {
      if (value==null) return
      if (typeof value!=='object' || Array.isArray(value) || Object.entries(value).some(([k,v])=>!string(k) || typeof v!=='boolean'))
        throw Error(at+' 开关设置无效')
    }
    switches(command.setSwitches,path)
    if (command.arrivalRules==null) return
    if (!Array.isArray(command.arrivalRules)) throw Error(path+' 到达规则需要列表')
    for (const [i,rule] of command.arrivalRules.entries()) {
      const at = path+'.arrivalRules.'+i
      if (!rule || typeof rule!=='object' || Array.isArray(rule)) throw Error(at+' 到达规则无效')
      if (rule.conditions!=null) check(rule.conditions,'conditions',at+'.conditions',depth+1)
      if (rule.toLevelIid!=null) {
        check(rule.toLevelIid,'string',at+'.toLevelIid')
        target(rule.toLevelIid,null,at)
      }
      if (rule.redirect!=null) {
        check(rule.redirect.levelIid,'string',at+'.redirect.levelIid')
        check(rule.redirect.entityIid,'string',at+'.redirect.entityIid')
        landing(rule.redirect,at)
      }
      for (const key of ['x','y','dx','dy','sourceYBelow']) if (Object.hasOwn(rule,key)) check(rule[key],'int',at+'.'+key)
      for (const key of ['direction','entryDirection']) if (Object.hasOwn(rule,key)) check(rule[key],'direction',at+'.'+key)
      switches(rule.setSwitches,at)
      if (rule.deploy!=null) {
        const d = rule.deploy
        check(d.entityIid,'string',at+'.deploy.entityIid')
        check(d.direction,'direction',at+'.deploy.direction')
        check(d.candidates,'choices',at+'.deploy.candidates')
        for (const id of [d.entityIid,...d.candidates]) target(null,id,at+'.deploy')
      }
    }
  }
  function validatePage(page) {
    if (!spec.triggers.includes(page?.trigger)) throw Error('触发条件无效')
    if (Object.hasOwn(page,'chanceOneIn') && (page.trigger!=='PlayerStep' || !integer(page.chanceOneIn) || page.chanceOneIn<1))
      throw Error('每步触发概率的分母必须是正整数，且仅适用于玩家移动一步')
    if (page.priority!=null && !['below','same','above'].includes(page.priority)) throw Error('优先级无效')
    if (page.range!=null && !['self','front'].includes(page.range)) throw Error('触发范围无效')
    if (page.facing!=null) check(page.facing,'direction','facing')
    for (const key of ['walkAnime','stepAnime','directionFix','through','enabled','pressOnly'])
      if (Object.hasOwn(page,key)) check(page[key],'bool',key)
    const g = page.graphic
    if (g?.tile!=null) {
      check(g.tile,'nonnegative','graphic.tile')
      if (g.source!=='levelTileset' || g.characterId!=null) throw Error('图块来源无效')
    } else if (g!=null) {
      if (!integer(g.characterId) || g.characterId<0 || g.characterId>239) throw Error('角色图像应为 0 到 239')
      check(g.direction,'direction','graphic.direction')
      if (g.walkSheet!=null) check(g.walkSheet,'picture','graphic.walkSheet')
      if (g.partyIndex!=null && (!integer(g.partyIndex) || g.partyIndex<0 || g.partyIndex>=7)) throw Error('队伍索引无效')
    }
    const m = page.movement
    if (m!=null && m.type!=='fixed') {
      if (!['random','approach','custom'].includes(m.type)) throw Error('移动类型无效')
      if (!integer(m.speed) || m.speed<1 || m.speed>6 || !integer(m.frequency) || m.frequency<1 || m.frequency>5)
        throw Error('移动速度或频率无效')
      if (m.type==='custom' || m.route?.length) check(m.route,'directions','movement.route')
    }
    check(page.conditions ?? [],'conditions','conditions')
    check(page.commands,'commands','commands')
  }
  return function validateEvent(event,common) {
    sourceIid = common ? null : event.entityIid
    if (common) {
      if (!string(event.id) || !/^[a-zA-Z0-9_-]+$/.test(event.id)) throw Error('公共事件编号无效')
      if (event.dialect!=null || event.mode==='query') throw Error('不支持脚本或查询类公共事件')
      if (event.pages==null) return check(event.program,'commands','program')
      if (!Array.isArray(event.pages) || event.program!=null || !event.pages.some(p=>p?.enabled!==false))
        throw Error('分页公共事件需至少一个启用的事件页，且不能同时设置 program')
    } else {
      if (!string(event.entityIid) || !Array.isArray(event.anchors) || !Array.isArray(event.pages))
        throw Error('地图事件缺少绑定、锚点或页面')
      if (!integer(event.order)) throw Error('执行顺序应为整数')
      if (event.placement!=null) {
        check(event.placement.group,'string','placement.group')
        check(event.placement.order,'nonnegative','placement.order')
      }
    }
    for (const [i,page] of event.pages.entries()) {
      try { validatePage(page) }
      catch (e) {
        e.pageIndex = i
        e.message = '第 '+(i+1)+' 页 · '+e.message
        throw e
      }
    }
  }
}

function validate(event,common,db) {
  createValidator(db)(event,common)
}

module.exports = {validate,createValidator,targets}
