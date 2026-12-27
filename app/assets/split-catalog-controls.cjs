'use strict'

// Troops and shops have optional fields. Rendering their defaults must not
// materialize them in an unrelated edit or turn a missing rate into a free inn.
function controls(db,table,row,ui,{node,button,changed,take}) {
  function update(redraw=false) {
    changed(table)
    if (redraw) ui.refresh()
  }
  function number(parent,key,label,{min=0,max=65535,fallback,optional=false,record=row,path=key}={}) {
    if (record===row) take(key)
    const field = node(parent,'label','db-field')
    node(field,'span',null,label)
    const input = node(field,'input')
    input.name = path
    input.type = 'number'
    input.min = min
    input.max = max
    input.step = 1
    input.value = record[key] ?? fallback ?? ''
    if (optional) input.placeholder = '未设置'
    input.oninput = ()=>{
      if (optional && input.value==='' && !input.validity?.badInput) delete record[key]
      else record[key] = input.valueAsNumber
      update()
    }
  }
  function flag(parent,key,label,edit) {
    take(key)
    const field = node(parent,'label','db-flag')
    const input = node(field,'input')
    input.name = key
    input.type = 'checkbox'
    input.checked = !!row[key]
    node(field,'span',null,label)
    input.onchange = ()=>{
      row[key] = input.checked
      if (edit) edit(input.checked)
      update(!!edit)
    }
    return input
  }
  function actions(line,key,index) {
    const list = row[key]
    const up = button(line,'↑',()=>{
      list.splice(index-1,0,list.splice(index,1)[0])
      update(true)
    })
    up.title = '上移第 '+(index+1)+' 项'
    up.disabled = index===0
    button(line,'×',()=>{
      list.splice(index,1)
      update(true)
    }).title = '移除第 '+(index+1)+' 项'
  }
  function picker(parent,name,label,target,current,empty,edit,exclude=[]) {
    const select = node(parent,'select')
    select.setAttribute('aria-label',label)
    select.name = name
    if (empty) node(select,'option',null,empty).value = ''
    let count = 0
    for (const item of db.related(target)) {
      if (item.id!==current && exclude.includes(item.id)) continue
      const extra = target==='inventory/items' && item.price!=null ? ' · '+item.price+' 金' : ''
      const title = (item.name || item.originalName || '未命名')+' · '+item.id+extra
      node(select,'option',null,title).value = item.id
      count++
    }
    if (current && !db.find(target,current)) node(select,'option',null,'缺失 · '+current).value = current
    select.value = current ?? ''
    select.disabled = !current && count===0
    select.onchange = ()=>edit(select.value)
    return select
  }
  function references(parent,key,label,target,{duplicates=false,max=Infinity}={}) {
    take(key)
    const list = row[key] ?? []
    const exclude = duplicates ? [] : list
    for (const [i,value] of list.entries()) {
      const line = node(parent,'div','db-reference')
      picker(line,key+'.'+i,label+' '+(i+1),target,value,null,id=>{
        list[i] = id
        update(true)
      },exclude)
      actions(line,key,i)
    }
    if (list.length<max) picker(parent,key,'添加'+label,target,null,'＋ 添加'+label,id=>{
      if (id) {
        list.push(id)
        row[key] = list
        update(true)
      }
    },exclude)
  }
  function callers(parent,type,key) {
    const details = node(parent,'details','db-fold')
    details.dataset.dbPath = 'callers'
    node(details,'summary',null,'调用此记录的事件')
    const body = node(details,'div','db-section-fields')
    function uses(value) {
      return value!=null && typeof value==='object' &&
        (value.type===type && value[key]===row.id || Object.values(value).some(uses))
    }
    details.ontoggle = ()=>{
      if (!details.open || body.childElementCount) return
      for (const table of ['events/common-events','events/map-events']) {
        for (const event of db.related(table)) if (uses(event)) {
          const title = (event.id ? '公共 · ' : '地图 · ')+(event.name || event.id || event.entityIid)
          button(body,title,()=>ui.showMember(table,event))
        }
      }
      if (!body.childElementCount) node(body,'small',null,'暂无直接调用。')
    }
  }
  return {update,number,flag,actions,picker,references,callers}
}

module.exports = {controls}
