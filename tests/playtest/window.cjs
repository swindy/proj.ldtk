// Run via app/node_modules/electron/dist/electron.exe from repository root.
const {app} = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const {setTimeout:wait} = require('node:timers/promises')
const assert = require('node:assert/strict')
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ldtkWindow'))
const repo = path.resolve('app')
const runtime = path.resolve(process.argv[2])
const source = path.join(runtime,'Arts','Maps')
const project = path.join(tmp,'map.ldtk')
const data = JSON.parse(fs.readFileSync(path.join(source,'TunShiTianDi.ldtk')))
const level = data.levels.find(l=>l.identifier==='place_127')
level.layerInstances = JSON.parse(fs.readFileSync(path.join(source,level.externalRelPath))).layerInstances
level.externalRelPath=null
data.levels=[level]
data.externalLevels=false
data.backupOnSave=false
data.customCommands=[]
fs.cpSync(path.join(source,'atlas'),path.join(tmp,'atlas'),{recursive:true})
fs.writeFileSync(project,JSON.stringify(data))
app.setPath('userData',tmp)
const resources = path.join(tmp,'app')
fs.mkdirSync(resources)
for(const name of ['assets','extraFiles','node_modules']) fs.symlinkSync(path.join(repo,name),path.join(resources,name),'junction')
app.getAppPath=()=>resources
process.argv=[process.execPath,project]
const {settings} = require('../../app/assets/playtest.cjs')
settings(path.join(resources,'settings'),data.iid,project).set(
  path.join(runtime,'Game/src-tauri/target/release/tun-game.exe'),tmp)
app.on('browser-window-created',(_,win)=>{
  const view=win.webContents
  const js=code=>view.executeJavaScript(code)
  view.on('console-message',(_,severity,msg,line,src)=>{if(severity>=2)console.log(src,line,msg.slice(0,300))})
  view.once('did-finish-load',async()=>{
    if(!view.getURL().endsWith('app.html'))return
    async function until(expr){
      for(let i=0;i<150;i++){
        if(await js(expr))return
        await wait(200)
      }
      throw Error(expr+' timeout: '+await js('document.body.innerText.slice(-650)'))
    }
    try {
      await until('!!document.querySelector(".startPlaytest")')
      await wait(1000)
      await js('document.querySelector(".changelog .close")?.click()')
      await wait(500)
      console.log(await js('document.body.innerText.slice(-200)'))
      for(let run=0;run<2;run++) {
        if(!run){
          win.focus()
          for(const type of ['keyDown','keyUp','keyDown','keyUp'])view.sendInputEvent({type,keyCode:'F6'})
        } else await js('document.querySelector(".startPlaytest").click()')
        await until('document.querySelector(".stopPlaytest").style.display!=="none"')
        assert.ok(await js('document.querySelector(".editProject")!=null'))
        console.log('PASS ready',run)
        await js('document.querySelector(".stopPlaytest").click()')
        await until('document.querySelector(".stopPlaytest").style.display==="none"')
      }
      console.log('PASS desktop start, stop and restart')
      app.exit(0)
    }catch(e){console.error(e);await js('document.querySelector(â.stopPlaytestâ)?.click()').catch(()=>{});app.exit(1)}
  })
})
setTimeout(()=>{console.error('timeout');app.exit(1)},90000).unref()
require('../../app/assets/main.js')
