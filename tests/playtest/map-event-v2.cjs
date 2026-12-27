'use strict'
// node app/node_modules/electron/cli.js tests/playtest/map-event-v2.cjs D:/workspace-unity/proj.tun
require('./electron-output.cjs')
const {app} = require('electron')
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const {setTimeout:wait} = require('node:timers/promises')
const zip = require('../../app/assets/project-zip.cjs')
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ldtkMapEventV2-'))
const project = path.join(tmp,'map.ldtk')
const events = 'game/events/map-events.json'

// Retain the real entity and layer definitions, tilesets and V2 reference
// tables. One level with an empty Events layer gives a deterministic click.
const source = zip.open(path.resolve(process.argv[2],'Arts/Maps/Campaign117.ldtk'))
try {
  const data = JSON.parse(source.read(source.project))
  const header = data.levels.find(l=>l.identifier==='place_127')
  const level = JSON.parse(source.read(header.externalRelPath))
  const game = source.manifest.game
  const runtime = JSON.parse(source.read(game))
  data.levels = [header]
  data.backupOnSave = false
  data.customCommands = []
  header.__neighbours = level.__neighbours = []
  level.layerInstances.find(l=>l.__identifier==='Events').entityInstances = []
  runtime.startLevelIid = header.iid
  const entries = new Map([[source.project,JSON.stringify(data)],
    [header.externalRelPath,JSON.stringify(level)],[game,JSON.stringify(runtime)]])
  for (const td of data.defs.tilesets) if (td.relPath) entries.set(td.relPath,source.raw(td.relPath))
  for (const table of runtime.tables) {
    const name = 'game/'+table+'.json'
    if (table==='system/new-game') {
      const start = JSON.parse(source.read(name))
      delete start.data.startId
      start.data.returnPoints = []
      entries.set(name,JSON.stringify(start))
    } else entries.set(name,name===events ? JSON.stringify({version:1,rows:[]}) : source.raw(name))
  }
  zip.pack(project,entries,{format:'ldtk-zip',version:2,project:source.project,game,rpgTilesets:true})
} finally { source.close() }

function saved() {
  const reader = zip.open(project)
  try {
    assert.equal(reader.manifest.version,2)
    assert.ok(!reader.names().includes('game/events.json'))
    const header = JSON.parse(reader.read(reader.project)).levels[0]
    const layers = JSON.parse(reader.read(header.externalRelPath)).layerInstances
    const entities = layers.find(l=>l.__identifier==='Events').entityInstances
    const rows = JSON.parse(reader.read(events)).rows
    assert.deepEqual(entities.map(e=>e.iid),rows.map(r=>r.entityIid))
    return {entities,rows}
  } finally { reader.close() }
}

app.setPath('userData',tmp)
const resources = path.join(tmp,'app')
fs.mkdirSync(resources)
for (const name of ['assets','extraFiles','node_modules'])
  fs.symlinkSync(path.resolve('app',name),path.join(resources,name),'junction')
app.getAppPath = ()=>resources
process.argv = [process.execPath,project]
let step = 'load single V2 level'
app.on('browser-window-created',(_,win)=>{
  win.setSkipTaskbar(true)
  win.setOpacity(0)
  const view = win.webContents
  view.setBackgroundThrottling(false)
  const js = code=>view.executeJavaScript(code)
  view.on('console-message',(_,severity,msg,line,src)=>{ if(severity>=2) console.log(src,line,msg.slice(0,300)) })
  view.once('did-finish-load',async()=>{
    if (!view.getURL().endsWith('app.html')) return
    const dialog = '#mapEventDialog'
    const el = s=>'document.querySelector('+JSON.stringify(s)+')'
    async function until(expr) {
      for (let i=0;i<160;i++) {
        if (await js(expr)) return
        const error = await js(el(dialog+' .me-error')+'?.textContent')
        if (error) throw Error(error)
        await wait(100)
      }
      throw Error('timeout '+expr+'\n'+await js('document.body.innerText.slice(-660)'))
    }
    async function click(s) {
      await until('!!'+el(s))
      await js(el(s)+'.click()')
    }
    const action = name=>click(dialog+' [data-action="'+name+'"]')
    const input = (selector,v)=>js('((n,v)=>{n.value=v;n.dispatchEvent(new Event("input",{bubbles:true}))})('+el(selector)+','+JSON.stringify(v)+')')
    const closed = ()=>until('!'+el(dialog))
    try {
      await until('!!'+el('.mapEventMode'))
      await wait(1100)
      await js('document.querySelector(".changelog .close")?.click()')
      await wait(500)
      await click('.mapEventMode')
      await until(el('.mapEventMode')+'.getAttribute("aria-pressed")==="true"')
      const point = await js('(()=>{const r=document.querySelector("canvas#webgl").getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()')
      async function mapClick() {
        win.focus()
        view.sendInputEvent({type:'mouseMove',...point})
        await wait(180)
        for (const type of ['mouseDown','mouseUp']) view.sendInputEvent({type,...point,button:'left',clickCount:1})
        await until('!!'+el(dialog+'[open].v2-event'))
        assert.equal(await js('!!'+el('dialog.split-tables[open]')),false)
      }
      step = 'cancel creation on an empty cell'
      const original = fs.readFileSync(project)
      await mapClick()
      await action('cancel')
      await closed()
      assert.ok(original.equals(fs.readFileSync(project)))
      assert.equal(saved().rows.length,0)

      step = 'name, graphic, instruction and copied pages'
      await mapClick()
      const where = await js(el(dialog+' .me-location')+'.textContent')
      const grid = where.match(/\((\d+), (\d+)\)/).slice(1).map(Number)
      await input(dialog+' [name=name]','楼桑村村民')
      await action('graphic')
      await click(dialog+' [data-character="17"]')
      await click(dialog+' .map-commands-add')
      const command = 'dialog.map-commands-editor[open]'
      await until('!!'+el(command+' textarea[name=text]'))
      await input(command+' textarea[name=text]','地图事件测试')
      await click(command+' .map-commands-confirm')
      await until('!!'+el(dialog+' .map-commands-row[data-type=ShowText]'))
      await action('copy-page')
      await action('new-page')
      await action('paste-page')
      assert.equal(await js('document.querySelectorAll("#mapEventDialog [data-page]").length'),3)
      await click(dialog+' [data-page="1"]')
      await action('delete-page')
      await js('((el)=>{el.value="PlayerStep";el.dispatchEvent(new Event("change",{bubbles:true}))})('+el(dialog+' [name=trigger]')+')')
      await until('!!'+el(dialog+' [name=chanceOneIn]'))
      await input(dialog+' [name=chanceOneIn]','4')
      if (process.env.MAP_EVENT_CAPTURE) {
        await wait(180)
        fs.writeFileSync(process.env.MAP_EVENT_CAPTURE,(await view.capturePage()).toPNG())
      }
      step = 'apply entity and event, then update the same IID'
      await action('apply')
      await until(el(dialog+' .me-status')+'?.textContent==="更改已应用"')
      const added = saved()
      assert.equal(added.rows.length,1)
      assert.equal(added.entities[0].__identifier,'MapEvent')
      assert.deepEqual(added.entities[0].__grid,grid)
      const event = added.rows[0]
      assert.equal(event.name,'楼桑村村民')
      assert.equal(event.pages.length,2)
      const {range,...page} = event.pages[0]
      assert.equal(range,'self')
      assert.deepEqual(event.pages[1],{...page,trigger:'PlayerStep',chanceOneIn:4})
      assert.equal(event.pages[0].graphic.characterId,17)
      assert.equal(event.pages[0].commands[0].text,'地图事件测试')
      await input(dialog+' [name=note]','仅改备注')
      await action('ok')
      await closed()
      assert.deepEqual(saved().rows,[{...event,note:'仅改备注'}])
      console.log('PASS V2 empty cell, cancel, command, graphic, copy pages and repeated save',where)

      step = 'reopen, cancel editing, then delete both records'
      await mapClick()
      assert.equal(await js(el(dialog+' [name=name]')+'.value'),event.name)
      assert.equal(await js(el(dialog+' [name=note]')+'.value'),'仅改备注')
      await input(dialog+' [name=name]','应放弃')
      await action('cancel')
      await closed()
      assert.equal(saved().rows[0].name,event.name)
      await mapClick()
      await action('delete')
      await action('confirm-delete')
      await closed()
      assert.deepEqual(saved(),{entities:[],rows:[]})
      console.log('PASS V2 map reopen, discard and delete in sync')
      fs.unlinkSync(project)
      app.exit(0)
    } catch(error) {
      console.error(step,tmp,error.stack||error)
      app.exit(1)
    }
  })
})
setTimeout(()=>{console.error('V2 map event timeout',step,tmp);app.exit(1)},90000).unref()
require('../../app/assets/main.js')
