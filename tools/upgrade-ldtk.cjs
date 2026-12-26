// Offline migration only. The editor and game never import this module.
const fs = require('node:fs')
const path = require('node:path')
const {randomUUID,createHash} = require('node:crypto')
const zip = require('../app/assets/project-zip.cjs')
const resources = require('../app/assets/project-resources.cjs')
const {roles,register} = require('../app/assets/project-atlases.cjs')

function parse(data,name) {
  try { return JSON.parse(data.toString().replace(/^\uFEFF/,'')) }
  catch (err) { throw Error('无法读取 JSON '+name+' · '+err.message) }
}

// Only an explicit migration can adopt an old project-local sheet. Preserve
// custom paths and any intentional removal recorded by a migrated archive.
function migrateTilesets(project,exists,adopted) {
  let changed = false
  const tilesets = project.defs?.tilesets ?? []
  for (const ts of tilesets) if (ts.path) {
    ts.relPath ??= ts.path
    delete ts.path
    changed = true
  }
  if (!adopted) for (const role of roles) {
    if (tilesets.some(t=>t.identifier?.toLowerCase()===role.identifier.toLowerCase() ||
        t.relPath===role.relPath)) continue
    if (exists(role.relPath)) {
      register(project,role)
      changed = true
    }
  }
  return changed
}

// Standard JSON exports store the whole campaign beside project.ldtk. A
// recognized manifest opts in only that directory, including its licenses.
function collectCampaign(root,entries) {
  const folder = path.join(root,'campaign')
  const file = path.join(folder,'manifest.json')
  if (!fs.lstatSync(folder,{throwIfNoEntry:false})?.isDirectory() ||
      !fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()) return
  const manifest = parse(fs.readFileSync(file),file)
  if (manifest?.format!=='campaign-resources-v1') return
  function visit(dir) {
    for (const child of fs.readdirSync(path.join(root,dir),{withFileTypes:true})) {
      const name = dir+'/'+child.name
      if (child.isDirectory()) visit(name)
      else if (child.isFile()) {
        if (!entries.has(name)) entries.set(name,fs.readFileSync(path.join(root,name)))
      } else throw Error('战役资源不能是链接或特殊文件 · '+name)
    }
  }
  visit('campaign')
  const bin = entries.get('campaign/assets.bin')
  if (!bin || (manifest.sha256 && createHash('sha256').update(bin).digest('hex')!==manifest.sha256))
    throw Error('战役资源缺失或校验失败 · campaign/assets.bin')
  for (const key of [...(manifest.fonts ?? []),...Object.keys(manifest.audio ?? {})]) {
    if (!key.startsWith('res://') || !entries.has('campaign/'+key.slice(6)))
      throw Error('缺少战役资源 · '+key)
  }
}

function prepare(source,archive) {
  const project = parse(archive ? archive.read(archive.project) : fs.readFileSync(source),source)
  if (!Array.isArray(project?.levels) && !Array.isArray(project?.worlds))
    throw Error('无效的 LDtk 工程 · '+source)
  if (!archive) {
    const root = path.dirname(source)
    migrateTilesets(project,name=>fs.statSync(path.join(root,name),{throwIfNoEntry:false})?.isFile())
    const result = resources.collect(source,{upgrade:true,projectJson:JSON.stringify(project)})
    collectCampaign(root,result.entries)
    return result
  }

  // No sibling files are consulted for a ZIP. Retain the original compressed
  // streams, including extension data unknown to this version of the editor.
  const entries = new Map()
  for (const name of archive.names()) if (name!=='manifest.json') entries.set(name,archive.raw(name))
  const manifest = {...archive.manifest,format:'ldtk-zip'}
  if (migrateTilesets(project,name=>entries.has(name),manifest.rpgTilesets))
    entries.set(archive.project,JSON.stringify(project))
  if (roles.some(r=>entries.has(r.relPath))) manifest.rpgTilesets = true
  return {entries,manifest}
}

function upgrade(source,target) {
  source = path.resolve(source)
  target = path.resolve(target)
  if (!/\.ldtk$/i.test(target)) throw Error('目标文件名须以 .ldtk 结尾')
  if (fs.lstatSync(target,{throwIfNoEntry:false})) throw Error('目标已存在，请指定新文件 · '+target)
  const archive = zip.isZip(source) ? zip.openLegacy(source) : null
  try {
    const {entries,manifest} = prepare(source,archive)
    const added = []
    for (const [name,data] of resources.missingGameData(entries)) {
      entries.set(name,data)
      added.push(name)
    }
    const dir = path.dirname(target)
    fs.mkdirSync(dir,{recursive:true})
    const staged = path.join(dir,'.upgrade-'+randomUUID()+'.tmp')
    const tilesets = zip.pack(staged,entries,manifest,reader=>{
      try {
        const result = resources.validateArchive(reader)
        // Check CRC even for unknown extensions and otherwise cold images.
        for (const name of entries.keys()) {
          const bytes = reader.read(name)
          if (name==='game/database.json' || name==='game/events.json') parse(bytes,name)
        }
        return parse(result.main,reader.project).defs?.tilesets?.length ?? 0
      } finally {reader.close()}
    })
    // Check exclusivity again at publication, including concurrent writers.
    try { fs.copyFileSync(staged,target,fs.constants.COPYFILE_EXCL) }
    finally { fs.unlinkSync(staged) }
    return {file:target,added,tilesets}
  } finally {archive?.close()}
}

if (require.main===module) {
  const args = process.argv.slice(2)
  const command = path.relative(process.cwd(),__filename)
  const help = '用法：node "'+command+'" 旧工程.ldtk 新工程.ldtk\n支持标准 JSON 和旧 ZIP。保留原文件，不覆盖已有目标。'
  if (args.length===1 && ['--help','-h'].includes(args[0])) console.log(help)
  else if (args.length!==2) {
    console.error(help)
    process.exitCode = 2
  } else try {
    const {file,added,tilesets} = upgrade(...args)
    console.log('已升级 · '+file+' · '+tilesets+' 张图集')
    if (added.length) console.log('已补齐 · '+added.join('、'))
  } catch (err) {
    console.error('升级失败 · '+err.message)
    process.exitCode = 1
  }
}

module.exports = {upgrade}
