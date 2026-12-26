const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const events=require('../../app/assets/events.cjs')
const runtime=process.env.TUN_GAME || 'D:/workspace-unity/proj.tun/Game'
const protocol=name=>JSON.parse(fs.readFileSync(path.join(runtime,'protocol',name+'.json')))
function fixture(){
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'events-'))
  const p=path.join(dir,'sample.ldtk')
  fs.writeFileSync(p,JSON.stringify({levels:[{layerInstances:[{entityInstances:[{iid:'actor'}]}]}]}))
  return p
}
test('event save, reopen and failed save gate',{skip:!fs.existsSync(path.join(runtime,'protocol/events.json'))},()=>{
  const p=fixture()
  const data={version:1,events:[protocol('chest_key')],bindings:{actor:'chest_key'}}
  assert.deepEqual(events.spec,protocol('events'))
  events.save(p,data)
  assert.deepEqual(events.load(p),data)
  for(const bad of [{...data,version:2},{...data,bindings:{missing:'chest_key'}},{...data,events:[protocol('invalid')]}]){
    assert.throws(()=>events.save(p,bad))
    assert.throws(()=>events.beforePlay(p))
    assert.deepEqual(events.load(p),data)
  }
  const other=fixture()
  fs.writeFileSync(path.join(path.dirname(other),'game'),'occupied')
  assert.throws(()=>events.save(other,data))
  assert.throws(()=>events.beforePlay(other))
})

test('event page copy, order, undo and reopen',()=>{
  const {model}=require('../../app/assets/event-editor.cjs')
  const p=fixture(),m=model(p),e=m.add()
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

test('database search, persisted ID and deleted item detection',()=>{
  const p=fixture()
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
