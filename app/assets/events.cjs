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
const tables={itemId:'items',actorId:'actors',shopId:'shops',troopId:'troops'}
function database(p){
  const target=path.join(path.dirname(p),'game/database.json')
  const db=fs.existsSync(target)?read(target):require('./database-v1.json')
  if(db.version!==1) throw Error('game/database.json version')
  for(const name of Object.values(tables)){
    const ids=new Set()
    for(const row of db[name]){
      if(!row.id||ids.has(row.id))throw Error('game/database.json '+name+' '+row.id)
      ids.add(row.id)
    }
  }
  return db
}
function search(db,k,text=''){
  const query=text.trim().toLowerCase()
  return db[tables[k]].filter(r=>(r.name+' '+r.id).toLowerCase().includes(query))
}
function validate(p,data,rows=entities(p)){
  const db=database(p)
  const fail=msg=>{throw Error('game/events.json '+msg)}
  if(data.version!==1 || !Array.isArray(data.events) || !data.bindings) fail('version or structure')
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
      for(const k of Object.keys(tables))if(k in v && !search(db,k).some(r=>r.id===v[k]))fail(at+'.'+k+' '+v[k])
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
      if(page.graphic!=null){
        const {characterId,direction}=page.graphic
        if(!Number.isInteger(characterId)||characterId<0||characterId>239)fail(at+'.graphic.characterId')
        check(direction,'direction',at+'.graphic.direction')
      }
      if(page.priority!=null&&!['below','same','above'].includes(page.priority))fail(at+'.priority')
      for(const k of ['walkAnime','stepAnime','directionFix','through'])if(own(page,k))check(page[k],'bool',at+'.'+k)
      const m=page.movement
      if(m!=null){
        if(!['fixed','random','approach','custom'].includes(m.type))fail(at+'.movement.type')
        if(!Number.isInteger(m.speed)||m.speed<1||m.speed>6)fail(at+'.movement.speed')
        if(!Number.isInteger(m.frequency)||m.frequency<1||m.frequency>5)fail(at+'.movement.frequency')
        if(m.type==='custom'||m.route!=null){
          if(!Array.isArray(m.route)||m.type==='custom'&&!m.route.length)fail(at+'.movement.route')
          for(const dir of m.route)check(dir,'direction',at+'.movement.route')
        }
      }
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
function stage(p,data,rows){
  validate(p,data,rows)
  const target=file(p)
  fs.mkdirSync(path.dirname(target),{recursive:true})
  const tmp=target+'.'+require('node:crypto').randomUUID()+'.tmp'
  fs.writeFileSync(tmp,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  return {
    commit(){
      drafts.set(p,data)
      fs.renameSync(tmp,target)
      drafts.delete(p)
    },
    cancel(){fs.rmSync(tmp,{force:true})}
  }
}
function save(p,data){
  drafts.set(p,data)
  const pending=stage(p,data)
  try{pending.commit()}catch(error){pending.cancel();throw error}
}
function beforePlay(p){
  if(drafts.has(p)) save(p,drafts.get(p))
  if(fs.existsSync(file(p))) validate(p,load(p))
}
module.exports={database,tables,search,spec,entities,load,validate,stage,save,beforePlay,drafts}
