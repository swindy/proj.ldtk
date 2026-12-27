'use strict'

// Render the actual V2 record in the database's right-hand pane. Fields bind
// directly to a table draft, including the linked sections on the actor form.
const labels = require('./split-fields.json')
const character = require('./split-character.cjs')
const campaign = require('./split-campaign.cjs')
const ACTORS = 'actors/actors', ITEMS = 'inventory/items', VISUALS = 'resources/actor-visuals'
const refs = {
  actorId:ACTORS, actorIds:ACTORS, memberSlots:ACTORS, initialCandidateActorIds:ACTORS,
  classId:'actors/classes', visualId:VISUALS, curveId:'actors/soldier-curves',
  weaponTypeId:'system/types', typeId:'system/types',
  skillId:'skills/skills', skills:'skills/skills', skillIds:'skills/skills', orderedSkillIds:'skills/skills',
  initialItems:ITEMS, introEvent:'events/common-events',
  schoolId:'skills/schools', enemyProfileId:'skills/enemy-profiles',
  itemId:ITEMS, itemIds:ITEMS, unequippedInventory:ITEMS, guaranteedItemId:ITEMS, rewardItemId:ITEMS,
  groupId:'inventory/loot-groups', battleId:'battle/battles', fromBattleId:'battle/battles',
  ownershipFlagId:'events/flags', initialFlags:'events/flags', callbackEventId:'events/common-events',
  dialogueIds:'text/dialogues', dialogueId:'text/dialogues', textureId:'resources/images', atlasId:'resources/images',
  paletteId:'resources/palettes', font:'resources/fonts', clipIds:'resources/audio-clips',
  immuneSkillIds:'skills/skills',equippedItemId:ITEMS,suppressedBattles:'battle/battles',
  veteranWeapons:ITEMS,veteranShield:ITEMS,backgroundId:'resources/images',referenceFont:'resources/images',
  assetId:'resources/files',
  mainId:'resources/audio-clips', introId:'resources/audio-clips', loopId:'resources/audio-clips'
}
const many = new Set(['skillIds','skills','orderedSkillIds','actorIds','initialFlags','initialItems','dialogueIds','unequippedInventory','clipIds'])
const fields = o => Object.keys(o)
const nested = v => v!=null && typeof v==='object'
const caption = k => Object.hasOwn(labels,k) ? labels[k] : k

function render(parent,db,table,row,ui) {
  function node(p,tag,cls,text) {
    const el = parent.ownerDocument.createElement(tag)
    if (cls) el.className = cls
    if (text!=null) el.textContent = text
    p.appendChild(el)
    return el
  }
  function button(p,label,action) {
    const b = node(p,'button','dark',label)
    b.type = 'button'
    b.onclick = action
    return b
  }
  const left = node(parent,'div','db-stack'), right = node(parent,'div','db-stack')
  let previewMembers
  function section(stack,label) {
    const box = node(stack,'section','db-section')
    node(box,'h3',null,label)
    return box
  }
  function changed(source) {
    db.touch(source)
    ui.changed()
  }
  function select(p,options,current,empty,edit) {
    const el = node(p,'select')
    if (empty!=null) node(el,'option',null,empty).value = ''
    let found = false
    for (const r of options) {
      const label = db.name(r.table,r.row)
      node(el,'option',null,label===r.id ? label : label+' · '+r.id).value = r.id
      if (r.id===current) found = true
    }
    if (current && !found) node(el,'option',null,String(current)).value = current
    el.value = current || ''
    el.onchange = ()=>edit(el.value)
    return el
  }
  function options(target,key,source) {
    let rows = db.related(target)
    if (target===ACTORS && key==='memberSlots') rows = db.enemyRows()
    if (target===ITEMS && ['weapon','armor','helmet','shield','accessory'].includes(key))
      rows = rows.filter(r=>r.slot===key)
    if (target===ITEMS && source==='inventory/loot-rules' && key==='rewardItemId') {
      if (row.kind==='boss') rows = rows.filter(r=>r.slot==='weapon')
      if (row.kind==='accessory') rows = rows.filter(r=>r.slot==='accessory')
    }
    if (key==='veteranShield') rows = rows.filter(r=>r.slot==='shield')
    if (key==='veteranWeapons') rows = rows.filter(r=>r.slot==='weapon')
    if (target==='system/types') {
      if (key==='weaponTypeId' || source==='inventory/weapons') rows = rows.filter(r=>r.kind==='weapon')
      if (source==='skills/skills') rows = rows.filter(r=>r.kind==='skill')
      if (source==='inventory/armors') rows = rows.filter(r=>r.kind==='equipmentSlot' && [1,2,3].includes(r.code))
      if (source==='battle/rules' && key==='typeId') rows = rows.filter(r=>r.kind==='weapon')
    }
    if (key==='curveId') rows = rows.filter(r=>r.mode==='officer')
    return rows.filter(r=>r.id!=null).map(row=>({table:target,id:row.id,row}))
  }
  function reference(key,path,source) {
    if (key==='eventId' && source==='text/dialogues') return 'events/common-events'
    if (/\b(slotItems|equipment|guardArmor)\./.test(path) && ['weapon','armor','shield','helmet','accessory'].includes(key)) return ITEMS
    if (key==='slots' && source==='inventory/loot-groups') return ITEMS
    if (key==='continuation' && source==='scenes/opening') return 'text/dialogues'
    if (source==='system/settings' && path.startsWith('pixelFonts.')) return 'resources/fonts'
    return Object.hasOwn(refs,key) ? refs[key] : null
  }

  function control(p,obj,key,path,source,label,field=key) {
    const soldierCount = source==='system/new-game' && field==='soldiers' && path.startsWith('party.')
    const value = soldierCount ? campaign.soldiers(db,row,obj) : source===ITEMS && key==='sellable' ? obj[key] ?? true : obj[key]
    const fixed = character.fixed(db,source,path,obj) ||
      (source==='resources/attack-animations' && /^(?:clips|fallbackClips)\.\d+\.id$/.test(path)) ||
      (source==='resources/defeat-poses' && /^profiles\.\d+\.group$/.test(path)) ||
      (path===field && (field===db.key(source) || ['legacyId','sourceSlot'].includes(field) ||
      (ui.view==='defeat-profiles' && field==='group')))
    const flagCode = source===ACTORS && path==='recruit.enabled' && (value===0 || value===1)
    const boolean = typeof value==='boolean' || flagCode
    const wrap = node(p,'label',boolean ? 'db-flag' : 'db-field')
    wrap.title = path
    if (!boolean) node(wrap,'span',null,label)
    const update = next=>{
      let redraw = false
      if (source==='system/new-game' && field==='actorId' && path.startsWith('party.') && Array.isArray(row.formation)) {
        campaign.setMember(row,obj,next)
        redraw = true
      } else redraw = character.update(db,source,obj,key,path,next)
      changed(source)
      if (soldierCount || source==='system/new-game' && field==='slot') {
        const count = p.closest('.db-fold')?.querySelector('summary .db-count')
        if (count) count.textContent = '兵力 '+(campaign.soldiers(db,row,obj) ?? '未设置')+' · 位置 '+obj.slot
      }
      if (previewMembers && ['actorId','memberSlots','troopCode','chapter'].includes(field)) previewMembers()
      if (redraw) ui.refresh()
    }
    const ref = reference(field,path,source)
    let el
    if (!fixed && db.tables.has(ref) && (typeof value==='string' || value==null || field==='memberSlots')) {
      const optional = value==null || ['classId','weaponTypeId','slots','memberSlots','weapon','armor','helmet','shield','accessory','eventId','introEvent','callbackEventId','veteranShield'].includes(field)
      el = select(wrap,options(ref,field,source),value,optional?'无':null,v=>{
        update(v || (field==='memberSlots' ? 0 : null))
        if (field==='visualId' || field==='eventId' || field==='introEvent') ui.refresh()
      })
    } else if (boolean) {
      el = node(wrap,'input')
      el.type = 'checkbox'
      el.checked = value
      el.onchange = ()=>update(flagCode ? Number(el.checked) : el.checked)
      node(wrap,'span',null,label)
    } else {
      const numeric = typeof value==='number' || soldierCount || (value==null && ['terrainAffinity','hp','sp','hpGrowth','attackGrowth'].includes(field))
      const multi = !numeric && (['description','text','note','value'].includes(field) ||
        (typeof value==='string' && (value.length>80 || value.includes('\n'))))
      el = node(wrap,multi?'textarea':'input')
      if (!multi) el.type = numeric?'number':'text'
      if (numeric) el.step = 'any'
      el.value = value ?? ''
      el.readOnly = fixed
      if (fixed) el.title = '固定编号，用于关联其他数据'
      if (value==null) el.placeholder = '未设置'
      const optionalNumber = soldierCount || field==='terrainAffinity' ||
        source===ACTORS && ['hp','sp','hpGrowth','attackGrowth'].includes(field)
      if (!fixed) el.oninput = ()=>update(el.value==='' && !el.validity?.badInput && (value==null || optionalNumber) ? null
        : numeric ? el.valueAsNumber : el.value)
    }
    el.name = path
  }

  // Mount nested commands, texture frames and long numeric arrays only as
  // the user opens them. A single text/layout record can exceed a megabyte.
  function fold(p,path,label,length,build,open=false) {
    const details = node(p,'details','db-fold')
    details.dataset.dbPath = path
    const summary = node(details,'summary',null,label)
    node(summary,'span','db-count',String(length))
    const body = node(details,'div','db-fold-body')
    function expand() {
      if (details.open && !body.hasChildNodes()) build(body)
    }
    details.ontoggle = expand
    if (open) { details.open = true; expand() }
  }
  function collection(p,obj,path,source) {
    const array = Array.isArray(obj)
    const keys = fields(obj)
    const field = path.split('.').pop()
    const ref = reference(field,path,source)
    const variable = array && many.has(field) && db.tables.has(ref)
    let i = 0
    function rebuild() {
      changed(source)
      p.replaceChildren()
      collection(p,obj,path,source)
      p.parentElement.querySelector('summary .db-count').textContent = obj.length
    }
    function page() {
      const end = Math.min(i+24,keys.length)
      for (;i<end;i++) {
        const key = keys[i], value = obj[key]
        const label = array ? String(i+1) : caption(key)
        const child = path+'.'+key
        if (nested(value)) {
          const hint = field==='members' && source==='battle/rift-troops'
            ? db.memberName(value) : value.name || value.type || value.actorId || value.key || ''
          fold(p,child,label+(array && hint?' · '+String(hint).slice(0,60):''),fields(value).length,
            body=>collection(body,value,child,source))
        } else if (variable) {
          const line = node(p,'div','db-reference')
          control(line,obj,key,child,source,label,field)
          const index = i
          button(line,'↑',()=>{ obj.splice(index-1,0,obj.splice(index,1)[0]); rebuild() }).disabled = index===0
          button(line,'×',()=>{ obj.splice(index,1); rebuild() }).title = '移除'
        } else control(p,obj,key,child,source,label,array ? field : key)
      }
      if (i<keys.length) {
        const more = button(p,'继续显示 · 剩余 '+(keys.length-i)+' 项',()=>{ more.remove(); page() })
      } else if (variable) {
        const choices = options(ref,field,source).filter(r=>field==='initialItems' || field==='unequippedInventory' || !obj.includes(r.id))
        const add = select(p,choices,null,'＋ 添加'+caption(field).replace(/列表|顺序/,''),
          id=>{ if (id) { obj.push(id); rebuild() } })
        add.name = path
        add.disabled = !choices.length
      } else if (!keys.length) node(p,'span','db-count','暂无内容')
    }
    page()
  }

  function group(p,obj,keys,source=table,prefix='') {
    let pair
    for (const key of keys) {
      if (!Object.hasOwn(obj,key)) continue
      const value = obj[key], path = prefix+key
      if (nested(value)) {
        const length = fields(value).length
        fold(p,path,caption(key),length,body=>collection(body,value,path,source),length<=5 && many.has(key))
        pair = null
      } else {
        const wide = ['description','text','note','value','path','sha256','sourceSha256'].includes(key) ||
          (typeof value==='string' && value.length>30)
        if (wide) pair = null
        else if (!pair || pair.childElementCount===2) pair = node(p,'div','db-pair')
        control(wide?p:pair,obj,key,path,source,caption(key))
      }
    }
  }
  function images(p,visual) {
    ui.images(p,visual,()=>changed(VISUALS))
  }

  const remaining = new Set(fields(row))
  function take(...keys) { return keys.filter(k=>remaining.delete(k)) }
  const base = section(left,'基本设置')
  group(base,row,take('name',db.key(table),'label','text'))
  if (table==='system/new-game' && Array.isArray(row.party) && Array.isArray(row.formation)) {
    campaign.renderStart(db,row,ui,{left,right,base,node,section,control,fold,group,changed,button})
    return
  }
  if (table==='text/dialogues' && db.tables.has('events/common-events')) {
    take('eventId')
    control(base,row,'eventId','eventId',table,'由公共事件处理')
    if (row.eventId) {
      node(base,'small','db-shared','这条对白会执行下方公共事件。上方文本只在解除关联后显示。')
      const event = db.find('events/common-events',row.eventId)
      if (event) button(base,'前往 '+(event.name || event.id),()=>ui.showMember('events/common-events',event))
    }
  }
  // Reference tables stay intact. Link to the draft fields used in play
  // instead of silently rewriting events when reference metadata changes.
  if (['events/flags','events/variables','system/settings','actors/loadouts','scenes/opening'].includes(table)) {
    const setup = db.related('system/new-game')[0]
    if (setup) {
      if (table==='events/flags' && row.id) {
        const wrap=node(base,'label','db-flag')
        const check=node(wrap,'input')
        check.name='enabledAtStart'
        check.type='checkbox'
        check.checked=setup.initialFlags?.includes(row.id) ?? false
        check.onchange=()=>{
          setup.initialFlags=(setup.initialFlags ?? []).filter(id=>id!==row.id)
          if (check.checked) setup.initialFlags.push(row.id)
          changed('system/new-game')
        }
        node(wrap,'span',null,'新游戏时开启（写入开局状态）')
      }
      if (table==='scenes/opening') {
        const event = db.find('events/common-events',setup.introEvent)
        if (event) button(base,'编辑开场公共事件 · '+(event.name || event.id),()=>ui.showMember('events/common-events',event))
      }
      button(base,table==='events/variables'?'编辑开局初始变量':'编辑开局状态',()=>ui.showMember('system/new-game',setup))
    }
  }
  if (table==='battle/encounters') {
    const map = 'events/map-events'
    for (const event of db.related(map)) if (event.pages?.some(p=>p.trigger==='PlayerStep'))
      button(base,'查看步行触发事件 · '+(event.name || event.entityIid),()=>ui.showMember(map,event))
  }
  if (['battle/battles','battle/encounters','battle/rift-troops'].includes(table)) {
    node(base,'small','db-shared','战斗由事件里的敌群编号决定。这里的编队仅作参考。')
    const id = table==='battle/battles' && /^battle_\d+$/.test(row.id) ? row.id.replace(/^battle_/,'troop_') : null
    const troop = id && db.find('battle/troops',id)
    if (troop) button(base,'查看同编号敌群 · '+db.name('battle/troops',troop),()=>ui.showMember('battle/troops',troop))
    else if (db.related('battle/troops').length) button(base,'查看敌人与敌群',()=>ui.showMember('battle/troops',db.rows('battle/troops')[0]))
  }
  if (table==='skills/assignments') {
    const actor = db.find(ACTORS,row.actorId)
    if (actor) {
      node(base,'small','db-shared','试玩使用角色记录中的技能列表。可在角色面板导入此处的技能顺序。')
      button(base,'编辑'+(actor.name || actor.id)+'的技能',()=>ui.showMember(ACTORS,actor))
    }
  }
  if (table==='inventory/loot-rules' && row.kind==='boss')
    node(base,'small','db-shared','首领武器由对应战斗的「默认装备」记录决定。已匹配的掉落和武器将同步更新。')
  if (table===ACTORS) {
    const runtime = section(right,'战斗属性')
    let pair
    for (const k of ['hp','sp','hpGrowth','attackGrowth']) {
      take(k)
      if (row[k]==null && row.stats?.[k]!=null) continue
      if (!pair || pair.childElementCount===2) pair=node(runtime,'div','db-pair')
      control(pair,row,k,k,table,caption(k))
    }
    const start = db.related('system/new-game')[0]
    const member = start?.party?.find(m=>m.actorId===row.id)
    if (member) button(runtime,'开局兵力 '+campaign.soldiers(db,start,member)+' · 编辑开局装备',()=>ui.showMember('system/new-game',start))
    node(runtime,'small','db-shared','开局成员优先使用开局兵力。留空时使用角色属性或开局默认值。')
    group(base,row,take('styleName','originalName','classId','chapter','weaponTypeId','terrainAffinity','npcTemplate','legacyId'))
    const picture = section(left,'角色图像')
    group(picture,row,take('visualId'))
    const visual = db.find(VISUALS,row.visualId)
    if (visual) {
      const count = db.rows(ACTORS).filter(a=>a.visualId===visual.id).length
      if (count>1) node(picture,'span','db-shared','修改这组图像会影响共用它的 '+count+' 名角色')
      images(picture,visual)
    }
    const loads = db.related('actors/loadouts').filter(r=>r.actorId===row.id)
    const load = loads.find(r=>r.usage==='enemy')
    if (load) {
      const equip = section(left,'敌方装备')
      group(equip,load,['weaponIndex','defenseIndex'],'actors/loadouts')
      node(equip,'small','db-shared','参考配装。试玩的开局装备在「开局状态」中按成员设置。')
      if (load.slotItems) group(equip,load.slotItems,fields(load.slotItems),'actors/loadouts','slotItems.')
    }
    for (const other of loads) if (other!==load && other.slotItems) {
      const box = section(left,db.name('actors/loadouts',other))
      group(box,other.slotItems,fields(other.slotItems),'actors/loadouts','slotItems.')
      if (other.usage==='jade') node(box,'small','db-shared','触发条件由战斗和守军决定，饰品编号仅供参考。')
    }
    const assignment = character.assignment(db,row)
    for (const k of take('stats','growth','recruit')) {
      const area = section(right,caption(k))
      if (nested(row[k])) group(area,row[k],fields(row[k]),table,k+'.')
      else group(area,row,[k])
      if (k==='growth') {
        if (Array.isArray(row.levelRange) && row.levelRange.length===2) {
          take('levelRange')
          const line = node(area,'div','db-pair')
          control(line,row.levelRange,0,'levelRange.0',table,'最低等级')
          control(line,row.levelRange,1,'levelRange.1',table,'最高等级')
        }
        group(area,row,take('levelRange','allySoldierCode','enemySoldierCode'))
      }
    }
    const skills = section(right,'出战技能')
    const field = row.skillIds!=null || row.skills==null ? 'skillIds' : 'skills'
    take(field)
    if (Array.isArray(row[field])) group(skills,row,[field])
    else button(skills,'设置技能列表',()=>{ row[field]=[]; changed(ACTORS); ui.refresh() })
    if (assignment) {
      node(skills,'small','db-shared','下方参考配置不会自动授予技能。导入时保留已有技能，按顺序追加缺少的技能。')
      button(skills,'从配置追加缺少的技能',()=>{
        const plan = assignment.orderedSkillIds ?? db.find('skills/schools',assignment.schoolId)?.orderedSkillIds
        const missing = [...new Set(plan ?? [])].filter(id=>!row[field]?.includes(id) && db.find('skills/skills',id))
        if (!missing.length) return
        row[field]=[...(row[field] ?? []),...missing]
        changed(ACTORS)
        ui.refresh()
      })
    }
    if (assignment || remaining.has('tacticProfile')) {
      const planBox = section(right,'技能配置参考')
      if (assignment) group(planBox,assignment,['schoolId','enemyProfileId','budget','learnset','orderedSkillIds'],'skills/assignments')
      group(planBox,row,take('tacticProfile'))
    }
    if (remaining.size) group(section(left,'其他属性'),row,remaining)
    return
  }
  if (table===VISUALS) {
    images(base,row)
    take('portraitId','characterId','battlerId')
  }
  if (table==='battle/troops' || table==='inventory/shops') {
    const form = table==='battle/troops' ? require('./split-troops.cjs') : require('./split-shops.cjs')
    form.render(db,row,ui,{base,left,right,section,node,button,changed,take})
    if (remaining.size) group(section(left,'其他属性'),row,remaining)
    return
  }
  if (['battle/battles','battle/rift-troops'].includes(table) && Array.isArray(row.memberSlots ?? row.members)) {
    const box = node(section(left,'敌群成员'),'div','db-troop')
    previewMembers = ()=>require('./split-troops.cjs').preview(box,db,table,row,ui,node)
    previewMembers()
  }
  const item = row.itemId && db.find(ITEMS,row.itemId)
  if (item && db.key(table)==='itemId')
    group(section(right,'关联物品'),item,['name','price','displayPrice','description'],ITEMS)
  if (table===ITEMS) {
    take('sellable')
    control(base,row,'sellable','sellable',table,'允许出售')
    for (const key of ['inventory/weapons','inventory/armors','inventory/accessories']) {
      const equip = db.related(key).find(r=>r.itemId===row.id)
      if (equip) group(section(right,'装备属性'),equip,fields(equip).filter(k=>k!=='itemId'),key)
    }
  }
  const values = take(...[...remaining].filter(k=>!nested(row[k])))
  const first = base.childElementCount===1 ? 8 : 6
  group(base,row,values.slice(0,first))
  if (values.length>first) group(section(right,'其他属性'),row,values.slice(first))
  for (const key of remaining) {
    const obj = row[key], keys = fields(obj)
    const stack = right.childElementCount<=left.childElementCount ? right : left
    if (!Array.isArray(obj) && keys.length>0 && keys.length<=18) {
      group(section(stack,caption(key)),obj,keys,table,key+'.')
    } else {
      const box = base.childElementCount===1 ? base : node(stack,'section','db-section')
      fold(box,key,caption(key),keys.length,body=>collection(body,obj,key,table),keys.length<=8)
    }
  }
  if (base.childElementCount===1) base.remove()
}

module.exports = {render}
