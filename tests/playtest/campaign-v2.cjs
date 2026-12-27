'use strict'
// 从编辑器根目录执行，两个参数依次为游戏仓库根目录和测试输出目录。
// app/node_modules/electron/dist/electron.exe tests/playtest/campaign-v2.cjs D:/workspace-unity/proj.tun <output>
const {app}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const wait=ms=>new Promise(done=>setTimeout(done,ms))
const repo=path.resolve(process.argv[2]),dir=path.resolve(process.argv[3])
fs.mkdirSync(dir,{recursive:true})
const tmp=fs.mkdtempSync(path.join(dir,'ui-check-')),report=path.join(dir,'editor-smoke.log')
const log=(...a)=>fs.appendFileSync(report,a.join(' ')+'\n')
fs.writeFileSync(report,'v2 test '+tmp+'\n')
const project=path.join(tmp,'Campaign117.ldtk')
const original=path.join(repo,'Arts/Maps/Campaign117.ldtk')
fs.copyFileSync(original,project)
log('SHA256',require('node:crypto').createHash('sha256').update(fs.readFileSync(project)).digest('hex'))
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.setPath('userData',tmp)
const resources=path.join(tmp,'app')
fs.mkdirSync(resources)
for(const name of ['assets','extraFiles','node_modules'])fs.symlinkSync(path.resolve('app',name),path.join(resources,name),'junction')
app.getAppPath=()=>resources
process.argv=[process.execPath,project]
const data=JSON.parse(require(path.resolve('app/assets/project-storage.cjs')).readMain(project))
const {settings}=require(path.resolve('app/assets/playtest.cjs'))
settings(path.join(resources,'settings'),data.iid,project).set(path.join(repo,'Game/src-tauri/target/release/tun-game.exe'),tmp)
const {PlaytestProcess}=require(path.resolve('app/assets/playtest-process.cjs'))
let result,manager
const start=PlaytestProcess.prototype.start
PlaytestProcess.prototype.start=function(req,...args){
 log('start',req.mode,req.level,JSON.stringify(req.spawn))
 manager=this
 const now=Date.now(),response=start.call(this,req,...args)
 response.then(r=>{result=r;log('ready',Date.now()-now,JSON.stringify(r))},e=>{result={error:String(e)};log('failed',e.stack)})
 return response
}
process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=0 --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader'
app.on('browser-window-created',(_,win)=>{
 win.setSkipTaskbar(true);win.setOpacity(0);win.webContents.setBackgroundThrottling(false)
 const view=win.webContents,js=expr=>view.executeJavaScript(expr)
 view.on('console-message',(_,severity,msg,line,src)=>{if(severity>=1)log('console',line,msg.slice(0,250))})
 view.on('render-process-gone',(_,details)=>log('renderer exit',JSON.stringify(details)))
 view.once('did-finish-load',async()=>{
  log('page',view.getURL())
  if(!view.getURL().endsWith('app.html'))return
  const selector=s=>'[...document.querySelectorAll('+JSON.stringify(s)+')].find(e=>e.getClientRects().length)'
  async function until(expr){for(let i=0;i<126;i++){if(await js(expr))return;await wait(150)}
  throw Error('timeout '+expr+' '+await js('document.body.innerText.slice(-800)'))}
  async function click(s){const el=selector(s);await until('!!'+el);await js(el+'.click()')}
  try{
   await until('!!'+selector('button.editDatabase'))
   await wait(1250);await js('document.querySelector(".changelog .close")?.click()');await wait(350)
   log('OPEN',await js('JSON.stringify(window.ldtkPlaytestView?.())'))

   for(const keyCode of ['F6','F5']){
     const profile=process.env.WEBVIEW2_USER_DATA_FOLDER=path.join(tmp,keyCode)
     result=null
     win.focus();await wait(200)
     for(const type of ['keyDown','keyUp'])view.sendInputEvent({type,keyCode})
     for(let i=0;i<350 && !result;i++)await wait(100)
     if(!result)throw Error('no reply '+await js('document.body.innerText.slice(-650)'))
     if(result.error)throw Error(result.error)
     assert.equal(result.status,'ready')
     assert.equal(result.scene,'Campaign')
     assert.equal(result.tables,58)
     assert.equal(result.locations,117)
     assert.equal(result.npcs,327)
     assert.equal(result.warps,391)
     if(keyCode==='F6')assert.ok(result.spawn && result.level)
     else assert.equal(result.spawn,null)
     await wait(500)
     const file=path.join(dir,keyCode+'.log')
     const fd=fs.openSync(file,'w')
     try{
       require('node:child_process').execFileSync('node',[path.join(__dirname,'campaign-v2-walk.mjs'),profile,keyCode,dir,String(data.levels.find(l=>l.identifier===result.level)?.fieldInstances.find(f=>f.__identifier==='placeId')?.__value)],{timeout:44000,windowsHide:true,stdio:['ignore',fd,fd]})
     }finally{fs.closeSync(fd);log(fs.readFileSync(file,'utf8').slice(-1400))}
     await click('.stopPlaytest')
     await until('document.querySelector(".stopPlaytest").style.display==="none"')
     await wait(700)
   }
   log('PASS');app.exit(0)
  }catch(e){log(e.stack||e);manager?.stop();await wait(500);app.exit(1)}
 })
})
setTimeout(()=>{log('TIMEOUT');manager?.stop();app.exit(1)},170000).unref()
require(path.resolve('app/assets/main.js'))
