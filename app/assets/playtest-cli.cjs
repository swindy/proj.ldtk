const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {settings} = require('./playtest.cjs')
const storage = require('./project-storage.cjs')
const zip = require('./project-zip.cjs')

function isolate(json) {
  json.customCommands=[]
  json.backupOnSave=false
  json.exportTiled=false
  json.simplifiedExport=false
  json.imageExportMode='None'
  json.flags=[...new Set([...(json.flags||[]),'IgnoreBackupSuggest'])]
}

// Keep the original compressed levels and index so fixture setup cannot warm the cache.
function cacheFixture(request,dir) {
  const archive=zip.open(fs.realpathSync.native(request.project))
  try {
    const json=JSON.parse(archive.read(archive.project))
    if (!json.externalLevels || json.levels.length<8) throw Error('Cache test requires at least 8 packed levels')
    const target=json.levels.find(l=>l.identifier===request.level)
    if (!target) throw Error('Unknown level: '+request.level)
    isolate(json)
    const project=path.join(dir,'fixture.ldtk')
    const entries=new Map()
    for (const name of archive.names()) {
      if (name==='manifest.json') continue
      entries.set(name, name===archive.project ? JSON.stringify(json) : archive.raw(name))
    }
    zip.pack(project,entries,archive.manifest)
    return {project,iid:json.iid,level:target.identifier,levelIid:target.iid,verify:request.verify}
  } finally { archive.close() }
}

// CLI always saves an isolated copy, never the input project.
function fixture(request,dir) {
  const original = fs.realpathSync.native(request.project)
  const packed = storage.isZip(original)
  const source = packed ? fs.realpathSync.native(storage.exportJson(original,dir)) : original
  const root = path.dirname(source)
  const json = JSON.parse(fs.readFileSync(source,'utf8'))
  const levels = [...(json.levels || []), ...(json.worlds || []).flatMap(w => w.levels || [])]
  const target = levels.find(l=>l.identifier===request.level)
  if (!target) throw Error('Unknown level: '+request.level)
  const scoped = rel => {
    const full = fs.realpathSync.native(path.resolve(root,rel))
    const relative = path.relative(root,full)
    if (path.isAbsolute(relative) || relative.split(path.sep)[0]==='..') throw Error('Outside project: '+rel)
    return full
  }
  const entities=new Set()
  const refs=[]
  const maps=packed ? root : path.join(dir,'maps')
  fs.mkdirSync(maps,{recursive:true})
  function copy(rel) {
    if (!rel) return
    const from=scoped(rel)
    const to=path.join(maps,path.relative(root,from))
    fs.mkdirSync(path.dirname(to),{recursive:true})
    if (from!==to) fs.copyFileSync(from,to)
  }
  if(fs.existsSync(path.join(root,'game/database.json'))) copy('game/database.json')
  if(fs.existsSync(path.join(root,'game/events.json'))) copy('game/events.json')
  for (const ts of json.defs.tilesets) copy(ts.relPath)
  for (const level of levels) {
    if(level.externalRelPath) copy(level.externalRelPath)
    const actual=level.externalRelPath ? JSON.parse(fs.readFileSync(scoped(level.externalRelPath))) : level
    if (actual.iid!==level.iid) throw Error('Level IID mismatch: '+level.identifier)
    for (const layer of actual.layerInstances) {
      for (const entity of layer.entityInstances || []) {
        if(entities.has(entity.iid)) throw Error('Duplicate entity: '+entity.iid)
        entities.add(entity.iid)
        for (const field of entity.fieldInstances || []) {
          if(field.__type.includes('EntityRef'))
            for(const ref of [field.__value].flat()) if(ref) refs.push(ref.entityIid)
        }
      }
    }
  }
  for(const id of refs) if(!entities.has(id)) throw Error('Missing entity: '+id)
  isolate(json)
  const project=packed ? path.join(dir,'fixture.ldtk') : path.join(maps,path.basename(source))
  if (packed) storage.convert(source,project,JSON.stringify(json))
  else fs.writeFileSync(project,JSON.stringify(json))
  return {project,iid:json.iid,level:target.identifier,levelIid:target.iid}
}

function install(app,ipc,argv,timeout=60000) {
  const index=argv.indexOf('--test-case')
  if(index<0) return
  const requestIndex=argv.indexOf('--request')
  if(requestIndex<0 || !argv[requestIndex+1]) return app.exit(2)
  const file=path.resolve(argv[requestIndex+1])
  const result=path.join(path.dirname(file),'editor.json')
  let req={},finished=false
  const timer=setTimeout(()=>finish(5,'Editor timeout'),timeout)
  function finish(code,message,data={}) {
    if(finished)return
    finished=true
    clearTimeout(timer)
    fs.writeFileSync(result+'.tmp',JSON.stringify({version:1,session:req.session,code,
      status:code?'failed':'passed',message,data}))
    fs.renameSync(result+'.tmp',result)
    app.exit(code)
  }
  try {
    req=JSON.parse(fs.readFileSync(file))
    const name=argv[index+1]
    if(req.version!==1 || !req.session || !['validate','playtest','npc-create','village-create','archive-save','archive-new','archive-cache'].includes(name))
      return finish(2,'Invalid test request')
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ldtk-test-'))
    app.setPath('userData',tmp)
    const test=name==='archive-new' ? {project:path.join(tmp,'新地图.ldtk')}
      : name==='archive-cache' ? cacheFixture(req,tmp) : fixture(req,tmp)
    const dir=path.join(tmp,'settings')
    if(name==='playtest') settings(dir,test.iid,test.project).set(req.exe,path.dirname(test.project))
    ipc.on('playtest:fixture',e=>{e.returnValue={...test,name,dir}})
    ipc.handle('playtest:result',(_,data)=>{
      const ok=data.status==='ready' && (name==='archive-new' || data.level===test.level)
      finish(ok?0:4,data.message||data.status,data)
    })
    return dir
  } catch(error) {finish(3,error.message)}
}
module.exports={install,fixture}
