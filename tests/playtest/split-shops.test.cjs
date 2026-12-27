'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {render} = require('../../app/assets/split-form.cjs')
const shops = 'inventory/shops', troops = 'battle/troops', common = 'events/common-events'

// Run the same form and callbacks as the split database on a small in-memory
// catalog. Rebuild the controls when the real editor requests a refresh.
function form(table,row,extra={}) {
  const records = {
    'inventory/items':[{id:'sword',name:'短剑',price:30},{id:'staff',name:'棍子',price:20}],
    'skills/skills':[{id:'fire',name:'火计'}],
    [table]:[row],...extra
  }
  const dirty = new Set(), links = [], elements = []
  const db = {
    tables:new Set(Object.keys(records)), rows:key=>records[key], touch:key=>dirty.add(key),
    related:key=>records[key] ?? [], find:(key,id)=>db.related(key).find(r=>r.id===id),
    key:()=>'id', memberActor:(id,t)=>db.find(t,id), memberName:(id,t)=>db.find(t,id)?.name
  }
  const doc = {createElement:tag=>{
    const el = {ownerDocument:doc,tag,dataset:{},children:[],setAttribute(){},
      get childElementCount(){return this.children.length},
      appendChild(child){this.children.push(child); child.parentElement=this},
      replaceChildren(){this.children.length=0}}
    elements.push(el)
    return el
  }}
  function refresh() {
    elements.length=0
    render(doc.createElement('div'),db,table,row,{refresh,changed(){},images(){},
      showMember:(table,r)=>links.push([table,r]),
      battler:(el,id)=>{el.frame=id}})
  }
  refresh()
  const field = name=>elements.find(c=>c.name===name)
  function set(name,value) {
    const el = field(name)
    assert.ok(el,name)
    assert.ok(!el.disabled,name)
    if (el.tag==='select') assert.ok(el.children.some(o=>o.value===value),name+' option '+value)
    el.value = value
    el.valueAsNumber = Number(value)
    el.checked = value
    if (el.oninput) el.oninput()
    else el.onchange()
  }
  return {dirty,links,elements,field,set}
}

test('V2 shops edit ordered stock with distinct product choices, sell rules and event links',()=>{
  const row = {id:'shop',name:'商店',items:['sword'],sell:true,acceptAll:true}
  const event = {id:'dispatch',pages:[{commands:[{type:'If',yes:[{type:'Shop',shopId:'shop'}]}]}]}
  const {dirty,elements,field,set,links} = form(shops,row,{[common]:[event]})
  assert.equal(dirty.size,0)
  assert.deepEqual(field('items').children.map(c=>c.value),['','staff'])
  set('items','staff')
  assert.equal(field('items').disabled,true)
  field('items.1').parentElement.children[1].onclick()
  assert.deepEqual(row.items,['staff','sword'])
  field('items.1').parentElement.children[2].onclick()
  set('items.0','sword')
  set('sell',false)
  assert.equal(field('acceptAll').disabled,true)
  assert.deepEqual(row,{id:'shop',name:'商店',items:['sword'],sell:false,acceptAll:false})
  const callers=elements.find(el=>el.dataset.dbPath==='callers')
  callers.open=true
  callers.ontoggle()
  elements.find(el=>el.textContent==='公共 · dispatch').onclick()
  assert.deepEqual(links,[[common,event]])
  assert.deepEqual([...dirty],[shops])
})

test('free per-member lodging, fixed prices and food packages coexist without side effects',()=>{
  const row = {id:'inn',name:'客栈',items:[],restPerMember:0,custom:'preserved'}
  const original = structuredClone(row)
  const {dirty,field,set} = form(shops,row)
  assert.equal(field('restMode').value,'restPerMember')
  assert.equal(field('restPerMember').value,0)
  assert.deepEqual(row,original)
  set('restPerMember',3)
  set('restMode','rest')
  assert.equal(row.rest,3)
  assert.equal('restPerMember' in row,false)
  field('food').onclick()
  set('food.0.amount',1000)
  set('food.0.cost',25)
  assert.deepEqual(row.food,[{amount:1000,cost:25}])
  set('restMode','none')
  assert.equal('rest' in row,false)
  assert.equal(row.custom,'preserved')
  assert.deepEqual([...dirty],[shops])
})

test('V2 troop panel selects same-table members, honors repeats and preserves absent optional fields',()=>{
  const leader={id:'chief',name:'主将',hp:10,attack:1,levelOffset:10}
  const soldier={id:'soldier',name:'士兵',hp:5,attack:1,battlerId:4}
  const {dirty,elements,field,set,links}=form(troops,leader,{[troops]:[leader,soldier]})
  assert.equal('members' in leader,false)
  assert.equal('strength' in leader,false)
  assert.equal(dirty.size,0)
  assert.equal(field('levelOffset').value,10)
  set('levelMode','level')
  set('level',5)
  assert.equal('levelOffset' in leader,false)
  set('skills','fire')
  set('drop','sword')
  set('strength',0)
  assert.equal(leader.strength,0)
  set('strength','')
  assert.equal('strength' in leader,false)
  for(let i=0;i<6;i++) set('members','soldier')
  assert.equal(field('members'),undefined)
  assert.deepEqual(leader.members,Array(6).fill('soldier'))
  const member=elements.find(el=>el.dataset.enemyId==='soldier')
  assert.equal(member.children[0].frame,4)
  assert.equal(member.children[1].textContent,'士兵')
  member.onclick()
  assert.deepEqual(links,[[troops,soldier]])
  assert.deepEqual(leader.skills,['fire'])
  assert.equal(leader.drop,'sword')
  assert.deepEqual([...dirty],[troops])
})
