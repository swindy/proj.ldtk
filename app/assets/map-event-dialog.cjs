'use strict'

const ui = require('./event-ui.cjs')
const commands = require('./map-command-list.cjs')
const directions = {down:'下', left:'左', right:'右', up:'上'}
const arrows = {up:'↑', down:'↓', left:'←', right:'→'}
const triggers = {
  ActionButton:'确定键', PlayerTouch:'玩家接触', EventTouch:'事件接触',
  Autorun:'自动执行', Parallel:'并行处理'
}
const movements = {fixed:'固定', random:'随机', approach:'接近玩家', custom:'自定义路线'}
const priority = {below:'在人物下方', same:'与人物同层', above:'在人物上方'}
const copy = value => JSON.parse(JSON.stringify(value))
const blank = () => ({trigger:'ActionButton',conditions:[],commands:[]})
let clipboard

function node(parent,tag,className,text) {
  const el = parent.ownerDocument.createElement(tag)
  if (className) el.className = className
  if (text!=null) el.textContent = text
  parent.appendChild(el)
  return el
}
const buttonColors = {
  ok:'confirm', 'save-route':'confirm', 'new-page':'blue', apply:'blue',
  delete:'red', 'confirm-delete':'red', 'delete-page':'red',
  'move-page-left':'dark', 'move-page-right':'dark'
}
const buttonIcons = {
  'new-page':'add', 'copy-page':'copy', 'paste-page':'paste', 'delete-page':'delete',
  'clear-page':'clear', delete:'delete', ok:'save'
}
function button(parent,action,text,fn,disabled=false) {
  const b = node(parent,'button',buttonColors[action] || 'gray',text)
  if (buttonIcons[action]) ui.icon(b,buttonIcons[action])
  b.type = 'button'
  b.dataset.action = action
  b.disabled = disabled
  b.onclick = fn
  return b
}
function select(parent,name,options,value,fn,disabled=false) {
  const s = node(parent,'select')
  s.name = name
  for(const [id,label] of Object.entries(options)) node(s,'option','',label).value = id
  if (value!=null && !Object.hasOwn(options,String(value)))
    node(s,'option','',String(value)).value = value
  s.value = value
  s.disabled = disabled
  s.onchange = () => fn(s.value)
  return s
}
function checkbox(parent,name,label,checked,fn) {
  const l = node(parent,'label','me-check')
  const box = node(l,'input')
  box.name = name
  box.type = 'checkbox'
  box.checked = checked
  box.onchange = () => fn(box.checked)
  node(l,'span','',label)
  return box
}
function stopEditorInput(el) {
  for(const kind of ['keydown','keyup','keypress','mousedown','mouseup','wheel','pointerdown','pointerup','contextmenu'])
    el.addEventListener(kind,e=>e.stopPropagation())
}

function open(doc,options) {
  const dialog = node(doc.body,'dialog')
  dialog.id = 'mapEventDialog'
  ui.attach(dialog)
  dialog.setAttribute('aria-labelledby','mapEventTitle')
  stopEditorInput(dialog)
  const history = [], redo = []
  let event = copy(options.event), pageIndex = 0, exists = Boolean(options.existing), busy = false
  let grouping = null
  let status, undoButton, redoButton
  const db = options.db
  const events = options.events || []

  function snapshot() { return {event:copy(event),pageIndex} }
  function notify(message='',error=false) {
    status.textContent = message
    status.title = message
    status.classList.toggle('me-error',error)
    undoButton.disabled = !history.length
    redoButton.disabled = !redo.length
  }
  function change(fn,refresh=true,group=null) {
    if (busy) return
    if (!group || group!==grouping) {
      history.push(snapshot())
      if (history.length>100) history.shift()
    }
    redo.length = 0
    grouping = group
    fn()
    if (refresh) render()
    else notify()
  }
  function undo(from,to) {
    if (!from.length || busy) return
    to.push(snapshot())
    const previous = from.pop()
    event = previous.event
    pageIndex = previous.pageIndex
    render()
  }
  function input(parent,name,value,fn,type='text',disabled=false) {
    const el = node(parent,'input')
    el.type = type
    el.name = name
    el.value = value??''
    el.disabled = disabled
    el.oninput = () => change(()=>fn(type==='number' ? el.valueAsNumber : el.value),false,el)
    el.onblur = () => { grouping=null }
    return el
  }
  async function commit(action) {
    if (busy) return
    if (action!=='delete') {
      // Guide corrections on the right page even when a different tab is selected.
      for (const [index,page] of event.pages.entries()) {
        const missing = page.conditions.find(c=>['Switch','Variable','VariableAtLeast'].includes(c.type) && !c.key?.trim())
        const routeMissing = page.movement?.type==='custom' && !page.movement.route?.length
        if (!missing && !routeMissing) continue
        pageIndex=index
        render()
        const reason = missing ? '请填写'+(missing.type==='Switch'?'开关':'变量')+'名称' : '请设置自定义移动路线'
        notify('第 '+(index+1)+' 页 · '+reason,true)
        const target = missing ? [...dialog.querySelectorAll('.me-condition input[type=text]:enabled')].find(el=>!el.value.trim())
          : dialog.querySelector('[data-action=route]')
        target?.focus()
        return
      }
    }
    busy = true
    dialog.inert = true
    notify(action==='delete'?'正在删除…':'正在保存…')
    try {
      if (action==='delete') await options.remove()
      else await options.save(copy(event))
      if (action!=='apply') dialog.close(action)
      else {
        exists = true
        render()
        notify('更改已应用')
      }
    } catch(error) {
      notify(error.message || String(error),true)
    } finally {
      busy = false
      dialog.inert = false
      if (dialog.open) dialog.focus()
    }
  }

  function popover(title) {
    const pop = node(dialog,'dialog','me-form me-popup event-window')
    stopEditorInput(pop)
    const bar = node(pop,'div','me-bar')
    node(bar,'strong','',title)
    button(bar,'close-popup','×',()=>pop.close()).title='关闭'
    pop.onclose = () => pop.remove()
    pop.showModal()
    return pop
  }
  function remove() {
    const pop = popover('删除事件')
    node(pop,'p','',options.legacy
      ? '解除「'+event.name+'」的事件绑定？原实体将保留。'
      : '删除地图上的「'+event.name+'」及其事件绑定？此操作无法撤销。')
    const actions = node(pop,'div','me-actions')
    button(actions,'cancel-delete','取消',()=>pop.close())
    button(actions,'confirm-delete','删除事件',()=>{pop.close();commit('delete')})
  }
  function graphic(parent,characterId,direction,scale) {
    const sprite = node(parent,'span','me-sprite')
    const offset = {down:0,up:2,right:4,left:4}[direction] || 0
    const x = (characterId%16 * 96 + offset*16) * scale
    const y = Math.floor(characterId/16)*16*scale
    sprite.style.width = sprite.style.height = 16*scale+'px'
    sprite.style.backgroundImage = 'url('+JSON.stringify(options.atlas)+')'
    sprite.style.backgroundSize = 1536*scale+'px '+240*scale+'px'
    sprite.style.backgroundPosition = '-'+x+'px -'+y+'px'
    if(direction==='left') sprite.style.transform = 'scaleX(-1)'
  }
  function pickGraphic(page) {
    const pop = popover('选择图像')
    const direction = page.graphic?.direction || 'down'
    function choose(id) {
      pop.close()
      change(()=>page.graphic = id==null ? null : {characterId:id,direction:orientation.value})
    }
    const strip = node(pop,'div','me-graphic-tools')
    button(strip,'graphic-none','无图像',()=>choose(null))
    const label = node(strip,'label','','朝向')
    const orientation = select(label,'graphicDirection',directions,direction,value=>{
      for(const b of grid.children) {
        b.replaceChildren()
        graphic(b,Number(b.dataset.character),value,2)
      }
    },!options.atlas)
    const hint = node(strip,'span')
    if (!options.atlas) hint.textContent='未配置 Actors 图集，将使用默认精灵。'
    const grid = node(pop,'div','me-characters')
    const ids = options.atlas ? 240 : 1
    for (let i=0;i<ids;i++) {
      const b = button(grid,'choose-graphic','',()=>choose(i))
      b.dataset.character=i
      b.title='角色 #'+i
      b.setAttribute('aria-label',b.title)
      b.setAttribute('aria-pressed',page.graphic?.characterId===i)
      if (options.atlas) {
        graphic(b,i,direction,2)
        b.onmouseenter=b.onfocus=()=>hint.textContent=b.title
      } else b.textContent='默认精灵'
    }
    grid.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'center'})
  }

  function route(movement,set) {
    const pop = popover('移动路线')
    const steps = [...(movement.route||[])]
    const sequence = node(pop,'div','me-sequence')
    function redraw() {
      sequence.replaceChildren()
      if (!steps.length) node(sequence,'span','','依次选择方向，点击已添加的步骤可移除。')
      steps.forEach((dir,i)=>button(sequence,'remove-step',arrows[dir],()=>{
        steps.splice(i,1)
        redraw()
      }).title='移除第 '+(i+1)+' 步')
      done.disabled=!steps.length
      clear.disabled=!steps.length
    }
    const row = node(pop,'div','me-actions')
    for (const [dir,label] of Object.entries(directions))
      button(row,'add-'+dir,arrows[dir]+' '+label,()=>{steps.push(dir);redraw()})
    const clear = button(row,'clear-route','清空',()=>{steps.length=0;redraw()})
    const done = button(row,'save-route','确定',()=>{
      pop.close()
      set('route',steps)
    })
    redraw()
  }
  function conditions(panel,page) {
    const slots = [
      ['Switch','开关',2],['VariableAtLeast','变量'],['SelfSwitch','独立开关'],
      ['Item','物品'],['Actor','角色']
    ]
    const defaults = {
      Switch: {key:'',value:true}, SelfSwitch:{key:'A',value:true},
      VariableAtLeast: {key:'',value:1}, Item:{itemId:db.items[0]?.id,amount:1},
      Actor:{actorId:db.actors[0]?.id}
    }
    for(const [type,label,min=1] of slots) {
      const active = page.conditions.filter(c=>c.type===type || (type==='VariableAtLeast' && c.type==='Variable'))
      for(let i=0;i<Math.max(min,active.length);i++) {
        const c = active[i] || {type,...defaults[type]}
        const off = !active[i]
        const row = node(panel,'div','me-condition')
        const toggle = checkbox(row,'enabled-'+type+'-'+i,label,!off,()=>change(()=>{
          if (off) page.conditions.push(c)
          else page.conditions.splice(page.conditions.indexOf(c),1)
        }))
        toggle.dataset.condition=type
        const update = k=>v=>change(()=>c[k]=v,false)
        const name = type+'-'+i
        const number = key=>{
          const n = input(row,name+'-'+key,c[key],v=>c[key]=v,'number',off)
          n.className='me-number'
          n.setAttribute('aria-label',label+'数值')
          if(key==='amount') n.min=1
        }
        if(type==='Item' || type==='Actor') {
          const item=type==='Item'
          const entries=(item?db.items:db.actors).map(r=>[r.id,r.name+' · '+r.id])
          const key=item?'itemId':'actorId'
          select(row,name+'-'+key,Object.fromEntries(entries),c[key],update(key),off).setAttribute('aria-label',label)
          if (item) { node(row,'span','','≥');number('amount') }
        } else {
          if(type==='SelfSwitch')
            select(row,name+'-key',{A:'A',B:'B',C:'C',D:'D'},c.key,update('key'),off)
          else {
            const key=input(row,name+'-key',c.key,v=>c.key=v,'text',off)
            key.placeholder = off ? '' : label+'名称'
            key.setAttribute('aria-label',label+'名称')
          }
          if(type==='VariableAtLeast') {
            const comparison = select(row,name+'-type',{VariableAtLeast:'≥',Variable:'='},c.type,update('type'),off)
            comparison.className='me-comparison'
            number('value')
          } else {
            const flag=select(row,name+'-value',{true:'开启',false:'关闭'},c.value,v=>update('value')(v==='true'),off)
            flag.className='me-state'
          }
        }
      }
    }
  }
  function details(parent,page) {
    function panel(title,cls) {
      const section=node(parent,'section','me-panel '+cls)
      node(section,'div','me-section-title',title)
      return section
    }
    const tests=panel('出现条件','me-conditions')
    tests.title='全部条件满足时出现。多个事件页同时满足时，优先执行编号最大的页。'
    conditions(tests,page)
    const box=panel('图像','me-graphic')
    const view=button(box,'graphic','',()=>pickGraphic(page))
    view.title='选择事件图像'
    const img=page.graphic
    if(img && options.atlas) {
      graphic(view,img.characterId,img.direction,4)
      view.title='角色 #'+img.characterId+' · 点击更换'
    } else node(view,'span','me-empty',img?'默认精灵':'＋ 选择')
    if (img) select(box,'direction',directions,img.direction,v=>change(()=>img.direction=v)).title='初始朝向'

    const movement = {type:'fixed',speed:3,frequency:3,route:[],...page.movement}
    const set = (k,v)=>change(()=>page.movement={...movement,[k]:v})
    const moving=panel('自主移动','me-move')
    function mode(label,k,values) {
      const l=node(moving,'label','me-option',label)
      select(l,k==='type'?'movement':k,values,movement[k],v=>set(k,k==='type'?v:Number(v)),k!=='type' && movement.type==='fixed')
    }
    mode('类型','type',movements)
    const n=movement.route?.length||0
    button(moving,'route',n?'路线 · '+n+' 步':'设置路线…',()=>route(movement,set),movement.type!=='custom')
    mode('速度','speed',{1:'1 · 最慢',2:'2 · 慢',3:'3 · 较慢',4:'4 · 标准',5:'5 · 快',6:'6 · 最快'})
    mode('频率','frequency',{1:'1 · 最低',2:'2 · 低',3:'3 · 标准',4:'4 · 高',5:'5 · 最高'})

    const flags=panel('选项','me-flags')
    for (const [k,label] of Object.entries({walkAnime:'步行动画',stepAnime:'踏步动画',directionFix:'固定朝向',through:'穿透'}))
      checkbox(flags,k,label,page[k]??(k==='walkAnime'),v=>change(()=>page[k]=v,false))

    const z=panel('优先级','me-priority')
    select(z,'priority',priority,page.priority || 'below',v=>change(()=>page.priority=v,false))
    const t=panel('触发条件','me-trigger')
    select(t,'trigger',triggers,page.trigger,v=>change(()=>page.trigger=v,false))
  }

  function render() {
    grouping=null
    const editingCommands=doc.activeElement?.closest('.me-right')
    const scroll=dialog.querySelector('.me-left')?.scrollTop || 0
    dialog.replaceChildren()
    const top=node(dialog,'div','me-bar me-form')
    ui.icon(top,'entity')
    node(top,'strong','','事件编辑器').id='mapEventTitle'
    node(top,'span','me-location',options.level+'   ·   ('+options.x+', '+options.y+')')
    undoButton=button(top,'undo','↶',()=>undo(history,redo))
    undoButton.title='撤销  Ctrl+Z'
    redoButton=button(top,'redo','↷',()=>undo(redo,history))
    redoButton.title='重做  Ctrl+Y'
    button(top,'close','×',()=>dialog.close('cancel')).title='关闭'

    const header=node(dialog,'div','me-form me-header')
    const name=node(header,'label','','名称')
    input(name,'name',event.name,v=>event.name=v)
    const note=node(header,'label','','备注')
    input(note,'note',event.note,v=>event.note=v)
    const page=event.pages[pageIndex]
    const pages=event.pages
    const tools=node(header,'div','me-actions')
    button(tools,'new-page','新建事件页',()=>change(()=>{
      pageIndex=pages.length
      pages.push(blank())
    }))
    button(tools,'copy-page','复制事件页',()=>{
      clipboard=copy(page)
      paste.disabled=false
      notify('已复制第 '+(pageIndex+1)+' 页')
    })
    const paste=button(tools,'paste-page','粘贴事件页',()=>change(()=>{
      pages.splice(++pageIndex,0,copy(clipboard))
    }),!clipboard)
    paste.title='复制到当前页后方'
    button(tools,'delete-page','删除事件页',()=>change(()=>{
      pages.splice(pageIndex,1)
      pageIndex=Math.min(pageIndex,pages.length-1)
    }),pages.length===1)
    button(tools,'clear-page','清空事件页',()=>change(()=>pages[pageIndex]=blank()))

    const tabs=node(dialog,'div','me-form me-tabs')
    tabs.setAttribute('role','tablist')
    const bar=node(tabs,'div','me-tab-strip')
    pages.forEach((p,i)=>{
      const tab=button(bar,'page',i+1,()=>{pageIndex=i;render()})
      tab.dataset.page=i
      tab.setAttribute('role','tab')
      tab.setAttribute('aria-selected',i===pageIndex)
      tab.title='第 '+(i+1)+' 页 · '+triggers[p.trigger]
    })
    function shift(d) {
      change(()=>{
        pages.splice(pageIndex,1)
        pageIndex+=d
        pages.splice(pageIndex,0,page)
      })
    }
    node(tabs,'span','me-hint','同时满足条件时，优先使用编号较大的页')
    button(tabs,'move-page-left','←',()=>shift(-1),!pageIndex).title='当前页左移'
    button(tabs,'move-page-right','→',()=>shift(1),pageIndex===pages.length-1).title='当前页右移'

    const body=node(dialog,'div','me-body')
    const left=node(body,'div','me-left me-form')
    details(left,page)
    const right=node(body,'section','me-right')
    const title=node(right,'div','me-section-title')
    node(title,'span','','执行内容')
    const toolbar=node(title,'div','me-toolbar')
    const content=node(right,'div','me-content')
    const footer=node(dialog,'div','me-form me-footer')
    if(exists) button(footer,'delete',options.legacy?'解除绑定':'删除事件',remove)
    status=node(footer,'div','me-status')
    status.setAttribute('role','status')
    button(footer,'ok','确定',()=>commit('ok')).title='保存并关闭  Ctrl+S'
    button(footer,'cancel','取消',()=>dialog.close('cancel'))
    button(footer,'apply','应用',()=>commit('apply'))
    notify()
    commands.render(content,page.commands,{
      db,rows:options.rows || [],events,toolbar,change,refresh:render
    })
    left.scrollTop=scroll
    bar.querySelector('[aria-selected=true]').scrollIntoView({block:'nearest',inline:'nearest'})
    // Replacing the focused element leaves keyboard shortcuts on the map unless
    // we restore focus inside the modal, including after undo/redo.
    if (dialog.open && !busy) {
      const target=editingCommands ? content.querySelector('[tabindex]') : dialog
      target.focus({preventScroll:true})
    }
  }

  dialog.onkeydown=e=>{
    if (busy || e.isComposing || !e.ctrlKey && !e.metaKey) return
    const key=e.key.toLowerCase()
    if (key==='s') {e.preventDefault();commit('ok')}
    if (key==='z' || key==='y') {
      e.preventDefault()
      if (key==='y'||e.shiftKey) undo(redo,history)
      else undo(history,redo)
    }
  }
  dialog.oncancel=e=>{if (busy) e.preventDefault()}
  dialog.onclose=()=>{
    dialog.remove()
    options.onClose?.()
  }
  render()
  dialog.showModal()
  const name=dialog.querySelector('input[name=name]')
  name.focus()
  name.select()
  return dialog
}

module.exports={open}
