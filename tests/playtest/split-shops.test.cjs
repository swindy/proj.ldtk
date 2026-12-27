'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const shops = require('../../app/assets/split-shops.cjs')
const COMMON = 'events/common-events', ITEMS = 'inventory/items'

function fixture() {
  const items = [{id:'sword',name:'短剑',price:30},{id:'staff',name:'棍子',price:20}]
  const events = [
    {id:'shop_lookup',program:[{type:'LookupShop',validIds:[7,0],fallback:-1,
      selectEarly:{shiftRight:4,lessThan:7},shopLookupEarly:[153,7],shopLookupLate:[0,7]}]},
    {id:'shop_dispatch',program:[{type:'CallCommon',id:'shop_lookup'},
      {type:'Switch',cases:{0:[{type:'CallCommon',id:'zero'}],7:[{type:'CallCommon',id:'supply'}]}}]},
    {id:'zero',name:'初始店',program:[{type:'OpenShop',goods:[]}]},
    {id:'supply',name:'补给店',program:[{type:'If',then:[],else:[]},{type:'OpenShop',
      mode:{param:'mode'},goods:[{itemId:'sword',custom:99},{itemId:'sword'}]}]},
    {id:'shop_food',program:[{type:'OpenShop',services:[{kind:'food',cost:50,amount:100}]}]},
    {id:'inn_price',program:[{type:'LookupPrice',innPriceByParentPlace:[0,15],multiplyBy:{param:'partyCount'}}]}
  ]
  const originalText = JSON.stringify({rows:events})
  const db = {
    dirty:new Set(),tables:new Set([COMMON,ITEMS]),touch:key=>db.dirty.add(key),
    file:()=>({originalText}),rows:key=>key===COMMON ? events : items,
    related:key=>db.tables.has(key) ? db.rows(key) : [],
    find:(key,id)=>db.related(key).find(r=>r.id===id)
  }
  return {db,events,items}
}

test('shops resolve the runtime dispatch order and retain source event and item identity',()=>{
  const {db,events,items} = fixture()
  assert.ok(shops.hasShops(db))
  const rows=shops.rows(db)
  assert.deepEqual(rows.map(r=>r.id),['supply','zero','shop_food','shop_lookup','inn_price'])
  assert.equal(rows[0].event,events[3])
  assert.equal(rows[0].command,events[3].program[1])
  assert.equal(rows[1].slot,0)
  assert.equal(rows[0].name,'补给店 · 短剑 · 短剑')
  items[0].name='铁剑'
  assert.equal(rows[0].name,'补给店 · 铁剑 · 铁剑')
  assert.equal(db.dirty.size,0)
  db.tables.delete(COMMON)
  assert.equal(shops.hasShops(db),false)
  assert.deepEqual(shops.rows(db),[])
})

// Exercise the actual change handlers without a browser or a game checkout.
function form(db,row) {
  const controls = []
  const doc = {createElement:()=>{
    const el={ownerDocument:doc,value:'',dataset:{},setAttribute(){},appendChild(){},replaceChildren(){}}
    controls.push(el)
    return el
  }}
  shops.render(doc.createElement(),db,row,{changed(){},refresh(){}})
  return (name,value)=>{
    const el = controls.find(c=>c.name===name)
    assert.ok(el,name)
    el.value = String(value)
    el.valueAsNumber = Number(value)
    if (el.oninput) el.oninput()
    else el.onchange()
  }
}

test('shop, food, lookup and inn fields update only the intended slots in the common draft',()=>{
  const {db,events} = fixture()
  const expected=structuredClone(events)
  const [stock,zero,food,lookup,inn] = shops.rows(db)
  form(db,stock)('goods.0.itemId','staff')
  expected[3].program[1].goods[0].itemId='staff'
  form(db,zero)('goods','sword')
  expected[2].program[0].goods.push({itemId:'sword'})
  form(db,food)('services.0.cost',30)
  expected[4].program[0].services[0].cost=30
  form(db,lookup)('shopLookupEarly.1',0)
  expected[0].program[0].shopLookupEarly[1]=0
  form(db,inn)('innPriceByParentPlace.0',20)
  expected[5].program[0].innPriceByParentPlace[0]=20
  shops.validate(db)
  assert.deepEqual([...db.dirty],[COMMON])
  assert.deepEqual(events,expected)
})

test('shop validation rejects broken dispatch, stock and negative charges without blocking unrelated drafts',()=>{
  const {db,events}=fixture()
  db.touch(COMMON)
  db.tables.delete(ITEMS)
  shops.validate(db)
  db.tables.add(ITEMS)
  events[1].program[1].cases[7][0].id='missing'
  assert.throws(()=>shops.validate(db),/货架 7/)
  events[1].program[1].cases[7][0].id='supply'
  events[3].program[1].goods[0].itemId='missing'
  assert.throws(()=>shops.validate(db),/不存在的商品/)
  events[3].program[1].goods[0].itemId='staff'
  events[5].program[0].innPriceByParentPlace[0]=-1
  assert.throws(()=>shops.validate(db),/住宿单价/)
})
