const fs=require('node:fs')
const path=require('node:path')
const spec=require('./events-v1.json')
const file=p=>path.join(path.dirname(p),'game','events.json')
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))
function load(p){
  return fs.existsSync(file(p))?read(file(p)):{version:1,events:[],bindings:{}}
}
function entities(p){
  const rows=[]
  for(const level of read(p).levels){
    const data=level.externalRelPath?read(path.resolve(path.dirname(p),level.externalRelPath)):level
    for(const layer of data.layerInstances||[]) for(const e of layer.entityInstances||[])
      rows.push({...e,level:level.identifier,levelIid:level.iid})
  }
  return rows
}
function validate(p,data){
  const fail=msg=>{throw Error('game/events.json '+msg)}
  if(data.version!==1 || !Array.isArray(data.events) || !data.bindings) fail('version or structure')
  const rows=entities(p)
  const ids=new Set()
  for(const event of data.events){
    if(event.version!==1 || !/^[A-Za-z0-9_-]+$/.test(event.id||'') || ids.has(event.id))fail('version/id '+event.id)
    ids.add(event.id)
  }
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k)
  function check(v,t,at,depth=0){
    if(depth>32)fail(at)
    if(t==='command'||t==='condition'){
      const dict=spec[t+'s']
      if(!v||!own(dict,v.type))fail(at+'.type')
      for(const [key,type] of Object.entries(dict[v.type]))check(v[key],type,at+'.'+key,depth+1)
      if(v.type==='Common'&&!ids.has(v.id))fail(at+'.id')
      if(v.type==='Transfer'&&!rows.some(r=>r.iid===v.entityIid && r.levelIid===v.levelIid && r.__identifier==='SpawnPoint'))fail(at+'.entityIid')
    } else if(['commands','conditions','choices'].includes(t)){
      if(!Array.isArray(v)||t==='choices'&&!v.length)fail(at)
      v.forEach((value,i)=>check(value,t==='choices'?'string':t.slice(0,-1),at+'['+i+']',depth+1))
    } else if(!({string:typeof v==='string'&&v.length,bool:typeof v==='boolean',int:Number.isInteger(v),direction:['up','down','left','right'].includes(v)})[t])fail(at)
  }
  for(const event of data.events){
    if(!Array.isArray(event.pages)||!event.pages.length)fail(event.id+'.pages')
    event.pages.forEach((page,i)=>{
      const at=event.id+'.pages['+i+']'
      if(!spec.triggers.includes(page.trigger))fail(at+'.trigger')
      for(const k of ['commands','conditions'])check(page[k],k,at+'.'+k)
    })
  }
  for(const [iid,id] of Object.entries(data.bindings))
    if(!ids.has(id)||!rows.some(r=>r.iid===iid))fail(iid+' → '+id)
  for(const e of rows){
    const ref=e.fieldInstances?.find(f=>f.__identifier==='eventId')?.__value
    if(ref&&!ids.has(ref))fail(e.iid+' → '+ref)
  }
}
const drafts=new Map()
function save(p,data){
  drafts.set(p,data)
  validate(p,data)
  const target=file(p)
  fs.mkdirSync(path.dirname(target),{recursive:true})
  const tmp=target+'.'+require('node:crypto').randomUUID()+'.tmp'
  fs.writeFileSync(tmp,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  fs.renameSync(tmp,target)
  drafts.delete(p)
}
function beforePlay(p){
  if(drafts.has(p)) save(p,drafts.get(p))
  if(fs.existsSync(file(p))) validate(p,load(p))
}
module.exports={spec,entities,load,validate,save,beforePlay,drafts}
