'use strict'

// The split project stores typed commands. Choices write an index to a
// variable; only If owns subprograms, and both sides must remain arrays.
const labels = {
  ShowText:'显示文字', ShowDialogue:'显示对白', ShowChoices:'显示选项',
  If:'条件分支', Common:'调用公共事件', CallCommon:'调用公共事件', SetFlag:'设置标志',
  SetSwitch:'设置开关', SetSelfSwitch:'设置独立开关', SetVariable:'设置变量', AddVariable:'增减变量',
  AddItem:'增减物品', AddGold:'增减金钱', AddFood:'增减粮草', AddExperience:'增加经验',
  AddActor:'加入角色', RemoveActor:'移除角色', Roster:'队伍管理', LevelUp:'队伍升级',
  ScalePartyHealth:'按比例调整兵力', RecoverParty:'队伍恢复',
  Battle:'开始战斗', Shop:'打开商店或旅店', SaveGame:'保存游戏',
  Transfer:'传送到实体', TransferSlot:'传送到槽位', ReturnToParent:'返回上层', Move:'移动',
  Wait:'等待', Sound:'播放音效', ScreenEffect:'画面效果', ShowPicture:'显示图片',
  HidePicture:'隐藏图片', InputSequence:'方向键输入'
}
const conditionLabels = {
  Switch:'开关', SelfSwitch:'独立开关', Variable:'变量等于', VariableAtLeast:'变量不小于',
  Item:'持有物品', Actor:'在队伍中', Recruited:'已招募', CanRemoveActor:'可以移除角色',
  Alive:'角色存活', Leader:'领队', PartySpace:'队伍剩余位置', PartySizeAtLeast:'队伍人数不少于',
  Gold:'金钱不少于', Food:'粮草不少于', Region:'所在区域', SourceEntity:'来源实体',
  ReturnStack:'返回层数', ReturnLevel:'返回关卡', Any:'任一条件组', Not:'条件取反', Flag:'标志开关'
}
const kind = c => c.type==='Transfer' && c.targetSlot!=null ? 'TransferSlot' : c.type
const caption = type => Object.hasOwn(labels,type) ? labels[type] : type
const selections = new WeakMap()
let clipboard

function branches(c) {
  return c.type==='If' ? [{owner:c,key:'yes',label:'满足条件'},{owner:c,key:'no',label:'否则'}] : []
}

function firstId(db,table) {
  return db.related(table)[0]?.id ?? ''
}
function target(db,landing=true) {
  const row = require('./split-events.cjs').targets(db).find(r=>r.entityIid && (!landing || r.landing!==false))
  return {levelIid:row?.levelIid ?? '',entityIid:row?.entityIid ?? ''}
}
function condition(type,db) {
  switch (type) {
    case 'Switch': return {type,key:firstId(db,'events/flags') || 'switch',value:true}
    case 'Flag': return {type,id:firstId(db,'events/flags'),value:true}
    case 'SelfSwitch': return {type,key:'A',value:true}
    case 'Variable': case 'VariableAtLeast': return {type,key:'response',value:0}
    case 'Item': return {type,itemId:firstId(db,'inventory/items'),amount:1}
    case 'Actor': case 'Recruited': case 'CanRemoveActor': case 'Alive': case 'Leader':
      return {type,actorId:firstId(db,'actors/actors')}
    case 'PartySpace': case 'PartySizeAtLeast': case 'Gold': case 'Food': return {type,amount:1}
    case 'Region': return {type,id:0}
    case 'SourceEntity': return {type,entityIid:target(db,false).entityIid}
    case 'ReturnStack': return {type,min:1}
    case 'ReturnLevel': return {type,levelIid:target(db,false).levelIid}
    case 'Any': return {type,branches:[[condition('Switch',db)]]}
    case 'Not': return {type,condition:condition('Switch',db)}
    default: throw Error('不支持的条件 · '+type)
  }
}

function templates({db}) {
  const first = table=>firstId(db,table)
  const actorId = db.related('system/new-game')[0]?.formation?.[0] ?? first('actors/actors')
  const flag = first('events/flags') || 'switch'
  const picture = db.related('resources/images').find(r=>r.path?.endsWith('.png'))?.path ?? ''
  return {
    ShowText:{type:'ShowText',text:''},
    ShowDialogue:{type:'ShowDialogue',dialogueId:first('text/dialogues')},
    ShowChoices:{type:'ShowChoices',choices:['确定','取消'],key:'response'},
    If:{type:'If',condition:condition('Switch',db),yes:[],no:[]},
    Common:{type:'Common',id:first('events/common-events')},
    SetSwitch:{type:'SetSwitch',key:flag,value:true},
    SetSelfSwitch:{type:'SetSelfSwitch',key:'A',value:true},
    SetVariable:{type:'SetVariable',key:'response',value:0},
    AddVariable:{type:'AddVariable',key:'response',value:1},
    AddItem:{type:'AddItem',itemId:first('inventory/items'),amount:1},
    AddGold:{type:'AddGold',amount:1}, AddFood:{type:'AddFood',amount:1},
    AddExperience:{type:'AddExperience',amount:1},
    AddActor:{type:'AddActor',actorId}, RemoveActor:{type:'RemoveActor',actorId},
    Roster:{type:'Roster',key:'rosterResult'}, LevelUp:{type:'LevelUp'},
    ScalePartyHealth:{type:'ScalePartyHealth',percent:100}, RecoverParty:{type:'RecoverParty'},
    Battle:{type:'Battle',actorId,troopId:first('battle/troops'),useParty:true,key:'battle_result'},
    Shop:{type:'Shop',shopId:first('inventory/shops'),key:'shopResult'},
    SaveGame:{type:'SaveGame'},
    // Resolving the level/entity index can require reading external levels.
    // Do this only after the direct-transfer template is selected.
    get Transfer() { return {type:'Transfer',...target(db)} },
    TransferSlot:{type:'TransferSlot',slot:0}, ReturnToParent:{type:'ReturnToParent'},
    Move:{type:'Move',direction:'down'}, Wait:{type:'Wait',frames:30}, Sound:{type:'Sound',hz:440},
    ScreenEffect:{type:'ScreenEffect',kind:'flash',frames:12,color:'#ffffff',strength:0.5},
    ShowPicture:{type:'ShowPicture',path:picture}, HidePicture:{type:'HidePicture'},
    InputSequence:{type:'InputSequence',directions:['up','down'],key:'sequenceResult',frames:256,text:'请依次输入方向。'}
  }
}

function summary(c,db) {
  const ref = (table,id)=>db.find(table,id)?.name || id || ''
  const on = c.value ? '开' : '关'
  const direction = {up:'上',down:'下',left:'左',right:'右'}
  function test(t) {
    if (!t) return ''
    const label = conditionLabels[t.type] ?? t.type
    switch (t.type) {
      case 'Any': return label+' · '+t.branches.length+' 组'
      case 'Not': return '非（'+test(t.condition)+'）'
      case 'Switch': case 'SelfSwitch': case 'Flag': return label+' '+ref('events/flags',t.id ?? t.key)+' = '+(t.value?'开':'关')
      case 'Variable': case 'VariableAtLeast': return t.key+(t.type==='Variable'?' = ':' ≥ ')+t.value
      case 'Item': return ref('inventory/items',t.itemId)+' × '+t.amount
      default: return [label,t.actorId ? ref('actors/actors',t.actorId) : t.amount ?? t.min ?? t.id ?? t.entityIid ?? t.levelIid].join(' ')
    }
  }
  switch (kind(c)) {
    case 'ShowText': return c.text
    case 'ShowDialogue': {
      const row = db.find('text/dialogues',c.dialogueId)
      return row?.eventId ? c.dialogueId+' → 公共事件 · '+ref('events/common-events',row.eventId) : row?.text || c.dialogueId
    }
    case 'ShowChoices': return (c.choices ?? []).join(' / ')+' → '+c.key
    case 'CallCommon': case 'Common': return ref('events/common-events',c.id)
    case 'SetFlag': case 'SetSwitch': return ref('events/flags',c.id ?? c.key)+' = '+on
    case 'SetSelfSwitch': return c.key+' = '+on
    case 'SetVariable': case 'AddVariable': return c.key+(c.type==='SetVariable'?' = ':' += ')+c.value
    case 'AddItem': return ref('inventory/items',c.itemId)+' × '+c.amount
    case 'AddActor': case 'RemoveActor': return ref('actors/actors',c.actorId)+(c.reserve?' · 后备':'')
    case 'Battle': return ref('battle/troops',c.troopId)+' → '+c.key
    case 'Shop': return ref('inventory/shops',c.shopId)+' → '+c.key
    case 'Roster': return '→ '+c.key
    case 'If': return test(c.condition)
    case 'TransferSlot': return '槽位 '+(c.targetSlot ?? c.slot)
    case 'Transfer': return db.related('events/map-events').find(r=>r.entityIid===c.entityIid)?.name || c.entityIid
    case 'Move': return direction[c.direction]
    case 'InputSequence': return (c.directions ?? []).map(d=>direction[d]).join(' ')+' → '+c.key
    case 'Wait': return c.frames+' 帧'
    case 'Sound': return c.hz+' Hz'
    case 'ScreenEffect': return (require('./split-event-fields.cjs').effects[c.kind] ?? c.kind)+' · '+c.frames+' 帧'
    case 'ScalePartyHealth': return c.percent+'%'
    case 'ShowPicture': return c.path
    default: return c.amount ?? c.name ?? c.id ?? ''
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
  // Changing type must never silently discard existing branch commands.
  if (original && branches(original).some(({owner,key})=>owner[key]?.length)) picker.disabled = true
  const body = node(form,'div','fields')
  const footer = node(form,'div','footer')
  button(footer,'confirm','确定',null,'confirm').type = 'submit'
  button(footer,'cancel','取消',()=>dialog.close())
  let draft
  function draw() {
    body.replaceChildren()
    draft = structuredClone(original && picker.value===type ? original : choices[picker.value])
    if (original && picker.value!==type && [type,picker.value].every(k=>k==='Transfer' || k==='TransferSlot')) {
      // Changing the target form does not change the behavior on arrival.
      const copy = structuredClone(original)
      for (const key of ['type','targetSlot','slot','levelIid','entityIid']) delete copy[key]
      draft = {...draft,...copy}
    }
    const skip = ['type', ...branches(draft).map(({key})=>key)]
    if (draft.type==='ShowChoices')
      node(body,'p','hint','结果变量记录选项序号，从 0 开始。按 Esc 取消时为 -1。可在后续「条件分支」中用「变量等于」判断。')
    const fields = require('./split-event-fields.cjs').render(body,draft,{
      db:ctx.db,skip,sourceEntityIid:ctx.sourceEntityIid,program:ctx.program
    })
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
  ctx = {...ctx,program:commands}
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
    clipboard = structuredClone(selected.items[selected.index])
    pasteButton.disabled = false
    for (const b of targets) b.hidden = false
  }
  function paste() {
    if (pasteButton.disabled) return
    mutate(()=>insert(selected?.items ?? commands,selected ? selected.index+1 : commands.length,structuredClone(clipboard)))
  }
  button(bar,'add','＋ 指令',()=>add(commands,commands.length),'blue').title = '在末尾添加指令'
  const editButton = button(bar,'edit','编辑',edit)
  const copyButton = button(bar,'copy','复制',copy)
  const pasteButton = button(bar,'paste','粘贴',paste)
  pasteButton.disabled = !clipboard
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
      const b = button(empty,'paste-here','粘贴到此处',()=>append(structuredClone(clipboard)),'dark')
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

module.exports = {render,kind,caption,summary,branches,templates,conditionLabels,condition,target}
