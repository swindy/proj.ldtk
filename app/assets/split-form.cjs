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
  skillId:'skills/skills', skillIds:'skills/skills', orderedSkillIds:'skills/skills',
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
const many = new Set(['skillIds','orderedSkillIds','actorIds','initialFlags','dialogueIds','unequippedInventory','clipIds'])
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
    if (target===ACTORS && source==='system/new-game') rows = db.enemyRows()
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
    if (/\b(slotItems|equipment|guardArmor)\./.test(path) && ['weapon','armor','shield','helmet','accessory'].includes(key)) return ITEMS
    if (key==='slots' && source==='inventory/loot-groups') return ITEMS
    if (key==='continuation' && source==='scenes/opening') return 'text/dialogues'
    if (source==='system/settings' && path.startsWith('pixelFonts.')) return 'resources/fonts'
    return Object.hasOwn(refs,key) ? refs[key] : null
  }

  function control(p,obj,key,path,source,label,field=key) {
    const soldierCount = source==='system/new-game' && field==='soldiers' && path.startsWith('party.')
    const value = soldierCount ? obj.minimumSoldiers ?? row.defaults?.soldiers ?? obj[key] : obj[key]
    const fixed = character.fixed(db,source,path,obj) ||
      (source==='resources/attack-animations' && /^(?:clips|fallbackClips)\.\d+\.id$/.test(path)) ||
      (source==='resources/defeat-poses' && /^profiles\.\d+\.group$/.test(path)) ||
      (path===field && (field===db.key(source) || ['legacyId','sourceSlot'].includes(field) ||
      (ui.view==='defeat-profiles' && field==='group') || (source===VISUALS && field==='characterId')))
    const flagCode = source===ACTORS && path==='recruit.enabled' && (value===0 || value===1)
    const boolean = typeof value==='boolean' || flagCode
    const wrap = node(p,'label',boolean ? 'db-flag' : 'db-field')
    wrap.title = path
    if (!boolean) node(wrap,'span',null,label)
    const update = next=>{
      let redraw = false
      if (soldierCount) {
        obj.minimumSoldiers = next
        if (Object.hasOwn(obj,'soldiers')) obj.soldiers = next
      } else if (source==='system/new-game' && field==='actorId' && path.startsWith('party.') && Array.isArray(row.formation)) {
        campaign.setMember(row,obj,next)
        redraw = true
      } else redraw = character.update(db,source,obj,key,path,next)
      changed(source)
      if (previewMembers && ['actorId','memberSlots','troopCode','chapter'].includes(field)) previewMembers()
      if (redraw) ui.refresh()
    }
    const ref = reference(field,path,source)
    let el
    if (!fixed && db.tables.has(ref) && (typeof value==='string' || value==null || field==='memberSlots')) {
      const optional = value==null || ['classId','weaponTypeId','slots','memberSlots','weapon','armor','helmet','shield','accessory','callbackEventId','veteranShield'].includes(field)
      el = select(wrap,options(ref,field,source),value,optional?'无':null,v=>{
        update(v || (field==='memberSlots' ? 0 : null))
        if (field==='visualId' || (ui.enemy && field==='enemyProfileId')) ui.refresh()
      })
    } else if (boolean) {
      el = node(wrap,'input')
      el.type = 'checkbox'
      el.checked = value
      el.onchange = ()=>update(flagCode ? Number(el.checked) : el.checked)
      node(wrap,'span',null,label)
    } else {
      const numeric = typeof value==='number' || (value==null && field==='terrainAffinity')
      const multi = !numeric && (['description','text','note','value'].includes(field) ||
        (typeof value==='string' && (value.length>80 || value.includes('\n'))))
      el = node(wrap,multi?'textarea':'input')
      if (!multi) el.type = numeric?'number':'text'
      if (numeric) el.step = 'any'
      el.value = value ?? ''
      el.readOnly = fixed
      if (fixed) el.title = '固定编号，用于关联其他数据'
      if (value==null) el.placeholder = '未设置'
      if (!fixed) el.oninput = ()=>update(el.value==='' && (value==null || field==='terrainAffinity') ? null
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
        const choices = options(ref,field,source).filter(r=>!obj.includes(r.id))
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
    if (visual.hasPortrait===false) node(p,'small','db-shared','此角色未启用脸图。')
    if (visual.battlerId!==visual.characterId || visual.portraitId!==visual.characterId)
      node(p,'small','db-shared','默认战斗图和头像按角色编号取图。此处展示的是记录中的图像编号。')
  }

  function soldierSettings(chapters) {
    const table = 'battle/encounters'
    const box = section(right,'普通兵 · 章节属性')
    const picker = node(box,'select')
    picker.name = 'encounterChapter'
    picker.setAttribute('aria-label','选择章节')
    for (const {row} of chapters) {
      const opt = node(picker,'option',null,'第 '+row.chapter+' 章')
      opt.value = row.chapter
      opt.selected = db.enemyChapter===row.chapter
    }
    const body = node(box,'div','db-section-fields')
    const levels = section(right,'等级与兵力 · 本章共用')
    function draw() {
      body.replaceChildren()
      while (levels.childElementCount>1) levels.lastChild.remove()
      const {row,stats,defense} = chapters[picker.selectedIndex]
      const values = row.groups[stats].stats
      if (Array.isArray(values)) {
        const line = node(body,'div','db-combat-stats')
        for (const [i,label] of ['武力','智力','敏捷'].entries())
          if (i<values.length) control(line,values,i,'groups.'+stats+'.stats.'+i,table,label)
      }
      const gear = node(body,'div','db-pair')
      for (const [key,index] of [['weaponIndex',stats],['defenseIndex',defense]]) {
        const source = row.groups[index]
        if (Object.hasOwn(source,key)) control(gear,source,key,'groups.'+index+'.'+key,table,caption(key))
      }
      if (stats===0 && row.groups.length>=3) {
        const names = row.groups.slice(0,3).map(g=>db.memberName(g))
        node(body,'small','db-shared',names.join('、')+'共用能力和武器，'+names.slice(0,2).join('、')+'共用防具。')
      }
      group(levels,row,['startingLevel','veteranOdds'],table)
      const counts = node(levels,'div','db-pair')
      for (const [i] of (row.troopCounts ?? []).entries())
        control(counts,row.troopCounts,i,'troopCounts.'+i,table,'兵力 · 等级 +'+i)
    }
    picker.onchange = ()=>{
      db.enemyChapter = chapters[picker.selectedIndex].row.chapter
      draw()
    }
    draw()
  }

  function enemySettings(assignment) {
    const stats = section(right,'基础能力')
    if (row.stats) group(stats,row.stats,fields(row.stats),ACTORS,'stats.')
    const growth = section(right,'敌方等级与兵力')
    if (row.growth) group(growth,row.growth,['enemyLevel','curveId'],ACTORS,'growth.')
    group(growth,row,['enemySoldierCode','chapter'])
    if (row.recruit) group(growth,row.recruit,['initialEncounter'],ACTORS,'recruit.')
    if (assignment) {
      const skills = section(right,'敌方技能与计策')
      group(skills,assignment,['enemyProfileId','budget'],'skills/assignments')
      group(skills,row,['tacticProfile'])
      const profile = db.find('skills/enemy-profiles',assignment.enemyProfileId)
      const names = profile?.orderedSkillIds?.map(id=>db.find('skills/skills',id)?.name || id)
      if (names?.length) node(skills,'span','db-skill-names',names.join('、'))
    }
    const drops = db.related('inventory/loot-rules').find(r=>r.kind==='officerGroup' && r.actorId===row.id)
    if (drops) {
      const area = section(right,'战斗掉落')
      group(area,drops,['groupId'],'inventory/loot-rules')
      if (drops.chance) group(area,drops.chance,['numerator','denominator'],'inventory/loot-rules','chance.')
    }
  }

  const remaining = new Set(fields(row))
  function take(...keys) { return keys.filter(k=>remaining.delete(k)) }
  const base = section(left,'基本设置')
  group(base,row,take('name',db.key(table),'label','text'))
  if (table==='system/new-game' && Array.isArray(row.party) && Array.isArray(row.formation)) {
    campaign.renderStart(db,row,ui,{left,right,base,node,section,control,fold,group,changed})
    return
  }
  if (table==='events/variables' && row.key==='mapVariants')
    node(base,'small','db-shared','此处为变量定义。试玩按剧情和存档更新地形进度。')
  if (table==='battle/encounters' && row.kind==='chapter')
    node(base,'small','db-shared','这里保留原始分组。要按游戏使用的共享属性调整普通兵，请在「敌人」里选择兵种和章节。')
  if (table==='actors/loadouts' && row.usage==='enemy')
    node(base,'small','db-shared','战役使用武器和防具索引、饰品以及特殊配装。其他装备槽位仅供参考。')
  if (table==='skills/assignments' && Array.isArray(row.orderedSkillIds))
    node(base,'small','db-shared','此角色使用自己的技能顺序，优先于流派配置。')
  if (table==='inventory/loot-rules' && row.kind==='boss')
    node(base,'small','db-shared','首领武器由对应战斗的「默认装备」记录决定。已匹配的掉落和武器将同步更新。')
  if (table===ACTORS) {
    const chapters = ui.enemy ? db.troopChapters(row) : []
    if (ui.enemy) {
      if (!chapters.length) group(base,row,['styleName','weaponTypeId'])
      node(base,'small','db-shared',chapters.length ? '名称和图像与角色共用，战斗能力来自「区域遇敌」。' : '名称、图像和基础能力与「角色与武将」共用。')
    } else group(base,row,take('styleName','originalName','classId','chapter','weaponTypeId','terrainAffinity','npcTemplate','legacyId'))
    const picture = section(left,'角色图像')
    group(picture,row,take('visualId'))
    const visual = db.find(VISUALS,row.visualId)
    if (visual) {
      const count = db.rows(ACTORS).filter(a=>a.visualId===visual.id).length
      if (count>1) node(picture,'span','db-shared','修改这组图像会影响共用它的 '+count+' 名角色')
      images(picture,visual)
    }
    if (chapters.length) {
      soldierSettings(chapters)
      return
    }
    const loads = db.related('actors/loadouts').filter(r=>r.actorId===row.id)
    const load = loads.find(r=>r.usage==='enemy')
    if (load) {
      const equip = section(left,'敌方装备')
      group(equip,load,['weaponIndex','defenseIndex'],'actors/loadouts')
      node(equip,'small','db-shared','战役使用上方索引和饰品。武器与防具槽位仅供参考，特殊配装和战斗补给可覆盖索引。')
      if (load.slotItems) group(equip,load.slotItems,fields(load.slotItems),'actors/loadouts','slotItems.')
    }
    for (const other of loads) if (other!==load && other.slotItems && (other.usage!=='recruit' || !ui.enemy)) {
      const box = section(left,db.name('actors/loadouts',other))
      group(box,other.slotItems,fields(other.slotItems),'actors/loadouts','slotItems.')
      if (other.usage==='jade') node(box,'small','db-shared','触发条件由战斗和守军决定，饰品编号仅供参考。')
    }
    const assignment = character.assignment(db,row)
    if (ui.enemy) {
      enemySettings(assignment)
      return
    }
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
    if (assignment || remaining.has('tacticProfile') || remaining.has('skillIds')) {
      const skills = section(right,'技能与计策')
      if (assignment) node(skills,'small','db-shared',Array.isArray(assignment.orderedSkillIds)
        ? '战役按角色技能配置中的技能顺序读取。下方技能列表是角色记录的附加字段。'
        : '战役按角色的习得流派读取技能。')
      if (assignment) group(skills,assignment,['schoolId','enemyProfileId','budget','learnset','orderedSkillIds'],'skills/assignments')
      group(skills,row,take('tacticProfile','skillIds'))
    }
    if (remaining.size) group(section(left,'其他属性'),row,remaining)
    return
  }
  if (table===VISUALS) {
    images(base,row)
    take('portraitId','characterId','battlerId')
  }
  if (['battle/battles','battle/rift-troops','battle/troops'].includes(table) && Array.isArray(row.memberSlots ?? row.members)) {
    const box = node(section(left,'敌群成员'),'div','db-troop')
    const enemies = new Set(db.enemyRows())
    previewMembers = ()=>{
      box.replaceChildren()
      for (const [index,member] of (row.memberSlots ?? row.members).entries()) {
        const actor = db.memberActor(member)
        const name = db.memberName(member) || '空位'
        const cell = node(box,'button','db-member')
        cell.type = 'button'
        cell.title = (index+1)+' · '+name+(actor ? ' · '+actor.id : '')
        if (enemies.has(actor)) {
          cell.dataset.enemyId = actor.id
          cell.onclick = ()=>{
            if (member.mode==='createTroop') db.enemyChapter = member.chapter
            ui.showEnemy(actor)
          }
        } else cell.disabled = true
        const sprite = node(cell,'span','db-member-sprite')
        if (actor) ui.battler(sprite,actor.legacyId ?? db.find(VISUALS,actor.visualId)?.battlerId)
        if (!sprite.childElementCount) sprite.textContent = index+1
        node(cell,'span',null,name)
      }
    }
    previewMembers()
  }
  const item = row.itemId && db.find(ITEMS,row.itemId)
  if (item && db.key(table)==='itemId')
    group(section(right,'关联物品'),item,['name','price','displayPrice','description'],ITEMS)
  if (table===ITEMS) {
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
