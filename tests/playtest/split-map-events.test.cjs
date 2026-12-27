'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const zip = require('../../app/assets/project-zip.cjs')
const storage = require('../../app/assets/project-storage.cjs')
const database = require('../../app/assets/split-database.cjs')
const {session} = require('../../app/assets/split-map-events.cjs')
const {generate} = require('../../app/assets/project-bake.cjs')

const MAP = 'events/map-events'
const table = 'game/'+MAP+'.json'
const level = 'levels/town.ldtkl'
const index = 'baked/render-index.json'
const marker = {entityIid:'marker1',name:'起点',order:0,enabled:true,pages:[],
  anchors:[{role:'start',key:'startHere'}],legacy:{kind:'PlayerStart'}}
const mapEntity = iid=>({iid,__identifier:'MapEvent',__grid:[1,2],fieldInstances:[]})

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ldtk-map-v2-'))
  const file = path.join(dir,'map.ldtk')
  const manifest = {format:'ldtk-zip',version:2,project:'project.ldtk',game:'game/runtime.json'}
  const header = {iid:'town',identifier:'Town',worldX:0,worldY:0,pxWid:128,pxHei:128,externalRelPath:level,layerInstances:null}
  const project = {iid:'project',defs:{tilesets:[]},externalLevels:true,levels:[header]}
  const layer = {iid:'layer',__type:'Entities',__identifier:'Events',__gridSize:16,
    entityInstances:[mapEntity('marker1'),mapEntity('bare')]}
  const entries = new Map([
    [manifest.project,JSON.stringify(project)],
    [manifest.game,JSON.stringify({version:1,modules:['core'],tables:[MAP,'system/new-game']})],
    [level,JSON.stringify({...header,externalRelPath:null,layerInstances:[layer]})],
    [table,JSON.stringify({version:1,rows:[marker],extension:true})],
    ['game/system/new-game.json',JSON.stringify({version:1,data:{startId:'startHere'}})],
    [index,'{}']
  ])
  zip.pack(file,entries,manifest)
  const mount = storage.create(file)
  t.after(()=>{mount.close(); fs.rmSync(dir,{recursive:true,force:true})})
  const actions = []
  function persist(iid,action,published) {
    actions.push(action)
    if (action!=='update') {
      const body = mount.readLevel('town')
      const entities = body.layerInstances[0].entityInstances
      if (action==='create') entities.push(mapEntity(iid))
      else entities.splice(entities.findIndex(e=>e.iid===iid),1)
      assert.equal(published(),false)
      mount.save(file,JSON.stringify({...project,levels:[body]}))
      assert.equal(published(),true)
    }
    return true
  }
  function open(iid,save=persist) {
    const ids = mount.readLevel('town').layerInstances[0].entityInstances.map(e=>e.iid)
    return session({iid,ids,split:database.create(mount.workPath),persist:save,x:1,y:2,level:'Town'})
  }
  function read() {
    const reader = zip.open(file)
    try {
      const get = name=>JSON.parse(reader.read(name))
      const map = get(table)
      assert.equal(map.extension,true)
      assert.ok(!reader.names().includes('game/events.json'))
      assert.deepEqual(get(index),generate(reader,get(manifest.project),()=>get(level)))
      return {rows:map.rows,ids:get(level).layerInstances[0].entityInstances.map(e=>e.iid)}
    } finally {reader.close()}
  }
  return {file,open,read,actions,persist,mounted:()=>fs.readFileSync(path.join(path.dirname(mount.workPath),table),'utf8')}
}

test('V2 map creation and deletion pack the entity, table and render index once each',async t=>{
  const {open,actions,read} = fixture(t)
  const model = open('added')
  const pack = t.mock.method(zip,'pack')
  assert.equal(model.existing,false)
  assert.equal(model.event.pages[0].trigger,'Search')
  model.event.pages[0].commands.push({type:'ShowText',text:'调查'})
  await model.save(model.event)
  assert.equal(pack.mock.callCount(),1)
  assert.deepEqual(read(),{rows:[marker,model.event],ids:['marker1','bare','added']})
  await model.save({...model.event,name:'改名'})
  assert.equal(open('added').event.name,'改名')
  await model.remove()
  assert.equal(pack.mock.callCount(),3)
  assert.deepEqual(read(),{rows:[marker],ids:['marker1','bare']})
  assert.deepEqual(actions,['create','update','remove'])
})

test('V2 map sessions preserve zero-page markers, reject anchor deletion and reuse unconfigured IIDs',async t=>{
  const {open,read,actions} = fixture(t)
  const point = open('marker1')
  assert.deepEqual(point.event,marker)
  await assert.rejects(point.remove(),/引用/)
  await assert.rejects(point.save({...point.event,enabled:false}),/起点/)
  await assert.rejects(point.save({...point.event,anchors:[]}),/起点/)
  await point.save({...point.event,note:'保留空页'})
  const bare = open('bare')
  assert.equal(bare.existing,true)
  await bare.save(bare.event)
  assert.deepEqual(read(),{rows:[{...marker,note:'保留空页'},bare.event],ids:['marker1','bare']})
  assert.deepEqual(actions,['update','update'])
})

test('V2 cancelled or failed placement restores the mounted table and allows retry',async t=>{
  const {file,open,read,mounted,persist} = fixture(t)
  const bytes = fs.readFileSync(file), initial = mounted()
  let cancel = true
  const model = open('fresh',(...args)=>cancel ? false : persist(...args))
  await assert.rejects(model.save(model.event),/未保存/)
  assert.equal(mounted(),initial)
  cancel = false
  const rename = fs.renameSync
  const failure = t.mock.method(fs,'renameSync',(from,to)=>{
    if (to===file) throw Error('disk full')
    rename(from,to)
  })
  await assert.rejects(model.save(model.event),/disk full/)
  failure.mock.restore()
  assert.equal(mounted(),initial)
  assert.deepEqual(fs.readFileSync(file),bytes)
  await model.save(model.event)
  assert.deepEqual(read().ids,['marker1','bare','fresh'])
})

test('V2 direct map saves cannot remove the active landing of another transfer',async t=>{
  const {open,read} = fixture(t)
  const point = open('marker1')
  point.event.anchors.push({role:'landing',key:'arrival'})
  await point.save(point.event)
  const gate = open('bare')
  gate.event.pages[0].commands.push({type:'Transfer',levelIid:'town',entityIid:'marker1'})
  await gate.save(gate.event)
  const update = open('marker1')
  update.event.anchors.pop()
  await assert.rejects(update.save(update.event),/落点/)
  assert.deepEqual(read().rows,[point.event,gate.event])
})

test('V2 rejects invalid and conflicting drafts before touching map entities',async t=>{
  const {open,actions,read} = fixture(t)
  const old = open('additional')
  await assert.rejects(old.save({...old.event,entityIid:'other'}),/编号/)
  await assert.rejects(old.save({...old.event,order:NaN}),/整数/)
  const first = open('bare')
  await first.save(first.event)
  await assert.rejects(old.save(old.event),/已更新/)
  assert.deepEqual(actions,['update'])
  assert.deepEqual(read().rows,[marker,first.event])
})

test('V2 refuses concurrent map writes and keeps both records after a post-save failure',async t=>{
  const {open,read,persist,mounted} = fixture(t)
  const other = open('bare')
  const first = open('busy',async (iid,action,published)=>{
    if (action==='update') return persist(iid,action,published)
    await assert.rejects(other.save(other.event),/正在保存地图事件/)
    persist(iid,action,published)
    throw Error('optional export failed')
  })
  await first.save(first.event)
  const saved = read()
  assert.deepEqual(saved,{rows:[marker,first.event],ids:['marker1','bare','busy']})
  assert.deepEqual(JSON.parse(mounted()).rows,saved.rows)
  await first.save({...first.event,note:'继续编辑'})
  assert.equal(open('busy').event.note,'继续编辑')
})
