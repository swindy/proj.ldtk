// The editor's image loaders, watchers and RPG tools require real paths.
// Atlas files get real paths on demand. Level bodies always stay in the ZIP.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {randomUUID} = require('node:crypto')
const zip = require('./project-zip.cjs')
const resources = require('./project-resources.cjs')
const entities = require('./project-entities.cjs')

const sessions = new Map()
if (typeof window !== 'undefined') {
  window.addEventListener('unload', () => {
    for (const session of sessions.values()) session.close()
  })
}

function readMain(file) {
  const reader = zip.open(file)
  try { return reader.read(reader.project).toString('utf8') }
  finally { reader.close() }
}

function extract(reader, root) {
  const archive = resources.validateArchive(reader)
  const paths = new Map()
  // Standalone LDtk expects the level directory to match the main file stem.
  const project = JSON.parse(archive.main)
  const levels = [...(project.levels || []), ...(project.worlds || []).flatMap(w => w.levels || [])]
  for (const [index,level] of levels.entries()) if (level.externalRelPath) {
    const dest = path.parse(reader.project).name + '/level-' + index + '.ldtkl'
    paths.set(level.externalRelPath,dest)
    level.externalRelPath = dest
  }
  fs.writeFileSync(path.join(root,reader.project), JSON.stringify(project,null,2), {flag:'wx'})
  // The standard export changes level paths, which are also part of the index.
  const index = 'baked/render-index.json'
  const rebake = reader.manifest.version === 2 && reader.names().includes(index)
    ? require('./project-bake.cjs').generate(reader, project, header => archive.readLevel(header.iid))
    : null
  for (const name of reader.names()) {
    if (name === 'manifest.json' || name === reader.project || name === entities.ENTRY) continue
    const target = path.join(root, paths.get(name) || name)
    fs.mkdirSync(path.dirname(target), {recursive:true})
    fs.writeFileSync(target, rebake && name === index ? JSON.stringify(rebake) : reader.read(name), {flag:'wx'})
  }
}

// Only operate on a newly created directory, never merge into an existing project.
function exportJson(file, parent) {
  const reader = zip.open(file)
  const root = path.join(parent, path.parse(file).name + '-json')
  try {
    fs.mkdirSync(root)
    try { extract(reader, root) }
    catch (error) {
      fs.rmSync(root, {recursive:true, force:true})
      throw error
    }
    return path.join(root, reader.project)
  } finally { reader.close() }
}

// The Ogmo importer produces a new in-memory project, not an existing LDtk file.
function importProject(source, target, projectJson) {
  if (typeof projectJson !== 'string') throw Error('缺少导入工程数据')
  const {entries, manifest} = resources.collect(source, {projectJson,newProject:true})
  zip.pack(target, entries, manifest)
}

function stamp(file) {
  const s = fs.statSync(file, {bigint:true})
  return [s.dev,s.ino,s.size,s.mtimeNs].join('-')
}

function mount(reader, root, created, previous) {
  // A tileset can also be a background, a custom file field or an animation.
  // Keep files needed by those consumers even across incremental saves, which
  // don't revisit all of the levels that were already read.
  const required = new Set(previous?.required)
  try {
    const snapshot = resources.openArchive(reader,name => {
      if (required.has(name)) return
      const target = path.join(root,name)
      if (!fs.existsSync(target)) {
        fs.mkdirSync(path.dirname(target),{recursive:true})
        fs.writeFileSync(target,reader.read(name),{flag:'wx'})
        created?.push(target)
      }
      required.add(name)
    })
    snapshot.required = required
    return snapshot
  } catch (error) {
    reader.close()
    throw error
  }
}

// New projects start empty so an unrelated game/ folder next to the chosen
// destination cannot silently become part of the new project.
function create(file) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ldtk-editor-'))
  let project = 'project.ldtk'
  let current = null, archive = null
  const counts = {reads:0, copied:0, written:0}
  const atlasCounts = {reads:0,hits:0,released:0}
  const atlasFiles = new Map()
  try {
    if (file) {
      current = path.resolve(file)
      archive = mount(zip.open(current),root)
      project = archive.zip.project
      fs.writeFileSync(path.join(root,project),archive.main,{flag:'wx'})
    } else {
      fs.mkdirSync(path.join(root,'game'))
      for (const [name,data] of resources.missingGameData())
        fs.writeFileSync(path.join(root,name),data,{flag:'wx'})
    }
  } catch (error) {
    archive?.zip.close()
    fs.rmSync(root, {recursive:true,force:true})
    throw error
  }
  const workPath = path.join(root, project)
  const pending = new Map()
  let mapSave = null
  function close() {
    if (!sessions.delete(workPath)) return
    archive?.zip.close()
    archive = null
    atlasFiles.clear()
    try { fs.rmSync(root, {recursive:true,force:true,maxRetries:2}) }
    catch (error) { console.warn('LDtk editor cache:', error.message) }
  }

  function readLevel(iid) {
    if (!archive) throw Error('工程未保存或已关闭')
    counts.reads++
    return archive.readLevel(iid)
  }

  function levelPath(iid) {
    return archive?.headers.get(iid)?.externalRelPath ?? null
  }

  function levelHeader(iid) {
    const header = archive?.headers.get(iid)
    if (!header) throw Error('工程包中不存在关卡 · ' + iid)
    return JSON.parse(JSON.stringify(header))
  }

  function entityRows(iid) {
    return archive?.index.rows(iid) ?? null
  }

  function hasAtlas(name) {
    return archive?.atlasNames.has(name) ?? false
  }

  function materializeAtlas(name) {
    if (!sessions.has(workPath)) throw Error('工程已关闭')
    if (!hasAtlas(name)) {
      // New imports live in the workspace before the first save. They are
      // never candidates for release while they have no backing entry.
      return typeof name === 'string' && !/[\\:\0]/.test(name) &&
        !name.split('/').some(part => !part || part === '..' || part === '.') &&
        fs.statSync(path.join(root,name),{throwIfNoEntry:false})?.isFile() === true
    }
    const target = path.join(root,name)
    if (fs.existsSync(target)) {
      atlasCounts.hits++
      if (!atlasFiles.has(name)) atlasFiles.set(name,null)
      return true
    }
    // Validate and decode first so a failed read can never leave a cache hit.
    const data = archive.zip.read(name)
    fs.mkdirSync(path.dirname(target),{recursive:true})
    const fd = fs.openSync(target,'wx')
    try {
      try { fs.writeFileSync(fd,data) } finally { fs.closeSync(fd) }
      atlasFiles.set(name,stamp(target))
    } catch (error) {
      fs.unlinkSync(target)
      throw error
    }
    atlasCounts.reads++
    return true
  }

  function releaseAtlas(name) {
    if (!hasAtlas(name) || !atlasFiles.has(name) || archive.required.has(name)) return false
    const target = path.join(root,name)
    try {
      if (!fs.lstatSync(target,{throwIfNoEntry:false})?.isFile()) {
        atlasFiles.delete(name)
        return false
      }
      if (stamp(current) !== archive.zip.revision) return false
      if (atlasFiles.get(name) !== stamp(target)) {
        // A reimport, hot reload or edit may have replaced our file. Only
        // remove it if the latest successful save already includes the bytes.
        const bytes = fs.readFileSync(target)
        if (archive.zip.reuse(name,bytes) === bytes) return false
      }
      fs.unlinkSync(target)
    } catch (error) {
      // A viewer may still have the file open on Windows. Keep the copy.
      if (['EPERM','EBUSY','EACCES','ENOENT'].includes(error.code)) return false
      throw error
    }
    atlasFiles.delete(name)
    atlasCounts.released++
    return true
  }

  function importFile(file) {
    const relative = path.relative(root,file)
    if (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..')
      return relative.split(path.sep).join('/')
    const data = fs.readFileSync(file)
    const parts = path.parse(file)
    const dir = path.join(root,'resources')
    // An unopened level may already own this name even when its asset has
    // never been extracted. Match the ZIP writer's path comparison rules.
    const key = name => name.normalize('NFC').toUpperCase()
    const existing = new Set(archive?.zip.names().map(key))
    fs.mkdirSync(dir,{recursive:true})
    for (let i=0;;i++) {
      const name = i ? parts.name + '-' + i + parts.ext : parts.base
      const target = path.join(dir,name)
      if (!fs.existsSync(target)) {
        if (existing.has(key('resources/' + name))) continue
        fs.writeFileSync(target,data,{flag:'wx'})
      } else if (!fs.readFileSync(target).equals(data)) continue
      return 'resources/' + name
    }
  }

  function save(target, projectJson, copyOnly = false) {
    if (!sessions.has(workPath)) throw Error('工程已关闭')
    const dest = path.resolve(target)
    const inPlace = current && path.relative(current,dest) === ''
    if (inPlace && copyOnly) throw Error('工程副本不能覆盖当前工程')
    function checkRevision() {
      if (inPlace && fs.existsSync(dest) && stamp(dest) !== archive.zip.revision)
        throw Error('工程已在其他窗口修改，请另存为新文件')
    }
    checkRevision()
    const {entries,manifest,main,copied,written} = resources.collect(workPath,{projectJson,previous:archive})
    // A map event may create an entity and change its binding in one save.
    for (const [tmp,edit] of pending) {
      const body = fs.readFileSync(tmp)
      entries.set(edit.name,archive ? archive.zip.reuse(edit.name,body) : body)
    }
    if (copyOnly) return zip.pack(dest,entries,manifest)
    const temp = workPath + '.' + randomUUID() + '.tmp'
    const created = []
    let staged = false
    try {
      fs.writeFileSync(temp,main,{flag:'wx'})
      const next = zip.pack(dest,entries,manifest,reader => {
        const snapshot = mount(reader,root,created,archive)
        checkRevision()
        fs.renameSync(temp,workPath)
        staged = true
        return snapshot
      })
      archive?.zip.close()
      archive = next
      current = dest
      counts.copied = copied
      counts.written = written
      for (const edit of pending.values()) edit.packed = true
      if (mapSave) mapSave.packed = true
    } catch (error) {
      if (staged) {
        if (archive) fs.writeFileSync(workPath,archive.main)
        else fs.unlinkSync(workPath)
      }
      for (const name of created) fs.unlinkSync(name)
      throw error
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp)
    }
  }

  function publish(tmp, target) {
    if (!current) throw Error('请先保存工程')
    const edit = pending.get(tmp)
    const old = fs.existsSync(target) ? fs.readFileSync(target) : null
    fs.renameSync(tmp,target)
    pending.delete(tmp)
    if (!edit?.packed) {
      try { save(current) }
      catch (error) {
        if (old == null) fs.unlinkSync(target)
        else fs.writeFileSync(target,old)
        throw error
      }
    }
  }
  function stageTables(edits) {
    if (!current || archive?.zip.manifest.version !== 2) throw Error('请先打开分类数据库工程')
    if (mapSave) throw Error('正在保存地图事件')
    if (!Array.isArray(edits)) throw Error('数据表修改列表无效')
    const game = archive.zip.manifest.game
    const source = archive.zip.read(game).toString('utf8')
    if (fs.readFileSync(path.join(root,game),'utf8') !== source)
      throw Error('数据表目录已更新，请重新打开工程')
    const runtime = JSON.parse(source.replace(/^\uFEFF/,''))
    const targets = new Map()
    // A draft can span many tables. Check the entire batch before touching
    // the mounted files, including edits made through other editor tools.
    for (const {table, originalText, newText} of edits) {
      if (!runtime.tables.includes(table)) throw Error('未登记的数据表 · ' + table)
      if (targets.has(table)) throw Error('重复的数据表 · ' + table)
      const target = path.join(root, 'game', table + '.json')
      if (fs.readFileSync(target, 'utf8') !== originalText)
        throw Error('数据表已更新，请重新打开后再编辑 · ' + table)
      const data = typeof newText === 'string' && JSON.parse(newText.replace(/^\uFEFF/,''))
      if (data?.version !== 1 || !(Array.isArray(data.rows) || data.data && typeof data.data === 'object'))
        throw Error('数据表格式错误 · ' + table)
      targets.set(table,{target,originalText,newText})
    }
    // Only one atomic archive replacement publishes the changes. Restore
    // even a partially written file if staging or repacking fails.
    const staged = []
    try {
      for (const edit of targets.values()) if (edit.originalText !== edit.newText) {
        staged.push(edit)
        fs.writeFileSync(edit.target, edit.newText)
      }
      return staged
    } catch (error) {
      restoreTables(staged)
      throw error
    }
  }
  function restoreTables(staged) {
    if (sessions.has(workPath)) for (const edit of staged) fs.writeFileSync(edit.target, edit.originalText)
  }
  function saveTables(edits) {
    const staged = stageTables(edits)
    try { if (staged.length) save(current) }
    catch (error) { restoreTables(staged); throw error }
  }

  // ProjectSaver gathers the mounted tables *and* computes their render-index
  // hashes. Stage first, then let it package the entity and row in one ZIP.
  async function saveMapEvent(edit, action, persist) {
    const staged = stageTables([edit])
    const change = mapSave = {packed:false}
    try {
      const ok = await persist(() => change.packed)
      if (!change.packed) {
        if (!ok || action !== 'update') throw Error('地图实体未保存，请重试')
        // No map edit was pending, so the renderer skipped ProjectSaver.
        if (staged.length) save(current)
      }
    } catch (error) {
      if (!change.packed) {
        restoreTables(staged)
        throw error
      }
      // An optional post-save export failed after the ZIP was committed.
      // Never undo only the mounted half of a published pair.
    } finally {
      mapSave = null
    }
  }
  const session = {workPath, close, importFile, save, publish, pending, saveTables, saveMapEvent,
    saveTable:(table,originalText,newText)=>saveTables([{table,originalText,newText}]),
    isSplit:()=>archive?.zip.manifest.version === 2,
    hasAtlas,materializeAtlas,releaseAtlas,atlasStats:()=>({...atlasCounts,resident:atlasFiles.size}),
    readLevel,levelPath,levelHeader,entityRows,stats:()=>({...counts})}
  sessions.set(workPath,session)
  return session
}

function readLevel(workPath,header) {
  if (header.layerInstances != null || !header.externalRelPath) return header
  const session = sessions.get(path.resolve(workPath))
  if (session) return session.readLevel(header.iid ?? header.identifier)
  throw Error('独立关卡必须来自已打开的 ZIP 工程，请先运行 tools/upgrade-ldtk.cjs')
}

function entityRows(workPath,iid) {
  return sessions.get(path.resolve(workPath))?.entityRows(iid) ?? null
}

function materializeAtlas(workPath,name) {
  return sessions.get(path.resolve(workPath))?.materializeAtlas(name) ?? false
}

function stageEvents(workPath,tmp) {
  sessions.get(path.resolve(workPath))?.pending.set(tmp,{name:'game/events.json',packed:false})
}
function cancelEvents(workPath,tmp) {
  sessions.get(path.resolve(workPath))?.pending.delete(tmp)
}
function publish(workPath,tmp,target) {
  const session = sessions.get(path.resolve(workPath))
  if (session) session.publish(tmp,target)
  else fs.renameSync(tmp,target)
}

function isSplit(workPath) {
  return !!workPath && sessions.get(path.resolve(workPath))?.isSplit() === true
}

function saveTables(workPath, edits) {
  const session = sessions.get(path.resolve(workPath))
  if (!session) throw Error('工程已关闭，请重新打开')
  session.saveTables(edits)
}

function saveTable(workPath, table, originalText, newText) {
  saveTables(workPath,[{table,originalText,newText}])
}

function saveMapEvent(workPath, edit, action, persist) {
  const session = sessions.get(path.resolve(workPath))
  if (!session) throw Error('工程已关闭，请重新打开')
  return session.saveMapEvent(edit,action,persist)
}

module.exports = {readMain, readLevel, entityRows, materializeAtlas, create, importProject, exportJson, stageEvents, cancelEvents, publish, isSplit, saveTable, saveTables, saveMapEvent}
