const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zip = require('../../app/assets/project-zip.cjs')
const storage = require('../../app/assets/project-storage.cjs')
const {generate} = require('../../app/assets/project-bake.cjs')
const {validateArchive} = require('../../app/assets/project-resources.cjs')

const manifest = {format:'ldtk-zip',version:2,project:'project.ldtk',game:'game/runtime.json'}
const runtime = {version:1,modules:['core'],tables:['events/map-events','system/settings'],startLevelIid:'town'}
const events = 'game/events/map-events.json'
const settings = 'game/system/settings.json'
const index = 'baked/render-index.json'

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ldtk-v2-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file = path.join(dir,'地图.ldtk')
  const project = {iid:'world',externalLevels:true,defs:{tilesets:[{uid:1,relPath:'atlas/tiles.png'}]},
    levels:['town','field'].map(iid=>({iid,identifier:iid,externalRelPath:'levels/'+iid+'.ldtkl',layerInstances:null}))}
  const entries = new Map([
    [manifest.project,JSON.stringify(project)],
    [manifest.game,JSON.stringify(runtime)],
    [events,JSON.stringify({version:1,rows:[{entityIid:'npc',name:'客人'}]})],
    [settings,JSON.stringify({version:1,data:{title:'城镇'}})],
    ['atlas/tiles.png','atlas'],['assets/sound.ogg','sound'],[index,'{}']
  ])
  for (const h of project.levels)
    entries.set(h.externalRelPath,JSON.stringify({...h,externalRelPath:null,layerInstances:[{
      iid:'terrain-'+h.iid,__identifier:'Terrain',__type:'Tiles',__gridSize:16,__tilesetDefUid:1,
      gridTiles:[{px:[0,0],t:0}]
    }]}))
  return {dir,file,entries}
}

test('v2 saves edited tables, retains cold levels and assets, and refreshes index paths on export',t=>{
  const {dir,file,entries} = fixture(t)
  zip.pack(file,entries,manifest)
  const session = storage.create(file)
  const table = name => path.join(path.dirname(session.workPath),name)
  const edited = {version:1,rows:[{entityIid:'npc',name:'掌柜'}]}
  const copy = path.join(dir,'copy.ldtk')
  try {
    for (const name of [manifest.game,events,settings])
      assert.equal(fs.readFileSync(table(name),'utf8'),entries.get(name))
    assert.equal(fs.existsSync(table('assets/sound.ogg')),false)
    fs.writeFileSync(table(events),JSON.stringify(edited))
    const project = JSON.parse(fs.readFileSync(session.workPath))
    project.levels[0] = session.readLevel('town')
    project.levels[0].layerInstances[0].gridTiles[0].t = 5
    session.save(copy,JSON.stringify(project))
    assert.equal(session.stats().copied,1)
    assert.equal(session.stats().written,1)
    session.save(copy)
  } finally {session.close()}
  const reader = zip.open(copy)
  try {
    assert.deepEqual(reader.manifest,manifest)
    assert(!reader.names().some(n=>['game/database.json','game/events.json'].includes(n)))
    const archive = validateArchive(reader)
    assert.equal(archive.readLevel('town').layerInstances[0].gridTiles[0].t,5)
    for (const n of [manifest.game,settings,'levels/field.ldtkl','atlas/tiles.png','assets/sound.ogg'])
      assert.equal(reader.read(n).toString(),entries.get(n))
    assert.deepEqual(JSON.parse(reader.read(events)),edited)
    const expected = generate(reader,JSON.parse(archive.main),h=>archive.readLevel(h.iid))
    assert.equal(reader.read(index).toString(),JSON.stringify(expected))
  } finally {reader.close()}
  const json = storage.exportJson(copy,dir)
  const exported = name => JSON.parse(fs.readFileSync(path.join(path.dirname(json),name)))
  assert.deepEqual(exported(manifest.game),runtime)
  assert.deepEqual(exported(events),edited)
  assert.deepEqual(exported(index).levels.map(l=>l.path),exported(manifest.project).levels.map(l=>l.externalRelPath))
})

test('v2 rejects mixed formats, missing tables, malformed data and invalid registration paths',t=>{
  const {file,entries} = fixture(t)
  assert.throws(()=>zip.pack(file,entries,{...manifest,game:'other.json'}),/runtime.json/)
  assert.throws(()=>zip.pack(file,new Map([...entries,['game/events.json','{}']]),manifest),/v1/)
  for (const invalid of [{version:2},{modules:null},{tables:['../secrets']},{tables:['assets/sound.ogg']},
    {tables:['events/map-events','events/MAP-EVENTS']},{tables:['missing/table']},{startLevelIid:'missing'}]) {
    entries.set(manifest.game,JSON.stringify({...runtime,...invalid}))
    zip.pack(file,entries,manifest)
    assert.throws(()=>storage.create(file),/游戏|missing\/table/)
  }
  entries.set(manifest.game,JSON.stringify(runtime))
  for (const value of ['{','{"version":1}','{"version":2,"rows":[]}']) {
    entries.set(events,value)
    zip.pack(file,entries,manifest)
    assert.throws(()=>storage.create(file),/map-events.json/)
  }
})

test('v2 validates edited data before replacing the source file',t=>{
  const {file,entries} = fixture(t)
  zip.pack(file,entries,manifest)
  const bytes = fs.readFileSync(file)
  const session = storage.create(file)
  try {
    const name = path.join(path.dirname(session.workPath),settings)
    fs.writeFileSync(name,'{}')
    assert.throws(()=>session.save(file),/settings.json/)
    fs.unlinkSync(name)
    assert.throws(()=>session.save(file),/settings.json/)
    assert.deepEqual(fs.readFileSync(file),bytes)
  } finally {session.close()}
})

test('v2 publishes individual tables atomically and rejects a stale second window',t=>{
  const {file,entries} = fixture(t)
  zip.pack(file,entries,manifest)
  const first = storage.create(file),second = storage.create(file)
  const old = entries.get(events)
  const edited = JSON.stringify({version:1,rows:[{entityIid:'npc',name:'商人'}]})
  const table = 'events/map-events'
  try {
    assert.equal(storage.isSplit(first.workPath),true)
    assert.throws(()=>storage.saveTable(first.workPath,'../outside',old,edited),/未登记/)
    assert.throws(()=>storage.saveTable(first.workPath,table,old,'{}'),/格式错误/)
    const gameFile = n => path.join(path.dirname(first.workPath),n)
    fs.writeFileSync(gameFile(settings),'{}')
    assert.throws(()=>storage.saveTable(first.workPath,table,old,edited),/settings.json/)
    assert.equal(fs.readFileSync(gameFile(events),'utf8'),old)
    fs.writeFileSync(gameFile(settings),entries.get(settings))
    storage.saveTable(first.workPath,table,old,edited)
    assert.throws(()=>storage.saveTable(first.workPath,table,old,edited),/已更新/)
    assert.throws(()=>storage.saveTable(second.workPath,table,old,edited),/changed|其他窗口/)
    assert.equal(fs.readFileSync(path.join(path.dirname(second.workPath),events),'utf8'),old)
    const reader = zip.open(file)
    try {assert.equal(reader.read(events).toString(),edited)}
    finally {reader.close()}
  } finally {
    first.close()
    second.close()
  }
})

test('v2 validates the whole draft before staging changes and packs it only once',t=>{
  const {file,entries} = fixture(t)
  zip.pack(file,entries,manifest)
  const session = storage.create(file)
  const event = {table:'events/map-events',originalText:entries.get(events),
    newText:JSON.stringify({version:1,rows:[{entityIid:'npc',name:'旅人'}]})}
  const title = {table:'system/settings',originalText:entries.get(settings),
    newText:JSON.stringify({version:1,data:{title:'山村'}})}
  const save = edits => storage.saveTables(session.workPath,edits)
  const pack = t.mock.method(zip,'pack')
  try {
    const mounted = name => fs.readFileSync(path.join(path.dirname(session.workPath),name),'utf8')
    save([])
    save([{...event,newText:event.originalText}])
    assert.throws(()=>save([event,event]),/重复/)
    assert.throws(()=>save([event,{...title,table:'system/missing'}]),/未登记/)
    assert.throws(()=>save([event,{...title,newText:'{}'}]),/格式错误/)
    assert.throws(()=>save([event,{...title,originalText:'stale'}]),/已更新/)
    assert.equal(pack.mock.callCount(),0)
    assert.equal(mounted(events),event.originalText)
    assert.equal(mounted(settings),title.originalText)
    save([event,title])
    assert.equal(pack.mock.callCount(),1)
    assert.equal(mounted(events),event.newText)
    assert.equal(mounted(settings),title.newText)
    const reader = zip.open(file)
    try {
      assert.equal(reader.read(events).toString(),event.newText)
      assert.equal(reader.read(settings).toString(),title.newText)
      assert.equal(reader.read(manifest.game).toString(),entries.get(manifest.game))
      assert.equal(reader.read('levels/field.ldtkl').toString(),entries.get('levels/field.ldtkl'))
    } finally {reader.close()}
  } finally {session.close()}
  assert.throws(()=>save([event,title]),/已关闭/)
})

test('v2 restores all mounted tables after a failed archive replacement and permits retry',t=>{
  const {file,entries} = fixture(t)
  zip.pack(file,entries,manifest)
  const bytes = fs.readFileSync(file)
  const session = storage.create(file)
  const edits = [events,settings].map((name,i)=>({
    table:runtime.tables[i],originalText:entries.get(name),newText:entries.get(name)+'\n'
  }))
  try {
    const rename = fs.renameSync
    const failure = t.mock.method(fs,'renameSync',(source,dest)=>{
      if (dest===file) throw Error('cannot replace archive')
      return rename(source,dest)
    })
    assert.throws(()=>storage.saveTables(session.workPath,edits),/cannot replace archive/)
    failure.mock.restore()
    assert.deepEqual(fs.readFileSync(file),bytes)
    for (const name of [events,settings])
      assert.equal(fs.readFileSync(path.join(path.dirname(session.workPath),name),'utf8'),entries.get(name))
    storage.saveTables(session.workPath,edits)
    const reader = zip.open(file)
    try {
      for (const edit of edits)
        assert.equal(reader.read('game/'+edit.table+'.json').toString(),edit.newText)
    } finally {reader.close()}
  } finally {session.close()}
})
