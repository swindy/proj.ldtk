const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const storage = require('../../app/assets/project-storage.cjs')
const zip = require('../../app/assets/project-zip.cjs')
const {upgrade} = require('../../tools/upgrade-ldtk.cjs')
const {missingGameData} = require('../../app/assets/project-resources.cjs')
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

const defaultDatabase = fs.readFileSync(path.resolve(__dirname,'../../app/assets/database-v1.json'))
const emptyEvents = {version:1,events:[],bindings:{}}

function checkGameData(file,db=defaultDatabase,events=emptyEvents) {
  const reader = zip.open(file)
  try {
    assert.deepEqual(reader.read('game/database.json'),db)
    assert.deepEqual(JSON.parse(reader.read('game/events.json')),events)
  } finally {reader.close()}
}

test('first save, backup, save as and JSON conversion always package the RPG data',t=>{
  const {file,dir,session} = fixture(t)
  checkGameData(file)
  const backup = path.join(dir,'backup.ldtk')
  session.save(backup,undefined,true)
  checkGameData(backup)
  const copy = path.join(dir,'copy.ldtk')
  session.save(copy)
  checkGameData(copy)
  assert.ok(!fs.existsSync(path.join(dir,'game')))
  const json = storage.exportJson(copy,dir)
  const game = path.join(path.dirname(json),'game')
  assert.deepEqual(fs.readFileSync(path.join(game,'database.json')),defaultDatabase)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(game,'events.json'))),emptyEvents)
  const custom = Buffer.from(JSON.stringify({...JSON.parse(defaultDatabase),gold:999})+'\n')
  fs.writeFileSync(path.join(game,'database.json'),custom)
  fs.unlinkSync(path.join(game,'events.json'))
  const converted = path.join(dir,'converted.ldtk')
  assert.throws(()=>storage.create(json),/upgrade-ldtk/)
  upgrade(json,converted)
  checkGameData(converted,custom)
  assert.ok(!fs.existsSync(path.join(game,'events.json')))
})

test('opening a legacy file never repairs it, even with valid loose files beside it',t=>{
  const {dir,file,session} = fixture(t)
  session.close()
  const current = fs.readFileSync(file)
  fs.mkdirSync(path.join(dir,'game'))
  for(const name of ['game/database.json','game/events.json']) {
    fs.writeFileSync(path.join(dir,name),name.endsWith('database.json') ? defaultDatabase : JSON.stringify(emptyEvents))
    const old = Buffer.from(current.toString('latin1').replaceAll(name,name.replace('game/','gone/')),'latin1')
    fs.writeFileSync(file,old)
    for (const read of [storage.create,storage.readMain]) assert.throws(()=>read(file),/upgrade-ldtk/)
    assert.deepEqual(fs.readFileSync(file),old)
  }
  fs.writeFileSync(file,'{"levels":[]}')
  assert.throws(()=>storage.readMain(file),/upgrade-ldtk/)
  assert.throws(()=>storage.create(file),/upgrade-ldtk/)
})

test('missing working data stops the save without replacing the last good ZIP',t=>{
  const {file,session} = fixture(t)
  const before = fs.readFileSync(file)
  fs.unlinkSync(path.join(path.dirname(session.workPath),'game/database.json'))
  assert.throws(()=>session.save(file),/database.json/)
  assert.deepEqual(fs.readFileSync(file),before)
})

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
  assert.throws(()=>storage.readMain(exported),/upgrade-ldtk/)
  const data = JSON.parse(fs.readFileSync(exported))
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
  db.data.actors[0].name='未保存修改'
  assert.throws(()=>db.save(),/另存/)
  assert.deepEqual(fs.readFileSync(path.join(path.dirname(stale.workPath),'game/database.json')),defaultDatabase)
  assert.throws(()=>stale.save(file,JSON.stringify(project)),/另存/)
  project.levels[0].bgRelPath='missing.png'
  assert.throws(()=>session.save(file,JSON.stringify(project)),/missing.png/)
  assert.deepEqual(fs.readFileSync(file),latest)
})

function mounted(t,file) {
  const session = storage.create(file)
  t.after(()=>session.close())
  return session
}

test('only a requested body and its file fields are read, edits copy other levels and preserve unopened assets',t=>{
  const {dir,file,session,project} = fixture(t)
  session.close()
  const source = path.join(dir,'source.ldtk')
  fs.writeFileSync(path.join(dir,'atlas.png'),'tiles')
  fs.writeFileSync(path.join(dir,'portrait.bin'),'portrait')
  const field = {__type:'FilePath',__value:'portrait.bin'}
  const entity = {iid:'npc',__identifier:'NPC',fieldInstances:[field]}
  project.defs.tilesets.push({relPath:'atlas.png'})
  project.levels.push({identifier:'Village',iid:'v',worldX:501,custom:{n:42},layerInstances:[{entityInstances:[entity]}]})
  project.levels[0].worldX = 32
  storage.importProject(source,file,JSON.stringify(project))
  const active = mounted(t,file)
  const work = path.dirname(active.workPath)
  assert.deepEqual(fs.readdirSync(work).sort(),['game','project.ldtk'])
  assert.equal(active.levelPath('v'),'levels/v.ldtkl')
  assert.equal(active.levelPath('absent'),null)
  assert.deepEqual(active.entityRows('town'),[])
  assert.equal(storage.entityRows(active.workPath,'v')[0].iid,'npc')
  assert.deepEqual(active.stats(),{reads:0,copied:0,written:0})
  const town = active.readLevel('town')
  town.worldX = 512
  const snapshot = {...project,levels:[town,{iid:'v',externalRelPath:'stale.ldtkl'}]}
  active.save(file,JSON.stringify(snapshot))
  assert.deepEqual(active.stats(),{reads:1,copied:1,written:1})
  assert.ok(!fs.existsSync(path.join(work,'portrait.bin')))
  const index = JSON.parse(fs.readFileSync(active.workPath))
  assert.deepEqual(index,JSON.parse(storage.readMain(file)))
  assert.equal(index.levels[1].custom.n,42)
  assert.equal(index.levels[1].externalRelPath,'levels/v.ldtkl')
  assert.equal(index.levels[0].worldX,512)
  assert.ok(index.levels.every(level=>level.layerInstances===null))
  active.save(file)
  assert.deepEqual(active.stats(),{reads:1,copied:2,written:0})
  assert.equal(active.readLevel('town').worldX,512)
  assert.ok(!fs.existsSync(path.join(work,'atlas.png')))
  assert.equal(storage.readLevel(active.workPath,index.levels[1]).identifier,'Village')
  assert.equal(fs.readFileSync(path.join(work,'portrait.bin'),'utf8'),'portrait')
  assert.ok(!fs.existsSync(path.join(work,'levels')))
  const exported = storage.exportJson(file,dir)
  assert.ok(!fs.existsSync(path.join(path.dirname(exported),'editor/entities.json')))
  const header = JSON.parse(fs.readFileSync(exported)).levels[1]
  assert.throws(()=>storage.readLevel(exported,header),/upgrade-ldtk/)
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(exported),header.externalRelPath))).worldX,501)
})

test('atlas definitions and layers stay cold until requested, then hit, release, reload and save as',t=>{
  const {dir,file,session,project} = fixture(t)
  session.close()
  const atlas = 'atlas/村庄.png', other = 'atlas/cold.png'
  fs.mkdirSync(path.join(dir,'atlas'))
  const images = [atlas,other,'atlas/actors.png','atlas/portraits.png']
  for (const name of images) fs.writeFileSync(path.join(dir,name),name.repeat(100))
  project.defs.tilesets = [{relPath:atlas},...images.map(relPath=>({relPath}))]
  project.levels[0].layerInstances[0].__tilesetRelPath = atlas
  storage.importProject(path.join(dir,'source.ldtk'),file,JSON.stringify(project))
  const active = mounted(t,file)
  const local = name => path.join(path.dirname(active.workPath),name)
  const body = active.readLevel('town')
  for (const name of images) {
    assert.equal(active.hasAtlas(name),true)
    assert.equal(fs.existsSync(local(name)),false)
  }
  assert.deepEqual(active.atlasStats(),{reads:0,hits:0,released:0,resident:0})
  assert.equal(active.materializeAtlas(atlas),true)
  assert.equal(fs.readFileSync(local(atlas),'utf8'),atlas.repeat(100))
  assert.equal(storage.materializeAtlas(active.workPath,atlas),true)
  assert.deepEqual(active.atlasStats(),{reads:1,hits:1,released:0,resident:1})
  assert.equal(active.releaseAtlas(atlas),true)
  assert.equal(active.releaseAtlas(atlas),false)
  assert.equal(fs.existsSync(local(atlas)),false)
  body.worldX = 20
  const copy = path.join(dir,'copy.ldtk')
  active.save(copy,JSON.stringify({...JSON.parse(storage.readMain(file)),levels:[body]}))
  active.save(copy)
  for (const name of images) assert.equal(fs.existsSync(local(name)),false)
  assert.deepEqual(active.atlasStats(),{reads:1,hits:1,released:1,resident:0})
  assert.equal(active.materializeAtlas(atlas),true)
  assert.equal(storage.materializeAtlas(active.workPath,'atlas/actors.png'),true)
  assert.equal(storage.materializeAtlas(active.workPath,'atlas/portraits.png'),true)
  assert.equal(fs.existsSync(local(other)),false)
  assert.deepEqual(active.atlasStats(),{reads:4,hits:1,released:1,resident:3})
  const exported = storage.exportJson(copy,dir)
  for (const name of images)
    assert.equal(fs.readFileSync(path.join(path.dirname(exported),name),'utf8'),name.repeat(100))
  assert.equal(storage.materializeAtlas(exported,atlas),false)
  active.close()
  assert.equal(storage.materializeAtlas(active.workPath,atlas),false)
  assert.equal(active.atlasStats().resident,0)
})

test('release preserves new imports, changed pixels, failed saves and shared image consumers',t=>{
  const {dir,file,session,project} = fixture(t)
  const fileName = path.join(dir,'actor.png')
  fs.writeFileSync(fileName,'source')
  const name = session.importFile(fileName)
  project.defs.tilesets = [{relPath:name}]
  assert.equal(session.materializeAtlas(name),true)
  assert.equal(session.releaseAtlas(name),false)
  session.save(file,JSON.stringify(project))
  session.close()
  const active = mounted(t,file)
  const local = path.join(path.dirname(active.workPath),name)
  active.materializeAtlas(name)
  fs.writeFileSync(local,'user changes')
  assert.equal(active.releaseAtlas(name),false)
  assert.throws(()=>active.save(file,JSON.stringify({defs:{tilesets:[{relPath:'missing.png'}]}})),/missing/)
  assert.equal(active.releaseAtlas(name),false)
  assert.equal(fs.readFileSync(local,'utf8'),'user changes')
  active.save(file)
  assert.equal(active.releaseAtlas(name),true)
  active.materializeAtlas(name)
  assert.equal(fs.readFileSync(local,'utf8'),'user changes')
  assert.equal(fs.readFileSync(fileName,'utf8'),'source')
  // A file field inside a previously unopened level can share an atlas.
  project.levels[0].layerInstances[0].entityInstances.push({
    iid:'npc',__identifier:'NPC',fieldInstances:[{__type:'FilePath',__value:name}]
  })
  active.save(file,JSON.stringify(project))
  active.readLevel('town')
  assert.equal(active.releaseAtlas(name),false)
  active.save(file)
  assert.equal(active.releaseAtlas(name),false)
  assert.equal(fs.readFileSync(local,'utf8'),'user changes')
})

test('unregistered RPG images are never promoted to tilesets when opening or saving',t=>{
  const {dir,file,session,project}=fixture(t)
  session.close()
  project.defs.tilesets=[{uid:5,identifier:'Terrain',relPath:'terrain.png'}]
  project.nextUid=5
  const main='project.ldtk'
  zip.pack(file,new Map([...missingGameData(),[main,JSON.stringify(project)],['terrain.png','tiles'],
    ['atlas/actors.png','walk'],['atlas/portraits.png','faces']]),
    {format:'ldtk-zip',version:1,project:main})
  const active=mounted(t,file)
  const data=JSON.parse(fs.readFileSync(active.workPath))
  assert.deepEqual(data,project)
  assert.equal(active.hasAtlas('atlas/actors.png'),false)
  assert.equal(active.atlasStats().reads,0)
  assert.ok(!fs.existsSync(path.join(path.dirname(active.workPath),'atlas')))
  active.save(file)
  const exported=storage.exportJson(file,dir)
  assert.deepEqual(JSON.parse(fs.readFileSync(exported)).defs,data.defs)
  const saved=JSON.parse(fs.readFileSync(active.workPath))
  active.save(file,JSON.stringify(saved))
  active.close()
  const again=mounted(t,file)
  assert.deepEqual(JSON.parse(fs.readFileSync(again.workPath)).defs,saved.defs)
  assert.equal(again.hasAtlas('atlas/portraits.png'),false)
})

test('registered custom paths win over unrelated default files on import and after reopening',t=>{
  const {dir,file,session,project}=fixture(t)
  session.close()
  fs.mkdirSync(path.join(dir,'atlas'))
  for (const name of ['actors','portraits']) {
    fs.writeFileSync(path.join(dir,'atlas',name+'.png'),'unrelated')
    fs.writeFileSync(path.join(dir,name+'.png'),name)
    project.defs.tilesets.push({identifier:name.toUpperCase(),relPath:name+'.png'})
  }
  storage.importProject(path.join(dir,'custom.ldtk'),file,JSON.stringify(project))
  const active=mounted(t,file)
  assert.deepEqual(JSON.parse(fs.readFileSync(active.workPath)).defs,project.defs)
  for (const name of ['actors','portraits']) {
    assert.equal(active.hasAtlas('atlas/'+name+'.png'),false)
    assert.equal(active.materializeAtlas(name+'.png'),true)
    assert.equal(fs.readFileSync(path.join(path.dirname(active.workPath),name+'.png'),'utf8'),name)
  }
})

test('a corrupt unused atlas is checked on demand and failed requests never populate the cache',t=>{
  const {dir,file,session,project} = fixture(t)
  session.close()
  project.defs.tilesets = [{relPath:'good.png'},{relPath:'bad.png'}]
  fs.writeFileSync(path.join(dir,'good.png'),'good')
  fs.writeFileSync(path.join(dir,'bad.png'),'bad-unique')
  storage.importProject(path.join(dir,'source.ldtk'),file,JSON.stringify(project))
  const raw = fs.readFileSync(file)
  const offset = raw.indexOf('bad-unique')
  assert.ok(offset>0)
  raw[offset] ^= 1
  fs.writeFileSync(file,raw)
  const active = mounted(t,file)
  assert.equal(active.materializeAtlas('good.png'),true)
  assert.equal(active.materializeAtlas('absent.png'),false)
  assert.equal(active.materializeAtlas('../good.png'),false)
  assert.equal(active.releaseAtlas('../good.png'),false)
  for(let i=0;i<2;i++) assert.throws(()=>active.materializeAtlas('bad.png'),/CRC/)
  assert.equal(fs.existsSync(path.join(path.dirname(active.workPath),'bad.png')),false)
  assert.deepEqual(active.atlasStats(),{reads:1,hits:0,released:0,resident:1})
})

test('multi-world deletes and additions update both the ZIP directory and entity summaries',t=>{
  const {file,session,project} = fixture(t)
  const changed = {...project,levels:[],worlds:[
    {levels:[{iid:'town'}]},
    {levels:[{identifier:'Tower',iid:'tower',layerInstances:[]}]}
  ]}
  session.save(file,JSON.stringify(changed))
  assert.deepEqual(session.stats(),{reads:0,copied:1,written:1})
  changed.worlds = [{levels:[{iid:'tower'}]}]
  session.save(file,JSON.stringify(changed))
  assert.deepEqual(session.stats(),{reads:0,copied:1,written:0})
  assert.equal(session.entityRows('town'),null)
  assert.deepEqual(session.entityRows('tower'),[])
  assert.throws(()=>session.readLevel('town'),/不存在/)
  const reader = zip.open(file)
  try {
    assert.ok(!reader.names().includes('levels/town.ldtkl'))
    assert.deepEqual(JSON.parse(reader.read('editor/entities.json')).levels,{tower:[]})
    assert.equal(JSON.parse(reader.read(reader.project)).worlds[0].levels[0].identifier,'Tower')
  } finally {reader.close()}
})

test('imported files cannot overwrite same-named assets reserved by unopened levels',t=>{
  const {dir,file,session,project} = fixture(t)
  const image = path.join(dir,'actor.png')
  fs.writeFileSync(image,'original')
  const name = session.importFile(image)
  project.levels[0].layerInstances[0].entityInstances.push({
    iid:'npc',__identifier:'NPC',fieldInstances:[{__type:'FilePath',__value:name}]
  })
  session.save(file,JSON.stringify(project))
  session.close()
  const reopened = mounted(t,file)
  const original = path.resolve(path.dirname(reopened.workPath),name)
  assert.equal(fs.existsSync(original),false)
  fs.writeFileSync(image,'replacement')
  const imported = reopened.importFile(image)
  assert.notEqual(imported,name)
  reopened.save(file,JSON.stringify({levels:[{iid:'town'}],defs:{tilesets:[{relPath:imported}]}}))
  assert.equal(reopened.stats().reads,0)
  reopened.readLevel('town')
  assert.equal(fs.readFileSync(original,'utf8'),'original')
  assert.equal(fs.readFileSync(path.resolve(path.dirname(reopened.workPath),imported),'utf8'),'replacement')
})

test('current archives need no entity index and a malformed unused body does not block opening or partial saves',t=>{
  const {file,session,project,dir} = fixture(t)
  session.close()
  const manifest = {format:'ldtk-zip',version:1,project:'sample.ldtk'}
  const levels = [project.levels[0],{identifier:'Bad',iid:'bad'}]
  const main = {...project,defs:{entities:[]},externalLevels:true,levels:levels.map(l=>({...l,layerInstances:null,externalRelPath:l.iid+'.ldtkl'}))}
  zip.pack(file,new Map([
    ...missingGameData(),['sample.ldtk',JSON.stringify(main)],
    ['town.ldtkl',JSON.stringify(levels[0])],
    ['bad.ldtkl','not valid JSON']
  ]),manifest)
  const active = mounted(t,file)
  assert.equal(active.entityRows('town'),null)
  Events.beforePlay(active.workPath)
  assert.deepEqual(active.stats(),{reads:0,copied:0,written:0})
  assert.equal(active.readLevel('town').iid,'town')
  assert.deepEqual(active.entityRows('town'),[])
  active.save(file)
  checkGameData(file)
  assert.deepEqual(active.stats(),{reads:1,copied:2,written:0})
  assert.deepEqual(active.entityRows('town'),[])
  assert.equal(active.entityRows('bad'),null)
  assert.throws(()=>active.readLevel('bad'),/bad.ldtkl/)
  assert.throws(()=>storage.exportJson(file,dir),/bad.ldtkl/)
  assert.equal(active.readLevel('town').iid,'town')
})

test('crash copies and failed saves do not replace the current reader, headers or index',t=>{
  const {dir,file,session,project} = fixture(t)
  const before = fs.readFileSync(file)
  const workBefore = fs.readFileSync(session.workPath)
  const stats = session.stats()
  project.levels[0].identifier='Backup'
  project.levels[0].layerInstances[0].entityInstances.push({iid:'new',__identifier:'NPC'})
  const backup = path.join(dir,'backup.ldtk')
  assert.throws(()=>session.save(file,JSON.stringify(project),true),/副本/)
  session.save(backup,JSON.stringify(project),true)
  assert.equal(mounted(t,backup).entityRows('town')[0].iid,'new')
  const rename = fs.renameSync
  try {
    fs.renameSync = (src,dest) => {
      if (dest === file) throw Error('simulated rename failure')
      rename(src,dest)
    }
    assert.throws(()=>session.save(file,JSON.stringify(project)),/simulated/)
  } finally {fs.renameSync=rename}
  assert.deepEqual(session.stats(),stats)
  assert.deepEqual(fs.readFileSync(file),before)
  assert.deepEqual(fs.readFileSync(session.workPath),workBefore)
  assert.deepEqual(session.entityRows('town'),[])
  assert.equal(session.readLevel('town').identifier,'Town')
  session.save(file,JSON.stringify(project))
  assert.equal(session.readLevel('town').identifier,'Backup')
})
