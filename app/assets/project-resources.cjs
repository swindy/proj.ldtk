// The ZIP root is also the LDtk project directory. All paths in levels are
// relative to it, even when the level itself lives in a subdirectory.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')

function json(bytes, name) {
  try {
    return JSON.parse(bytes.toString().replace(/^\uFEFF/, ''))
  } catch (error) {
    throw Error('无法读取 JSON ' + name + ' · ' + error.message)
  }
}

function levels(project) {
  return [...(project.levels || []), ...(project.worlds || []).flatMap(w => w.levels || [])]
}

function checkLevel(header, level) {
  const keys = ['iid', 'identifier', 'worldX', 'worldY', 'pxWid', 'pxHei']
  if (!Array.isArray(level?.layerInstances) ||
      keys.some(k => header[k] != null && header[k] !== level[k]))
    throw Error('关卡数据与主工程不匹配 · ' + (header.externalRelPath || header.identifier))
}

// Use the same traversal on import and on open. The editor reads internal
// ValueWrappers, while the game reads __value and the exported table of contents.
function projectPaths(project, resource) {
  const defs = project.defs || {}
  const fileIds = new Set()
  const isFile = f => ['FilePath', 'Array<FilePath>'].includes(f.__type) ||
    ['F_Path', 'F_File'].includes(f.type) || fileIds.has(f.defUid ?? f.defId)
  const map = value => Array.isArray(value) ? value.map(map) : value ? resource(value) : value
  function wrapper(value) {
    if (typeof value === 'string' && /^V_String\(.*\)$/.test(value))
      return 'V_String(' + map(value.slice(9, -1)) + ')'
    const params = value?.params ?? value?.p
    if (params?.length) params[0] = map(params[0])
    return value
  }
  function fields(list) {
    for (const field of list || []) if (isFile(field)) {
      field.__value = map(field.__value)
      if (field.realEditorValues) field.realEditorValues = field.realEditorValues.map(wrapper)
      if (field.realEditorValue) field.realEditorValue = wrapper(field.realEditorValue)
    }
  }

  for (const ts of defs.tilesets || []) {
    if (ts.relPath) ts.relPath = resource(ts.relPath)
    if (ts.path) ts.path = resource(ts.path) // legacy equivalent
  }
  for (const def of [...(defs.externalEnums || []), ...(defs.enums || [])])
    if (def.externalRelPath) def.externalRelPath = resource(def.externalRelPath)
  for (const def of [...(defs.levelFields || []), ...(defs.entities || []).flatMap(e => e.fieldDefs || [])]) {
    if (!isFile(def)) continue
    if (def.uid != null) fileIds.add(def.uid)
    if (def.defaultOverride) def.defaultOverride = wrapper(def.defaultOverride)
  }
  for (const table of project.toc || []) {
    const entity = defs.entities?.find(e => e.identifier === table.identifier)
    const names = (entity?.fieldDefs || []).filter(isFile).map(f => f.identifier)
    for (const row of table.instancesData || [])
      for (const key of names) if (row.fields && Object.hasOwn(row.fields, key))
        row.fields[key] = map(row.fields[key])
  }
  return level => {
    if (level.bgRelPath) level.bgRelPath = resource(level.bgRelPath)
    fields(level.fieldInstances)
    for (const layer of level.layerInstances || []) {
      if (layer.__tilesetRelPath) layer.__tilesetRelPath = resource(layer.__tilesetRelPath)
      for (const entity of layer.entityInstances || []) fields(entity.fieldInstances)
    }
  }
}

function animations(data, map) {
  const database = json(data, 'game/database.json')
  let changed = false
  for (const row of database.animations || []) if (row.asset) {
    const file = map(row.asset)
    if (file !== row.asset) {
      row.asset = file
      changed = true
    }
  }
  return changed ? JSON.stringify(database, null, 2) + '\n' : data
}

// A plain user project may refer to ../shared/foo.png. A ZIP must never use a
// path from its JSON to read a file outside the extracted project.
function validateArchive(zip) {
  const names = new Set(zip.names())
  function requireEntry(name) {
    if (typeof name !== 'string' || /[\\:\0]/.test(name) ||
        name.split('/').some(part => !part || part === '..' || part === '.') || !names.has(name))
      throw Error('工程包中的资源路径无效或文件缺失 · ' + name)
    return name
  }
  const project = json(zip.read(requireEntry(zip.project)), zip.project)
  const visit = projectPaths(project, requireEntry)
  const seen = new Set()
  for (const header of levels(project)) {
    visit(header)
    if (header.externalRelPath) {
      if (!project.externalLevels) throw Error('关卡存储模式不一致 · ' + header.identifier)
      const name = requireEntry(header.externalRelPath)
      if (seen.has(name)) throw Error('关卡文件被多次引用 · ' + name)
      seen.add(name)
      const level = json(zip.read(name), name)
      checkLevel(header, level)
      if (level.externalRelPath) requireEntry(level.externalRelPath)
      visit(level)
    } else {
      if (project.externalLevels) throw Error('关卡缺少独立文件 · ' + header.identifier)
      checkLevel(header, header)
    }
  }
  if (names.has('game/database.json')) animations(zip.read('game/database.json'), requireEntry)
  for (const key of ['hd2d', 'tilemap'])
    if (zip.manifest?.[key]) requireEntry(zip.manifest[key])
}

function collect(projectPath, options = {}) {
  const stage = path.dirname(path.resolve(projectPath))
  const source = path.resolve(options.sourceDir || stage)
  const project = json(options.projectJson ?? fs.readFileSync(projectPath), projectPath)
  const manifest = {format:'ldtk-zip', version:1, project:'project.ldtk'}
  const entries = new Map()
  const imported = new Map()
  const reserved = new Set(['manifest.json', manifest.project])

  function add(name, data) {
    if (entries.has(name)) throw Error('工程包中存在重名文件 · ' + name)
    entries.set(name, data)
  }

  function locate(name, first = source, second = stage) {
    if (typeof name !== 'string' || !name || /^[\\/]{2}/.test(name))
      throw Error('资源路径无效 · ' + name)
    const rel = name.replaceAll('\\', '/')
    for (const dir of new Set([first, second])) {
      const file = path.resolve(dir, rel)
      if (fs.statSync(file, {throwIfNoEntry:false})?.isFile()) return {file, dir}
    }
    return null
  }

  function resource(name, match = locate(name)) {
    if (!match) throw Error('缺少工程资源 · ' + name)
    const {file, dir} = match
    const key = process.platform === 'win32' ? file.toLowerCase() : file
    if (imported.has(key)) return imported.get(key)
    const bytes = fs.readFileSync(file)
    let rel = path.relative(dir, file).split(path.sep).join('/')
    if (rel.startsWith('../') || path.isAbsolute(rel) || reserved.has(rel.toLowerCase())) {
      const id = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
      rel = 'resources/' + id + '/' + path.basename(file)
    }
    const previous = entries.get(rel)
    if (!Buffer.isBuffer(previous) || !bytes.equals(previous)) add(rel, bytes)
    imported.set(key, rel)
    return rel
  }

  const visit = projectPaths(project, resource)
  for (const header of levels(project)) {
    let level = header
    const rel = header.externalRelPath?.replaceAll('\\', '/')
    if (!Array.isArray(header.layerInstances) && rel) {
      const match = locate(rel, stage, source)
      if (!match) throw Error('缺少外部关卡 · ' + rel)
      level = json(fs.readFileSync(match.file), rel)
      visit(header)
    }
    checkLevel(header, level)
    visit(level)
    const id = header.iid || header.identifier || header.uid
    const keep = rel && /^[^:]+\.ldtkl$/i.test(rel) &&
      !rel.split('/').some(part => !part || part === '..' || part === '.')
    if (!keep && (id == null || !/^[\w-]+$/.test(id))) throw Error('无效关卡标识 · ' + id)
    const name = keep ? rel : 'levels/' + id + '.ldtkl'
    level.externalRelPath = null
    add(name, JSON.stringify(level))
    header.externalRelPath = name
    header.layerInstances = null
  }
  project.externalLevels = true
  add(manifest.project, JSON.stringify(project))

  // Sidecars owned by the RPG editor. Do not archive the whole parent directory
  // (it can contain unrelated projects, machine settings and LDtk backups).
  for (const name of ['game/events.json', 'game/database.json', 'atlas/actors.png', 'atlas/portraits.png']) {
    const match = locate(name)
    if (match) resource(name, match)
  }
  const db = 'game/database.json'
  if (entries.has(db))
    entries.set(db, animations(entries.get(db), name =>
      resource(name, locate(name) || locate('game/' + name))))

  function baked(dir) {
    const abs = path.join(source, dir)
    if (!fs.lstatSync(abs, {throwIfNoEntry:false})?.isDirectory()) return
    for (const entry of fs.readdirSync(abs, {withFileTypes:true})) {
      if (/^\.|^(backups?|tools|node_modules)$/i.test(entry.name)) continue
      const name = dir + '/' + entry.name
      if (entry.isDirectory()) baked(name)
      else if (entry.isFile() && /\.(json|ldtk|ldtkl|png|jpg|jpeg|webp|bin)$/i.test(name)) resource(name)
    }
  }
  baked('baked')
  if (entries.has('baked/ldtk/ldtk-bundle.json')) manifest.hd2d = 'baked/ldtk/ldtk-bundle.json'
  if (entries.has('baked/place_127/manifest.json')) manifest.tilemap = 'baked/place_127/manifest.json'
  return {entries, manifest}
}

module.exports = {collect, validateArchive}
