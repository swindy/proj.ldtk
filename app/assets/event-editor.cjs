const api=require('./events.cjs')
const ui=require('./event-ui.cjs')
const clone=x=>JSON.parse(JSON.stringify(x))
const page=()=>({trigger:'ActionButton',conditions:[],commands:[]})
function model(p){
  let data=clone(api.drafts.get(p)||api.load(p))
  const history=[]
  const change=fn=>{
    history.push(clone(data))
    if(history.length>100)history.shift()
    fn(data)
  }
  return {
    get data(){return data},change,
    undo(){data=history.pop()||data},
    save(){api.save(p,data)},
    add(source){
      const event=source?clone(source):{pages:[page()],version:1}
      event.id='evt_'+require('node:crypto').randomUUID().replaceAll('-','')
      change(d=>d.events.push(event))
      return event
    },
    move(list,i,step){
      if(i+step<0||i+step>=list.length)return
      change(()=>list.splice(i+step,0,list.splice(i,1)[0]))
    }
  }
}
function village(m,rows){
  const text=text=>({type:'ShowText',text})
  const flag={type:'SetSelfSwitch',key:'A',value:true}
  const used={type:'SelfSwitch',key:'A',value:true}
  const actions=(commands,conditions=[])=>({...page(),conditions,commands})
  const templates={
    NPC:[actions([text('村口的门需要一把钥匙。')])],
    Chest:[actions([{type:'AddItem',itemId:'key',amount:1},flag,text('获得钥匙。')]),actions([text('箱子已经空了。')],[used])],
    Door:[actions([{type:'If',condition:{type:'Item',itemId:'key',amount:1},yes:[flag,text('门已打开。')],no:[text('需要钥匙。')]}]),actions([],[used])]
  }
  for(const r of rows){
    if(m.data.bindings[r.iid]||!Object.hasOwn(templates,r.__identifier))continue
    const event=m.add({version:1,name:r.__identifier+' '+r.__grid,pages:templates[r.__identifier]})
    m.change(d=>d.bindings[r.iid]=event.id)
  }
}
function merchant(m,rows){
  const npc=rows.find(r=>r.__identifier==='NPC'&&!m.data.bindings[r.iid])
  if(!npc)throw Error('请先放置尚未绑定事件的 NPC')
  const event=m.add()
  const text=text=>({type:'ShowText',text})
  event.name='商人和巡逻兵'
  const result=(yes,no)=>({type:'If',condition:{type:'Variable',key:'result',value:1},yes:[text(yes)],no:[text(no)]})
  event.pages[0].commands=[
    {type:'Shop',shopId:'village',key:'result'},result('购买成功','未购买'),
    {type:'Battle',actorId:'hero',troopId:'scout',key:'result'},result('战斗胜利','未获胜')
  ]
  m.change(d=>d.bindings[npc.iid]=event.id)
}
function open(doc,p){
  const m=model(p),rows=api.entities(p),db=api.database(p)
  const dialog=doc.createElement('dialog')
  doc.body.append(dialog)
  dialog.id='rpgEvents'
  ui.attach(dialog)
  dialog.setAttribute('aria-label','事件库')
  for(const name of ['keydown','keyup','mousedown','wheel'])dialog.addEventListener(name,e=>e.stopPropagation())
  let index=0,current=0
  function node(parent,tag,text){
    const n=doc.createElement(tag)
    if(text!=null)n.textContent=text
    if(tag==='input')n.type='text'
    parent.append(n)
    return n
  }
  function button(parent,label,fn){
    const b=node(parent,'button',label)
    b.className=({'保存':'confirm','新建':'blue','删除':'red','删除事件':'red','＋ 指令':'blue','＋ 条件':'blue','＋ 页':'blue'})[label]||'gray'
    if(label.startsWith('● '))b.setAttribute('aria-current','page')
    b.onclick=()=>{try{fn();render()}catch(e){doc.defaultView.alert(e.message)}}
  }
  function select(parent,options,value,fn){
    const n=node(parent,'select')
    for(const [key,label] of options)node(n,'option',label).value=key
    n.value=value
    n.onchange=()=>{fn(n.value);render()}
    return n
  }
  function simple(parent,values,value,fn){
    return select(parent,values.map(v=>[v,v]),value,fn)
  }
  function defaults(type,dict){
    const v={type}
    for(const [k,t] of Object.entries(dict[type]))v[k]=
      ({bool:true,int:1,choices:['是','否'],direction:'down',commands:[],condition:{type:'Switch',key:'flag',value:true}})[t]??''
    return v
  }
  function params(parent,obj,dict){
    const change=(k,v)=>m.change(()=>obj[k]=v)
    simple(parent,Object.keys(dict),obj.type,t=>m.change(()=>{
      for(const k of Object.keys(obj))delete obj[k]
      Object.assign(obj,defaults(t,dict))
    }))
    for(const [k,t] of Object.entries(dict[obj.type])){
      const field=node(parent,'label',k)
      if(t==='condition')params(field,obj[k],api.spec.conditions)
      else if(t==='commands')list(field,obj[k],api.spec.commands)
      else if(t==='bool')simple(field,['true','false'],String(obj[k]),v=>change(k,v==='true'))
      else if(t==='direction')simple(field,['up','down','left','right'],obj[k],v=>change(k,v))
      else if(api.tables[k]){
        const query=node(field,'input')
        query.placeholder='搜索名称或 ID'
        const pick=node(field,'select')
        function refresh(){
          pick.replaceChildren()
          node(pick,'option','请选择').value=''
          for(const row of api.search(db,k,query.value))node(pick,'option',row.name+' · '+row.id).value=row.id
          pick.value=obj[k]
        }
        query.oninput=refresh
        pick.onchange=()=>change(k,pick.value)
        refresh()
      }
      else if(k==='entityIid')select(field,rows.filter(e=>e.__identifier==='SpawnPoint').map(e=>[e.iid,e.level+' '+e.__grid]),obj[k],v=>{
        change(k,v);change('levelIid',rows.find(e=>e.iid===v).levelIid)
      })
      else {
        const n=node(field,t==='choices'||k==='text'?'textarea':'input')
        if(t==='int')n.type='number'
        n.value=t==='choices'?obj[k].join('\n'):obj[k]
        n.onchange=()=>change(k,t==='choices'?n.value.split('\n'):t==='int'?Number(n.value):n.value)
      }
    }
  }
  function actions(parent,list,i){
    button(parent,'↑',()=>m.move(list,i,-1))
    button(parent,'↓',()=>m.move(list,i,1))
    button(parent,'复制',()=>m.change(()=>list.splice(i+1,0,clone(list[i]))))
    button(parent,'删除',()=>m.change(()=>list.splice(i,1)))
  }
  function list(parent,arr,dict){
    arr.forEach((item,i)=>{
      const line=node(parent,'div')
      line.className='event-entry'
      actions(line,arr,i)
      params(line,item,dict)
    })
    button(parent,dict===api.spec.commands?'＋ 指令':'＋ 条件',()=>m.change(()=>arr.push(defaults(Object.keys(dict)[0],dict))))
  }
  function render(){
    dialog.replaceChildren()
    const title=node(dialog,'div','事件库')
    title.className='me-bar'
    ui.icon(title,'list')
    const head=node(dialog,'div','事件')
    head.className='event-actions'
    const all=m.data.events
    index=Math.max(0,Math.min(index,all.length-1))
    select(head,all.map((e,i)=>[i,e.name||e.id]),index,v=>{index=+v;current=0})
    button(head,'新建',()=>{index=all.length;m.add();current=0})
    button(head,'商战示例',()=>merchant(m,rows))
    button(head,'村庄模板',()=>village(m,rows))
    button(head,'撤销',()=>m.undo())
    button(head,'保存',()=>{m.save();dialog.close()})
    button(head,'取消',()=>{api.drafts.delete(p);dialog.close()})
    const e=all[index]
    if(!e)return
    button(head,'复制事件',()=>{index=all.length;m.add(e)})
    button(head,'删除事件',()=>m.change(d=>{
      all.splice(index,1)
      for(const [key,id] of Object.entries(d.bindings))if(id===e.id)delete d.bindings[key]
    }))
    const name=node(dialog,'input')
    name.placeholder='名称'
    name.value=e.name||''
    name.onchange=()=>m.change(()=>e.name=name.value)
    node(dialog,'small',e.id)
    const bind=node(dialog,'div','绑定实体')
    bind.className='event-bindings'
    for(const r of rows){
      const label=node(bind,'label')
      const input=node(label,'input')
      input.type='checkbox'
      input.checked=m.data.bindings[r.iid]===e.id
      input.onchange=()=>m.change(d=>{if(input.checked)d.bindings[r.iid]=e.id;else delete d.bindings[r.iid]})
      node(label,'span',r.level+' / '+r.__identifier+' '+r.__grid)
    }
    const bar=node(dialog,'div','事件页')
    bar.className='event-pages'
    current=Math.min(current,e.pages.length-1)
    e.pages.forEach((_,i)=>button(bar,(i===current?'● ':'')+(i+1),()=>current=i))
    button(bar,'＋ 页',()=>m.change(()=>{current=e.pages.length;e.pages.push(page())}))
    if(current>=0)actions(bar,e.pages,current)
    const pg=e.pages[current]
    if(!pg)return
    simple(bar,api.spec.triggers,pg.trigger,v=>m.change(()=>pg.trigger=v))
    list(node(dialog,'section','全部条件满足时启用'),pg.conditions,api.spec.conditions)
    list(node(dialog,'section','执行顺序'),pg.commands,api.spec.commands)
  }
  dialog.onclose=()=>dialog.remove()
  render()
  dialog.showModal()
}
module.exports={model,open,village}
