import fs from 'node:fs'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
const [profile,key,dir,place]=process.argv.slice(2)
const port=Number(fs.readFileSync(join(profile,'EBWebView','DevToolsActivePort'),'utf8').split('\n')[0])
const pages=await fetch('http://127.0.0.1:'+port+'/json').then(r=>r.json())
const page=pages.find(p=>p.url.includes('tauri.localhost/desktop.html'))
const ws=new WebSocket(page.webSocketDebuggerUrl)
await once(ws,'open')
let id=0
async function send(method,params={}){
 ws.send(JSON.stringify({method,id:++id,params}))
 for(;;){
  const [r]=await once(ws,'message',{signal:AbortSignal.timeout(15000)})
  const reply=JSON.parse(r.data)
  if(reply.id!==id)continue
  if(reply.error||reply.result?.exceptionDetails)throw Error(JSON.stringify(reply))
  return reply.result
 }
}
const q=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value
const snap=()=>q(`(()=>{const r=window.__hd2d,c=r?.campaign,a=c?.app,s=a?.state;return {profile:r?.kernel?.profile,ticks:r?.kernel?.ticks,error:window.__hd2dLoadError||a?.fatal_error||'',version:c?.version,mode:a?.mode,place:s?.place,x:s?.x,y:s?.y,labels:a?.menu?.entries?.map(m=>m.menu_label),draws:r?.renderer.info.render.calls,gl:r?.renderer.getContext().getError()}})()`)
async function capture(name){const {data}=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(join(dir,name+'.png'),Buffer.from(data,'base64'))}
async function press(code,n,d=160){
 const event={code,key:code==='KeyZ'?'z':code,windowsVirtualKeyCode:n,nativeVirtualKeyCode:n}
 await send('Input.dispatchKeyEvent',{...event,type:'keyDown'})
 await wait(d)
 await send('Input.dispatchKeyEvent',{...event,type:'keyUp'})
 await wait(540)
}
try{
 await send('Page.bringToFront')
 await wait(350)
 const a=await snap()
 console.log(key,a)
 assert.equal(a.error,'');assert.equal(a.profile,'campaign');assert.equal(a.version,2)
 await capture(key)
 if(key==='F6'){
  assert.equal(a.place,Number(place));assert.equal(a.mode,1)
  assert.deepEqual([a.place,a.x,a.y],[0,311,121])
  let b
  for(const [code,n] of [['ArrowDown',40],['ArrowRight',39],['ArrowLeft',37],['ArrowUp',38]]){
   await press(code,n,110)
   b=await snap()
   if(b.x!==a.x||b.y!==a.y||b.place!==a.place)break
  }
  console.log('move',b)
  assert.ok(b.ticks>a.ticks && (b.x!==a.x || b.y!==a.y || b.place!==a.place))
  assert.equal(b.error,'');assert.equal(b.gl,0)
  await capture('F6-moved')
  assert.ok(b.y>121 && b.x===311,'预期从楼桑村入口向下走')
  for(let i=0;i<6 && b.place===0;i++){
    await press('ArrowUp',38,110)
    b=await snap()
    for(let j=0;j<45 && b.mode!==1;j++){await wait(90);b=await snap()}
  }
  console.log('MapEvent transition',b)
  assert.equal(b.error,'');assert.equal(b.place,127)
  assert.equal(b.mode,1);assert.equal(b.gl,0)
  await wait(350)
  await capture('F6-village')
 }else{
  assert.deepEqual(a.labels,['新的游戏','读取存档'])
  await press('KeyZ',90)
  let b
  for(let i=0;i<150;i++){
    b=await snap()
    if(b.mode===3 || b.error)break
    await wait(160)
  }
  console.log('new game',b)
  assert.equal(b.error,'');assert.equal(b.mode,3)
  await wait(450)
  await capture('F5-dialogue')
 }
}finally{ws.close()}
