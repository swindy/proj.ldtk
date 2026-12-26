const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const storage = require('../../app/assets/project-storage.cjs')
const zip = require('../../app/assets/project-zip.cjs')
const {DatabaseModel, Events, MapEvents} = require('./rpg-haxe.cjs')

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'LDtk 存档-'))
  const file = path.join(dir,'地图.ldtk')
  const project = {iid:'world',defs:{tilesets:[]},levels:[
    {identifier:'Town',iid:'town',layerInstances:[{entityInstances:[]}]}
  ]}
  const session = storage.create()
  session.save(file,JSON.stringify(project))
  t.after(()=>{
    session.close()
    fs.rmSync(dir,{recursive:true,force:true})
  })
  return {dir,file,project,session}
}

test('new projects, imported images, save-as, standard export and reopen are self contained',t=>{
  const {dir,file,project,session} = fixture(t)
  const image = path.join(dir,'同名.png')
  fs.writeFileSync(image,'old')
  project.defs.tilesets.push({relPath:session.importFile(image)})
  fs.writeFileSync(image,'new')
  project.levels[0].bgRelPath = session.importFile(image)
  fs.unlinkSync(image)
  const copy = path.join(dir,'copy.ldtk')
  session.save(copy,JSON.stringify(project))
  session.close()
  assert.equal(fs.existsSync(session.workPath),false)
  assert.deepEqual(fs.readdirSync(dir).sort(),['copy.ldtk','地图.ldtk'])
  assert.deepEqual(JSON.parse(storage.readMain(file)).defs.tilesets,[])
  const exported = storage.exportJson(copy,dir)
  const data = JSON.parse(storage.readMain(exported))
  const read = name=>fs.readFileSync(path.join(path.dirname(exported),name),'utf8')
  assert.equal(read(data.defs.tilesets[0].relPath),'old')
  assert.equal(read(data.levels[0].bgRelPath),'new')
  assert.equal(JSON.parse(read(data.levels[0].externalRelPath)).iid,'town')
  assert.equal(path.dirname(data.levels[0].externalRelPath),path.parse(exported).name)
  assert.throws(()=>storage.exportJson(copy,dir),/EEXIST/)
  const reopened = storage.create(copy)
  reopened.close()
})

test('database and event saves persist in ZIP, including an entity and binding saved together',async t=>{
  const {file,dir,project,session} = fixture(t)
  const p = session.workPath
  const db = new DatabaseModel(p)
  db.data.actors[0].name='测试角色'
  db.save()
  const layer = project.levels[0].layerInstances[0]
  const model = MapEvents.session({path:p,level:'Town',levelIid:'town',iid:'actor',
    x:0,y:0,rows:[],persist:async(iid,action)=>{
      assert.equal(action,'create')
      layer.entityInstances.push({iid,__identifier:'MapEvent'})
      session.save(file,JSON.stringify(project))
      const reader = zip.open(file)
      try {
        assert.ok(JSON.parse(reader.read('game/events.json')).bindings.actor)
        assert.equal(JSON.parse(reader.read('levels/town.ldtkl')).layerInstances[0].entityInstances[0].iid,iid)
      } finally {reader.close()}
    }})
  await model.save(model.event)
  const lib = Events.load(p)
  lib.events[0].name='仅改事件'
  Events.save(p,lib)
  assert.deepEqual(fs.readdirSync(dir),['地图.ldtk'])
  session.close()
  const reopened = storage.create(file)
  try {
    Events.beforePlay(reopened.workPath)
    assert.equal(Events.load(reopened.workPath).events[0].name,'仅改事件')
    assert.equal(new DatabaseModel(reopened.workPath).data.actors[0].name,'测试角色')
  } finally {reopened.close()}
})

test('concurrent editor and failed sidecar saves preserve the latest archive',t=>{
  const {file,session,project} = fixture(t)
  const stale = storage.create(file)
  t.after(()=>stale.close())
  project.levels[0].identifier='After'
  session.save(file,JSON.stringify(project))
  const latest = fs.readFileSync(file)
  const db = new DatabaseModel(stale.workPath)
  assert.throws(()=>db.save(),/另存/)
  assert.equal(fs.existsSync(path.join(path.dirname(stale.workPath),'game/database.json')),false)
  assert.throws(()=>stale.save(file,JSON.stringify(project)),/另存/)
  project.levels[0].bgRelPath='missing.png'
  assert.throws(()=>session.save(file,JSON.stringify(project)),/missing.png/)
  assert.deepEqual(fs.readFileSync(file),latest)
})
