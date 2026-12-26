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
