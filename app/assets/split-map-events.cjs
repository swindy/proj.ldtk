'use strict'

const {saveMapEvent} = require('./project-storage.cjs')
const {blankPage,validate,createValidator} = require('./split-events.cjs')
const {validateAnchors} = require('./split-campaign.cjs')
const MAP = 'events/map-events'

function checkRemoval(db,iid,event) {
  // LDtk validates its own EntityRefs. V2 programs and origin tables may
  // additionally reference an instance directly or via its named anchors.
  const refs = new Set([iid])
  for (const anchor of event?.anchors ?? []) if (anchor.key) refs.add(anchor.key)
  const prose = new Set(['name','label','text','description','note','originalName','styleName'])
  function linked(value) {
    if (typeof value==='string') return refs.has(value)
    if (!value || typeof value!=='object') return false
    return Object.keys(value).some(key=>key===iid || !prose.has(key) && linked(value[key]))
  }
  for (const table of db.tables)
    if (db.rows(table).some(row=>row!==event && linked(row)))
      throw Error('请先解除 '+table+' 中对该事件或锚点的引用')
}

// An existing MapEvent can be unconfigured. It owns an IID already and must
// never cause a second entity to be placed on first Apply.
function session(o) {
  const {split:db,iid} = o
  const file = db.file(MAP)
  if (!iid || !Array.isArray(file.data.rows)) throw Error('地图事件实例或分表无效')
  let existing = o.ids.includes(iid)
  let index = file.rows.findIndex(r=>r.entityIid===iid)
  if (!existing && index>=0) throw Error('地图事件编号已被使用')
  if (index>=0 && file.rows.some((row,i)=>i!==index && row.entityIid===iid))
    throw Error('地图事件编号重复 · '+iid)
  const event = index>=0 ? JSON.parse(JSON.stringify(file.rows[index])) : {
    entityIid:iid, name:'新地图事件', note:'', tags:[], enabled:true,
    order:0, anchors:[], pages:[blankPage()]
  }
  async function commit(draft) {
    if (draft) {
      if (draft.entityIid!==iid) throw Error('地图事件的实体编号不能修改')
      validate(draft,false,db)
    } else {
      if (!existing) throw Error('地图事件尚未创建')
      checkRemoval(db,iid,file.rows[index])
    }
    const rows = file.rows.slice()
    const action = !draft ? 'remove' : existing ? 'update' : 'create'
    if (!draft) {
      if (index>=0) rows.splice(index,1)
    } else if (index<0) rows.push(draft)
    else rows[index] = draft
    validateAnchors(db,rows)
    // A direct map edit bypasses the database's batch validation. Recheck
    // incoming transfers against the proposed anchors before publishing.
    const previous = file.rows[index]
    if (previous?.anchors?.some(a=>a.role==='landing' || a.role==='return') &&
        (previous.enabled!==draft?.enabled || JSON.stringify(previous.anchors)!==JSON.stringify(draft?.anchors))) {
      const preview = {path:db.path,related:key=>key===MAP ? rows : db.related(key)}
      const check = createValidator(preview)
      for (const common of [false,true]) for (const row of common ? db.related('events/common-events') : rows) {
        try { check(row,common) }
        catch (e) { throw Error((row.name || row.id || row.entityIid)+' · '+e.message) }
      }
    }
    const newText = JSON.stringify({...file.data,rows},null,2)+'\n'
    await saveMapEvent(db.path,{table:MAP,originalText:file.originalText,newText},action,
      published=>o.persist(iid,action,published))
    file.data.rows = file.rows = rows
    file.originalText = newText
    existing = !!draft
    if (existing) db.keys.set(draft,iid)
    if (existing && index<0) index = rows.length-1
    return true
  }
  return {
    split:db, common:false, event, existing, level:o.level, x:o.x, y:o.y,
    atlas:o.atlas, save:commit, remove:()=>commit(null), onClose:o.onClose
  }
}

module.exports = {session}
