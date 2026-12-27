'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const commands = require('../../app/assets/split-commands.cjs')
const events = require('../../app/assets/split-events.cjs')
const spec = require('../../app/assets/events-v1.json')

const data = {
  'events/flags':[{id:'flag',name:'出发'}],
  'events/map-events':[{levelIid:'town',entityIid:'gate',name:'村口',anchors:[{role:'landing'}]}],
  'events/common-events':[{id:'rest',name:'投宿',program:[]}],
  'text/dialogues':[{id:'room',text:'备用文本',eventId:'rest'}],
  'actors/actors':[{id:'hero',name:'主角'}],
  'inventory/items':[{id:'key',name:'钥匙'}],
  'battle/troops':[{id:'enemy',name:'敌兵'}],
  'inventory/shops':[{id:'inn',name:'客栈'}],
  'resources/images':[{path:'assets/intro.png'}]
}
const db = {
  related:table=>data[table] ?? [],
  find:(table,id)=>db.related(table).find(r=>r.id===id)
}

test('V2 map and common menus cover every game command with usable defaults',()=>{
  for (const common of [false,true]) {
    const choices = commands.templates({db,common})
    choices.ShowText.text = '你好'
    for (const type of [...Object.keys(spec.commands),'ShowDialogue']) {
      assert.equal(choices[type]?.type,type)
      assert.notEqual(commands.caption(type),type)
    }
    assert.deepEqual(choices.Common,{type:'Common',id:'rest'})
    assert.deepEqual(choices.Transfer,{type:'Transfer',levelIid:'town',entityIid:'gate'})
    assert.equal(choices.Battle.troopId,'enemy')
    assert.equal(choices.Shop.shopId,'inn')
    assert.equal(choices.ShowChoices.choices.length,2)
    const program = Object.values(choices)
    if (common) events.validate({id:'test_event',program},true,db)
    else events.validate({entityIid:'gate',order:0,anchors:[],pages:[{...events.blankPage(),commands:program}]},false,db)
  }
})

test('Every V2 condition is available in page and nested If conditions',()=>{
  for (const type of Object.keys(spec.conditions)) assert.ok(commands.conditionLabels[type],type)
  const conditions = Object.keys(commands.conditionLabels).map(type=>commands.condition(type,db))
  const nested = {type:'Any',branches:[conditions,[{type:'Not',condition:commands.condition('Switch',db)}]]}
  events.validate({id:'conditional',pages:[{trigger:'ActionButton',conditions,
    commands:[{type:'If',condition:nested,yes:[],no:[]}]}]},true,db)
})

test('If branches edit the actual yes/no arrays, including nested decisions',()=>{
  const choices = commands.templates({db})
  const nested = commands.templates({db}).If
  const original = structuredClone(choices.If)
  const [yes,no] = commands.branches(choices.If)
  assert.deepEqual(choices.If,original)
  yes.owner[yes.key].push(choices.ShowChoices,nested)
  no.owner[no.key].push(choices.Common)
  const cancel = commands.branches(nested)[1]
  cancel.owner[cancel.key].push(choices.Shop)
  assert.equal(choices.If.yes[1].no[0].shopId,'inn')
  assert.equal(choices.If.no[0].id,'rest')
  assert.ok(!Object.hasOwn(choices.If,'then'))
  events.validate({id:'decision',program:[choices.If]},true,db)
})

test('Summaries resolve dialogue redirects, common events, troops, shops and both transfer shapes',()=>{
  const choices = commands.templates({db})
  assert.match(commands.summary(choices.ShowDialogue,db),/公共事件 · 投宿/)
  assert.equal(commands.summary(choices.Common,db),'投宿')
  assert.match(commands.summary(choices.Battle,db),/敌兵/)
  assert.match(commands.summary(choices.Shop,db),/客栈/)
  assert.equal(commands.summary(choices.Transfer,db),'村口')
  assert.equal(commands.summary({type:'Transfer',targetSlot:2},db),'槽位 2')
  assert.equal(commands.summary({type:'TransferSlot',slot:3},db),'槽位 3')
})
