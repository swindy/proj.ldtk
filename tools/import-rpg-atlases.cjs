// Explicit, one-time import. Nothing in the editor or game knows the source paths.
const fs = require('node:fs')
const path = require('node:path')
const zip = require('../app/assets/project-zip.cjs')
const resources = require('../app/assets/project-resources.cjs')
const {roles,register} = require('../app/assets/project-atlases.cjs')

function importAtlases(file, actors, portraits, backup) {
  const original = fs.readFileSync(file)
  const archive = zip.isZip(file) ? zip.open(file) : null
  try {
    const {entries,manifest} = archive ? {
      entries:new Map(archive.names().filter(n=>n!=='manifest.json').map(n=>[n,archive.raw(n)])),
      manifest:{...archive.manifest}
    } : resources.collect(file)
    const read = name=>archive ? archive.read(name) : entries.get(name)
    const project = JSON.parse(read(manifest.project))
    const images = roles.map((role,i)=>{
      const bytes = fs.readFileSync([actors,portraits][i])
      if (bytes.length<45 || bytes.toString('hex',0,16)!=='89504e470d0a1a0a0000000d49484452' ||
          bytes.readUInt32BE(16)!==role.pxWid || bytes.readUInt32BE(20)!==role.pxHei ||
          bytes[24]!==8 || ![2,6].includes(bytes[25]) || bytes[28]!==0 ||
          bytes.toString('hex',bytes.length-12)!=='0000000049454e44ae426082')
        throw Error(role.identifier+' 需要 '+role.pxWid+'×'+role.pxHei+' 的 8 位 RGB 或 RGBA 非隔行 PNG 文件')
      const existing = (project.defs?.tilesets || []).filter(t=>
        t.identifier?.toLowerCase()===role.identifier.toLowerCase() || t.relPath===role.relPath)
      if (existing.length) {
        const t = existing[0]
        if (existing.length!==1 || t.identifier?.toLowerCase()!==role.identifier.toLowerCase() ||
            t.relPath!==role.relPath || t.tileGridSize!==role.tileGridSize ||
            t.pxWid!==role.pxWid || t.pxHei!==role.pxHei || t.padding || t.spacing)
          throw Error('已有图集定义冲突 · '+role.identifier)
      } else register(project,role)
      if (entries.has(role.relPath) && !bytes.equals(read(role.relPath)))
        throw Error('保留已有图片，停止导入 · '+role.relPath)
      entries.set(role.relPath,bytes)
      return bytes
    })
    manifest.rpgTilesets = true
    entries.set(manifest.project,JSON.stringify(project))
    fs.mkdirSync(path.dirname(backup),{recursive:true})
    fs.writeFileSync(backup,original,{flag:'wx'})
    zip.pack(file,entries,manifest,reader=>{
      try {
        resources.validateArchive(reader)
        for (const [i,role] of roles.entries())
          if (!reader.read(role.relPath).equals(images[i])) throw Error('图集校验失败 · '+role.identifier)
        if (!original.equals(fs.readFileSync(file))) throw Error('工程有新修改，未覆盖原文件')
      } finally { reader.close() }
    })
    return {file,backup,tilesets:project.defs.tilesets.length}
  } finally { archive?.close() }
}

if (require.main===module) {
  const args = process.argv.slice(2)
  if (args.length!==4) throw Error('用法：node tools/import-rpg-atlases.cjs 工程.ldtk 行走图.png 头像.png 备份文件')
  console.log(importAtlases(...args))
}
module.exports = {importAtlases}
