'use strict'
// The mounted archive owns the files. Read a single table on demand, edit one
// row at a time and publish through the same session that saves the levels.
const fs = require('node:fs')
const path = require('node:path')
const storage = require('./project-storage.cjs')
const MAP = 'events/map-events'
const groups = {
  system:'系统与开局', actors:'角色与成长', inventory:'物品与装备', skills:'技能与状态',
  battle:'战斗与敌军', events:'事件与进度', scenes:'演出与流程', text:'用语与排版',
  resources:'资源', compat:'旧存档兼容'
}
const labels = {
  settings:'系统设置', 'new-game':'开局状态', input:'按键', types:'类型字典',
  actors:'角色与武将', classes:'职业与兵种', loadouts:'默认装备', 'roster-rules':'招募与队伍限制',
  'soldier-curves':'兵力表', progression:'升级与奖励',
  items:'物品', weapons:'武器', armors:'防具', accessories:'饰品', 'loot-groups':'掉落组', 'loot-rules':'掉落分配',
  skills:'技能与计策', schools:'习得流派', 'enemy-profiles':'敌方技能组合', assignments:'角色技能配置', states:'状态',
  troops:'普通敌人与敌群', battles:'固定战斗', formations:'阵型', encounters:'区域遇敌', 'rift-troops':'特殊区域敌军', rules:'战斗参数',
  'map-events':'地图事件', 'common-events':'公共事件', flags:'开关与标志', variables:'变量',
  stages:'演出参数', cues:'演出片段', director:'演出调度', title:'标题画面', opening:'开场流程', ending:'结局流程',
  dialogues:'对白', terms:'用语', 'ui-strings':'界面文本', menus:'菜单文本与布局', layout:'文字布局',
  images:'图像', 'actor-visuals':'角色图像', animations:'通用动画', 'attack-animations':'攻击动画',
  'defeat-poses':'战败姿势', 'battle-graphics':'战斗图形', palettes:'调色板', 'indexed-textures':'索引纹理',
  'audio-clips':'音频文件', 'audio-tracks':'播放曲目', fonts:'字体', glyphs:'字形映射', files:'其他资源',
  'save-layout':'旧存档布局', 'map-origins':'原始位置记录', 'source-tables':'原始编号与参考表'
}
const keyFields = {
  [MAP]:'entityIid', 'system/input':'action', 'actors/progression':'level', 'skills/assignments':'actorCode',
  'inventory/weapons':'itemId', 'inventory/armors':'itemId', 'inventory/accessories':'itemId',
  'scenes/cues':'key', 'scenes/stages':'key'
}
const read = file => fs.readFileSync(file,'utf8')
const parse = text => JSON.parse(text.replace(/^\uFEFF/,''))
const pretty = value => JSON.stringify(value,null,2)

function open(doc, workPath, options = {}) {
  const root = path.join(path.dirname(workPath),'game')
  const {tables} = parse(read(path.join(root,'runtime.json')))
  if (!Array.isArray(tables) || !tables.length ||
      !tables.every(t => typeof t === 'string' && /^[\w-]+\/[\w-]+$/.test(t)))
    throw Error('game/runtime.json 中的表名无效')
  const scope = Array.isArray(options.entityIids)
    ? [...new Set(options.entityIids.filter(id => typeof id === 'string' && id))] : null
  const title = name => {
    const short = name.split('/')[1]
    return Object.hasOwn(labels,short) ? labels[short] : short
  }
  function node(parent,tag,text) {
    const el = doc.createElement(tag)
    if (text != null) el.textContent = text
    if (parent) parent.appendChild(el)
    return el
  }
  function btn(parent,label,run,cls='gray') {
    const b = node(parent,'button',label)
    b.type = 'button'
    b.className = cls
    b.onclick = run
    return b
  }
  for (const name of ['map-event-dialog','split-tables']) {
    const id = 'ldtk-'+name
    if (!doc.getElementById(id)) node(doc.head,'style',read(path.join(__dirname,name+'.css'))).id = id
  }
  const dialog = node(null,'dialog')
  dialog.className = 'event-window split-tables'
  dialog.setAttribute('aria-label','分类数据库')
  const bar = node(dialog,'div')
  bar.className = 'me-bar'
  node(bar,'strong','分类数据库')
  const location = node(bar,'span')
  location.className = 'me-location'
  const close = btn(bar,'×',dismiss)
  close.setAttribute('aria-label','关闭')
  close.dataset.action = 'close'

  const side = node(dialog,'div')
  side.className = 'split-side'
  const picker = node(side,'select')
  picker.setAttribute('aria-label','选择数据表')
  const sections = new Map()
  for (const name of tables) {
    const [group] = name.split('/')
    if (!sections.has(group)) {
      const section = node(picker,'optgroup')
      section.label = Object.hasOwn(groups,group) ? groups[group] : group
      sections.set(group,section)
    }
    node(sections.get(group),'option',title(name)).value = name
  }
  const search = node(side,'input')
  search.type = 'search'
  search.placeholder = '搜索名称、编号或内容'
  search.setAttribute('aria-label','搜索当前表')
  const meta = node(side,'div')
  const count = node(meta,'span')
  const toggle = btn(meta,'查看全部',() => {
    if (!canLeave()) return
    scoped = !scoped
    search.value = ''
    resetList()
  })
  const list = node(side,'select')
  list.size = 12
  list.setAttribute('aria-label','记录列表')

  const main = node(dialog,'div')
  main.className = 'split-main'
  const name = node(main,'div')
  const editor = node(main,'textarea')
  editor.setAttribute('aria-label','记录 JSON')
  editor.spellcheck = false
  editor.wrap = 'off'
  const footer = node(dialog,'div')
  footer.className = 'split-footer'
  const status = node(footer,'span')
  status.setAttribute('role','status')
  const revert = btn(footer,'还原',() => show(selected))
  const save = btn(footer,'保存记录',commit,'blue')

  let table, original, data, entries, selected, baseline
  let scoped = !!scope
  const dirty = () => editor.value !== baseline
  const canLeave = () => !dirty() || doc.defaultView.confirm('当前记录尚未保存，放弃修改吗？')
  function message(text,error=false) {
    status.textContent = status.title = text
    status.classList.toggle('is-error',error)
  }
  function update() {
    save.disabled = !selected || (!dirty() && !selected.fresh)
    save.textContent = selected?.fresh ? '创建地图事件' : '保存记录'
    revert.disabled = !dirty()
    if (dirty()) message('有未保存的修改，按 Ctrl+S 保存')
    else if (selected?.fresh) message('此实例尚未配置事件。保存后创建记录，默认停用。')
    else if (selected) message('修改当前记录后，按 Ctrl+S 保存到工程')
    else message(scoped && table === MAP ? '当前格没有 MapEvent 实例' : '当前表暂无记录')
  }
  function show(entry) {
    selected = entry
    list.value = entry ? String(entry.index) : ''
    name.textContent = entry ? entry.label : title(table)
    name.title = name.textContent
    editor.disabled = !entry
    editor.value = baseline = entry ? pretty(entry.row) : ''
    editor.scrollTop = editor.scrollLeft = 0
    update()
  }
  function filter() {
    const query = search.value.trim().toLowerCase()
    const fragment = doc.createDocumentFragment()
    let found = 0
    for (const item of entries) {
      if (query && !item.label.toLowerCase().includes(query) &&
          !JSON.stringify(item.row).toLowerCase().includes(query)) continue
      const option = node(fragment,'option',item.label.slice(0,150))
      option.value = String(item.index)
      option.title = item.label
      found++
    }
    list.replaceChildren(fragment)
    list.value = selected ? String(selected.index) : ''
    count.textContent = (scope && scoped && table===MAP ? '当前格 ' : '') + found+' / '+entries.length+' 条'
  }
  function resetList(key) {
    const restricted = table===MAP && scope && scoped
    toggle.hidden = !(table===MAP && scope)
    toggle.textContent = scoped ? '查看全部' : '仅当前格'
    let rows = data.rows ?? [data.data]
    const known = new Set()
    if (restricted) {
      const lookup = new Map(rows.map(row=>[row.entityIid,row]))
      rows = scope.map(entityIid => {
        if (!lookup.has(entityIid)) return {entityIid,name:'新地图事件',enabled:false,order:0,anchors:[],pages:[]}
        known.add(entityIid)
        return lookup.get(entityIid)
      })
    }
    const keyField = keyFields[table] ?? 'id'
    entries = rows.map((row,index) => {
      const id = data.rows ? row[keyField] : null
      const text = row.name || row.text || row.label || row.originalName || row.path || row.key
      const label = data.rows ? [text,id].filter(s=>s!=null && s!=='').join('  ·  ') || '记录 '+(index+1) : title(table)
      return {row,index,id,label,fresh:restricted && !known.has(id)}
    })
    filter()
    show(entries.find(item=>item.id===key) ?? entries[0])
  }
  function load(next) {
    const source = read(path.join(root,next+'.json'))
    const tableData = parse(source)
    if (tableData?.version!==1 || !(Array.isArray(tableData.rows) || tableData.data != null))
      throw Error('表结构无效 · '+next)
    original = source
    data = tableData
    table = picker.value = next
    location.textContent = 'game/'+table+'.json'
    search.value = ''
    resetList()
  }
  function commit() {
    if (save.disabled) return
    try {
      const row = JSON.parse(editor.value)
      if (!row || typeof row!=='object' || Array.isArray(row)) throw Error('记录必须是 JSON 对象')
      const next = {...data}
      if (data.rows) {
        const key = keyFields[table] ?? 'id'
        if (row[key]!==selected.id) throw Error('保留原始 '+key+'，以免引用失效')
        if (table===MAP && (!Array.isArray(row.pages) || !Array.isArray(row.anchors)))
          throw Error('地图事件需要 pages 和 anchors 数组')
        next.rows = data.rows.slice()
        if (selected.fresh) next.rows.push(row)
        else next.rows[data.rows.indexOf(selected.row)] = row
      } else next.data = row
      const text = pretty(next)+'\n'
      storage.saveTable(workPath,table,original,text)
      original = text
      data = next
      resetList(selected.id)
      message('已保存到工程 · '+title(table))
    } catch (err) {
      message('未保存 · '+(err.message ?? err),true)
    }
  }
  function dismiss() {
    if (canLeave()) dialog.close()
  }
  picker.onchange = () => {
    if (!canLeave()) { picker.value = table; return }
    try { load(picker.value) }
    catch (err) { picker.value = table; message(String(err),true) }
  }
  search.oninput = filter
  list.onchange = () => {
    if (!list.value) return
    if (!canLeave()) { list.value = String(selected.index); return }
    show(entries[Number(list.value)])
  }
  editor.oninput = update
  dialog.oncancel = e => { e.preventDefault(); dismiss() }
  dialog.onclose = () => { dialog.remove(); options.onClose?.() }
  for (const type of ['keyup','keypress','mousedown','mouseup','wheel','pointerdown','pointerup','contextmenu'])
    dialog.addEventListener(type,e=>e.stopPropagation())
  dialog.onkeydown = e => {
    e.stopPropagation()
    if (e.isComposing) return
    if (e.key==='Escape') { e.preventDefault(); dismiss() }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='s') { e.preventDefault(); commit() }
  }
  const initial = options.table ?? (scope ? MAP : 'actors/actors')
  load(tables.includes(initial) ? initial : tables[0])
  doc.body.appendChild(dialog)
  dialog.showModal()
  search.focus()
  return dialog
}

module.exports = {open}
