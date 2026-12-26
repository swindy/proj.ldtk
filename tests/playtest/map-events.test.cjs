const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {MapEvents:{session,previews},Events:api,hasDraft}=require('./rpg-haxe.cjs')
const {missingGameData}=require('../../app/assets/project-resources.cjs')

function setup(t,rows=[]){
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'map-events-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const p=path.join(dir,'map.ldtk')
  fs.mkdirSync(path.join(dir,'game'))
  for(const [name,bytes] of missingGameData(new Set())) fs.writeFileSync(path.join(dir,name),bytes)
  fs.writeFileSync(p,JSON.stringify({levels:[{layerInstances:[{entityInstances:rows}]}]}))
  return {path:p,rows,settingsDir:dir,level:'Town',levelIid:'town',projectIid:'game',iid:'first',x:3,y:4}
}

test('event drafts defer actor reads, never import files, and preserve graphic IDs without an atlas',async t=>{
  const o=setup(t)
  const calls=[]
  o.atlas=()=>assert.fail('drafts should not open an atlas')
  o.persist=async(...args)=>calls.push(args)
  const model=session(o)
  assert.equal(model.atlas,o.atlas)
  model.event.pages[0].graphic={characterId:17,direction:'left'}
  await model.save(model.event)
  assert.deepEqual(calls,[['first','create']])
  assert.equal(fs.existsSync(path.join(o.settingsDir,'atlas')),false)
  assert.deepEqual(previews(o.path).first,{tile:106,flip:true})
})

test('placement is staged, failed project save can be retried and apply is idempotent',async t=>{
  const o=setup(t)
  const calls=[]
  o.persist=async(iid,action)=>{
    calls.push([iid,action])
    if(calls.length===1)throw Error('disk full')
  }
  const model=session(o)
  const original=fs.readFileSync(api.file(o.path))
  await assert.rejects(model.save(model.event),/disk full/)
  assert.deepEqual(fs.readdirSync(path.join(o.settingsDir,'game')).sort(),['database.json','events.json'])
  assert.deepEqual(fs.readFileSync(api.file(o.path)),original)
  assert.ok(!hasDraft(o.path))
  await model.save(model.event)
  const event={...model.event,name:'test'}
  await model.save(event)
  assert.deepEqual(api.load(o.path).events,[event])
  await model.remove()
  assert.deepEqual(api.load(o.path),{version:1,events:[],bindings:{}})
  assert.deepEqual(calls.map(c=>c[1]),['create','create','update','remove'])
})

test('shared events are detached locally and removing a binding does not remove an NPC',async t=>{
  const o=setup(t,['first','second'].map(iid=>({iid,__identifier:'NPC'})))
  const event={version:1,id:'town',pages:[{conditions:[],commands:[],trigger:'ActionButton'}]}
  api.save(o.path,{version:1,events:[event],bindings:{first:'town',second:'town'}})
  o.persist=async(iid,action)=>assert.equal(action,'update')
  const model=session(o)
  assert.notEqual(model.event.id,event.id)
  await model.save({...model.event,name:'独立'})
  assert.deepEqual(api.load(o.path).events[0],event)
  await model.remove()
  assert.deepEqual(api.load(o.path),{version:1,events:[event],bindings:{second:'town'}})
})

test('invalid page and stale external edits do not change the project',async t=>{
  const o=setup(t)
  o.persist=async()=>assert.fail('must not touch project')
  const model=session(o)
  for(const extra of [
    {priority:'unknown'},{through:1},{graphic:{characterId:240,direction:'up'}},
    {movement:{type:'custom',speed:3,frequency:4,route:[]}},
    {movement:{type:'random',speed:7,frequency:2}},
    {conditions:[{type:'Actor',actorId:'missing'}]}
  ])await assert.rejects(model.save({...model.event,pages:[{...model.event.pages[0],...extra}]}),/pages/)
  api.save(o.path,{version:1,events:[model.event],bindings:{}})
  await assert.rejects(model.save(model.event),/已更新/)
})

test('a graphic on a subsequent event page supplies the mirrored map preview',t=>{
  const o=setup(t,[{iid:'first',__identifier:'MapEvent'}])
  const page={trigger:'ActionButton',conditions:[],commands:[]}
  const event={version:1,id:'town',pages:[page,{...page,graphic:{characterId:17,direction:'left'}}]}
  api.save(o.path,{version:1,events:[event],bindings:{first:'town'}})
  assert.deepEqual(previews(o.path).first,{tile:17*6+4,flip:true})
})

test('failed final event-file replacement retains the staged IID and retries as an update',async t=>{
  const o=setup(t), calls=[]
  o.persist=async(iid,action)=>{
    calls.push(action)
    const layer={entityInstances:[{iid,__identifier:'MapEvent'}]}
    fs.writeFileSync(o.path,JSON.stringify({levels:[{layerInstances:[layer]}]}))
  }
  const model=session(o)
  const rename=fs.renameSync
  const failure=t.mock.method(fs,'renameSync',(source,target)=>{
    if(target===api.file(o.path)) throw Error('events.json locked')
    return rename(source,target)
  })
  await assert.rejects(model.save(model.event),/locked/)
  failure.mock.restore()
  assert.equal(hasDraft(o.path),true)
  assert.deepEqual(fs.readdirSync(path.dirname(api.file(o.path))).sort(),['database.json','events.json'])
  assert.deepEqual(api.load(o.path),{version:1,events:[],bindings:{}})
  await model.save(model.event)
  assert.deepEqual(calls,['create','update'])
  assert.equal(hasDraft(o.path),false)
  assert.deepEqual(api.load(o.path).bindings,{first:model.event.id})
  api.beforePlay(o.path)
})
