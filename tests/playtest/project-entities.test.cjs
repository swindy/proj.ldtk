const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const entities = require('../../app/assets/project-entities.cjs')

function reader(data, reads) {
  return {
    names:()=>['project.ldtk','levels/未打开.ldtkl',...(data === undefined ? [] : [entities.ENTRY])],
    read(name) {
      reads.push(name)
      if (data instanceof Error) throw data
      return Buffer.from(data)
    }
  }
}

test('summary keeps event fields and unique scalar/array references without layer data',()=>{
  const fields = [
    {__identifier:'eventId',__type:'String',__value:'开门'},
    {__identifier:'characterId',__type:'Int',__value:0},
    {__identifier:'direction',__type:'LocalEnum.Dir',__value:'up'}
  ]
  const level = {layerInstances:[
    {iid:'floor',gridTiles:[{px:[0,0]}]},
    {iid:'characters',entityInstances:[
      {iid:'npc',__identifier:'NPC',__grid:[2,3],fieldInstances:[
        ...fields.map(f=>({...f,defUid:42,realEditorValues:[{}]})),
        {__identifier:'story',__type:'Multilines',__value:'Not needed for the index'},
        {__identifier:'target',__type:'EntityRef',__value:{entityIid:'first'}},
        {__identifier:'others',__type:'Array<EntityRef>',__value:[null,{entityIid:'second'},{entityIid:'first'}]}
      ]},
      {iid:'spawn',__identifier:'SpawnPoint',__grid:[1,0],fieldInstances:[]}
    ]}
  ]}
  const rows = entities.summarize(level)
  level.layerInstances[1].entityInstances[0].__grid[0]++
  assert.deepEqual(rows,[
    {iid:'npc',layerIid:'characters',__identifier:'NPC',__grid:[2,3],fieldInstances:fields,refs:['first','second']},
    {iid:'spawn',layerIid:'characters',__identifier:'SpawnPoint',__grid:[1,0],fieldInstances:[],refs:[]}
  ])
  assert.deepEqual(entities.summarize({layerInstances:[]}),[])
  assert.equal(entities.summarize({layerInstances:null}),null)
})

test('link endpoints include layer offsets, pivot and custom entity dimensions',()=>{
  const [row] = entities.summarize({layerInstances:[{
    iid:'layer', __pxTotalOffsetX:-3, __pxTotalOffsetY:8,
    entityInstances:[{iid:'door',__identifier:'Door',px:[25,12],__pivot:[0,1],width:18,height:32,
      __smartColor:'#00ff66',fieldInstances:[{defUid:17,__type:'EntityRef',__value:{entityIid:'target'}}]}]
  }]})
  assert.deepEqual(row.link,[22,20,31,4])
  assert.deepEqual(row.refFields,[17])
  assert.equal(row.color,0x00ff66)
})

test('old and partial indexes distinguish unknown and empty levels; never read a level',()=>{
  const reads = []
  const cold = entities.open(reader(undefined,reads))
  assert.equal(cold.rows('empty'),null)
  assert.deepEqual(reads,[])
  cold.set('empty',[])
  cold.set('removed',[])
  cold.set('__proto__',[])
  const data = cold.serialize(['empty','unknown','__proto__'])
  assert.deepEqual(JSON.parse(data),{version:1,levels:{empty:[],['__proto__']:[]}})
  const current = entities.open(reader(data,reads))
  assert.equal(current.rows('removed'),null)
  assert.equal(current.rows('unknown'),null)
  assert.deepEqual(current.rows('empty'),[])
  assert.deepEqual(current.rows('__proto__'),[])
  assert.deepEqual(reads,['editor/entities.json'])
})

test('save candidates can replace one real LDtk summary without changing the committed index',()=>{
  const file = path.resolve(__dirname,'../../app/extraFiles/samples/Test_file_for_API_showing_all_features.ldtk')
  const {levels} = JSON.parse(fs.readFileSync(file))
  const index = entities.open(null)
  const ids = levels.map(l=>l.iid)
  for (const level of levels) index.set(level.iid,entities.summarize(level))
  const reads = []
  const reopened = entities.open(reader(index.serialize(ids),reads))
  for (const id of ids) assert.deepEqual(reopened.rows(id),index.rows(id))
  const changed = ids.find(id=>reopened.rows(id).some(r=>r.refs.length))
  assert.ok(changed)
  const candidate = reopened.fork()
  candidate.set(changed,[])
  assert.deepEqual(candidate.rows(changed),[])
  assert.ok(reopened.rows(changed).length>0)
  assert.deepEqual(reads,[entities.ENTRY])
})

test('corrupt, obsolete or incomplete metadata is optional and can be rebuilt one level at a time',()=>{
  for (const invalid of [new Error('CRC'),'{','null','{"version":2,"levels":{"a":[]}}',
    '{"version":1,"levels":{"a":[{}]}}']) {
    const reads = []
    const index = entities.open(reader(invalid,reads))
    assert.equal(index.rows('a'),null)
    index.set('a',[])
    assert.deepEqual(JSON.parse(index.serialize(['a','b'])),{version:1,levels:{a:[]}})
    assert.deepEqual(reads,[entities.ENTRY])
  }
})
