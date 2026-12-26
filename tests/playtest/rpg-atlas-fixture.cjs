const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const zip=require('../../app/assets/project-zip.cjs')
const {missingGameData}=require('../../app/assets/project-resources.cjs')

// Repackage just one level, with non-canonical image paths. The source is never modified.
module.exports=function fixture(runtime,project,missing=false) {
  const source=zip.open(path.join(runtime,'Arts','Maps','TunShiTianDi.ldtk'))
  const paths={Actors:'images/hero-sprites.png',Portraits:'images/hero-faces.png'}
  const images={}
  let data,level
  try {
    data=JSON.parse(source.read(source.project))
    const selected=data.levels.find(l=>l.identifier==='place_127')
    level=JSON.parse(source.read(selected.externalRelPath))
    data.levels=[selected]
    data.backupOnSave=false
    data.customCommands=[]
    const entries=new Map([...missingGameData(new Set()),[selected.externalRelPath,source.raw(selected.externalRelPath)]])
    for(const td of data.defs.tilesets) {
      if(!td.relPath)continue
      const rel=td.relPath
      const id=Object.keys(paths).find(key=>key.toLowerCase()===td.identifier.toLowerCase())
      if(id) {
        images[id]=source.read(rel)
        if(missing) {
          // Even valid PNGs discoverable via the old environment variables must be ignored.
          const file=path.join(path.dirname(project),path.basename(paths[id]))
          fs.writeFileSync(file,images[id])
          process.env['TUN_'+id.toUpperCase()]=file
          td.relPath=null
          continue
        }
        td.relPath=paths[id]
      }
      entries.set(td.relPath,source.raw(rel))
    }
    for(const id of Object.keys(paths)) assert.ok(images[id],'Missing '+id+' in source project')
    if(missing) data.defs.tilesets=data.defs.tilesets.filter(t=>t.relPath || t.embedAtlas)
    entries.set(source.project,JSON.stringify(data))
    zip.pack(project,entries,{format:'ldtk-zip',version:1,project:source.project})
  } finally { source.close() }

  function read(name) {
    const pack=zip.open(project)
    try {
      if(name) return pack.names().includes(name)?JSON.parse(pack.read(name)):null
      const doc=JSON.parse(pack.read(pack.project))
      const header=doc.levels[0]
      header.layerInstances=JSON.parse(pack.read(header.externalRelPath)).layerInstances
      return doc
    } finally { pack.close() }
  }
  function checkImage(id,css) {
    const url=new URL(JSON.parse(css.slice(4,-1)))
    assert.equal(url.protocol,'file:')
    assert.ok(url.pathname.endsWith('/'+paths[id]),'Unexpected image source '+url.href)
    assert.deepEqual(fs.readFileSync(url),images[id])
  }
  return {data,level,read,paths,checkImage}
}
