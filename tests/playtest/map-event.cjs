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
const profile=path.join(tmp,'runtime')
process.env.WEBVIEW2_USER_DATA_FOLDER=profile
process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=0 --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader'
data.levels=[level]
data.externalLevels=process.env.MAP_EVENT_EXTERNAL==='1'
if(data.externalLevels){
  fs.mkdirSync(path.join(tmp,'map'))
  fs.writeFileSync(path.join(tmp,'map/place_127.ldtkl'),JSON.stringify(level))
  data.levels=[{...level,layerInstances:null,externalRelPath:'map/place_127.ldtkl'}]
}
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
local.set(exe,tmp)
app.on('browser-window-created',(_,win)=>{
  const view=win.webContents
  const js=code=>view.executeJavaScript(code)
  view.on('console-message',(_,severity,msg,line,src)=>{if(severity>=2)console.log(src,line,msg.slice(0,300))})
  view.once('did-finish-load',async()=>{
    if(!view.getURL().endsWith('app.html'))return
    async function until(expr){
      for(let i=0;i<150;i++){
        if(await js(expr))return
        const fail=await js('document.querySelector("#mapEventDialog .me-error")?.textContent')
        if(fail)throw Error(fail)
        await wait(200)
      }
      throw Error(expr+' timeout: '+await js('document.body.innerText.slice(-650)'))
    }
    try {
      await until('!!document.querySelector(".startPlaytest")')
      await wait(1000)
      await js('document.querySelector(".changelog .close")?.click()')
      await wait(500)
      const dialog='#mapEventDialog'
      const read=()=>{
        const doc=JSON.parse(fs.readFileSync(project))
        const l=doc.levels[0]
        if(l.externalRelPath)l.layerInstances=JSON.parse(fs.readFileSync(path.join(tmp,l.externalRelPath))).layerInstances
        return doc
      }
      const sidecar=path.join(tmp,'game/events.json')
      const saved=()=>JSON.parse(fs.readFileSync(sidecar))
      const entities=()=>read().levels[0].layerInstances.find(l=>l.__identifier==='Events').entityInstances
      const element=s=>'document.querySelector('+JSON.stringify(s)+')'
      const click=s=>js(element(s)+'.click()')
      const checkWindow=async selector=>{
        const style=await js(`(()=>{
          const dialog=${element(selector)}
          return {scheme:getComputedStyle(dialog).colorScheme,overflow:dialog.scrollWidth-dialog.clientWidth}
        })()`)
        assert.equal(style.scheme,'dark',selector)
        assert.ok(style.overflow<=1,selector+' overflows horizontally')
      }
      const action=s=>click(dialog+' [data-action="'+s+'"]')
      const input=(name,value)=>js('(()=>{const e='+element(dialog+' [name="'+name+'"]')+';e.value='+JSON.stringify(value)+';e.dispatchEvent(new Event("input"))})()')
      const point=await js('(()=>{const r=document.querySelector("canvas").getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()')
      const mapClick=async()=>{
        win.focus()
        view.sendInputEvent({type:'mouseMove',...point})
        await wait(150)
        for(const type of ['mouseDown','mouseUp'])view.sendInputEvent({type,button:'left',clickCount:1,...point})
        await until('!!document.querySelector("#mapEventDialog[open]")')
      }
      const closed=()=>until('!document.querySelector("#mapEventDialog")')
      const original=fs.readFileSync(project,'utf8')
      await click('.mapEventMode')
      assert.equal(await js(element('.mapEventMode')+'.getAttribute("aria-pressed")'),'true')
      await mapClick()
      for(const type of ['keyDown','keyUp'])view.sendInputEvent({type,keyCode:'Escape'})
      await closed()
      assert.equal(await js(element('.mapEventMode')+'.getAttribute("aria-pressed")'),'true')
      assert.equal(fs.readFileSync(project,'utf8'),original)
      assert.ok(!fs.existsSync(sidecar))
      await mapClick()
      const location=await js(element('.me-location')+'.textContent')
      const grid=location.match(/\((\d+), (\d+)\)/).slice(1).map(Number)
      console.log('PASS cancel, target',location)
      await input('name','村民')
      await input('note','对话测试')
      await action('new-page')
      await action('copy-page')
      await action('paste-page')
      assert.equal(await js('document.querySelectorAll("#mapEventDialog [data-page]").length'),3)
      await action('delete-page')
      await action('delete-page')
      await action('graphic')
      await checkWindow('.me-popup[open]')
      await click('[data-character="17"]')
      await click('.map-commands-add')
      await checkWindow('dialog.map-commands-editor[open]')
      await js(element('dialog.map-commands-editor textarea[name=text]')+'.value="地图事件测试"')
      await click('.map-commands-confirm')
      await until('!!document.querySelector(".map-commands-row[data-type=ShowText]")')
      await wait(400)
      await checkWindow(dialog)
      const background=s=>js('getComputedStyle('+element(s)+').backgroundColor')
      const selection=await background('.me-tab-strip [aria-selected=true]')
      assert.equal(await background('.map-commands-row.is-selected'),selection)
      assert.notEqual(await background('.map-commands-list'),selection)
      if(process.env.MAP_EVENT_CAPTURE) fs.writeFileSync(process.env.MAP_EVENT_CAPTURE,(await view.capturePage()).toPNG())
      await action('apply')
      await until('document.querySelector("#mapEventDialog .me-status")?.textContent==="更改已应用"')
      assert.equal(entities().length,1)
      const event=entities()[0]
      assert.deepEqual(event.__grid,grid)
      assert.equal(event.__identifier,'MapEvent')
      assert.equal(read().defs.tilesets.find(t=>t.identifier==='Actors').relPath,'atlas/actors.png')
      assert.equal(saved().bindings[event.iid],saved().events[0].id)
      console.log('PASS apply',grid)
      await input('note','修改备注')
      await action('ok')
      await closed()
      assert.equal(entities().length,1)
      assert.equal(saved().events.length,1)
      assert.equal(saved().events[0].note,'修改备注')
      assert.equal(saved().events[0].pages[0].graphic.characterId,17)
      const terrain=l=>l.layerInstances.find(t=>t.__identifier==='Terrain').gridTiles.map(t=>[t.px,t.t,t.f]).sort()
      assert.deepEqual(terrain(read().levels[0]),terrain(level))
      if(process.env.MAP_EVENT_CAPTURE) {
        await wait(400)
        fs.writeFileSync(process.env.MAP_EVENT_CAPTURE+'.map.png',(await view.capturePage()).toPNG())
      }
      await mapClick()
      assert.equal(await js(element(dialog+' [name=name]')+'.value'),'村民')
      await input('name','取消修改')
      await action('cancel')
      await closed()
      assert.equal(saved().events[0].name,'村民')
      console.log('PASS first layer, graphics, pages, Apply, reopen and unchanged terrain',grid)
      win.focus()
      view.sendInputEvent({type:'mouseMove',x:point.x+9,y:point.y})
      await wait(120)
      view.sendInputEvent({type:'keyDown',keyCode:'Shift'})
      view.sendInputEvent({type:'mouseMove',...point,modifiers:['shift']})
      for(const type of ['keyDown','keyUp'])view.sendInputEvent({type,keyCode:'F6',modifiers:['shift']})
      view.sendInputEvent({type:'keyUp',keyCode:'Shift'})
      await until('document.querySelector(".stopPlaytest").style.display!=="none"')
      require('node:child_process').execFileSync('node',['tests/playtest/walk.mjs',profile,'map-event',data.iid,...grid.map(String)],{timeout:25000,stdio:'inherit',windowsHide:true})
      await js('document.querySelector(".stopPlaytest").click()')
      await until('document.querySelector(".stopPlaytest").style.display==="none"')
      await wait(500)
      await mapClick()
      await action('delete')
      await action('confirm-delete')
      await closed()
      assert.equal(entities().length,0)
      assert.deepEqual(saved().bindings,{})
      assert.deepEqual(saved().events,[])
      win.focus()
      await wait(250)
      for(const type of ['keyDown','keyUp'])view.sendInputEvent({type,keyCode:'Escape'})
      await until('document.querySelector("[data-tool=draw]").getAttribute("aria-pressed")==="true"')
      console.log('PASS Shift+F6, event execution, delete and Esc')
      app.exit(0)
    }catch(e){ console.log(tmp,e);console.log(await js('document.body.innerText.slice(-480)')); await js('require("electron").ipcRenderer.invoke("playtest:stop")'); await wait(150);app.exit(1) }
  })
})
setTimeout(()=>{console.error('timeout');app.exit(1)},90000).unref()
require('../../app/assets/main.js')
