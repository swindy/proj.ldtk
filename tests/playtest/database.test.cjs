'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {DatabaseModel,Events} = require('./rpg-haxe.cjs')
const {missingGameData} = require('../../app/assets/project-resources.cjs')

function fixture(t,data) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ldtk-db-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const project = path.join(dir,'sample.ldtk')
  const file = path.join(dir,'game','database.json')
  fs.writeFileSync(project,JSON.stringify({levels:[{layerInstances:[]}]}))
  fs.mkdirSync(path.dirname(file))
  for (const [name,bytes] of missingGameData(new Set())) fs.writeFileSync(path.join(dir,name),bytes)
  if(data) fs.writeFileSync(file,JSON.stringify(data))
  return {project,file,db:new DatabaseModel(project)}
}

for(const name of ['database.json','events.json']) test('missing game/'+name+' requires upgrade and is never recreated',t=>{
  const {project,file,db}=fixture(t)
  const missing=path.join(path.dirname(file),name)
  const events=Events.load(project)
  fs.unlinkSync(missing)
  const upgrade=new RegExp('game/'+name+'.*tools/upgrade-ldtk\\.cjs')
  assert.throws(()=>new DatabaseModel(project),upgrade)
  assert.throws(()=>Events.load(project),upgrade)
  assert.throws(()=>Events.database(project),upgrade)
  assert.throws(()=>db.save(),upgrade)
  assert.throws(()=>Events.save(project,events),upgrade)
  assert.throws(()=>Events.beforePlay(project),upgrade)
  assert.equal(fs.existsSync(missing),false)
})

test('database add, duplicate, remove, discard and reopen keep independent records',t=>{
  const {project,file,db} = fixture(t)
  assert.equal(db.changed(),false)
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),require('../../app/assets/database-v1.json'))
  assert.throws(()=>db.remove('actors',db.rows('actors')[0]),/至少/)
  const skill = db.add('skills')
  const actor = db.add('actors')
  actor.skills=[skill.id]
  const copy = db.add('actors',actor)
  assert.notEqual(copy.id,actor.id)
  copy.skills.length=0
  assert.deepEqual(actor.skills,[skill.id])
  db.remove('actors',copy)
  assert.equal(db.changed(),true)
  db.save()
  assert.equal(db.changed(),false)
  const saved=structuredClone(db.data)
  db.add('classes')
  db.discard()
  assert.deepEqual(db.data,saved)
  assert.deepEqual(new DatabaseModel(project).data,saved)
})

test('a version 1 four-table project retains custom fields and optional defaults',t=>{
  const old=structuredClone(require('../../app/assets/database-v1.json'))
  old.shops[0].sell=null
  old.actors[0].group='allied'
  old.custom={plugin:'test',values:[1,2]}
  old.actors[0].extension={speech:'hello'}
  const {project,file,db}=fixture(t,old)
  assert.equal(db.changed(),false)
  assert.deepEqual(db.rows('skills'),[])
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),old)
  db.rows('actors')[0].hp=45
  db.save()
  const actual=Events.database(project)
  assert.equal(actual.actors[0].hp,45)
  assert.deepEqual(actual.actors[0].extension,old.actors[0].extension)
  assert.deepEqual(actual.custom,old.custom)
})

test('invalid IDs, values, party, equipment and shop references reject the candidate only',t=>{
  const {file,db}=fixture(t)
  db.save()
  const before=fs.readFileSync(file,'utf8')
  for(const [mutate,reason] of [
    [()=>{db.add('actors').id=db.rows('actors')[0].id},/ID/],
    [()=>{db.rows('items')[0].price=0},/price/],
    [()=>{db.add('animations').frames=0},/frames/],
    [()=>{db.add('states').duration=-1},/duration/],
    [()=>{db.data.battleSeed="1"},/随机种子/],
    [()=>{db.rows('shops')[0].sell='true'},/sell/],
    [()=>{db.data.party=['missing']},/missing/],
    [()=>{db.rows('actors')[0].weaponId='missing'},/missing/],
    [()=>{db.rows('shops')[0].items=['missing']},/missing/],
    [()=>{db.rows('actors')[0].skills=['missing']},/missing/],
    [()=>{db.rows('troops')[0].members=['missing']},/missing/]
  ]) {
    mutate()
    assert.throws(()=>db.save(),reason)
    assert.equal(fs.readFileSync(file,'utf8'),before)
    assert.equal(db.changed(),true)
    db.discard()
  }
})

test('an item used only by a nested event branch cannot be deleted from the database',t=>{
  const {db,file,project}=fixture(t)
  const item=db.add('items')
  db.save()
  const commands=[{type:'If',condition:{type:'Switch',key:'gate',value:true},
    yes:[{type:'AddItem',itemId:item.id,amount:1}],no:[]}]
  const event={version:1,id:'give',pages:[{trigger:'ActionButton',conditions:[],commands}]}
  Events.save(project,{version:1,bindings:{},events:[event]})
  db.remove('items',item)
  assert.throws(()=>db.save(),/give.*itemId/)
  assert.ok(JSON.parse(fs.readFileSync(file)).items.some(r=>r.id===item.id))
  Events.beforePlay(project)
})

test('failed replacement preserves the previous file, removes the temporary file and permits retry',t=>{
  const {db,file}=fixture(t)
  db.save()
  const before=fs.readFileSync(file,'utf8')
  db.data.gold=88
  const rename=fs.renameSync
  const failure=t.mock.method(fs,'renameSync',(source,target)=>{
    if(target===file)throw Error('write denied')
    return rename(source,target)
  })
  assert.throws(()=>db.save(),/write denied/)
  failure.mock.restore()
  assert.equal(db.changed(),true)
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(),['database.json','events.json'])
  assert.equal(fs.readFileSync(file,'utf8'),before)
  db.save()
  assert.equal(db.changed(),false)
  assert.equal(JSON.parse(fs.readFileSync(file)).gold,88)
})

test('an older open database editor cannot overwrite newer changes',t=>{
  const {db,file,project}=fixture(t)
  const other=new DatabaseModel(project)
  db.data.gold=35
  db.save()
  other.data.gold=15
  assert.throws(()=>other.save(),/其他窗口/)
  assert.equal(JSON.parse(fs.readFileSync(file)).gold,35)
})
