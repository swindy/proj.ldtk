'use strict'

// V2 has two instruction languages. Page commands use a type discriminator,
// while StoryProgram uses the operation itself as a key (including "if" and
// "return"). Never translate between the languages when saving or pasting.
const labels = {
  ShowText:'显示文字', ShowDialogue:'显示对白', CallCommon:'调用公共事件', SetFlag:'开关操作',
  ClaimReward:'领取奖励', PlayEffect:'播放效果', PlayCue:'播放演出', Transfer:'场所移动',
  ReturnToParent:'返回上层', BlockStep:'阻止移动', If:'条件分支', Switch:'多路分支',
  OpenShop:'打开商店', OpenInn:'住宿', LookupShop:'查找商店', LookupPrice:'查询价格',
  SetTerrainLayer:'切换地形层', SetTerrainTile:'设置地形图块', ApplyTravelRule:'应用移动规则',
  DeployNpc:'放置 NPC', Return:'返回结果',
  if:'条件分支', for:'循环', continue:'继续循环', set:'设置变量', do:'执行操作',
  append:'追加元素', append_array:'追加列表', insert:'插入元素', return:'返回结果'
}
const operations = ['if','for','continue','set','append','append_array','insert','return','do']
const kind = c => c.type ?? operations.find(k=>Object.hasOwn(c,k)) ?? Object.keys(c)[0] ?? '扩展指令'
const caption = type => Object.hasOwn(labels,type) ? labels[type] : type
const selections = new WeakMap()
let clipboard

// Branches refer to their owning objects. An optional "else" is only created
// after accepting the first command, never just by opening the editor.
function branches(c) {
  const result = []
  function add(owner,key,label) {
    if (Array.isArray(owner[key]) || owner[key]==null) result.push({owner,key,label})
  }
  switch (kind(c)) {
    case 'If': case 'if':
      add(c,'then','满足条件')
      add(c,'else','否则')
      break
    case 'for': add(c,'do','循环体'); break
    case 'Switch':
      for (const key of Object.keys(c.cases ?? {})) add(c.cases,key,'取值 '+key)
      add(c,'default','其他情况')
      break
    case 'ClaimReward':
      add(c,'success','领取成功')
      add(c,'failure','领取失败')
      add(c,'cancel','取消领取')
      break
  }
  return result
}

function templates({db,story,common}) {
  if (story) return {
    set:{set:'value',value:0}, if:{if:{'==':[{get:'value'},0]},then:[],else:[]},
    for:{for:'id',in:[0],do:[]}, continue:{continue:true},
    append:{append:'actions',value:{action:'SHOW_DIALOGUE',id:0}},
    append_array:{append_array:'actions',value:[{action:'SHOW_DIALOGUE',id:0}]},
    insert:{insert:'actions',index:0,value:{action:'SHOW_DIALOGUE',id:0}},
    do:{do:{get:'value'}}, return:{return:true}
  }
  const first = table=>db.related(table)[0]?.id ?? ''
  const dialogue = {type:'ShowDialogue',dialogueId:first('text/dialogues')}
  const options = {
    ShowText:{type:'ShowText',text:''}, ShowDialogue:dialogue,
    CallCommon:{type:'CallCommon',id:first('events/common-events'),args:{}},
    SetFlag:{type:'SetFlag',id:first('events/flags'),value:true},
    If:{type:'If',condition:{op:'ge',left:{local:'value'},right:0},then:[],else:[]}
  }
  if (common) {
    Object.assign(options,{
      Switch:{type:'Switch',value:{local:'value'},cases:{0:[],1:[]},default:[]},
      OpenShop:{type:'OpenShop',mode:{param:'mode'},session:'untilClose',goods:[{itemId:first('inventory/items')}]},
      OpenInn:{type:'OpenInn',cost:{local:'cost'}}, Return:{type:'Return',value:0}
    })
    // Campaign-specific instructions target actual level/layer IIDs or lookup
    // tables. Seed these from this project's data rather than hardcoding IDs.
    for (const row of db.related('events/common-events')) for (const c of row.program ?? [])
      if (['SetTerrainLayer','SetTerrainTile','ApplyTravelRule','DeployNpc','LookupPrice','LookupShop'].includes(c.type))
        options[c.type] ??= c
  } else {
    const rewardItem = db.related('inventory/items').find(i=>i.legacyId>=0x17 && i.legacyId<0x80)
    Object.assign(options,{
      Transfer:{type:'Transfer',targetSlot:0,mode:'entry',rearm:'leaveArea',returnFrom:'actualStep',returnFacing:'entry',useTravelRules:true},
      ReturnToParent:{type:'ReturnToParent',useTravelRules:false},
      ClaimReward:{type:'ClaimReward',reward:{kind:'item',itemId:rewardItem?.id ?? first('inventory/items'),amount:1,allocation:'character'},
        once:{type:'SelfSwitch',key:'A'},inventoryFull:'offerReplacement',success:[{...dialogue}],failure:[{...dialogue}],cancel:[{...dialogue}]},
      PlayEffect:{type:'PlayEffect',cue:'TREASURE_OPENED'},
      PlayCue:{type:'PlayCue',cueId:db.related('scenes/cues')[0]?.key ?? '',args:{}},
      BlockStep:{type:'BlockStep'}
    })
  }
  return options
}

function describe(v,depth=0) {
  if (v===true || v===false) return v ? '是' : '否'
  if (v==null || typeof v!=='object') return String(v ?? '')
  if (depth>=3) return '…'
  if (Array.isArray(v)) return v.slice(0,3).map(x=>describe(x,depth+1)).join('，')+(v.length>3?' …':'')
  if (v.action) return v.action+' '+describe(v.id,depth+1)
  if (v.op && Object.hasOwn(v,'left')) return [v.left,v.op,v.right].map(x=>describe(x,depth+1)).join(' ')
  if (v.get || v.local || v.param) return v.get ?? v.local ?? v.param
  const key = Object.keys(v)[0]
  if (['==','!=','>=','<=','>','<','and','or'].includes(key) && Array.isArray(v[key]))
    return v[key].map(x=>describe(x,depth+1)).join(' '+key+' ')
  return key ? key+'('+describe(v[key],depth+1)+')' : ''
}

function summary(c,db) {
  const ref = (table,id)=>db.find(table,id)?.name || id || ''
  switch (kind(c)) {
    case 'ShowText': return c.text
    case 'ShowDialogue': return db.find('text/dialogues',c.dialogueId)?.text || c.dialogueId
    case 'CallCommon': return ref('events/common-events',c.id)
    case 'SetFlag': return ref('events/flags',c.id)+' = '+(c.value?'开':'关')
    case 'ClaimReward': return (ref('inventory/items',c.reward?.itemId) || c.reward?.kind)+' × '+describe(c.reward?.amount)
    case 'PlayEffect': return c.cue
    case 'PlayCue': return db.related('scenes/cues').find(v=>v.key===c.cueId)?.label || c.cueId
    case 'Transfer': return '目标槽位 '+c.targetSlot+' · '+c.mode
    case 'ReturnToParent': return c.useTravelRules?'按移动规则返回':'直接返回'
    case 'SetTerrainLayer': return c.mode+' · '+c.layerIid
    case 'SetTerrainTile': return '图块 '+c.tile
    case 'OpenShop': return (c.goods?.length ?? 0)+' 件商品'
    case 'If': return describe(c.condition)
    case 'for': return c.for+' ∈ '+describe(c.in)
    case 'set': case 'append': case 'append_array': case 'insert': return c[kind(c)]+' ← '+describe(c.value)
    default: return describe(c.type ? c.value ?? c.name ?? c.id : c[kind(c)])
  }
}

function node(parent,tag,cls,text) {
  const el = parent.ownerDocument.createElement(tag)
  if (cls) el.className = 'map-commands-'+cls
  if (text!=null) el.textContent = text
  parent.appendChild(el)
  return el
}

function button(parent,cls,label,fn,color='gray') {
  const el = node(parent,'button',cls,label)
  el.classList.add(color)
  el.type = 'button'
  el.onclick = fn
  return el
}

function editor(doc,ctx,original,accept) {
  const choices = templates(ctx)
  const type = original ? kind(original) : Object.keys(choices)[0]
  const title = original ? '编辑指令' : '添加指令'
  const dialog = node(doc.body,'dialog','editor')
  dialog.classList.add('event-window','split-commands')
  dialog.setAttribute('aria-label',title)
  dialog.onclose = ()=>dialog.remove()
  const form = node(dialog,'form')
  form.autocomplete = 'off'
  node(form,'div','heading',title)
  const label = node(form,'label','field')
  node(label,'span',null,'指令类型')
  const picker = node(label,'select')
  picker.name = 'commandType'
  const kinds = new Set([...Object.keys(choices),type])
  for (const key of kinds) node(picker,'option',null,caption(key)).value = key
  picker.value = type
  // The same operation can carry dialect-specific metadata. Clone the whole
  // original instruction, and keep its subprograms out of the parameter form.
  if (original && branches(original).some(({owner,key})=>owner[key]?.length)) picker.disabled = true
  const body = node(form,'div','fields')
  const footer = node(form,'div','footer')
  button(footer,'confirm','确定',null,'confirm').type = 'submit'
  button(footer,'cancel','取消',()=>dialog.close())
  let draft
  function draw() {
    body.replaceChildren()
    draft = structuredClone(original && picker.value===type ? original : choices[picker.value])
    const skip = ['type', ...branches(draft).map(({owner,key})=>owner===draft ? key : 'cases')]
    if (ctx.trigger==='Search' && !['ShowText','ShowDialogue','SetFlag','PlayEffect'].includes(picker.value))
      node(body,'p','hint split-warning',picker.value==='ClaimReward'
        ? '领取奖励需要宝箱或隐藏物品的存档槽、独立开关和对应的成功、失败、取消分支。'
        : '普通调查页仅执行显示文字、显示对白、开关操作和播放效果。此指令可保存，但当前试玩不支持在普通调查页执行。')
    const fields = require('./split-event-fields.cjs').render(body,draft,{db:ctx.db,skip})
    if (skip.length>1) node(body,'p','hint','在执行内容列表中分别编辑各分支的指令。')
    else if (!fields.childElementCount) node(body,'p','hint','此指令无需参数。')
  }
  picker.onchange = draw
  draw()
  form.onsubmit = e=>{
    e.preventDefault()
    if (draft.type==='ShowText') {
      const text = body.querySelector('[name=text]')
      if (!text.value.trim()) {
        text.setCustomValidity('请填写内容')
        text.reportValidity()
        text.addEventListener('input',()=>text.setCustomValidity(''),{once:true})
        return
      }
      draft.text = text.value
    }
    if (!form.reportValidity()) return
    dialog.close()
    accept(draft)
  }
  for (const event of ['keydown','keyup','keypress','mousedown','mouseup','wheel','pointerdown','pointerup','contextmenu'])
    dialog.addEventListener(event,e=>e.stopPropagation())
  dialog.onkeydown = e=>{
    if (!e.isComposing && (e.ctrlKey || e.metaKey) && ['s','Enter'].includes(e.key)) {
      e.preventDefault()
      form.requestSubmit()
    }
  }
  dialog.showModal()
  body.querySelector('textarea, input:not([type=search]), select')?.focus()
}

function render(parent,commands,ctx) {
  const doc = parent.ownerDocument
  const container = parent.closest('dialog') ?? parent
  const bar = node(ctx.toolbar ?? parent,'div','toolbar')
  const list = node(parent,'div','list')
  list.tabIndex = 0
  list.setAttribute('aria-label','执行内容')
  const entries = []
  const targets = []
  let selected
  function mutate(fn) {
    ctx.change(()=>{ selections.set(commands,fn()) })
    container.querySelector('.map-commands-list')?.focus({preventScroll:true})
  }
  function insert(items,index,command) {
    items.splice(index,0,command)
    return command
  }
  function add(items,index) {
    editor(doc,ctx,null,c=>mutate(()=>insert(items,index,c)))
  }
  function edit() {
    if (!selected) return
    const {items,index} = selected
    editor(doc,ctx,items[index],c=>mutate(()=>items[index]=c))
  }
  function move(step) {
    if (!selected) return
    const {items,index} = selected
    if (index+step>=0 && index+step<items.length)
      mutate(()=>insert(items,index+step,items.splice(index,1)[0]))
  }
  function remove() {
    if (!selected) return
    const {items,index} = selected
    mutate(()=>{
      items.splice(index,1)
      return items[index] ?? items[index-1]
    })
  }
  function copy() {
    if (!selected) return
    clipboard = {story:!!ctx.story,value:structuredClone(selected.items[selected.index])}
    pasteButton.disabled = false
    for (const b of targets) b.hidden = false
  }
  function paste() {
    if (pasteButton.disabled) return
    mutate(()=>insert(selected?.items ?? commands,selected ? selected.index+1 : commands.length,structuredClone(clipboard.value)))
  }
  button(bar,'add','＋ 指令',()=>add(commands,commands.length),'blue').title = '在末尾添加指令'
  const editButton = button(bar,'edit','编辑',edit)
  const copyButton = button(bar,'copy','复制',copy)
  const pasteButton = button(bar,'paste','粘贴',paste)
  pasteButton.disabled = clipboard?.story!==!!ctx.story
  const up = button(bar,'up','↑',()=>move(-1),'dark')
  const down = button(bar,'down','↓',()=>move(1),'dark')
  up.title = '上移指令'
  down.title = '下移指令'
  const del = button(bar,'delete','删除',remove,'red')
  del.title = '删除指令及其子分支'

  function select(entry) {
    selected?.row.classList.remove('is-selected')
    selected = entry
    if (entry) {
      selections.set(commands,entry.items[entry.index])
      entry.row.classList.add('is-selected')
      entry.row.scrollIntoView({block:'nearest'})
    }
    editButton.disabled = copyButton.disabled = del.disabled = !entry
    up.disabled = !entry || entry.index===0
    down.disabled = !entry || entry.index===entry.items.length-1
  }

  function rows(items,depth,branch) {
    function line(cls) {
      const row = node(list,'div',cls)
      row.style.paddingLeft = 12+depth*18+'px'
      return row
    }
    items.forEach((c,index)=>{
      const row = line('row')
      const entry = {items,index,row}
      entries.push(entry)
      row.dataset.type = kind(c)
      node(row,'span','diamond','◆')
      node(row,'b',null,caption(kind(c)))
      const text = summary(c,ctx.db)
      node(row,'span','summary',text)
      row.title = text ?? ''
      row.onclick = ()=>{ select(entry); list.focus({preventScroll:true}) }
      row.ondblclick = ()=>{ select(entry); edit() }
      button(row,'insert','插入',e=>{
        e.stopPropagation()
        add(items,index)
      },'dark').title = '在当前指令之前插入 · Insert'
      const children = branches(c)
      for (const child of children) {
        line('branch').textContent = '◇ '+child.label
        rows(child.owner[child.key] ?? [],depth+1,child)
      }
      if (children.length) line('branch').textContent = '◇ 结束'
    })
    const empty = line('empty')
    function append(c) {
      mutate(()=>{
        if (branch) branch.owner[branch.key] ??= items
        return insert(items,items.length,c)
      })
    }
    button(empty,'append','◇  添加指令',()=>editor(doc,ctx,null,append))
    if (branch) {
      const b = button(empty,'paste-here','粘贴到此处',()=>append(structuredClone(clipboard.value)),'dark')
      b.hidden = pasteButton.disabled
      targets.push(b)
    }
  }
  rows(commands,0)
  const last = selections.get(commands)
  select(entries.find(e=>e.items[e.index]===last) ?? entries[0])
  list.onkeydown = e=>{
    if (e.target!==list || e.isComposing) return
    const ctrl = e.ctrlKey || e.metaKey
    if (ctrl && e.key.toLowerCase()==='c') copy()
    else if (ctrl && e.key.toLowerCase()==='v') paste()
    else if (e.key==='Insert') add(selected?.items ?? commands,selected?.index ?? 0)
    else if (e.key==='Delete') remove()
    else if (e.key==='Enter') selected ? edit() : add(commands,0)
    else if (e.key==='ArrowUp' || e.key==='ArrowDown') {
      const step = e.key==='ArrowUp' ? -1 : 1
      const next = entries[entries.indexOf(selected)+step]
      if (e.altKey) move(step)
      else if (next) select(next)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
}

module.exports = {render,kind,caption,summary}
