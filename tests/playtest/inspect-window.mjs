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
const expression=`(()=>{
  const {world,tilemap,renderer}=window.__hd2d
  const tile=x=>Array.from({length:16},(_,y)=>Array.from(world.mapPixels.slice((world.mapW*y+x)*4,(world.mapW*y+x+16)*4)))
  return [tilemap.manifest.ldtk.level,renderer.info.render.calls,tile(0),tile(16),tile(${Number(process.argv[3])})]
})()`
ws.send(JSON.stringify({method:'Runtime.evaluate',id:1,params:{expression,returnByValue:true}}))
const [message]=await once(ws,'message')
ws.close()
const [level,draws,edited,original,expected]=JSON.parse(message.data).result.result.value
assert.equal(level,'place_127')
assert.ok(draws>0)
assert.deepEqual(edited,expected)
assert.notDeepEqual(edited,original)
console.log('PASS frame and changed cell',level,draws)
