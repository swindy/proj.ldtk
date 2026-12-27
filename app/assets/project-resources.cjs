// The ZIP root is also the LDtk project directory. All paths in levels are
// relative to it, even when the level itself lives in a subdirectory.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const entities = require('./project-entities.cjs')
const atlases = require('./project-atlases.cjs')

// events-v1.json describes the command protocol. A new project needs an
// empty event library, not the protocol or another project's sample events.
const gameFiles = new Map([
  ['game/events.json', () => Buffer.from(JSON.stringify({version:1,events:[],bindings:{}},null,2) + '\n')],
  ['game/database.json', () => fs.readFileSync(path.join(__dirname,'database-v1.json'))]
])

function* missingGameData(existing) {
  for (const [name,create] of gameFiles)
    if (!existing?.has(name)) yield [name,create()]
}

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

// The split database lists table IDs, not filesystem paths. Apply the same
// checks to a mounted ZIP and to a possibly edited working copy before save.
function splitTables(manifest, levels, read) {
  const runtime = json(read(manifest.game), manifest.game)
  if (runtime?.version !== 1 || !Array.isArray(runtime.modules) ||
      !runtime.modules.every(m => typeof m === 'string' && m) || !Array.isArray(runtime.tables))
    throw Error('游戏入口格式错误 · ' + manifest.game)
  if (runtime.startLevelIid != null && !levels.has(runtime.startLevelIid))
    throw Error('游戏起始关卡不存在 · ' + runtime.startLevelIid)
  const seen = new Set()
  for (const id of runtime.tables) {
    if (typeof id !== 'string' || !/^[a-z0-9_-]+\/[a-z0-9_-]+$/i.test(id) || seen.has(id.toLowerCase()))
      throw Error('游戏数据表标识无效或重复 · ' + id)
    seen.add(id.toLowerCase())
    const name = 'game/' + id + '.json'
    const table = json(read(name), name)
    if (table?.version !== 1 || !(Array.isArray(table.rows) ||
        (table.data != null && typeof table.data === 'object')))
      throw Error('游戏数据表格式错误 · ' + name)
  }
}

function checkLevel(header, level) {
  const keys = ['iid', 'identifier', 'worldX', 'worldY', 'pxWid', 'pxHei']
  if (!Array.isArray(level?.layerInstances) ||
      keys.some(k => header[k] != null && header[k] !== level[k]))
    throw Error('关卡数据与主工程不匹配 · ' + (header.externalRelPath || header.identifier))
}

// Use the same traversal on import and on open. The editor reads internal
// ValueWrappers, while the game reads __value and the exported table of contents.
function projectPaths(project, resource, atlas = resource) {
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
    if (ts.relPath) ts.relPath = atlas(ts.relPath)
    else if (ts.path) throw Error('旧版图集路径，请先运行 tools/upgrade-ldtk.cjs')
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
      if (layer.__tilesetRelPath) layer.__tilesetRelPath = atlas(layer.__tilesetRelPath)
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
function openArchive(zip, materialize = () => {}) {
  const names = new Set(zip.names())
  const headers = new Map(), levelNames = new Set(), atlasNames = new Set()
  function requireEntry(name) {
    if (typeof name !== 'string' || /[\\:\0]/.test(name) ||
        name.split('/').some(part => !part || part === '..' || part === '.') || !names.has(name))
      throw Error('工程包中的资源路径无效或文件缺失 · ' + name)
    return name
  }
  function checkResource(name) {
    requireEntry(name)
    if (/\.ldtkl$/i.test(name) || name === entities.ENTRY || name === 'manifest.json' || name === zip.project)
      throw Error('工程包中的资源路径无效 · ' + name)
  }
  function resource(name) {
    checkResource(name)
    materialize(name)
    return name
  }
  function atlas(name) {
    checkResource(name)
    atlasNames.add(name)
    return name
  }
  const main = zip.read(requireEntry(zip.project))
  const project = json(main, zip.project)
  // Atlas paths are validated now, but a layer referencing a tileset doesn't
  // require image pixels until the renderer or another consumer asks for them.
  const visit = projectPaths(project, resource, atlas)
  for (const header of levels(project)) {
    const id = header.iid ?? header.identifier
    if (!id || headers.has(id)) throw Error('工程包中关卡标识重复或无效 · ' + id)
    headers.set(id,header)
    visit(header)
    if (header.externalRelPath) {
      if (!project.externalLevels) throw Error('关卡存储模式不一致 · ' + header.identifier)
      const name = requireEntry(header.externalRelPath)
      if (!/\.ldtkl$/i.test(name)) throw Error('关卡路径无效 · ' + name)
      if (levelNames.has(name)) throw Error('关卡文件被多次引用 · ' + name)
      levelNames.add(name)
    } else {
      if (project.externalLevels) throw Error('关卡缺少独立文件 · ' + header.identifier)
      checkLevel(header, header)
    }
  }
  if (zip.manifest?.version === 2) {
    splitTables(zip.manifest, headers, name => zip.read(resource(name)))
  } else {
    for (const name of gameFiles.keys()) resource(name)
    animations(zip.read('game/database.json'), resource)
  }
  for (const key of ['hd2d', 'tilemap'])
    if (zip.manifest?.[key]) requireEntry(zip.manifest[key])
  const index = entities.open(zip)
  function readLevel(iid) {
    const header = headers.get(iid)
    if (!header) throw Error('工程包中不存在关卡 · ' + iid)
    const name = header.externalRelPath
    const level = name ? json(zip.read(name), name) : JSON.parse(JSON.stringify(header))
    checkLevel(header, level)
    if (level.externalRelPath) requireEntry(level.externalRelPath)
    visit(level)
    index.set(iid,entities.summarize(level))
    return level
  }
  return {zip,main,headers,levelNames,atlasNames,index,readLevel}
}

// Standard export remains a full validation pass. Mounting the same project
// in the editor never requests a level payload until readLevel(iid).
function validateArchive(zip) {
  const archive = openArchive(zip)
  for (const iid of archive.headers.keys()) archive.readLevel(iid)
  return archive
}

function collect(projectPath, options = {}) {
  const stage = path.dirname(path.resolve(projectPath))
  const source = path.resolve(options.sourceDir || stage)
  const project = json(options.projectJson ?? fs.readFileSync(projectPath), projectPath)
  const previous = options.previous
  const index = previous ? previous.index.fork() : entities.open(null)
  const live = new Set()
  let copied = 0, written = 0
  const manifest = previous?.zip.manifest?.version === 2
    ? {...previous.zip.manifest}
    : {format:'ldtk-zip', version:1, project:'project.ldtk'}
  const entries = new Map()
  const imported = new Map()
  const reserved = new Set(['manifest.json', manifest.project, entities.ENTRY])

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
    // A cold or evicted atlas has no working file. Never inflate it to save it.
    if (!match && previous?.atlasNames.has(name)) {
      if (!entries.has(name)) add(name,previous.zip.raw(name))
      return name
    }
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
    const existing = entries.get(rel)
    if (!Buffer.isBuffer(existing) || !bytes.equals(existing)) add(rel, bytes)
    imported.set(key, rel)
    return rel
  }

  const visit = projectPaths(project, resource)
  for (const header of levels(project)) {
    const iid = header.iid ?? header.identifier
    if (iid && live.has(iid)) throw Error('工程包中关卡标识重复 · ' + iid)
    if (iid) live.add(iid)
    const old = previous?.headers.get(iid)
    if (previous && !Array.isArray(header.layerInstances)) {
      if (!old?.externalRelPath) throw Error('关卡缺少数据 · ' + iid)
      // Placeholders can contain just the IID. Always take the full header
      // and backing name from the last successful save, not the caller.
      for (const key of Object.keys(header)) delete header[key]
      Object.assign(header,old)
      add(old.externalRelPath,previous.zip.raw(old.externalRelPath))
      copied++
      continue
    }
    let level = header
    // A duplicate of an existing level may still carry its source path.
    // In an active session only the matching IID owns the backing name.
    const rel = previous ? old?.externalRelPath : header.externalRelPath?.replaceAll('\\', '/')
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
    if (iid) index.set(iid,entities.summarize(level))
    const body = JSON.stringify(level)
    const value = previous ? previous.zip.reuse(name,body) : body
    if (value === body) written++
    else copied++
    add(name, value)
    header.externalRelPath = name
    header.layerInstances = null
  }
  project.externalLevels = true
  const main = JSON.stringify(project)
  add(manifest.project, main)
  add(entities.ENTRY, index.serialize(live))

  // Sidecars owned by the RPG editor. Do not archive the whole parent directory
  // (it can contain unrelated projects, machine settings and LDtk backups).
  if (manifest.version === 2) {
    splitTables(manifest, live, name => entries.get(resource(name)))
  } else if (options.newProject) {
    for (const [name,data] of missingGameData(entries)) add(name,data)
  } else {
    for (const name of gameFiles.keys()) {
      const match = locate(name)
      if (match) resource(name, match)
      else if (!options.upgrade) throw Error('工程缺少 ' + name + '，请重新打开工程或运行 tools/upgrade-ldtk.cjs')
    }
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
  if (previous) {
    // Unopened levels can reference assets the working directory has never
    // seen. Preserve those byte-for-byte, excluding deleted level entries.
    for (const name of previous.zip.names()) {
      if (name === 'manifest.json' || name === previous.zip.project || previous.levelNames.has(name) || entries.has(name))
        continue
      const asset = path.join(stage,name)
      if (fs.existsSync(asset)) add(name,fs.readFileSync(asset))
      else add(name,previous.zip.raw(name))
    }
    // A level or atlas may be an opaque reference to the previous ZIP. Read
    // its contents only when rebuilding an existing v2 render index.
    const renderIndex = 'baked/render-index.json'
    if (manifest.version === 2 && entries.has(renderIndex)) {
      const snapshot = {
        names: () => Array.from(entries.keys()),
        read(name) {
          const value = entries.get(name)
          if (typeof value === 'string') return Buffer.from(value)
          return Buffer.isBuffer(value) ? value : previous.zip.read(name)
        }
      }
      const baked = require('./project-bake.cjs').generate(snapshot,project,
        header => json(snapshot.read(header.externalRelPath), header.externalRelPath))
      entries.set(renderIndex,JSON.stringify(baked))
    }
    // Level bodies already went through reuse() for the per-save counters.
    for (const [name,value] of entries)
      if (Buffer.isBuffer(value) || (typeof value === 'string' && !previous.levelNames.has(name)))
        entries.set(name,previous.zip.reuse(name,value))
  }
  if (entries.has('baked/ldtk/ldtk-bundle.json')) manifest.hd2d = 'baked/ldtk/ldtk-bundle.json'
  if (entries.has('baked/place_127/manifest.json')) manifest.tilemap = 'baked/place_127/manifest.json'
  if (atlases.roles.some(role=>entries.has(role.relPath))) manifest.rpgTilesets = true
  return {entries, manifest, main, copied, written}
}

module.exports = {collect, openArchive, validateArchive, missingGameData}
