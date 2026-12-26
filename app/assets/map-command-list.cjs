'use strict'

const fs=require('node:fs')
const path=require('node:path')
const {spec,tables}=require('./events.cjs')
const ui=require('./event-ui.cjs')
const css=fs.readFileSync(path.join(__dirname,'map-command-list.css'),'utf8')
const names={
  ShowText:'显示文字',ShowChoices:'显示选项',SetSwitch:'开关操作',SetSelfSwitch:'独立开关操作',
  SetVariable:'变量操作',AddItem:'增减物品',Wait:'等待',If:'条件分支',Transfer:'场所移动',
  Move:'移动事件',Sound:'播放提示音',Common:'公共事件',Shop:'商店处理',Battle:'战斗处理',
  Switch:'开关',SelfSwitch:'独立开关',Variable:'变量等于',VariableAtLeast:'变量至少',
  Item:'持有物品',Actor:'角色在队伍中'
}
const directions={down:'下',up:'上',left:'左',right:'右'}
const clone=value=>JSON.parse(JSON.stringify(value))
const selections=new WeakMap()
let clipboard

function node(parent,tag,cls,text){
  const n=parent.ownerDocument.createElement(tag)
  if(cls)n.className='map-commands-'+cls
  if(text!=null)n.textContent=text
  parent.append(n)
  return n
}
function button(parent,cls,label,fn){
  const b=node(parent,'button',cls,label)
  const color={add:'blue',delete:'red',confirm:'confirm',up:'dark',down:'dark'}[cls]
  b.classList.add(color||'gray')
  if(cls==='add')ui.icon(b,'add')
  b.type='button'
  b.onclick=fn
  return b
}
function summary(c,ctx){
  const lookup=(key,id)=>ctx.db[tables[key]].find(r=>r.id===id)?.name||id
  switch(c.type){
    case 'ShowText': return c.text
    case 'ShowChoices': return c.choices.join(' / ')+' → '+c.key
    case 'SetSwitch': case 'SetSelfSwitch': case 'Switch': case 'SelfSwitch':
      return c.key+' = '+(c.value?'开':'关')
    case 'SetVariable': case 'Variable': return c.key+' = '+c.value
    case 'VariableAtLeast': return c.key+' ≥ '+c.value
    case 'Actor': return lookup('actorId',c.actorId)
    case 'Item': return lookup('itemId',c.itemId)+' ≥ '+c.amount
    case 'AddItem': return lookup('itemId',c.itemId)+' '+(c.amount>0?'+':'')+c.amount
    case 'Wait': return c.frames+' 帧'
    case 'If': return names[c.condition.type]+'  '+summary(c.condition,ctx)
    case 'Transfer': {
      const target=ctx.rows.find(r=>r.iid===c.entityIid && r.levelIid===c.levelIid)
      return target?target.level+'  ('+target.__grid.join(', ')+')':'目标不存在'
    }
    case 'Move': return '向'+directions[c.direction]+'移动一格'
    case 'Sound': return c.hz+' Hz'
    case 'Common': return ctx.events.find(e=>e.id===c.id)?.name||c.id
    case 'Shop': return lookup('shopId',c.shopId)+' → '+c.key
    case 'Battle': return lookup('actorId',c.actorId)+' / '+lookup('troopId',c.troopId)+' → '+c.key
    default: return ''
  }
}

function selector(parent,name,choices,value){
  const select=node(parent,'select')
  select.name=name
  select.required=true
  for(const [id,label] of choices)node(select,'option',null,label).value=id
  if(value!=null)select.value=String(value)
  return select
}

// Work on an isolated draft. Saving an If edits the condition without discarding
// either child list. Nested commands are edited directly in the indented rows.
function edit(doc,ctx,original,accept){
  const dialog=node(doc.body,'dialog','editor')
  ui.attach(dialog)
  const form=node(dialog,'form')
  form.autocomplete='off'
  const title=original?'编辑指令':'添加指令'
  dialog.setAttribute('aria-label',title)
  ui.icon(node(form,'div','heading',title),'list')
  const field=(parent,title)=>{
    const label=node(parent,'label','field')
    node(label,'span',null,title)
    return label
  }
  const typeOptions=group=>Object.keys(group).map(t=>[t,names[t]||t])
  const kind=selector(field(form,'指令类型'),'commandType',typeOptions(spec.commands),original?.type||'ShowText')
  const body=node(form,'div','fields')
  const footer=node(form,'div','footer')
  const ok=node(footer,'button','confirm','确定')
  ok.type='submit'
  button(footer,'cancel','取消',()=>dialog.close())
  if(original?.type==='If' && (original.yes.length||original.no.length))kind.disabled=true
  let read

  function draw(){
    body.replaceChildren()
    const type=kind.value
    const draft=original?.type===type?clone(original):{type}
    const getters=[]
    const hint=text=>node(body,'div','hint',text)
    function picker(label,key,entries,value,missing){
      const wrap=node(body,'div','picker')
      const query=node(wrap,'input')
      query.type='search'
      query.placeholder='搜索'+label+'名称或 ID'
      query.setAttribute('aria-label',query.placeholder)
      const select=selector(field(wrap,label),key,[],null)
      function filter(selected){
        const term=query.value.trim().toLowerCase()
        select.replaceChildren()
        for(const [id,title] of entries)
          if((title+' '+id).toLowerCase().includes(term))node(select,'option',null,title).value=id
        if(!select.options.length)node(select,'option',null,entries.length?'没有匹配项':missing).value=''
        else if(selected!=null){
          if([...select.options].some(o=>o.value===selected))select.value=selected
          else if(!term&&selected===value){
            node(select,'option',null,'引用已失效，请重新选择').value=''
            select.value=''
          }
        }
      }
      query.oninput=()=>filter(select.value)
      filter(value)
      return select
    }
    function params(obj,shape){
      const labels={text:'文字',choices:'选项',value:'值',key:'名称',itemId:'物品',actorId:'角色',
        amount:'数量',frames:'等待帧数',direction:'方向',hz:'频率 (Hz)',shopId:'商店',troopId:'敌群'}
      if(['ShowChoices','Battle','Shop'].includes(obj.type))labels.key='结果变量'
      if(['Switch','SetSwitch'].includes(obj.type))labels.key='开关名称'
      if(['SelfSwitch','SetSelfSwitch'].includes(obj.type))labels.key='独立开关'
      if(['Variable','VariableAtLeast','SetVariable'].includes(obj.type))labels.key='变量名称'
      for(const [key,t] of Object.entries(shape)){
        if(t==='commands'||key==='levelIid')continue
        if(t==='condition'){
          obj.yes??=[]
          obj.no??=[]
          const cond=selector(field(body,'判断条件'),'conditionType',typeOptions(spec.conditions),obj.condition?.type||'Switch')
          const count=getters.length
          const redraw=()=>{
            getters.length=count
            while(body.lastElementChild!==cond.parentElement)body.lastElementChild.remove()
            obj.condition=original?.condition?.type===cond.value?clone(original.condition):{type:cond.value}
            params(obj.condition,spec.conditions[cond.value])
            hint('确定后，在列表的两个分支下分别添加指令。')
          }
          cond.onchange=redraw
          redraw()
          continue
        }
        let input
        if(tables[key]){
          const entries=ctx.db[tables[key]].map(r=>[r.id,r.name+' · '+r.id])
          input=picker(labels[key],key,entries,obj[key],'数据表中没有可选项')
        }else if(key==='entityIid'){
          const targets=ctx.rows.filter(r=>r.__identifier==='SpawnPoint')
          const entries=targets.map(r=>[r.iid,r.level+'  ('+r.__grid.join(', ')+')'])
          input=picker('传送落点',key,entries,obj[key],'请先在目标地图放置 SpawnPoint')
          getters.push(()=>obj.levelIid=targets.find(r=>r.iid===input.value).levelIid)
        }else if(key==='id'){
          const entries=ctx.events.map(e=>[e.id,e.name||e.id])
          input=picker('公共事件',key,entries,obj[key],'请先创建可调用的事件')
        }else{
          const label=field(body,labels[key]||key)
          if(t==='bool'){
            input=selector(label,key,[['true','开'],['false','关']],obj[key]??true)
          }else if(t==='direction'){
            input=selector(label,key,Object.entries(directions),obj[key])
          }else if(key==='text'||t==='choices'){
            input=node(label,'textarea')
            input.value=t==='choices'?(obj[key]||['是','否']).join('\n'):obj[key]||''
            input.placeholder=t==='choices'?'每行填写一个选项':'输入显示给玩家的文字'
          }else{
            input=node(label,'input')
            input.type=t==='int'?'number':'text'
            if(t==='int'){
              const [min,max,initial]=({
                frames:[0,36000,60],hz:[60,4000,440],amount:[obj.type==='Item'?1:-2147483648,2147483647,1]
              })[key]||[-2147483648,2147483647,1]
              input.min=min
              input.max=max
              input.value=obj[key]??initial
            }else{
              input.value=obj[key]??({SelfSwitch:'A',SetSelfSwitch:'A',ShowChoices:'choice',Shop:'result',Battle:'result'})[obj.type]??''
              input.pattern='.*\\S.*'
            }
          }
        }
        input.required=true
        input.name=key
        getters.push(()=>{
          const value=input.value
          obj[key]=t==='bool'?value==='true':t==='int'?Number(value):
            t==='choices'?value.split('\n').map(s=>s.trim()).filter(Boolean):value
        })
        if(input.tagName==='TEXTAREA')input.oninput=()=>input.setCustomValidity('')
      }
    }
    params(draft,spec.commands[type])
    if(type==='ShowChoices')hint('每行一个选项。第一个选项的结果为 0，第二个为 1，依次递增。')
    if(type==='Shop')hint('购买成功写入 1，取消写入 0，余额不足写入 -1。')
    if(type==='Battle')hint('胜利写入 1，撤退写入 0，战败写入 -1。')
    if(type==='AddItem')hint('填正数获得物品，填负数减少物品。')
    if(type==='Wait')hint('每秒 60 帧。')
    read=()=>{for(const get of getters)get();return draft}
  }
  kind.onchange=draw
  draw()
  form.onsubmit=e=>{
    e.preventDefault()
    for(const box of body.querySelectorAll('textarea'))if(!box.value.trim()){
      box.setCustomValidity('请填写内容')
      box.reportValidity()
      return
    }
    const value=read()
    dialog.close()
    accept(value)
  }
  dialog.onclose=()=>dialog.remove()
  for(const name of ['keyup','keydown','keypress','mousedown','mouseup','wheel','pointerdown','pointerup','contextmenu'])dialog.addEventListener(name,e=>{
    e.stopPropagation()
    if(name==='keydown'&&!e.isComposing&&(e.ctrlKey||e.metaKey)&&['Enter','s'].includes(e.key)){
      e.preventDefault()
      form.requestSubmit()
    }
  })
  dialog.showModal()
  body.querySelector('textarea, input:not([type=search]), select')?.focus()
}

function render(parent,commands,ctx){
  const doc=parent.ownerDocument
  if(!doc.getElementById('mapCommandsStyle'))node(doc.head,'style',null,css).id='mapCommandsStyle'
  parent.replaceChildren()
  ctx.toolbar?.replaceChildren()
  const toolbar=node(ctx.toolbar||parent,'div','toolbar')
  const area=node(parent,'div','list')
  area.tabIndex=0
  area.setAttribute('aria-label','执行内容')
  const entries=[]
  let selected
  function mutate(fn){
    const container=parent.closest('dialog')||parent
    ctx.change(()=>{
      const next=fn()
      if(next)selections.set(commands,next)
      else selections.delete(commands)
    })
    container.querySelector('.map-commands-list')?.focus({preventScroll:true})
  }
  function add(list,index){
    edit(doc,ctx,null,value=>mutate(()=>{
      list.splice(index,0,value)
      return value
    }))
  }
  function modify(){
    if(!selected)return
    const {list,index}=selected
    edit(doc,ctx,list[index],value=>mutate(()=>list[index]=value))
  }
  function move(step){
    if(!selected)return
    const {list,index}=selected
    const dest=index+step
    if(dest<0||dest>=list.length)return
    mutate(()=>{
      const [command]=list.splice(index,1)
      list.splice(dest,0,command)
      return command
    })
  }
  function remove(){
    if(!selected)return
    const {list,index}=selected
    mutate(()=>{
      list.splice(index,1)
      return list[index]||list[index-1]
    })
  }
  function copy(){
    if(!selected)return
    clipboard=clone(selected.list[selected.index])
    pasteButton.disabled=false
  }
  function paste(){
    if(!clipboard)return
    const list=selected?.list||commands
    const index=selected?selected.index+1:list.length
    mutate(()=>{
      const entry=clone(clipboard)
      list.splice(index,0,entry)
      return entry
    })
  }
  button(toolbar,'add','指令',()=>add(commands,commands.length)).title='在末尾添加指令'
  const editButton=button(toolbar,'edit','编辑',modify)
  const copyButton=button(toolbar,'copy','复制',copy)
  const pasteButton=button(toolbar,'paste','粘贴',paste)
  pasteButton.disabled=!clipboard
  const up=button(toolbar,'up','↑',()=>move(-1))
  const down=button(toolbar,'down','↓',()=>move(1))
  const del=button(toolbar,'delete','删除',remove)
  up.title='上移指令'
  down.title='下移指令'
  del.title='删除选中的指令及其子分支'
  function select(item){
    selected?.row.classList.remove('is-selected')
    selected=item
    if(item){
      selections.set(commands,item.list[item.index])
      item.row.classList.add('is-selected')
      item.row.scrollIntoView({block:'nearest'})
    }
    editButton.disabled=copyButton.disabled=del.disabled=!item
    up.disabled=!item||item.index===0
    down.disabled=!item||item.index===item.list.length-1
  }
  function rows(list,depth=0){
    function line(kind){
      const row=node(area,'div',kind)
      row.style.paddingLeft=(12+depth*20)+'px'
      return row
    }
    list.forEach((command,index)=>{
      const row=line('row')
      row.dataset.type=command.type
      const entry={row,list,index}
      entries.push(entry)
      node(row,'span','diamond','◆')
      node(row,'b',null,names[command.type]||command.type)
      const text=summary(command,ctx)
      node(row,'span','summary',text)
      row.title=text
      row.onclick=()=>{select(entry);area.focus({preventScroll:true})}
      row.ondblclick=()=>{select(entry);modify()}
      if(command.type==='If'){
        rows(command.yes,depth+1)
        line('branch').textContent='◇ 否则'
        rows(command.no,depth+1)
        line('branch').textContent='◇ 分支结束'
      }
    })
    const empty=line('empty')
    const append=button(empty,'append','◇  添加指令',()=>add(list,list.length))
    append.title='在此处添加指令'
    empty.onclick=e=>{if(e.target===empty)append.click()}
  }
  rows(commands)
  select(entries.find(row=>row.list[row.index]===selections.get(commands))||entries[0])
  area.onkeydown=e=>{
    if(e.target!==area||e.isComposing)return
    const current=entries.indexOf(selected)
    const ctrl=e.ctrlKey||e.metaKey
    if(ctrl&&e.key.toLowerCase()==='c')copy()
    else if(ctrl&&e.key.toLowerCase()==='v')paste()
    else if(e.key==='Enter')selected?modify():add(commands,0)
    else if(e.key==='Insert')add(selected?.list||commands,selected?.index??0)
    else if(e.key==='Delete')remove()
    else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      const step=e.key==='ArrowDown'?1:-1
      if(e.altKey)move(step)
      else if(entries[current+step])select(entries[current+step])
    }else return
    e.preventDefault()
    e.stopPropagation()
  }
}

module.exports={render}
