// Run via node app/node_modules/electron/cli.js from the repository root.
require('./electron-output.cjs')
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
const tiles=level.layerInstances[0].gridTiles
const donor=tiles.find(tile=>tile.t!==tiles[0].t)
tiles[0]={...tiles[0],src:donor.src,t:donor.t,f:donor.f}
const profile=path.join(tmp,'runtime')
process.env.WEBVIEW2_USER_DATA_FOLDER=profile
process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=0 --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader'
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
const local=settings(path.join(resources,'settings'),data.iid,project)
const exe=path.join(runtime,'Game/src-tauri/target/release/tun-game.exe')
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
      const original=fs.statSync(project).mtimeMs
      assert.equal(local.get(),null)
      await js('document.querySelector(".startPlaytest").click()')
      await until('!!document.querySelector(".runtimeApply")')
      assert.equal(fs.statSync(project).mtimeMs,original)
      assert.equal(await js('document.querySelector(".stopPlaytest").style.display'),'none')
      await js('document.querySelector(".runtimeExe").value='+JSON.stringify(exe))
      await js('document.querySelector(".runtimeApply").click()')
      assert.equal(await js('document.querySelector(".runtimeStatus").textContent'),'已保存到本机')
      assert.equal(local.get().exe,fs.realpathSync.native(exe))
      await js('document.querySelector("button.editProject").click()')
      await until('!document.querySelector(".runtimeApply")')
      await wait(500)
      console.log('PASS missing settings opens project panel before saving')
      for(let run=0;run<4;run++) {
        if(!run){
          win.focus()
          for(const type of ['keyDown','keyUp','keyDown','keyUp'])view.sendInputEvent({type,keyCode:'F6'})
        } else if(run===3) {
          win.focus()
          const point=await js('(()=>{const r=document.querySelector("canvas").getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()')
          view.sendInputEvent({type:'mouseMove',...point})
          await wait(200)
          view.sendInputEvent({type:'keyDown',keyCode:'Shift'})
          for(const type of ['keyDown','keyUp'])view.sendInputEvent({type,keyCode:'F6',modifiers:['shift']})
          view.sendInputEvent({type:'keyUp',keyCode:'Shift'})
        } else if(run===1) {
          win.focus()
          for(const type of ['keyDown','keyUp'])view.sendInputEvent({type,keyCode:'F5'})
        } else await js('document.querySelector(".startPlaytest").click()')
        await until('document.querySelector(".stopPlaytest").style.display!=="none"')
        assert.ok(await js('document.querySelector(".editProject")!=null'))
        console.log('PASS ready',run)
        if(!run) {
          assert.equal(JSON.parse(fs.readFileSync(project)).levels[0].layerInstances[0].gridTiles.find(t=>t.px.join()==='0,0').t,donor.t)
          require('node:child_process').execFileSync('node',['tests/playtest/inspect-window.mjs',profile,String(donor.px[0]+donor.px[1]*level.pxWid)],
            {timeout:15000,stdio:'inherit',windowsHide:true})
        }
        if(run===1){
          win.focus()
          view.sendInputEvent({type:'keyDown',keyCode:'Shift'})
          for(const type of ['keyDown','keyUp'])view.sendInputEvent({type,keyCode:'F5',modifiers:['shift']})
          view.sendInputEvent({type:'keyUp',keyCode:'Shift'})
        } else await js('document.querySelector(".stopPlaytest").click()')
        await until('document.querySelector(".stopPlaytest").style.display==="none"')
      }
      console.log('PASS desktop start, stop and restart')
      app.exit(0)
    }catch(e){ console.error(e); await js('require("electron").ipcRenderer.invoke("playtest:stop")'); app.exit(1) }
  })
})
setTimeout(()=>{console.error('timeout');app.exit(1)},90000).unref()
require('../../app/assets/main.js')
