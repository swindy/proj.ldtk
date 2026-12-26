const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {Events:events,EventLibrary}=require('./rpg-haxe.cjs')
const storage=require('../../app/assets/project-storage.cjs')
const zip=require('../../app/assets/project-zip.cjs')
const entities=require('../../app/assets/project-entities.cjs')
const {missingGameData}=require('../../app/assets/project-resources.cjs')
const runtime=process.env.TUN_GAME || 'D:/workspace-unity/proj.tun/Game'
const protocol=name=>JSON.parse(fs.readFileSync(path.join(runtime,'protocol',name+'.json')))
function fixture(t){
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'events-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const p=path.join(dir,'sample.ldtk')
  fs.mkdirSync(path.join(dir,'game'))
  for(const [name,bytes] of missingGameData(new Set())) fs.writeFileSync(path.join(dir,name),bytes)
  fs.writeFileSync(p,JSON.stringify({levels:[{layerInstances:[{entityInstances:[{iid:'actor'}]}]}]}))
  return p
}
test('event save, reopen and failed save gate',{skip:!fs.existsSync(path.join(runtime,'protocol/events.json'))},t=>{
  const p=fixture(t)
  const data={version:1,events:[protocol('chest_key')],bindings:{actor:'chest_key'}}
  assert.deepEqual(events.spec,protocol('events'))
  events.save(p,data)
  assert.deepEqual(events.load(p),data)
  for(const bad of [{...data,version:2},{...data,bindings:{missing:'chest_key'}},{...data,events:[protocol('invalid')]}]){
    assert.throws(()=>events.save(p,bad))
    assert.throws(()=>events.beforePlay(p))
    assert.deepEqual(events.load(p),data)
  }
  const other=fixture(t)
  fs.unlinkSync(events.file(other))
  assert.throws(()=>events.save(other,data),/upgrade-ldtk/)
  assert.throws(()=>events.beforePlay(other),/upgrade-ldtk/)
})

test('event page copy, order, undo and reopen',t=>{
  const {model}=EventLibrary
  const p=fixture(t),m=model(p),e=m.add()
  e.pages.push({trigger:'PlayerTouch',commands:[],conditions:[]})
  const other=m.add(e)
  assert.notEqual(e.id,other.id)
  m.move(e.pages,1,-1)
  assert.equal(e.pages[0].trigger,'PlayerTouch')
  assert.equal(other.pages[0].trigger,'ActionButton')
  m.undo()
  assert.equal(m.data.events[0].pages[0].trigger,'ActionButton')
  m.save()
  assert.deepEqual(model(p).data,m.data)
})

test('database search, persisted ID and deleted item detection',t=>{
  const p=fixture(t)
  const db=structuredClone(events.database(p))
  assert.equal(events.search(db,'itemId','钥匙')[0].id,'key')
  assert.equal(events.search(db,'actorId','HERO')[0].name,'旅人')
  const data={version:1,bindings:{},events:[{version:1,id:'give',pages:[
    {trigger:'ActionButton',conditions:[],commands:[{type:'AddItem',itemId:'key',amount:1}]}
  ]}]}
  events.save(p,data)
  assert.equal(events.load(p).events[0].pages[0].commands[0].itemId,'key')
  db.items.shift()
  fs.writeFileSync(path.join(path.dirname(p),'game/database.json'),JSON.stringify(db))
  assert.throws(()=>events.beforePlay(p),/itemId key/)
})

test('strict protocol versions and transfer targets in packed world levels',t=>{
  const file=fixture(t)
  const level={identifier:'Cave',iid:'level',externalRelPath:'cave.ldtkl'}
  const main={levels:[],externalLevels:true,worlds:[{levels:[level]}]}
  const body={...level,externalRelPath:null,layerInstances:[
    {entityInstances:[{iid:'spawn',__identifier:'SpawnPoint'},{iid:'npc',__identifier:'NPC'}]}
  ]}
  zip.pack(file,new Map([
    ...missingGameData(new Set()),
    ['project.ldtk',JSON.stringify(main)],[level.externalRelPath,JSON.stringify(body)]
  ]),{format:'ldtk-zip',version:1,project:'project.ldtk'})
  const session=storage.create(file)
  t.after(()=>session.close())
  const p=session.workPath
  const target={type:'Transfer',levelIid:'level',entityIid:'spawn'}
  const page={trigger:'ActionButton',conditions:[],commands:[target]}
  const event={id:'portal',version:1,pages:[page]}
  const data={version:1,events:[event],bindings:{npc:'portal'}}
  events.save(p,data)
  events.beforePlay(p)
  assert.throws(()=>events.validate(p,{...data,version:'1'}),/version/)
  assert.throws(()=>events.validate(p,{...data,events:[{...event,version:true}]}),/version/)
  target.levelIid='other'
  assert.throws(()=>events.validate(p,data),/entityIid/)
  target.levelIid='level'
  target.entityIid='npc'
  assert.throws(()=>events.validate(p,data),/entityIid/)
})

test('event library includes level overlay entities in bindings and transfers without modifying map rows',t=>{
  const p=fixture(t)
  fs.writeFileSync(p,JSON.stringify({levels:[{identifier:'Town',iid:'town',layerInstances:[]}]}))
  const rows=[]
  const data={version:1,events:[{id:'go',version:1,pages:[{trigger:'ActionButton',conditions:[],
    commands:[{type:'Transfer',levelIid:'town',entityIid:'spawn'}]}]}],bindings:{vendor:'go'},
    levels:{Town:{entities:[{iid:'vendor',__identifier:'NPC'},{iid:'spawn',__identifier:'SpawnPoint'}]}}}
  events.validate(p,data,rows)
  assert.deepEqual(rows,[])
  events.save(p,data)
  events.beforePlay(p)
  assert.deepEqual(events.load(p),data)
  data.levels.Town.entities.shift()
  assert.throws(()=>events.validate(p,data),/vendor/)
})

test('numeric campaign triggers are independent of the RPG event library, dangling string IDs still fail',t=>{
  const p=fixture(t)
  const story={iid:'trigger',__identifier:'StoryEvent',fieldInstances:[{__identifier:'eventId',__type:'Int',__value:36384}]}
  const npc={iid:'npc',__identifier:'NPC',fieldInstances:[{__identifier:'eventId',__type:'String',__value:'missing'}]}
  const empty={version:1,events:[],bindings:{}}
  const library={...empty,events:[{id:'talk',version:1,pages:[{trigger:'ActionButton',commands:[],conditions:[]}]}]}
  events.validate(p,library,[story])
  const entities=[story,npc].map(row=>({identifier:row.__identifier,fieldDefs:[{identifier:'eventId',__type:row.fieldInstances[0].__type}]}))
  fs.writeFileSync(p,JSON.stringify({defs:{entities},levels:[{layerInstances:[{entityInstances:[story,npc]}]}]}))
  assert.throws(()=>events.validate(p,empty),/npc.*missing/)
})

test('event bindings and transfers read only missing ZIP summaries and keep cached rows immutable',t=>{
  const file=fixture(t)
  const levels=[
    {iid:'town',identifier:'Town',layerInstances:[{iid:'actors',entityInstances:[
      {iid:'npc',__identifier:'NPC',__grid:[2,3],fieldInstances:[{__identifier:'eventId',__type:'String',__value:'portal'}]}
    ]}]},
    {iid:'empty',identifier:'Empty',layerInstances:[]},
    {iid:'cave',identifier:'Cave',layerInstances:[{iid:'markers',entityInstances:[
      {iid:'entry',__identifier:'SpawnPoint',__grid:[4,5],fieldInstances:[]}
    ]}]}
  ]
  const headers=levels.map(({iid,identifier})=>({iid,identifier,layerInstances:null,externalRelPath:iid+'.ldtkl'}))
  const main={levels:[],externalLevels:true,worlds:[{levels:headers.slice(0,2)},{levels:headers.slice(2)}]}
  const index=entities.open(null)
  for(const level of levels.slice(0,2)) index.set(level.iid,entities.summarize(level))
  zip.pack(file,new Map([
    ...missingGameData(new Set()),
    ['project.ldtk',JSON.stringify(main)],
    [entities.ENTRY,index.serialize(levels.map(l=>l.iid))],
    ...levels.map(l=>[l.iid+'.ldtkl',JSON.stringify(l)])
  ]),{format:'ldtk-zip',version:1,project:'project.ldtk'})
  const session=storage.create(file)
  try {
    const cached=Object.freeze(session.entityRows('town')[0])
    const rows=events.entities(session.workPath)
    assert.deepEqual(rows.map(r=>[r.iid,r.level,r.levelIid]),[['npc','Town','town'],['entry','Cave','cave']])
    assert.equal(events.field(rows[0],'eventId'),'portal')
    assert.equal(Object.hasOwn(cached,'level'),false)
    assert.equal(Object.hasOwn(cached,'levelIid'),false)
    assert.equal(session.stats().reads,1)
    assert.deepEqual(events.entities(session.workPath),rows)
    const page={trigger:'ActionButton',conditions:[],commands:[{type:'Transfer',levelIid:'cave',entityIid:'entry'}]}
    events.save(session.workPath,{version:1,events:[{version:1,id:'portal',pages:[page]}],bindings:{npc:'portal'}})
    assert.equal(session.stats().reads,1)
  } finally { session.close() }
  const reopened=storage.create(file)
  try {
    events.beforePlay(reopened.workPath)
    assert.equal(reopened.stats().reads,0)
  } finally { reopened.close() }
})
