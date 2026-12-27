'use strict'

const labels = require('./split-fields.json')
const protocol = require('./events-v1.json')
const commands = require('./split-commands.cjs')
const words = {
  min:'最少', max:'最多', branches:'任一条件组', condition:'条件', conditions:'同时满足',
  to:'终点', face:'朝向', selection:'选取规则', includeExtraCells:'包含附加格', tile:'图块编号',
  parentPlace:'上级地点', globalX:'全局 X', troopId:'敌群', shopId:'商店或旅店',
  choices:'选项', result:'结果变量', randomMax:'额外随机上限', percent:'百分比',
  reserve:'加入后备', protectedActors:'不可移除角色', useParty:'全队出战', defeatRecovery:'战败恢复（%）',
  hz:'频率（Hz）', frames:'帧数', color:'颜色', strength:'强度', dialogueWindow:'对话窗口',
  directions:'按键顺序', clearReturns:'清空返回记录', returnPoint:'返回点', returnPoints:'返回点列表',
  arrivalRules:'抵达规则', setSwitches:'设置开关', anchorKey:'锚点', point:'位置',
  toLevelIid:'目标关卡限制', redirect:'改为传送到', deploy:'部署角色', entryDirection:'进入方向',
  dx:'X 偏移', dy:'Y 偏移', sourceYBelow:'出发点 Y 小于', chanceOneIn:'触发概率分母', pressOnly:'仅按下时',
  facing:'面向', walkSheet:'行走图', partyIndex:'队伍序号', levelIid:'关卡', entityIid:'实体'
}
const title = key => Object.hasOwn(words,key) ? words[key] : Object.hasOwn(labels,key) ? labels[key] : key
const references = {
  actorId:'actors/actors', itemId:'inventory/items', dialogueId:'text/dialogues', flagId:'events/flags',
  shopId:'inventory/shops', troopId:'battle/troops', protectedActors:'actors/actors',
  eventId:'events/common-events', commonEventId:'events/common-events', skillId:'skills/skills'
}
const ids = {Common:'events/common-events', CallCommon:'events/common-events', Flag:'events/flags', SetFlag:'events/flags'}
const directions = {down:'下',left:'左',right:'右',up:'上'}
const effects = {flash:'闪光',shake:'震动',fadeIn:'淡入',fadeOut:'淡出',tint:'着色'}
const choices = {
  direction:directions, directions, facing:directions, entryDirection:directions,
  range:{self:'脚下',front:'前方'}, phase:{beforeStep:'移动前',afterStep:'移动后'},
  returnFacing:{entry:'进入方向',opposite:'反向'}
}
const lookup = (map,key) => Object.hasOwn(map,key) ? map[key] : null
const limits = {
  int:[-2147483648,2147483647], nonnegative:[0,2147483647], randomMax:[0,2147483646],
  duration:[1,36000], percent:[1,100], partyCount:[1,7], opacity:[0,1]
}
const resultTypes = ['ShowChoices','Battle','Roster','Shop','InputSequence']
const variableKeys = new Set([...resultTypes,'SetVariable','AddVariable','Variable','VariableAtLeast'])
const transferOptions = {arrivalRules:[],setSwitches:{}}
const optional = {
  AddActor:{reserve:false}, AddGold:{randomMax:0,result:'gain'}, Roster:{protectedActors:[]},
  Battle:{useParty:true,defeatRecovery:100}, ScreenEffect:{color:'#ffffff',strength:0.5},
  ShowPicture:{dialogueWindow:{x:0,y:160,width:256,height:80}},
  ReturnToParent:transferOptions,
  Transfer:{mode:'entry',returnFacing:'entry',clearReturns:true,returnPoint:null,returnPoints:[],...transferOptions}
}
optional.TransferSlot = optional.Transfer
const ruleOptions = {
  conditions:[],toLevelIid:null,entryDirection:'down',sourceYBelow:1,redirect:null,
  x:0,y:0,dx:0,dy:0,direction:'down',setSwitches:{},deploy:null
}
const lists = new Set(['tags','anchors','candidates','branches','conditions','choices',
  'directions','protectedActors','returnPoints','arrivalRules'])
let nextId = 0

function render(parent,draft,{db,prefix='',skip=[],change=fn=>fn(),sourceEntityIid,program}={}) {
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
  let index
  function targets() { return index ??= require('./split-events.cjs').targets(db) }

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

  // Switches and result variables can be created by an event. Offer project
  // names without restricting free input to rows from the reference tables.
  function suggestions(el,table) {
    const list = node(el.parentElement,'datalist')
    list.id = 'se-suggestions-'+(++nextId)
    el.setAttribute('list',list.id)
    el.onfocus = ()=>{
      if (list.childElementCount) return
      if (table==='events/variables') {
        const names = new Set()
        function scan(value) {
          if (!value || typeof value!=='object') return
          if (variableKeys.has(value.type) && value.key) names.add(value.key)
          if (value.type==='AddGold' && value.result) names.add(value.result)
          for (const item of Object.values(value)) scan(item)
        }
        // Include result keys introduced on the open, unsaved command page.
        scan(program)
        scan(rows('events/common-events'))
        scan(rows('events/map-events'))
        for (const key of names) node(list,'option').value = key
        return
      }
      for (const row of rows(table)) {
        const value = table==='resources/images' ? row.path : row.id
        if (!value || (table==='resources/images' && !value.endsWith('.png'))) continue
        node(list,'option',null,row.name).value = value
      }
    }
  }

  function validTarget(t,obj,field) {
    if (field==='returnPoint') return obj.point || t.landing!==false || t.returnKeys?.length
    return (obj.type!=='Transfer' && field!=='redirect') || t.landing!==false
  }
  function setEntity(obj,t,field) {
    obj.entityIid = t?.entityIid ?? ''
    delete obj.anchorKey
    if (field==='returnPoint' && t && !t.landing && t.returnKeys?.length) obj.anchorKey = t.returnKeys[0]
  }
  function destinations(obj,key,field) {
    if (sourceEntityIid && (key==='targetSlot' || obj.type==='TransferSlot' && key==='slot')) {
      const slots = targets().find(t=>t.entityIid===sourceEntityIid)?.slots
      return (slots ?? []).map((target,i)=>{
        const t = targets().find(t=>t.entityIid===target?.entityIid)
        return [i,[i,t?.levelName,t?.name ?? target?.entityIid].join(' · ')]
      })
    }
    if (key==='levelIid' || key==='toLevelIid') {
      const levels = new Map()
      for (const t of targets()) if (validTarget(t,obj,field)) levels.set(t.levelIid,(t.levelName ?? '')+' · '+t.levelIid)
      return [...levels]
    }
    if (key==='entityIid' || key==='candidates') {
      return targets().filter(t=>t.entityIid && (!obj.levelIid || t.levelIid===obj.levelIid) && validTarget(t,obj,field))
        .map(t=>[t.entityIid,[t.levelName,t.name,t.entityIid].filter(Boolean).join(' · ')])
    }
    if (key==='anchorKey') {
      const row = targets().find(r=>r.entityIid===obj.entityIid)
      return (row?.returnKeys ?? []).map(k=>[k,k])
    }
    return []
  }

  function scalar(p,obj,key,path,label,field,modify) {
    const value = obj[key]
    const wrap = node(p,'div','se-field')
    const caption = node(wrap,'span',null,label)
    caption.title = path
    const body = node(wrap,'div','se-input')
    const edit = (next,input)=>{
      // Direct transfers and return points store a pair. Keep the two
      // selectors consistent without mutating an untouched source record.
      if (key==='levelIid' && Object.hasOwn(obj,'entityIid')) return modify(()=>{
        obj.levelIid = next
        setEntity(obj,targets().find(t=>t.levelIid===next && t.entityIid && validTarget(t,obj,field)),field)
      })
      if (key==='entityIid' && field==='returnPoint') return modify(()=>setEntity(obj,targets().find(t=>t.entityIid===next),field))
      change(()=>{ obj[key]=next },input)
      if (key==='dialogueId') showDialogue()
    }
    function showDialogue() {
      const r = db.find('text/dialogues',obj[key])
      const preview = body.querySelector('small') ?? node(body,'small')
      preview.textContent = r?.eventId
        ? '实际调用公共事件 · '+(db.find('events/common-events',r.eventId)?.name || r.eventId)
        : r?.text ?? ''
    }
    const numeric = typeof value==='number'
    const ref = Array.isArray(obj) ? field : key
    const table = key==='id' ? lookup(ids,obj.type) : lookup(references,ref)
    const shape = lookup(protocol.commands,obj.type) ?? lookup(protocol.conditions,obj.type)
    const dataType = shape && lookup(shape,key)?.replace(/\?$/,'')
    let variants = lookup(choices,ref)
    if (key==='key' && ['SelfSwitch','SetSelfSwitch'].includes(obj.type)) variants = {A:'A',B:'B',C:'C',D:'D'}
    if (key==='kind' && obj.type==='ScreenEffect') variants = effects
    if (key==='mode' && ['Transfer','TransferSlot'].includes(obj.type)) variants = {entry:'进入并记录返回点',stair:'楼梯',direct:'直接传送'}
    let entries = typeof value==='boolean' ? [] : destinations(obj,ref,field)
    if (table && rows(table).length && typeof value==='string') {
      const idKey = db.key(table)
      entries = []
      for (const r of rows(table)) if (r[idKey]!=null) {
        const id = r[idKey], text = db.name(table,r).replace(/\s+/g,' ')
        entries.push([id,text===id ? text : text+' · '+id])
      }
    }
    let el
    if (entries.length) {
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
      if (!multi) el.type = numeric?'number':dataType==='color'?'color':'text'
      if (numeric) {
        el.step = dataType==='opacity' ? 'any' : '1'
        const range = obj.type==='Wait' ? [0,36000] : lookup(limits,dataType)
        if (range) [el.min,el.max] = range
        if (key==='targetSlot' || obj.type==='TransferSlot' && key==='slot') el.min = 0
      }
      el.required = numeric || !!dataType || field==='choices' || !!table
      el.value = value ?? ''
      if (value==null) el.placeholder = '未设置'
      el.oninput = ()=>{
        if (numeric && !Number.isFinite(el.valueAsNumber)) return
        edit(numeric ? el.valueAsNumber : value==null && el.value==='' ? null : el.value,el)
      }
      if (key==='key' && ['Switch','SetSwitch'].includes(obj.type)) suggestions(el,'events/flags')
      if (key==='key' && variableKeys.has(obj.type) || key==='result' && obj.type==='AddGold') suggestions(el,'events/variables')
      if (key==='path' && obj.type==='ShowPicture') suggestions(el,'resources/images')
    }
    el.name = path
    el.setAttribute('aria-label',label)
    caption.onclick = ()=>el.focus()
    if (key==='dialogueId' && obj.type==='ShowDialogue') showDialogue()
  }

  function initial(field,index) {
    switch (field) {
      case 'tags': return ''
      case 'anchors': return {role:'return',key:'',direction:'down',isDefault:false}
      case 'conditions': return commands.condition('Switch',db)
      case 'branches': return [commands.condition('Switch',db)]
      case 'choices': return '选项 '+(index+1)
      case 'directions': return 'down'
      case 'protectedActors': return rows('actors/actors')[0]?.id ?? ''
      case 'arrivalRules': return {conditions:[],direction:'down'}
      case 'returnPoints': case 'returnPoint': case 'redirect': return commands.target(db)
      case 'toLevelIid': return commands.target(db,false).levelIid
      case 'candidates': return commands.target(db,false).entityIid
      case 'deploy': {
        const {entityIid} = commands.target(db,false)
        return {entityIid,direction:'down',candidates:[entityIid]}
      }
    }
  }

  function draw(p,obj,base,field,depth) {
    const list = Array.isArray(obj)
    const nestedTest = field==='condition'
    const keys = Object.keys(obj).filter(k=>(depth!==0 || !skip.includes(k)) && !(nestedTest && k==='type'))
    const variable = list && lists.has(field)
    const returnKeys = field==='returnPoint' && !obj.point && destinations(obj,'anchorKey',field)
    const options = field==='rule' ? ruleOptions : returnKeys?.length
      ? {anchorKey:returnKeys[0][0]} : lookup(optional,obj.type) ?? {}
    const count = p.parentElement?.querySelector(':scope > summary > .se-count')
    if (count) count.textContent = String(keys.length)
    // Page edits may rebuild the entire dialog. In a command popup only the
    // local parameter list needs to be refreshed.
    function modify(fn) {
      change(fn)
      if (!root.isConnected) return
      p.replaceChildren()
      draw(p,obj,base,field,depth)
    }
    if (nestedTest) {
      const badge = p.parentElement?.querySelector(':scope > summary > .se-condition')
      if (badge) badge.textContent = ' · '+(commands.conditionLabels[obj.type] ?? obj.type)
      const row = node(p,'label','se-field')
      node(row,'span',null,'条件类型')
      const tests = Object.entries(commands.conditionLabels).filter(([type])=>!base.startsWith('arrivalRules.') || Object.hasOwn(protocol.conditions,type))
      const select = picker(row,tests,obj.type,'条件类型',type=>{
        if (type===obj.type) return
        modify(()=>{
          for (const k of Object.keys(obj)) delete obj[k]
          Object.assign(obj,commands.condition(type,db))
        })
      })
      select.name = base+'type'
    }
    if (field==='returnPoint') {
      button(p,obj.point?'切换到实体':'切换到坐标','切换返回点定位方式',()=>modify(()=>{
        if (obj.point) {
          delete obj.point
          setEntity(obj,targets().find(t=>t.levelIid===obj.levelIid && t.entityIid && validTarget(t,obj,field)),field)
        } else {
          delete obj.anchorKey
          delete obj.entityIid
          obj.point = {x:0,y:0,direction:'down'}
        }
      }))
    }
    if (field==='setSwitches') {
      const row = node(p,'div','se-row')
      const input = node(row,'input')
      input.placeholder = '选择或输入开关键名'
      input.setAttribute('aria-label',input.placeholder)
      suggestions(input,'events/flags')
      input.oninput = ()=>input.setCustomValidity('')
      button(row,'＋ 开关','添加开关',()=>{
        const key = input.value.trim()
        if (!key || Object.hasOwn(obj,key)) {
          input.setCustomValidity(key?'开关已存在':'请输入开关键名')
          input.reportValidity()
          return
        }
        modify(()=>Object.defineProperty(obj,key,{value:true,writable:true,enumerable:true,configurable:true}))
      })
    }
    const unused = Object.keys(options).filter(k=>!Object.hasOwn(obj,k))
    if (unused.length) {
      const line = node(p,'div','se-row se-optional')
      const select = node(line,'select')
      select.setAttribute('aria-label','可选参数')
      for (const k of unused) node(select,'option',null,title(k)).value = k
      button(line,'＋ 参数','添加可选参数',()=>modify(()=>{
        const key = select.value
        obj[key] = structuredClone(options[key] ?? initial(key))
      }))
    }
    let offset = 0
    function more() {
      const end = Math.min(keys.length,offset+16)
      for (; offset<end; offset++) {
        const k = keys[offset], value = obj[k], path = base+k
        let label = list ? '第 '+(Number(k)+1)+' 项' : title(k)
        if (field==='choices') label = '选项 '+k
        if (field==='branches') label = '条件组 '+(Number(k)+1)
        if (field==='setSwitches') label = db.find('events/flags',k)?.name || k
        if (k==='key' && resultTypes.includes(obj.type)) label = '结果变量'
        const line = node(p,'div','se-row')
        if (value!=null && typeof value==='object') {
          const child = list ? ({branches:'conditions',conditions:'condition',returnPoints:'returnPoint',arrivalRules:'rule'}[field] ?? k) : k
          const details = node(line,'details','se-fold')
          const summary = node(details,'summary')
          summary.title = path
          const hint = list && child!=='condition' && (value.name || value.itemId || value.key)
          node(summary,'span',null,label+(hint?' · '+String(hint).slice(0,36):''))
          if (child==='condition') node(summary,'span','se-condition',' · '+(commands.conditionLabels[value.type] ?? value.type))
          const n = Object.keys(value).length
          node(summary,'span','se-count',String(n))
          const body = node(details,'div','se-children')
          const expand = ()=>{
            if (details.open && !body.childElementCount) draw(body,value,path+'.',child,depth+1)
          }
          details.ontoggle = expand
          if (depth<2 && (n<=5 || ['directions','choices','protectedActors'].includes(child))) {
            details.open = true
            expand()
          }
        } else scalar(line,obj,k,path,label,field,modify)
        if (variable) {
          const buttons = node(line,'div','se-actions')
          const index = Number(k)
          button(buttons,'↑','上移'+label,()=>modify(()=>obj.splice(index-1,0,obj.splice(index,1)[0]))).disabled = index===0
          button(buttons,'＋','复制'+label,()=>modify(()=>obj.splice(index+1,0,structuredClone(obj[index]))))
          const remove = button(buttons,'×','移除'+label,()=>modify(()=>obj.splice(index,1)))
          remove.disabled = obj.length===1 && ['choices','directions','branches','candidates'].includes(field)
        } else if (field==='setSwitches' || Object.hasOwn(options,k)) {
          button(node(line,'div','se-actions'),'×','移除'+label,()=>modify(()=>{delete obj[k]}))
        }
      }
      if (end<keys.length) {
        const next = button(p,'显示更多 · 剩余 '+(keys.length-end)+' 项','显示更多',()=>{ next.remove(); more() })
      } else if (variable) {
        button(p,'＋ 添加','添加'+title(field),()=>modify(()=>obj.push(initial(field,obj.length))))
      } else if (!keys.length && depth && !p.childElementCount) node(p,'small',null,'暂无内容')
    }
    more()
  }
  draw(root,draft,prefix,'',0)
  return root
}

module.exports = {render,effects}
