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
if(process.env.TUN_MERCHANT){
  await key("Enter")
  assert.equal((await snapshot()).scene,"Menu")
  await talk(/购买成功/)
  assert.equal((await snapshot()).scene,"Battle")
  await key("Enter")
  await talk(/战斗胜利/)
  assert.equal((await snapshot()).scene,"MapScene")
} else {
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
}
ws.close()
