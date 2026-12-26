// From the repository root, run the debug Electron build against a disposable map.
// app/node_modules/electron/dist/electron.exe tests/playtest/database.cjs D:/workspace-unity/proj.tun
const {app}=require('electron')
const fs=require('node:fs')
const path=require('node:path')
const {setTimeout:wait}=require('node:timers/promises')
const assert=require('node:assert/strict')
const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ldtkDatabase-'))
const runtime=path.resolve(process.argv[2])
const missing=process.argv.includes('--missing')
const play=process.env.MAP_DB_PLAYTEST==='1'
const profile=path.join(tmp,'runtime')
if(play){
  process.env.WEBVIEW2_USER_DATA_FOLDER=profile
  process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=0 --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader'
}
const project=path.join(tmp,'map.ldtk')
const database='game/database.json'
const {data,read,checkImage}=require('./rpg-atlas-fixture.cjs')(runtime,project,missing)
const originalDatabase=read(database)
assert.ok(originalDatabase?.actors.length)
app.setPath('userData',tmp)
const resources=path.join(tmp,'app')
fs.mkdirSync(resources)
for(const name of ['assets','extraFiles','node_modules'])
  fs.symlinkSync(path.resolve('app',name),path.join(resources,name),'junction')
app.getAppPath=()=>resources
process.argv=[process.execPath,project]
if(play){
  const {settings}=require('../../app/assets/playtest.cjs')
  settings(path.join(resources,'settings'),data.iid,project).set(
    path.join(runtime,'Game/src-tauri/target/release/tun-game.exe'),tmp)
}

app.on('browser-window-created',(_,win)=>{
  const view=win.webContents
  const js=expr=>view.executeJavaScript(expr)
  view.on('console-message',(_,severity,msg,line,src)=>{
    if(severity>=2)console.log(src,line,msg.slice(0,300))
  })
  view.once('did-finish-load',async()=>{
    if(!view.getURL().endsWith('app.html'))return
    const root='#rpgDatabase'
    const el=sel=>'[...document.querySelectorAll('+JSON.stringify(sel)+')].find(e=>e.getClientRects().length)'
    async function until(expr){
      for(let i=0;i<150;i++){
        if(await js(expr))return
        await wait(100)
      }
      throw Error('timeout '+expr+'\n'+await js('document.body.innerText.slice(-750)'))
    }
    async function click(selector){
      await until('!!'+el(selector))
      await js(el(selector)+'.click()')
    }
    const action=key=>click(root+' [data-db-action="'+key+'"]')
    const tab=key=>click(root+' [data-db-tab="'+key+'"]')
    const row=index=>click(root+' [data-db-row="'+index+'"]')
    const field=name=>el(root+' [name="'+name+'"]')
    const input=(name,value)=>js('(()=>{const n='+field(name)+'; n.value='+JSON.stringify(value)+'; n.dispatchEvent(new Event("input",{bubbles:true}))})()')
    const choose=(name,value)=>js('(()=>{const n='+field(name)+'; n.value='+JSON.stringify(value)+'; n.dispatchEvent(new Event("change",{bubbles:true}))})()')
    async function image(key,number){
      await click(root+' [data-db-image="'+key+'"]')
      const picker='dialog.db-image-picker[open]'
      const target=picker+' [data-image-id="'+number+'"]'
      const atlas=key==='portraitId'?'Portraits':'Actors'
      if(!missing) {
        await until('!!'+el(target))
        assert.equal(await js('document.querySelectorAll("dialog.db-image-picker[open] [data-image-id]").length'),240)
        checkImage(atlas,await js(el(target+' .db-image-sprite')+'.style.backgroundImage'))
        await click(target)
      }
      else {
        assert.equal(await js('!!'+el(target)),false)
        assert.ok((await js(el(picker+' .db-image-info')+'.textContent')).includes(atlas))
        await js(el(picker+' input')+'.value='+number)
        await click(picker+' [data-action="confirm-image"]')
      }
      await until('!'+el(picker))
    }
    async function capture(suffix=''){
      if(!process.env.MAP_DB_CAPTURE)return
      await wait(400)
      const rect=await js('(()=>{const r=document.querySelector("#rpgDatabase").getBoundingClientRect(); return {x:0,y:Math.round(r.y),width:Math.round(r.right),height:Math.round(r.height)}})()')
      fs.writeFileSync(process.env.MAP_DB_CAPTURE.replace(/\.png$/,suffix+'.png'),(await view.capturePage(rect)).toPNG())
    }
    const closed=()=>until('!'+el(root))
    async function open(){
      await click('button.editDatabase')
      await until('!!'+el(root))
      await tab('actors')
      await row(0)
      await until('!!'+field('hp'))
    }
    try {
      await until('!!'+el('button.editDatabase'))
      await wait(1000)
      await js('document.querySelector(".changelog .close")?.click()')
      await wait(500)
      await open()
      const originalName=await js(field('name')+'.value')
      await input('name','取消修改')
      await action('cancel')
      await closed()
      assert.deepEqual(read(database),originalDatabase,'cancel must not change the packed database')
      await open()
      assert.equal(await js(field('name')+'.value'),originalName)
      console.log('PASS database cancel and reopen')

      assert.equal(await js(field('strength')+'.value'),'')
      await input('name','虎卫')
      await input('hp','0')
      await action('apply')
      await until('!!'+el(root+' .db-status.db-error'))
      assert.deepEqual(read(database),originalDatabase,'an invalid draft must not change the packed database')
      await input('hp','42')
      await input('description','守卫村口的先锋，擅长火计。')
      await image('portraitId',6)
      await image('characterId',17)
      await image('battlerId',17)
      console.log(missing?'PASS missing RPG definitions ignore external images and allow ID input':'PASS all image pickers read registered ZIP images at custom paths')
      await tab('classes')
      await action('add')
      await input('name','先锋')
      await tab('weapons')
      await action('add')
      await input('name','长刀')
      await tab('system')
      assert.equal(await js(field('battleSeed')+'.value'),'')
      await input('gold','37')
      for(const id of ['enemies','troops','tilesets','events','display','terms','types','animations','states','armors']){
        await tab(id)
        assert.ok(await js('!!'+el(root+' .db-detail > *')))
        assert.equal(await js('!!'+el(root+' .db-error')),false,id)
      }
      await tab('items')
      await row(0)
      await input('name','铜钥匙')
      await tab('shops')
      await row(0)
      await tab('skills')
      await action('add')
      await input('name','火计')
      await action('copy')
      await action('delete')
      await action('confirm-delete')
      await tab('actors')
      await row(0)
      assert.equal(await js(field('hp')+'.value'),'42')
      await choose('classId','class_001')
      await choose('weaponId','weapon_001')
      await choose('skills','skill_001')
      await input('note','村庄守卫，初始队伍成员。')
      await js(el(root+' .db-search')+'.value="hero"')
      await js(el(root+' .db-search')+'.dispatchEvent(new Event("input"))')
      assert.ok(await js('!!'+el(root+' [data-db-row="0"]')))
      await js(el(root+' .db-search')+'.value=""')
      await js(el(root+' .db-search')+'.dispatchEvent(new Event("input"))')
      await capture()
      await action('apply')
      await until(el(root+' .db-status')+'?.textContent==="已应用"')
      const saved=read(database)
      assert.equal(saved.actors[0].name,'虎卫')
      assert.equal(saved.actors[0].hp,42)
      assert.equal(saved.actors[0].classId,saved.classes[0].id)
      assert.equal(saved.actors[0].weaponId,saved.weapons[0].id)
      assert.deepEqual(saved.actors[0].skills,[saved.skills[0].id])
      assert.equal(saved.actors[0].portraitId,6)
      assert.equal(saved.actors[0].characterId,17)
      assert.equal(saved.actors[0].battlerId,17)
      assert.equal(saved.gold,37)
      assert.equal(saved.items[0].name,'铜钥匙')
      assert.equal(saved.skills.length,1)
      assert.equal(saved.skills[0].name,'火计')
      assert.ok(saved.shops[0].items.includes(saved.items[0].id))
      const extracted=path.join(tmp,'saved-database.json')
      fs.writeFileSync(extracted,JSON.stringify(saved))
      const result=require('node:child_process').execFileSync('haxe',[
        '-cp',path.join(runtime,'Game','src'),'-cp','tests/playtest','--run','DatabaseRuntimeTest',extracted
      ],{encoding:'utf8',windowsHide:true,timeout:20000})
      console.log(result.trim())
      await input('name','放弃本次修改')
      await action('cancel')
      await closed()
      assert.deepEqual(read(database),saved)
      await open()
      assert.equal(await js(field('name')+'.value'),'虎卫')
      assert.equal(await js(field('hp')+'.value'),'42')
      console.log('PASS category switching, skill add/copy/delete, apply and reload')

      await tab('events')
      await action('events')
      await until('!!'+el('#rpgEvents[open]'))
      const library=label=>js('[...document.querySelectorAll("#rpgEvents button")].find(b=>b.textContent.trim()==='+JSON.stringify(label)+').click()')
      await library('新建')
      await library('编辑事件页')
      await until('!!'+el('#mapEventDialog[open]'))
      await js(el('#mapEventDialog [name="name"]')+'.value="公共问候"')
      await js(el('#mapEventDialog [name="name"]')+'.dispatchEvent(new Event("input"))')
      await click('#mapEventDialog [data-action=ok]')
      await until('!'+el('#mapEventDialog[open]'))
      await library('保存')
      await until('!'+el('#rpgEvents[open]'))
      assert.equal(read('game/events.json').events[0].name,'公共问候')
      assert.equal(await js(el(root+' [data-db-row="0"]')+'.lastChild.textContent'),'公共问候')
      console.log('PASS shared event library and page editor')

      await tab('entities')
      await click(root+' .entityList .create')
      const entityName=el(root+' input#eName')
      await until('!!'+entityName)
      await js('(()=>{const n='+entityName+'; n.value="DatabaseNpc"; n.dispatchEvent(new Event("change",{bubbles:true})); n.blur()})()')
      await until(entityName+'?.value==="DatabaseNpc"')
      await capture('-entities')
      await action('ok')
      await closed()
      await wait(500)
      const hasNpc=()=>read().defs.entities.some(e=>e.identifier==='DatabaseNpc')
      for(let i=0;i<30&&!hasNpc();i++)await wait(100)
      assert.ok(hasNpc(),'the entity definition should persist in the LDtk project')
      assert.equal(read(database).actors[0].name,'虎卫')
      console.log('PASS embedded entity creation, project save and database isolation')
      win.focus()
      for(const type of ['keyDown','keyUp'])view.sendInputEvent({type,keyCode:'E'})
      await until('!!'+el(root+' .entityList'))
      await tab('actors')
      if(win.isMaximized())win.unmaximize()
      win.setContentSize(900,680)
      await wait(550)
      const layout=await js('(()=>{const d=document.querySelector("#rpgDatabase");const p=d.querySelector(".db-detail");return [window.innerWidth,d.scrollWidth-d.clientWidth,p.scrollWidth-p.clientWidth,d.querySelector(".db-footer").getBoundingClientRect().bottom-window.innerHeight]})()')
      assert.ok(layout.slice(1).every(n=>n<=1),'overflow '+layout)
      await capture('-narrow')
      await action('cancel')
      await closed()
      console.log('PASS shortcut E and layout at width',layout[0])
      if(play){
        await wait(600)
        win.focus()
        for(const type of ['keyDown','keyUp'])view.sendInputEvent({type,keyCode:'F6'})
        await until('document.querySelector(".stopPlaytest").style.display!=="none"')
        require('node:child_process').execFileSync('node',[
          'tests/playtest/walk.mjs',profile,'database',data.iid,String(saved.gold)
        ],{timeout:25000,stdio:'inherit',windowsHide:true})
        await click('.stopPlaytest')
        await until('document.querySelector(".stopPlaytest").style.display==="none"')
      }
      app.exit(0)
    }catch(error){
      console.log(tmp,error)
      if(play)await js('require("electron").ipcRenderer.invoke("playtest:stop")')
      app.exit(1)
    }
  })
})
setTimeout(()=>{console.error('database smoke test timeout',tmp);app.exit(1)},90000).unref()
require('../../app/assets/main.js')
