'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {blankPage,setTrigger,toPages,createValidator,validate,targets,callers} = require('../../app/assets/split-events.cjs')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const MAP = 'events/map-events', COMMON = 'events/common-events'
const program = (...commands)=>({id:'routine',name:'公共事件',program:commands})
const page = (...commands)=>({...blankPage(true),commands})
const map = (...commands)=>({entityIid:'port',name:'港口',order:0,anchors:[],pages:[page(...commands)]})
function fixture() {
  const tables = {
    [MAP]:[map()], [COMMON]:[program()],
    'text/dialogues':[{id:'dialogue',eventId:'routine'}],
    'inventory/shops':[{id:'shop'}], 'actors/actors':[{id:'actor'}],
    'battle/troops':[{id:'enemy'}], 'inventory/items':[{id:'item'}]
  }
  return {related:id=>tables[id] ?? []}
}

test('paged common events keep all program instructions, validate every page and preserve extension fields',()=>{
  const db = fixture(), event = program({type:'ShowText',text:'一句话'})
  event.note = '备注'
  toPages(event)
  event.pages.push(page({type:'Shop',shopId:'shop',key:'result'}))
  event.pages[1].conditions.push({type:'Switch',key:'enabled',value:true})
  toPages(event)
  const before = structuredClone(event)
  validate(event,true,db)
  assert.deepEqual(event,before)
  assert.equal(event.pages[0].commands[0].text,'一句话')
  assert.equal(event.pages.length,2)
  assert.equal(event.note,'备注')
  assert.ok(!Object.hasOwn(event,'program'))
  assert.throws(()=>validate({...event,program:[]},true,db),/program/)
  assert.throws(()=>validate({...event,pages:[]},true,db),/事件页/)
  event.pages[1].commands[0].shopId = 'missing'
  assert.throws(()=>validate(event,true,db),e=>e.pageIndex===1 && e.message.includes('missing'))
  assert.doesNotThrow(()=>validate({...map(),pages:[]},false,db))
})

test('PlayerStep edits use chanceOneIn and do not leak phase/range between trigger modes',()=>{
  const db = fixture(), event = map()
  const p = event.pages[0]
  p.trigger='PlayerTouch'
  setTrigger(p)
  assert.equal(p.phase,'afterStep')
  p.trigger='PlayerStep'
  setTrigger(p)
  assert.equal(p.chanceOneIn,1)
  assert.ok(!('phase' in p) && !('range' in p))
  p.chanceOneIn=0
  assert.throws(()=>validate(event,false,db),/概率/)
  p.chanceOneIn=32
  validate(event,false,db)
  p.trigger='Search'
  setTrigger(p)
  assert.equal(p.range,'self')
  assert.ok(!('chanceOneIn' in p))
})

test('event references reach both If branches, nested conditions, choices, dialogues, and party operations',()=>{
  const db = fixture(), check = createValidator(db)
  const branch = {
    type:'If', condition:{type:'Any',branches:[[{type:'Not',condition:{type:'Actor',actorId:'actor'}}]]},
    yes:[{type:'ShowDialogue',dialogueId:'dialogue'}], no:[{type:'Common',id:'routine'}]
  }
  const event = map(branch)
  db.related(MAP)[0]=event
  db.related(COMMON).push({id:'parent',pages:[page(),page({type:'Common',id:'routine'})]})
  check(event,false)
  assert.deepEqual(callers(db,'routine'),['地图 · 港口 · 第 1 页','公共 · parent · 第 2 页','对白 · dialogue'])
  branch.condition.branches[0][0].condition.actorId='gone'
  assert.throws(()=>check(event,false),/gone/)
  branch.condition.branches[0][0].condition.actorId='actor'
  branch.no[0].id='absent'
  assert.throws(()=>check(event,false),/absent/)
  branch.no[0].id='routine'
  db.related('text/dialogues')[0].eventId='missing'
  assert.throws(()=>check(event,false),/missing/)
  for (const command of [
    {type:'If',condition:{type:'Switch',key:'f',value:true},then:[],else:[]},
    {type:'CallCommon',id:'routine',args:{}}, {type:'ShowChoices',choices:[],key:'response'},
    {type:'Roster',key:'team',protectedActors:['missing']},
    {type:'Battle',key:'result',actorId:'actor',troopId:'unknown'},
    {type:'ScalePartyHealth',percent:101}, {type:'ScreenEffect',kind:'flash',frames:0},
    {type:'AddItem',itemId:'item',amount:1.5}, {type:'ShowPicture',path:'../unsafe.png'}
  ]) assert.throws(()=>check(program(command),true),/program/)
})

test('direct, slot and return-point transfers resolve level membership and enabled anchors',t=>{
  const db = fixture()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'v2-targets-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  db.path = path.join(dir,'sample.ldtk')
  const port = {iid:'port',__identifier:'MapEvent',__grid:[0,0],__pivot:[0,0],px:[0,0],width:16,height:16,
    fieldInstances:[{__identifier:'targets',__type:'Array<EntityRef>',defUid:1,__value:[{entityIid:'dock'}]}]}
  const dock = {iid:'dock',__identifier:'MapEvent'}
  const level = (iid,entities)=>({iid,identifier:iid,layerInstances:[{entityInstances:entities}]})
  fs.writeFileSync(db.path,JSON.stringify({worlds:[{levels:[level('first',[port]),level('second',[dock]),level('empty',[])]}],
    defs:{entities:[{identifier:'MapEvent',fieldDefs:[{identifier:'targets',uid:1}]}]}}))
  const row = {entityIid:'dock',anchors:[{role:'landing'},{role:'return',key:'home'}],pages:[]}
  db.related(MAP).push(row)
  const target = {entityIid:'dock',levelIid:'second'}
  const direct = {type:'Transfer',...target,returnPoint:{...target,anchorKey:'home'}}
  const list = targets(db)
  assert.deepEqual(list[0].slots,[target])
  assert.equal(list[1].landing,true)
  assert.equal(list[2].entityIid,null)
  const check = createValidator(db)
  check(map(direct,{type:'Transfer',targetSlot:0},{type:'TransferSlot',slot:0}),false)
  assert.throws(()=>check(map({...direct,levelIid:'first'}),false),/目标关卡/)
  assert.throws(()=>check(map({...direct,returnPoint:{...target,anchorKey:'wrong'}}),false),/锚点/)
  assert.throws(()=>check(map({type:'Transfer',targetSlot:-1}),false),/槽位/)
  assert.throws(()=>check(map({type:'TransferSlot',slot:1}),false),/槽位/)
  assert.throws(()=>check(map({...direct,arrivalRules:[{conditions:[{type:'Item',itemId:'gone',amount:1}]}]}),false),/gone/)
  row.enabled=false
  assert.throws(()=>validate(map(direct),false,db),/锚点/)
})
