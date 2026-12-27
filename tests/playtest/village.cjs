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
const source=path.join(runtime,'Game/build/village')
const project=path.join(tmp,'map.ldtk')
const data=JSON.parse(fs.readFileSync(path.join(source,'fixture.ldtk')))
data.levels.reverse()
const profile=path.join(tmp,'runtime')
process.env.WEBVIEW2_USER_DATA_FOLDER=profile
process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=0 --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader'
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
      const click=label=>js('Array.from(document.querySelectorAll("#rpgEvents button")).find(b=>b.textContent==='+JSON.stringify(label)+').click()')
      await js('document.querySelector(".rpgEvents").click()')
      await until('!!document.querySelector("#rpgEvents")')
      await click(process.env.TUN_MERCHANT?'商战示例':'村庄模板')
      await click('保存')
      await wait(500)
      const before=await js("window.ldtkPlaytestView()")
      assert.equal(before.level,data.levels[0].iid)
      for(const phase of process.env.TUN_MERCHANT?['merchant']:['save','restore']){
      win.focus()
      for(const type of ['keyDown','keyUp'])view.sendInputEvent({type,keyCode:'F6'})
      await until('document.querySelector(".stopPlaytest").style.display!=="none"')
      require('node:child_process').execFileSync('node',['tests/playtest/walk.mjs',profile,phase,data.iid],{timeout:55000,stdio:'inherit',windowsHide:true})
      await js('document.querySelector(".stopPlaytest").click()')
      await until('document.querySelector(".stopPlaytest").style.display==="none"')
      await wait(1300)
      assert.deepEqual(await js("window.ldtkPlaytestView()"),before)
      console.log('PASS village F6, unchanged editor view',phase,before)
      }
      app.exit(0)
    }catch(e){ console.error(e); await js('require("electron").ipcRenderer.invoke("playtest:stop")'); app.exit(1) }
  })
})
setTimeout(()=>{console.error('timeout');app.exit(1)},90000).unref()
require('../../app/assets/main.js')
