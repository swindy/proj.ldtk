const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {session}=require('../../app/assets/map-events.cjs')
const api=require('../../app/assets/events.cjs')

function setup(rows=[]){
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'map-events-'))
  const p=path.join(dir,'map.ldtk')
  fs.writeFileSync(p,JSON.stringify({levels:[{layerInstances:[{entityInstances:rows}]}]}))
  return {path:p,rows,settingsDir:dir,level:'Town',levelIid:'town',projectIid:'game',iid:'first',x:3,y:4}
}

test('placement is staged, failed project save can be retried and apply is idempotent',async()=>{
  const o=setup()
  const calls=[]
  o.persist=async(iid,action)=>{
    calls.push([iid,action])
    if(calls.length===1)throw Error('disk full')
  }
  const model=session(o)
  assert.ok(!fs.existsSync(path.join(o.settingsDir,'game')))
  await assert.rejects(model.save(model.event),/disk full/)
  assert.deepEqual(fs.readdirSync(path.join(o.settingsDir,'game')),[])
  assert.ok(!api.drafts.has(o.path))
  await model.save(model.event)
  const event={...model.event,name:'test'}
  await model.save(event)
  assert.deepEqual(api.load(o.path).events,[event])
  await model.remove()
  assert.deepEqual(api.load(o.path),{version:1,events:[],bindings:{}})
  assert.deepEqual(calls.map(c=>c[1]),['create','create','update','remove'])
})

test('shared events are detached locally and removing a binding does not remove an NPC',async()=>{
  const o=setup(['first','second'].map(iid=>({iid,__identifier:'NPC'})))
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

test('invalid page and stale external edits do not change the project',async()=>{
  const o=setup()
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
