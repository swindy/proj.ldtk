const test = require('node:test')
const assert = require('node:assert/strict')
const {EventEmitter} = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const {PlaytestProcess:{PlaytestProcess}, Playtest:{settings}, ProjectStorage} = require('./rpg-haxe.cjs')

test('process ownership, duplicate starts, missing exe, unexpected exit',async t => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'中文 path-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const exe = path.join(dir,'tun-game.exe')
  const project = path.join(dir,'test.ldtk')
  const req = {project,iid:'a',level:'b'}
  fs.writeFileSync(exe,'')
  ProjectStorage.importProject(project,project,JSON.stringify({iid:'a',levels:[{iid:'b',identifier:'b',layerInstances:[]}]}))
  settings(dir,'a',project).set(exe,dir)
  const children = []
  const manager = new PlaytestProcess(dir,(program,[flag,file])=>{
    assert.equal(program,fs.realpathSync.native(exe))
    assert.equal(flag,'--ldtk-playtest')
    const request = JSON.parse(fs.readFileSync(file))
    assert.equal(request.project,project)
    const child = new EventEmitter()
    children.push(child)
    child.kill = () => { child.killed=true; child.emit('close',0) }
    fs.writeFileSync(path.join(path.dirname(file),'runtime.json'),JSON.stringify({...request,status:'ready'}))
    return child
  })
  const ready = manager.start(req)
  assert.throws(()=>manager.start(req),/正在运行/)
  assert.equal((await ready).level,'b')
  assert.equal(manager.stop(),true)
  assert.equal(manager.stop(),false)
  assert.equal(children[0].killed,true)
  const fail = manager.start(req)
  children[1].emit('close',23)
  await assert.rejects(fail,/23/)
  assert.equal(children[1].killed,undefined)
  const stale=new PlaytestProcess(dir,(_,args)=>{
    const child=new EventEmitter()
    child.kill=()=>child.emit('close',0)
    fs.writeFileSync(path.join(path.dirname(args[1]),'runtime.json'),JSON.stringify({session:'old',status:'ready'}))
    return child
  },160)
  await assert.rejects(stale.start(req),/超时/)
  assert.equal(stale.active,null)
  fs.unlinkSync(exe)
  assert.throws(()=>manager.start(req),/游戏程序/)
})
