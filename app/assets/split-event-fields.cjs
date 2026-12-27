'use strict'

const labels = require('./split-fields.json')
const words = {
  min:'最少', max:'最多', left:'左值', right:'右值', self:'自身', local:'局部变量', deployed:'部署属性',
  append:'追加到', append_array:'合并到', for:'循环变量', in:'取值范围', branches:'可选条件组',
  to:'终点', face:'朝向', selection:'选取规则', includeExtraCells:'包含附加格', tile:'图块编号',
  parentPlace:'上级地点', globalX:'全局 X', session:'会话', runtime:'运行时', cost:'费用',
  get:'读取变量', set:'设置变量', at:'取元素', field:'读取属性', not:'取反', flag:'标志', is:'类型判断',
  '==':'等于', '!=':'不等于', '>=':'大于等于', '<=':'小于等于', '>':'大于', '<':'小于',
  '|':'按位或', '&':'按位与', '+':'加', '-':'减'
}
const title = key => Object.hasOwn(words,key) ? words[key] : Object.hasOwn(labels,key) ? labels[key] : key
const references = {
  actorId:'actors/actors', itemId:'inventory/items', dialogueId:'text/dialogues', flagId:'events/flags',
  cueId:'scenes/cues', variable:'events/variables', callbackEventId:'events/common-events',
  commonEventId:'events/common-events', battleId:'battle/battles', skillId:'skills/skills'
}
const ids = {CallCommon:'events/common-events', CommonQuery:'events/common-events', Flag:'events/flags', SetFlag:'events/flags'}
// StoryProgram actions use numeric IDs. Typed commands above use string IDs.
const actions = {
  SHOW_DIALOGUE:'text/dialogues', START_BATTLE:'battle/battles', SET_FLAG:'events/flags',
  TAKE_ITEM:'inventory/items', TRY_GIVE_ITEM:'inventory/items', GIVE_ITEM:'inventory/items',
  TRY_JOIN_PARTY:'actors/actors', REMOVE_FROM_FORMATION:'actors/actors', REMOVE_PARTY:'actors/actors'
}
const directions = {down:'下',left:'左',right:'右',up:'上'}
const choices = {
  op:{eq:'等于',ne:'不等于',gt:'大于',ge:'大于等于',lt:'小于',le:'小于等于'},
  direction:directions, range:{self:'脚下',front:'前方'}, phase:{beforeStep:'移动前',afterStep:'移动后'},
  returnFacing:{entry:'进入方向',opposite:'反向'}, allocation:{character:'角色',equipment:'装备'}
}
const operators = [['==','!=','>','<','>=','<='],['and','or'],['+','-','|','&']]
const lookup = (map,key) => Object.hasOwn(map,key) ? map[key] : null

function render(parent,draft,{db,prefix='',skip=[],change=fn=>fn()}={}) {
  function node(p,tag,cls,text) {
    const el = parent.ownerDocument.createElement(tag)
    if (cls) el.className = cls
    if (text!=null) el.textContent = text
    p.appendChild(el)
    return el
  }
  function button(p,label,tip,fn) {
    const b = node(p,'button','dark',label)
    b.type = 'button'
    b.title = tip
    b.setAttribute('aria-label',tip)
    b.onclick = fn
    return b
  }
  const root = node(parent,'div','se-fields')
  function rows(table) { return table && db ? db.related(table) : [] }

  // Searching never changes the bound reference. Unknown values remain visible.
  function picker(p,entries,value,label,edit) {
    let search
    if (entries.length>40) {
      search = node(p,'input')
      search.type = 'search'
      search.placeholder = '搜索'+label+'或编号'
      search.setAttribute('aria-label',search.placeholder)
    }
    const select = node(p,'select')
    select.required = true
    let current = value
    function filter() {
      const q = search?.value.trim().toLowerCase()
      const fragment = parent.ownerDocument.createDocumentFragment()
      let found = false
      for (const [id,text] of entries) {
        if (q && !text.toLowerCase().includes(q)) continue
        if (id===current) found = true
        node(fragment,'option',null,text).value = id
      }
      if (!found) {
        const choice = node(fragment,'option',null,q?'请选择匹配项':current || '请选择')
        choice.value = q ? '' : current ?? ''
        fragment.prepend(choice)
      }
      select.replaceChildren(fragment)
      select.value = !found && q ? '' : current ?? ''
    }
    select.onchange = ()=>{
      if (select.value==='') return
      current = typeof value==='number' ? Number(select.value) : select.value
      edit(current,select)
    }
    if (search) search.oninput = filter
    filter()
    return select
  }

  function scalar(p,obj,key,path,label) {
    const value = obj[key]
    const wrap = node(p,'div','se-field')
    const caption = node(wrap,'span',null,label)
    caption.title = path
    const body = node(wrap,'div','se-input')
    const edit = (next,input)=>change(()=>{ obj[key]=next },input)
    const numeric = typeof value==='number'
    let table = lookup(references,key)
    if (key==='id') table = numeric ? lookup(actions,obj.action) : lookup(ids,obj.type)
    const options = rows(table)
    let variants = lookup(choices,key)
    if (key==='key' && obj.type==='SelfSwitch') variants = {A:'A',B:'B',C:'C',D:'D'}
    if (key==='mode' && obj.type==='Transfer') variants = {entry:'进入',stair:'楼梯',direct:'直接传送'}
    let el
    if (options.length && (!numeric || obj.action)) {
      const idKey = numeric ? 'legacyId' : db.key(table)
      const entries = []
      for (const r of options) if (r[idKey]!=null) {
        const id = r[idKey], text = db.name(table,r).replace(/\s+/g,' ')
        entries.push([id,text===id ? text : text+' · '+id])
      }
      el = picker(body,entries,value,label,edit)
    } else if (variants && typeof value==='string') {
      el = picker(body,Object.entries(variants),value,label,edit)
    } else if (typeof value==='boolean') {
      el = node(body,'input')
      el.type = 'checkbox'
      el.checked = value
      el.onchange = ()=>edit(el.checked,el)
    } else {
      const multi = key==='text' || key==='note' || (typeof value==='string' && (value.length>72 || value.includes('\n')))
      el = node(body,multi?'textarea':'input')
      if (!multi) el.type = numeric?'number':'text'
      if (numeric) el.step = 'any'
      el.required = numeric || (key==='text' && obj.type==='ShowText')
      el.value = value ?? ''
      if (value==null) el.placeholder = '未设置'
      el.oninput = ()=>{
        if (numeric && !Number.isFinite(el.valueAsNumber)) return
        edit(numeric ? el.valueAsNumber : value==null && el.value==='' ? null : el.value,el)
      }
    }
    el.name = path
    el.setAttribute('aria-label',label)
    caption.onclick = ()=>el.focus()
  }

  function draw(p,obj,base,field,depth) {
    const list = Array.isArray(obj)
    const keys = Object.keys(obj).filter(k=>depth!==0 || !skip.includes(k))
    const variable = list && ['goods','tags','anchors','parameters','candidates','branches','and','or','return'].includes(field)
    const count = p.parentElement?.querySelector(':scope > summary > .se-count')
    if (count) count.textContent = String(keys.length)
    // Page edits may rebuild the entire dialog. In a command popup only the
    // local parameter list needs to be refreshed.
    function modify(fn) {
      change(fn)
      if (!root.contains(p)) return
      p.replaceChildren()
      draw(p,obj,base,field,depth)
    }
    const operator = !list && keys.length===1 && operators.find(group=>group.includes(keys[0]))
    if (operator) {
      const k = keys[0]
      const select = picker(p,operator.map(op=>[op,title(op)]),k,'运算符',op=>{
        if (op!==k) modify(()=>{ obj[op]=obj[k]; delete obj[k] })
      })
      select.name = base+'operator'
    }
    let offset = 0
    function more() {
      const end = Math.min(keys.length,offset+16)
      for (; offset<end; offset++) {
        const k = keys[offset], value = obj[k], path = base+k
        const label = list ? '第 '+(Number(k)+1)+' 项' : title(k)
        const line = node(p,'div','se-row')
        if (value!=null && typeof value==='object') {
          const details = node(line,'details','se-fold')
          const summary = node(details,'summary')
          summary.title = path
          const hint = list && (value.action || value.name || value.type || value.itemId || value.key)
          node(summary,'span',null,label+(hint?' · '+String(hint).slice(0,36):''))
          const n = Object.keys(value).length
          node(summary,'span','se-count',String(n))
          const body = node(details,'div','se-children')
          const expand = ()=>{
            if (details.open && !body.childElementCount) draw(body,value,path+'.',k,depth+1)
          }
          details.ontoggle = expand
          if (depth<2 && n<=5) { details.open = true; expand() }
        } else scalar(line,obj,k,path,label)
        if (variable) {
          const buttons = node(line,'div','se-actions')
          const index = Number(k)
          button(buttons,'↑','上移'+label,()=>modify(()=>obj.splice(index-1,0,obj.splice(index,1)[0]))).disabled = index===0
          button(buttons,'＋','复制'+label,()=>modify(()=>obj.splice(index+1,0,structuredClone(obj[index]))))
          button(buttons,'×','移除'+label,()=>modify(()=>obj.splice(index,1)))
        }
      }
      if (end<keys.length) {
        const next = button(p,'显示更多 · 剩余 '+(keys.length-end)+' 项','显示更多',()=>{ next.remove(); more() })
      } else if (variable) {
        button(p,'＋ 添加','添加'+title(field),()=>modify(()=>{
          const initial = {
            tags:'', anchors:{role:'return',key:'',direction:'down',isDefault:false}, parameters:{name:''},
            candidates:'', goods:{itemId:rows('inventory/items')[0]?.id??''},
            branches:[{type:'SelfSwitch',key:'A',value:true}], and:true, or:false,
            return:{action:'SHOW_DIALOGUE',id:0}
          }
          obj.push(obj.length && typeof obj.at(-1)==='object' ? structuredClone(obj.at(-1)) : initial[field])
        }))
      } else if (!keys.length && depth) node(p,'small',null,'暂无内容')
    }
    more()
  }
  draw(root,draft,prefix,'',0)
  return root
}

module.exports = {render}
