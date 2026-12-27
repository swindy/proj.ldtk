'use strict'

// The campaign has no separate shop table. Follow the same dispatch chain
// as commerce() in Game/src/campaign/map-events.mjs. Never derive event IDs
// from a shelf number or replace the surrounding program when editing stock.
const COMMON = 'events/common-events', ITEMS = 'inventory/items'
const roots = ['shop_lookup','shop_dispatch','shop_food','inn_price']
function hasShops(db) {
  // A broken optional table must not stop the entire database from opening.
  // The common-event tab reports the underlying read error on selection.
  try { return db.related(COMMON).some(e=>roots.includes(e.id)) }
  catch { return false }
}
const first = (event,type)=>event?.program?.find(c=>c.type===type)
const lookupKeys = ['shopLookupEarly','shopLookupLate']

function collect(events) {
  const byId = new Map(events.map(e=>[e.id,e]))
  const lookup = byId.get('shop_lookup'), dispatch = byId.get('shop_dispatch')
  const selection = lookup?.program?.[0], cases = first(dispatch,'Switch')?.cases
  const result = []
  function add(kind,event,command,slot) {
    result.push({kind,id:event?.id ?? dispatch?.id ?? lookup.id,event,command,slot})
  }
  if (Array.isArray(selection?.validIds)) for (const slot of selection.validIds) {
    const branch = cases?.[slot]?.[0]
    const event = branch?.type==='CallCommon' ? byId.get(branch.id) : null
    add('stock',event,first(event,'OpenShop'),slot)
  }
  const food = byId.get('shop_food'), inn = byId.get('inn_price')
  if (food) add('food',food,first(food,'OpenShop'))
  if (lookup) add('lookup',lookup,selection)
  if (inn) add('inn',inn,inn.program?.[0])
  return result
}

function rows(db) {
  return collect(db.related(COMMON)).map(row=>({
    ...row,
    get name() {
      const label = row.event?.name || row.event?.id || '缺少货架 '+row.slot
      if (row.kind!=='stock' || !Array.isArray(row.command?.goods)) return label
      const names = row.command.goods.map(g=>db.find(ITEMS,g.itemId)?.name || g.itemId)
      return [label,...names].join(' · ')
    }
  }))
}

// Only validate changed commerce programs. Unrelated edits in the same
// common-event table must not be blocked by pre-existing custom data.
function validate(db) {
  if (!db.dirty.has(COMMON)) return
  const original = db.file(COMMON).originalText
  const before = collect(JSON.parse(original.replace(/^\uFEFF/,'')).rows)
  const key = r=>r.kind==='stock' ? 'stock:'+r.slot : r.kind
  const previous = new Map(before.map(r=>[key(r),r]))
  const current = collect(db.rows(COMMON))
  for (const row of current) {
    const old = previous.get(key(row))
    const c = row.command
    if (old?.id===row.id && JSON.stringify(old.command)===JSON.stringify(c)) continue
    const label = row.event?.name || row.id
    if (row.kind==='stock') {
      if (!Array.isArray(c?.goods)) throw Error('货架 '+row.slot+' 缺少商店指令或商品列表')
      if (db.tables.has(ITEMS)) for (const g of c.goods)
        if (!db.find(ITEMS,g.itemId)) throw Error(label+' 引用了不存在的商品 · '+g.itemId)
    }
    if (row.kind==='food' && (!Array.isArray(c?.services) ||
      c.services.some(s=>![s.cost,s.amount].every(n=>Number.isSafeInteger(n) && n>=0))))
      throw Error(label+' 的售价和兵粮数量应为非负整数')
    if (row.kind==='inn' && (!Array.isArray(c?.innPriceByParentPlace) ||
      c.innPriceByParentPlace.some(n=>!Number.isSafeInteger(n) || n<0)))
      throw Error(label+' 的住宿单价应为非负整数')
    if (row.kind==='lookup' && (!Array.isArray(c?.validIds) ||
      ![c.selectEarly?.shiftRight,c.selectEarly?.lessThan,c.fallback].every(Number.isSafeInteger) ||
      !lookupKeys.every(k=>Array.isArray(c[k]))))
      throw Error(label+' 需要整数选店规则与地点映射')
  }
}

function render(parent,db,row,ui) {
  function node(p,tag,cls,text) {
    const el = parent.ownerDocument.createElement(tag)
    if (cls) el.className = cls
    if (text!=null) el.textContent = text
    p.appendChild(el)
    return el
  }
  function section(p,title) {
    const box = node(p,'section','db-section')
    node(box,'h3',null,title)
    return box
  }
  function button(p,title,run) {
    const b = node(p,'button','gray',title)
    b.type = 'button'
    b.onclick = run
    return b
  }
  function changed() {
    db.touch(COMMON)
    ui.changed()
  }
  function input(p,title,obj,key,path=key,readOnly=false) {
    const wrap = node(p,'label','db-field')
    node(wrap,'span',null,title)
    const el = node(wrap,'input')
    el.name = path
    el.type = typeof obj[key]==='number' ? 'number' : 'text'
    el.value = obj[key] ?? ''
    el.readOnly = readOnly
    if (!readOnly) el.oninput = ()=>{
      obj[key] = el.type==='number' ? el.valueAsNumber : el.value
      changed()
    }
  }
  function select(p,name,title) {
    const el = node(p,'select')
    el.name = name
    el.setAttribute('aria-label',title)
    return el
  }
  function option(el,value,label) {
    node(el,'option',null,label).value = value
  }
  const {event,command:c,kind,slot} = row
  const left = node(parent,'div','db-stack'), right = node(parent,'div','db-stack')
  const base = section(left,'公共事件')
  if (event) {
    input(base,'名称',event,'name')
    input(base,'ID',event,'id','id',true)
    if (ui.editEvent) button(base,'编辑公共事件',()=>ui.editEvent(event)).dataset.dbAction = 'edit-shop-event'
  }
  if (kind==='stock') {
    if (!Array.isArray(c?.goods)) return node(right,'p','db-notice','货架 '+slot+' 配置不完整，请检查商店分支和打开商店指令。')
    const lookup = db.find(COMMON,'shop_lookup')?.program?.[0]
    const places = section(left,'货架 '+slot+' · 父地点编号')
    for (const [i,key] of lookupKeys.entries()) {
      const ids = []
      lookup?.[key]?.forEach((value,id)=>{ if (value===slot) ids.push(id) })
      node(places,'span',null,(i?'区域 B':'区域 A')+' · '+(ids.join('、') || '无'))
    }
    const stock = section(right,'商品列表 · '+c.goods.length)
    const items = db.related(ITEMS)
    function itemSelect(p,name,id,run) {
      const sel = select(p,name,id==null?'添加商品':'选择商品')
      if (id==null) option(sel,'','＋ 添加商品')
      if (id!=null && !items.some(item=>item.id===id)) option(sel,id,id)
      for (const item of items) option(sel,item.id,(item.name || item.originalName || '未命名')+' · '+item.id+
        (item.price==null?'':' · '+item.price+' 金'))
      sel.value = id ?? ''
      sel.onchange = ()=>{ if (sel.value) { run(sel.value); changed(); ui.refresh() } }
    }
    for (const [i,g] of c.goods.entries()) {
      const line = node(stock,'div','db-reference')
      itemSelect(line,'goods.'+i+'.itemId',g.itemId,id=>g.itemId=id)
      const up = button(line,'↑',()=>{
        c.goods.splice(i-1,0,c.goods.splice(i,1)[0])
        changed()
        ui.refresh()
      })
      up.disabled = i===0
      up.title = '上移商品'
      button(line,'×',()=>{ c.goods.splice(i,1); changed(); ui.refresh() }).title = '移除商品'
    }
    itemSelect(stock,'goods',null,id=>c.goods.push({itemId:id}))
    node(stock,'small','db-shared','售价来自「物品」，商品顺序与货架一致。')
    return
  }
  if (kind==='food') {
    if (!Array.isArray(c?.services)) return node(right,'p','db-notice','缺少兵粮服务配置。')
    for (const [i,service] of c.services.entries()) {
      const line = node(section(right,'兵粮 · 第 '+(i+1)+' 档'),'div','db-pair')
      input(line,'售价',service,'cost','services.'+i+'.cost')
      input(line,'兵粮数量',service,'amount','services.'+i+'.amount')
    }
    return
  }
  const inn = kind==='inn'
  const sources = inn ? ['innPriceByParentPlace'] : lookupKeys
  if (!sources.every(k=>Array.isArray(c?.[k])) || !inn && !Array.isArray(c.validIds))
    return node(right,'p','db-notice','缺少地点配置，请检查公共事件。')
  if (!inn && c.selectEarly) {
    const area = section(left,'地点选店')
    node(area,'span',null,'全局横坐标右移后小于阈值时使用区域 A，否则使用区域 B。')
    const line = node(area,'div','db-pair')
    input(line,'右移位数',c.selectEarly,'shiftRight','selectEarly.shiftRight')
    input(line,'阈值',c.selectEarly,'lessThan','selectEarly.lessThan')
    input(area,'无匹配时返回',c,'fallback')
  }
  const box = section(right,inn?'旅店 · 每人单价':'地点对应的货架')
  const pages = select(box,'placeRange','父地点编号范围')
  const count = Math.max(...sources.map(k=>c[k].length))
  for (let start=0; start<count; start+=16)
    option(pages,start,'父地点 '+start+' – '+Math.min(count-1,start+15))
  const body = node(box,'div','db-stack')
  function draw() {
    body.replaceChildren()
    const offset = Number(pages.value)
    for (let i=offset; i<Math.min(count,offset+16); i++) {
      if (inn) input(body,'父地点 '+i,c.innPriceByParentPlace,i,'innPriceByParentPlace.'+i)
      else {
        const line = node(body,'div','db-pair')
        for (const [side,key] of lookupKeys.entries()) {
          if (i>=c[key].length) continue
          const label = node(line,'label','db-field')
          const title = '父地点 '+i+(side?' · B':' · A')
          node(label,'span',null,title)
          const sel = select(label,key+'.'+i,title)
          const value = c[key][i]
          // Unmapped numeric codes are intentional. Preserve them even if
          // the user changes a neighboring slot or opens another page.
          if (value!==c.fallback && !c.validIds.includes(value)) option(sel,value,'默认 · '+value)
          if (Number.isInteger(c.fallback) && !c.validIds.includes(c.fallback)) option(sel,c.fallback,'回退值 · '+c.fallback)
          for (const id of c.validIds) option(sel,id,'货架 '+id)
          sel.value = value
          sel.onchange = ()=>{ c[key][i] = Number(sel.value); changed() }
        }
      }
    }
  }
  pages.onchange = draw
  draw()
}

module.exports = {hasShops,rows,render,validate}
