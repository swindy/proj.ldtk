// The editor's image loaders, watchers and RPG tools require real paths.
// Only the editor gets a private working tree. The game reads the archive directly.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {randomUUID} = require('node:crypto')
const zip = require('./project-zip.cjs')
const resources = require('./project-resources.cjs')

const sessions = new Map()
if (typeof window !== 'undefined') {
  window.addEventListener('unload', () => {
    for (const session of sessions.values()) session.close()
  })
}

function readMain(file) {
  if (!zip.isZip(file)) return fs.readFileSync(file, 'utf8')
  const reader = zip.open(file)
  try { return reader.read(reader.project).toString('utf8') }
  finally { reader.close() }
}

function extract(reader, root, standard = false) {
  resources.validateArchive(reader)
  const paths = new Map()
  // Standalone LDtk expects the level directory to match the main file stem.
  if (standard) {
    const project = JSON.parse(reader.read(reader.project))
    const levels = [...(project.levels || []), ...(project.worlds || []).flatMap(w => w.levels || [])]
    for (const [index,level] of levels.entries()) if (level.externalRelPath) {
      const dest = path.parse(reader.project).name + '/level-' + index + '.ldtkl'
      paths.set(level.externalRelPath,dest)
      level.externalRelPath = dest
    }
    fs.writeFileSync(path.join(root,reader.project), JSON.stringify(project,null,2), {flag:'wx'})
  }
  for (const name of reader.names()) {
    if (name === 'manifest.json' || (standard && name === reader.project)) continue
    const target = path.join(root, paths.get(name) || name)
    fs.mkdirSync(path.dirname(target), {recursive:true})
    fs.writeFileSync(target, reader.read(name), {flag:'wx'})
  }
}

// Only operate on a newly created directory, never merge into an existing project.
function exportJson(file, parent) {
  const reader = zip.open(file)
  const root = path.join(parent, path.parse(file).name + '-json')
  try {
    fs.mkdirSync(root)
    try { extract(reader, root, true) }
    catch (error) {
      fs.rmSync(root, {recursive:true, force:true})
      throw error
    }
    return path.join(root, reader.project)
  } finally { reader.close() }
}

function convert(source, target, projectJson) {
  const {entries, manifest} = resources.collect(source, {projectJson})
  zip.pack(target, entries, manifest)
}

function stamp(file) {
  const s = fs.statSync(file, {bigint:true})
  return [s.dev,s.ino,s.size,s.mtimeNs].join('-')
}

// New projects start empty so an unrelated game/ folder next to the chosen
// destination cannot silently become part of the new project.
function create(file) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ldtk-editor-'))
  let project = 'project.ldtk'
  let current = null, revision = null
  if (file) {
    try {
      current = path.resolve(file)
      revision = stamp(current)
      const reader = zip.open(current)
      try {
        project = reader.project
        extract(reader, root)
      } finally { reader.close() }
    } catch (error) {
      fs.rmSync(root, {recursive:true,force:true})
      throw error
    }
  }
  const workPath = path.join(root, project)
  const pending = new Map()
  function close() {
    if (!sessions.delete(workPath)) return
    try { fs.rmSync(root, {recursive:true,force:true,maxRetries:2}) }
    catch (error) { console.warn('LDtk editor cache:', error.message) }
  }

  function importFile(file) {
    const relative = path.relative(root,file)
    if (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..')
      return relative.split(path.sep).join('/')
    const data = fs.readFileSync(file)
    const parts = path.parse(file)
    const dir = path.join(root,'resources')
    fs.mkdirSync(dir,{recursive:true})
    for (let i=0;;i++) {
      const name = i ? parts.name + '-' + i + parts.ext : parts.base
      const target = path.join(dir,name)
      if (!fs.existsSync(target)) fs.writeFileSync(target,data,{flag:'wx'})
      else if (!fs.readFileSync(target).equals(data)) continue
      return 'resources/' + name
    }
  }

  function save(target, projectJson, copyOnly = false) {
    if (!sessions.has(workPath)) throw Error('工程已关闭')
    const dest = path.resolve(target)
    if (current === dest && fs.existsSync(dest) && stamp(dest) !== revision)
      throw Error('工程已在其他窗口修改，请另存为新文件')
    const {entries,manifest} = resources.collect(workPath,{projectJson})
    // A map event may create an entity and change its binding in one save.
    for (const [tmp,edit] of pending) entries.set(edit.name,fs.readFileSync(tmp))
    const temp = workPath + '.' + randomUUID() + '.tmp'
    try {
      if (projectJson != null && !copyOnly) fs.writeFileSync(temp,projectJson,{flag:'wx'})
      zip.pack(dest,entries,manifest)
      if (copyOnly) return
      current = dest
      revision = stamp(dest)
      if (projectJson != null) fs.renameSync(temp,workPath)
      for (const edit of pending.values()) edit.packed = true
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
  const session = {workPath, close, importFile, save, publish, pending}
  sessions.set(workPath,session)
  return session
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

module.exports = {isZip:zip.isZip, readMain, create, convert, exportJson, stageEvents, cancelEvents, publish}
