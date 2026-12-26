// Only the WebView2 profile created by window.cjs publishes this ephemeral CDP port.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {join} from 'node:path'
const port=Number(fs.readFileSync(join(process.argv[2],'EBWebView','DevToolsActivePort'),'utf8').split('\n')[0])
const pages=await fetch('http://127.0.0.1:'+port+'/json').then(r=>r.json())
const page=pages.find(p=>p.url.includes('tauri.localhost/desktop.html'))
const ws=new WebSocket(page.webSocketDebuggerUrl)
await once(ws,'open')
async function q(expression){
  ws.send(JSON.stringify({method:'Runtime.evaluate',id:1,params:{expression,returnByValue:true,awaitPromise:true}}))
  const [message]=await once(ws,'message',{signal:AbortSignal.timeout(10000)})
  const result=JSON.parse(message.data).result
  assert.ok(!result.exceptionDetails,JSON.stringify(result))
  return result.result.value
}
const frame=()=>q('new Promise(r=>requestAnimationFrame(()=>r(true)))')
const snapshot=()=>q('__hd2d.play.snapshot()')
async function key(code){
  await q("dispatchEvent(new KeyboardEvent('keydown',{code:'"+code+"'}))")
  await frame()
  await q("dispatchEvent(new KeyboardEvent('keyup',{code:'"+code+"'}))")
  await frame()
}
async function move(code,x,y){
  await key('Arrow'+code)
  for(let i=0;i<13;i++)await frame()
  const now=await snapshot()
  assert.deepEqual([now.x,now.y],[x,y])
}
async function talk(re){
  await key('Enter')
  const msg=await q('document.body.dataset.hud')
  assert.match(msg,re)
  console.log(msg)
  await key('Enter')
}
await q("dispatchEvent(new Event('focus'))")
console.log(await snapshot())
const phase=process.argv[3]
const formal=JSON.stringify('tun:game:'+process.argv[4])
async function arrive(id){
  for(let i=0;i<120;i++){
    const now=await snapshot()
    if(now.scene==='MapScene'&&now.id===id)return now
    await frame()
  }
  throw Error('Cannot arrive '+id+' '+JSON.stringify(await snapshot())+' '+await q('document.body.dataset.hud'))
}
if(phase==='database'){
  const now=await arrive('place_127')
  assert.deepEqual(now.inventory.party,['hero'])
  assert.equal(now.inventory.gold,Number(process.argv[5]))
  console.log('PASS F6 game received database gold',now.inventory.gold)
} else if(phase==='map-event'){
  const now=await arrive('place_127')
  assert.deepEqual([now.x,now.y],process.argv.slice(5).map(Number))
  assert.ok(now.actors.some(a=>a.kind==='MapEvent'))
  await talk(/地图事件测试/)
} else if(phase==='restore'){
  await key('KeyL')
  const now=await arrive('place_127')
  assert.equal(now.keys,1)
  assert.deepEqual([now.x,now.y],[6,3])
  assert.equal(now.actors.some(a=>a.kind==='Door'),false)
  assert.equal(await q('localStorage.getItem('+formal+')'),'formal-unchanged')
  await talk(/空/)
  assert.equal((await snapshot()).keys,1)
} else if(process.env.TUN_MERCHANT){
  await key("Enter")
  assert.equal((await snapshot()).scene,"Menu")
  await talk(/购买成功/)
  assert.equal((await snapshot()).scene,"Battle")
  await key("Enter")
  await talk(/战斗胜利/)
  assert.equal((await snapshot()).scene,"MapScene")
} else {
await q('localStorage.setItem('+formal+',"formal-unchanged")')
await talk(/村口/)
await move('Right',5,4)
await move('Right',6,4)
await move('Up',6,4)
await talk(/需要钥匙/)
await move('Left',5,4)
await move('Up',5,4)
await talk(/获得/)
await talk(/空/)
assert.equal((await snapshot()).keys,1)
await move('Right',6,4)
await move('Up',6,4)
await talk(/打开/)
await move('Up',6,3)
await key('ArrowRight')
const indoor=await arrive('place_005')
assert.deepEqual([indoor.x,indoor.y],[2,3])
await key('ArrowLeft')
await arrive('place_127')
await key('KeyK')
assert.match(await q("document.body.dataset.hud"),/保存/)
assert.equal(await q('localStorage.getItem('+formal+')'),'formal-unchanged')
await new Promise(resolve=>setTimeout(resolve,2200))
}
ws.close()
