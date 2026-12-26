'use strict'

const fs = require('node:fs')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const api = require('./events.cjs')
const field = (row,key) => row?.fieldInstances?.find(f=>f.__identifier===key)?.__value

function findAtlas(o) {
  const dir = path.dirname(o.path)
  const runtime = require('./playtest.cjs').settings(o.settingsDir,o.projectIid,o.path).get()
  const paths = o.atlasPath ? [path.resolve(dir,o.atlasPath)] : [
    path.join(dir,'atlas/actors.png'),process.env.TUN_ACTORS,
    runtime && path.resolve(path.dirname(runtime.exe),'../../../build/village/atlas/actors.png'),
    path.resolve(__dirname,'../../../TunShiTianDi.Godot/assets/resources/Rom/characters_walk.png')
  ]
  return paths.find(f=>{
    if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile()) return false
    const bytes = fs.readFileSync(f)
    return bytes.length>=24 && bytes.readUInt32BE(0)===0x89504e47 &&
      bytes.readUInt32BE(16)===1536 && bytes.readUInt32BE(20)===240
  })
}

function uses(commands,id) {
  return commands.some(c=>c.type==='Common' && c.id===id ||
    c.type==='If' && (uses(c.yes,id) || uses(c.no,id)))
}

// A map click owns one binding. Shared library events are copied on first edit.
function session(o) {
  const {path:p,iid,x,y,level,levelIid} = o
  const current = () => api.drafts.get(p) || api.load(p)
  let data = current(), rows = o.rows
  const atlas = findAtlas(o)
  const original = rows.find(r=>r.iid===iid)
  const direct = field(original,'eventId')
  const prior = direct || data.bindings[iid]
  const template = data.events.find(e=>e.id===prior)
  const shared = (d,id) => Object.entries(d.bindings).some(([key,v])=>key!==iid && v===id) ||
    rows.some(r=>r.iid!==iid && field(r,'eventId')===id) ||
    d.events.some(e=>e.id!==id && e.pages.some(page=>uses(page.commands,id)))
  const cloneBinding = prior && shared(data,prior)
  const legacy = original && original.__identifier!=='MapEvent'
  let id = prior
  if (!prior || cloneBinding) {
    id = 'map_'+iid
    while (data.events.some(e=>e.id===id)) id = 'map_'+require('node:crypto').randomUUID()
  }
  const names = new Set(data.events.map(e=>e.name))
  let number = 1
  while (names.has('EV'+String(number).padStart(3,'0'))) number++
  const event = template ? JSON.parse(JSON.stringify(template)) : {
    version:1,name:legacy ? original.__identifier : 'EV'+String(number).padStart(3,'0'),note:'',
    pages:[{trigger:'ActionButton',conditions:[],commands:[],priority:legacy?'same':'below'}]
  }
  event.id = id
  if (legacy) for (const page of event.pages) {
    page.priority ??= 'same'
    if (!Object.hasOwn(page,'graphic'))
      page.graphic = {characterId:field(original,'characterId')??0,direction:field(original,'direction')??'down'}
  }

  let copiedAtlas = false
  async function persist(draft) {
    if (JSON.stringify(data)!==JSON.stringify(current())) throw Error('事件库已更新，请重新打开事件')
    if (direct && (cloneBinding || !draft)) throw Error('请先在实体属性中解除 eventId 引用')
    const next = JSON.parse(JSON.stringify(data))
    const row = rows.find(r=>r.iid===iid)
    const action = !row ? 'create' : !draft && !legacy ? 'remove' : 'update'
    let updated = rows
    if (draft) {
      if (action==='create')
        updated = [...rows,{level,levelIid,iid,__identifier:'MapEvent',__grid:[x,y],fieldInstances:[]}]
      const index = next.events.findIndex(e=>e.id===id)
      if (index<0) next.events.push(draft)
      else next.events[index] = draft
      if (!direct) next.bindings[iid] = id
    } else {
      delete next.bindings[iid]
      if (action==='remove') updated = rows.filter(r=>r.iid!==iid)
      if (!shared(data,id)) next.events = next.events.filter(e=>e.id!==id)
    }

    const staged = api.stage(p,next,updated)
    try {
      let importPath = null
      if (atlas && !o.atlasPath && draft?.pages.some(page=>page.graphic)) {
        importPath = 'atlas/actors.png'
        const dest = path.resolve(path.dirname(p),importPath)
        if (atlas!==dest && !copiedAtlas) {
          fs.mkdirSync(path.dirname(dest),{recursive:true})
          fs.copyFileSync(atlas,dest,fs.constants.COPYFILE_EXCL)
          copiedAtlas = true
        }
      }
      await o.persist(iid,action,importPath)
      if (importPath) o.atlasPath = importPath
      data = next
      rows = updated
      staged.commit()
    } catch (error) {
      staged.cancel()
      throw error
    }
  }
  return {
    event,db:api.database(p),events:data.events,rows,level,x,y,legacy,
    atlas:atlas ? pathToFileURL(atlas).href : null,
    existing:!!(template || original && !legacy),
    save:persist,remove:()=>persist(null),onClose:o.onClose
  }
}
// The editor has no save-game state. Preview the first page with an image.
function previews(p) {
  const data = api.drafts.get(p) || api.load(p)
  const events = new Map(data.events.map(e=>[e.id,e.pages.find(page=>page.graphic)?.graphic]))
  const images = Object.create(null)
  for (const [iid,id] of Object.entries(data.bindings)) {
    const graphic = events.get(id)
    if (!graphic || !Number.isInteger(graphic.characterId) || graphic.characterId<0 || graphic.characterId>239) continue
    const frame = {down:0,up:2,left:4,right:4}[graphic.direction]
    if (typeof frame==='number') images[iid] = {
      tile:graphic.characterId*6+frame,flip:graphic.direction==='left'
    }
  }
  return images
}
function open(doc,options) {
  return require('./map-event-dialog.cjs').open(doc,session(options))
}
module.exports = {open,session,previews}
