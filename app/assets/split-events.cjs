'use strict'

// A common event can be a program or a list of conditional pages.
// A map event with no pages can still define start and return anchors.
const fields = require('./split-event-fields.cjs')
const {targets,createValidator,validate} = require('./split-event-validation.cjs')
const COMMON = 'events/common-events'
const triggers = {ActionButton:'确定键',PlayerTouch:'玩家接触',PlayerStep:'玩家移动一步',Search:'调查',
  EventTouch:'事件接触',Autorun:'自动执行',Parallel:'并行处理'}
const label = (names,id)=>Object.hasOwn(names,id) ? names[id] : id
function node(p,tag,cls,text) {
  const el = p.ownerDocument.createElement(tag)
  if (cls) el.className = cls
  if (text!=null) el.textContent = text
  p.appendChild(el)
  return el
}
function button(p,text,action,run,cls='gray') {
  const b = node(p,'button',cls,text)
  b.type = 'button'
  b.dataset.action = action
  b.onclick = run
  return b
}
function select(p,name,values,current,edit) {
  const el = node(p,'select')
  el.name = name
  if (current!=null && !Object.hasOwn(values,current)) node(el,'option',null,current).value = current
  for (const [key,title] of Object.entries(values)) node(el,'option',null,title).value = key
  if (current!=null) el.value = current
  el.onchange = ()=>edit(el.value,el)
  return el
}
function panel(p,title) {
  const box = node(p,'section','me-panel')
  node(box,'div','me-section-title',title)
  return box
}
function blankPage(common=false) {
  if (common) return {trigger:'ActionButton',conditions:[],commands:[]}
  return {conditions:[],trigger:'Search',graphic:null,priority:'below',movement:{type:'fixed'},
    walkAnime:false,stepAnime:false,directionFix:false,through:true,commands:[],range:'self'}
}
function setTrigger(page) {
  if (page.trigger==='PlayerStep') page.chanceOneIn ??= 1
  else delete page.chanceOneIn
  if (page.trigger==='PlayerTouch') page.phase ??= 'afterStep'
  else delete page.phase
  if (page.trigger==='Search' || page.trigger==='ActionButton')
    page.range = page.trigger==='Search' ? 'self' : 'front'
  else delete page.range
}

function conditions(p,page,db,change) {
  const {conditionLabels:tests,condition} = require('./split-commands.cjs')
  const list = page.conditions ?? []
  const add = node(p,'div','ev-add')
  const picker = select(add,'conditionType',tests,'Switch',()=>{})
  picker.setAttribute('aria-label','条件类型')
  button(add,'＋ 添加','add-condition',()=>change(()=>{
    page.conditions ??= []
    page.conditions.push(condition(picker.value,db))
  }),'blue')
  if (!list.length) node(p,'small','ev-muted','无条件限制')
  for (const [index,c] of list.entries()) {
    const item = node(p,'details','ev-test')
    item.open = list.length<=2 || index===list.length-1
    const head = node(item,'summary',null,label(tests,c.type ?? c.variable) ?? '条件')
    button(head,'×','remove-condition',e=>{
      e.preventDefault()
      change(()=>list.splice(index,1))
    },'dark').title = '移除条件'
    fields.render(item,c,{db,skip:['type'],prefix:'conditions.'+index+'.',change})
  }
}

function pageOptions(p,page,event,db,change) {
  const more = node(p,'div','ev-options')
  if (!page) p.classList.add('ev-marker')
  if (page) {
    const skip = ['conditions','commands','movement','graphic','trigger','priority','walkAnime','stepAnime','directionFix','through']
    const extra = panel(more,'事件页设置')
    fields.render(extra,page,{db,skip,change})
    if (page.graphic) fields.render(extra,page.graphic,{db,skip:['tile','characterId','direction'],prefix:'graphic.',change})
    if (page.movement) fields.render(extra,page.movement,{db,skip:['type','speed','frequency','route'],prefix:'movement.',change})
    if (!extra.querySelector('.se-row')) extra.remove()
  }
  const meta = panel(more,'地图事件属性')
  // Moving the bound entity is a map operation, not a transfer target edit.
  if (event.levelIid) node(meta,'small','ev-muted','所属关卡 · '+event.levelIid)
  fields.render(meta,event,{db,skip:['entityIid','levelIid','name','note','enabled','order','pages','legacy'],change})
  if (event.legacy) {
    const legacy = node(meta,'details','ev-test')
    node(legacy,'summary',null,'原始记录')
    fields.render(legacy,event.legacy,{db,prefix:'legacy.',change})
  }
}

function toPages(event) {
  if (Array.isArray(event.pages) || !Array.isArray(event.program)) return
  event.pages = [{...blankPage(true),commands:event.program}]
  delete event.program
}

function commonHeader(p,event,db,change) {
  const convert = button(p,'转为分页事件','convert-pages',()=>change(()=>toPages(event)),'blue')
  convert.title = '将现有指令保留为第 1 页，之后可添加条件页。可用撤销还原。'
}
function commonDetails(p,event,db,change,page) {
  if (page) {
    const tests = panel(p,'事件页条件')
    tests.classList.add('me-conditions')
    conditions(tests,page,db,change)
    const settings = panel(p,'事件页设置')
    select(node(settings,'label',null,'触发条件'),'trigger',triggers,page.trigger,v=>change(()=>{
      page.trigger = v
      setTrigger(page)
    }))
    fields.render(settings,page,{db,skip:['trigger','conditions','commands'],change})
  }
  const meta = panel(p,'公共事件属性')
  node(meta,'small','ev-muted',event.id)
  node(meta,'small','ev-muted',page ? '公共事件按条件选页。用于开场时，触发条件需设为确定键。' : '由地图事件、公共事件或对白调用。需要按条件执行时可转为分页事件。')
  fields.render(meta,event,{db,skip:['id','name','program','pages','note'],change})
}

// Traverse only on demand. The draft can contain edits in several tables,
// including calls nested in either side of an If.
function callers(db,id) {
  function uses(value) {
    if (!value || typeof value!=='object') return false
    if ((value.type==='Common' || value.type==='CallCommon') && value.id===id) return true
    return Object.values(value).some(uses)
  }
  const matches = []
  for (const r of db.related('events/map-events')) {
    for (const [index,page] of r.pages.entries()) {
      if (uses(page)) matches.push('地图 · '+(r.name || r.entityIid)+' · 第 '+(index+1)+' 页')
    }
  }
  for (const r of db.related(COMMON)) {
    const name = '公共 · '+(r.name ? r.name+' · ' : '')+r.id
    if (r.pages) {
      for (const [index,page] of r.pages.entries()) if (uses(page)) matches.push(name+' · 第 '+(index+1)+' 页')
    } else if (uses(r.program)) matches.push(name)
  }
  for (const r of db.related('text/dialogues')) {
    if (r.eventId===id) matches.push('对白 · '+(r.label ? r.label+' · ' : '')+r.id)
  }
  if (db.related('system/new-game')[0]?.introEvent===id) matches.push('开局状态 · 开场事件')
  return matches
}

function summary(parent,common,row,edit,db) {
  const box = node(parent,'section','db-section ev-summary')
  const title = node(box,'h3',null,row.name || row.id || '地图事件')
  const launch = button(title,common?'编辑公共事件':'编辑事件页','edit-event',edit,'blue')
  launch.dataset.dbAction = 'edit-event'
  launch.classList.add('ev-edit')
  node(box,'small','ev-muted',common ? row.id : row.entityIid)
  if (row.note) node(box,'p',null,row.note)
  function preview(title,list=[]) {
    const section = node(box,'details','ev-help')
    section.open = true
    node(section,'summary','ev-page',title+list.length+' 条指令')
    const ui = require('./split-commands.cjs')
    for (const command of list.slice(0,12)) {
      const line = node(section,'div','ev-line')
      node(line,'b',null,ui.caption(ui.kind(command)))
      node(line,'span',null,ui.summary(command,db))
    }
    if (list.length>12) node(section,'small','ev-muted','另有 '+(list.length-12)+' 条指令')
  }
  if (common) {
    node(box,'div',null,row.pages ? '分页公共事件 · '+row.pages.length+' 页' : '公共事件 · 主动调用')
    if (!row.pages) preview('',row.program)
    const more = node(box,'details','ev-help ev-callers')
    node(more,'summary',null,'调用来源')
    more.ontoggle = ()=>{
      if (!more.open) return
      more.ontoggle = null
      const names = callers(db,row.id)
      if (!names.length) node(more,'p',null,'未找到直接引用。')
      for (const name of names) node(more,'p',null,name)
    }
  } else {
    node(box,'div',null,(row.enabled?'已启用':'已停用')+' · 执行顺序 '+row.order+' · '+row.anchors.length+' 个锚点')
    if (!row.pages.length) {
      const more = node(box,'details','ev-help')
      more.open = true
      node(more,'summary','ev-page','暂无事件页 · '+row.anchors.length+' 个锚点')
      for (const a of row.anchors) node(more,'p',null,[a.role,a.key,a.direction].filter(Boolean).join(' · '))
    }
  }
  for (const [i,page] of (row.pages ?? []).entries()) {
    const count = page.conditions?.length ?? 0
    preview('第 '+(i+1)+' 页 · '+label(triggers,page.trigger)+' · '+count+' 个条件 · ',page.commands)
  }
  return box
}

// The toolbar library owns a separate working copy. Undo only stores the
// affected row, not a copy of every common program.
function library(dialog,db,edit,onSaved,index=0) {
  const rows = db.rows(COMMON)
  let selected = rows[index] ?? rows[0]
  const history = []
  dialog.classList.add('v2-library')
  dialog.setAttribute('aria-label','公共事件库')
  const bar = node(dialog,'div','me-bar')
  node(bar,'strong',null,'公共事件库')
  node(bar,'span','me-location','game/events/common-events.json')
  button(bar,'×','close',()=>dialog.close())
  const side = node(dialog,'aside','ev-side')
  const search = node(side,'input')
  search.type = 'search'
  search.placeholder = '搜索名称、触发入口或 ID'
  const list = node(side,'div','ev-list')
  const main = node(dialog,'main','ev-main')
  const footer = node(dialog,'div','me-footer')
  const status = node(footer,'div','me-status')
  status.setAttribute('role','status')
  function run(fn) {
    try { fn() } catch (e) {
      status.textContent = status.title = e.message ?? String(e)
      status.classList.add('me-error')
    }
  }
  function checkpoint(revert) {
    history.push(revert)
    if (history.length>100) history.shift()
  }
  function add(source) {
    const prior = selected, row = db.add(COMMON,source)
    checkpoint(()=>{ rows.splice(rows.indexOf(row),1); selected = prior })
    selected = row
    search.value = ''
    refresh()
  }
  button(footer,'新建','new',()=>run(()=>add()),'blue')
  const copy = button(footer,'复制事件','copy',()=>run(()=>add(selected)))
  const remove = button(footer,'删除事件','delete',()=>run(()=>{
    const row = selected, i = rows.indexOf(row)
    db.remove(COMMON,row)
    checkpoint(()=>{ rows.splice(i,0,row); selected = row })
    selected = rows[Math.min(i,rows.length-1)]
    refresh()
  }),'red')
  const undo = button(footer,'撤销','undo',()=>run(()=>{
    history.pop()()
    search.value = ''
    refresh()
  }))
  function save() {
    db.save()
    dialog.close()
    onSaved?.()
  }
  button(footer,'保存','save',()=>run(save),'confirm')
  button(footer,'取消','cancel',()=>dialog.close())
  function open() {
    const row = selected
    if (!row) return
    run(()=>edit(row,next=>{
      if (JSON.stringify(row)===JSON.stringify(next)) return
      const original = structuredClone(row)
      db.updateEvent(COMMON,row,next)
      checkpoint(()=>{ db.updateEvent(COMMON,row,original); selected = row })
      refresh()
    }))
  }
  function filter() {
    list.replaceChildren()
    const query = search.value.trim().toLowerCase()
    for (const row of rows) {
      const text = (row.name || row.id)+' '+row.id+' '+(row.entry?.trigger ?? '')
      if (query && !text.toLowerCase().includes(query)) continue
      const b = button(list,row.name || row.id,'select',()=>{
        selected = row
        list.querySelector('[aria-current]')?.removeAttribute('aria-current')
        b.setAttribute('aria-current','page')
        refresh(false)
      },'ev-record')
      b.dataset.eventId = row.id
      b.title = text
      b.ondblclick = open
      if (selected===row) b.setAttribute('aria-current','page')
    }
    if (!list.childElementCount) node(list,'p','ev-muted','没有匹配的公共事件')
    list.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'})
  }
  function refresh(refreshList=true) {
    if (refreshList) filter()
    undo.disabled = !history.length
    remove.disabled = copy.disabled = !selected
    status.classList.remove('me-error')
    status.textContent = history.length ? '有未保存的修改' : rows.length+' 条公共事件'
    main.replaceChildren()
    if (selected) summary(main,true,selected,open,db)
    else node(main,'p',null,'新建公共事件后可编辑触发入口和指令。')
  }
  search.oninput = filter
  dialog.onkeydown = e=>{
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='s') {
      e.preventDefault()
      run(save)
    }
  }
  dialog.onclose = ()=>dialog.remove()
  dialog.showModal()
  refresh()
  search.focus()
}

module.exports = {blankPage,setTrigger,conditions,pageOptions,commonHeader,commonDetails,toPages,
  validate,createValidator,targets,callers,summary,library}
