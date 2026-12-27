'use strict'
// app/node_modules/electron/dist/electron.exe tests/playtest/database-v2.cjs D:/workspace-unity/proj.tun
// Optional MAP_DB_CAPTURE=<absolute path>.png also captures narrow and battle views.
const {app}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {setTimeout:wait}=require('node:timers/promises')
const zip=require('../../app/assets/project-zip.cjs')
const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ldtkDatabaseV2-'))
const project=path.join(tmp,'Campaign117.ldtk')
fs.copyFileSync(path.resolve(process.argv[2],'Arts/Maps/Campaign117.ldtk'),project)
app.setPath('userData',tmp)
const resources=path.join(tmp,'app')
fs.mkdirSync(resources)
for(const name of ['assets','extraFiles','node_modules'])
  fs.symlinkSync(path.resolve('app',name),path.join(resources,name),'junction')
app.getAppPath=()=>resources
process.argv=[process.execPath,project]

function snapshot(){
  const reader=zip.open(project)
  try{
    assert.equal(reader.manifest.version,2)
    const table=id=>JSON.parse(reader.read('game/'+id+'.json'))
    return {tables:table('runtime').tables,actors:table('actors/actors'),items:table('inventory/items'),
      start:table('system/new-game'),visuals:table('resources/actor-visuals'),
      loads:table('actors/loadouts'),weapons:table('inventory/weapons'),
      encounters:table('battle/encounters'),battles:table('battle/battles'),troops:table('battle/troops'),
      strings:table('text/ui-strings'),assignments:table('skills/assignments')}
  }finally{reader.close()}
}
const before=snapshot()
assert.equal(before.tables.length,58)
const counts = new Map()
const pack=zip.open(project)
try {
  for(const key of before.tables) {
    const data=JSON.parse(pack.read('game/'+key+'.json'))
    counts.set(key,data.rows?.length ?? 1)
  }
} finally { pack.close() }
const actor=before.actors.rows[168]
assert.equal(actor.id,'actor_168')
const chapter=(data,n)=>data.encounters.rows.find(r=>r.kind==='chapter' && r.chapter===n)
const enemyLoadout=data=>data.loads.rows.find(r=>r.actorId==='actor_012' && r.usage==='enemy')
const soldierStat='groups.0.stats.0'
assert.deepEqual(before.troops.rows,[])
let step='open Campaign117'
app.on('browser-window-created',(_,win)=>{
  const view=win.webContents
  win.setSkipTaskbar(true)
  win.setOpacity(0)
  view.setBackgroundThrottling(false)
  const js=expr=>view.executeJavaScript(expr)
  view.on('console-message',(_,severity,msg,line,src)=>{
    if(severity>=2)console.log(src,line,msg.slice(0,300))
  })
  view.once('did-finish-load',async()=>{
    if(!view.getURL().endsWith('app.html'))return
    const root='#rpgDatabase'
    const el=sel=>'[...document.querySelectorAll('+JSON.stringify(sel)+')].find(e=>e.getClientRects().length)'
    async function until(expr){
      for(let i=0;i<160;i++){
        if(await js(expr))return
        await wait(100)
      }
      throw Error('timeout '+expr+'\n'+await js('document.body.innerText.slice(-750)'))
    }
    async function click(sel){
      await until('!!'+el(sel))
      await js(el(sel)+'.click()')
    }
    const table=id=>click(root+' .db-nav [data-db-table="'+id+'"]')
    const enemies=()=>click(root+' .db-nav [data-db-tab="enemies"]')
    const action=id=>click(root+' [data-db-action="'+id+'"]')
    const row=index=>click(root+' .db-row[data-db-row="'+index+'"]')
    const rowText=index=>js(el(root+' .db-row[data-db-row="'+index+'"]')+'.textContent')
    const field=name=>el(root+' .db-detail [name="'+name+'"]')
    const value=name=>js(field(name)+'.value')
    const input=(element,v)=>js('((n,v)=>{n.value=v;n.dispatchEvent(new Event("input",{bubbles:true}))})('+element+','+JSON.stringify(v)+')')
    const choose=(name,v)=>js('((n,v)=>{n.value=v;n.dispatchEvent(new Event("change",{bubbles:true}))})('+field(name)+','+JSON.stringify(v)+')')
    const cancel=async()=>{await action('cancel');await until('!'+el(root))}
    async function open(){
      await click('button.editDatabase')
      await until('!!'+el(root+' .db-nav [data-db-tab="actors"]'))
      await table('actors/actors')
      await row(168)
      await until('!!'+field('stats.strength'))
    }
    async function layout(suffix=''){
      await wait(450)
      const rect=await js(`(()=>{
        const db=document.querySelector('#rpgDatabase')
        const cells=['.db-nav','.db-records','.db-detail'].map(s=>db.querySelector(s))
        const bounds=cells.map(c=>c.getBoundingClientRect())
        const box=db.getBoundingClientRect()
        return {columns:bounds.every((r,i)=>r.width>0 && r.height>0 && (!i || bounds[i-1].right<=r.left+1)),
          overflow:Math.max(...[db,...cells].map(c=>c.scrollWidth-c.clientWidth),db.querySelector('.db-footer').getBoundingClientRect().bottom-innerHeight),
          crop:{x:0,y:Math.round(box.y),width:Math.round(box.right),height:Math.round(box.height)}}
      })()`)
      if(process.env.MAP_DB_CAPTURE)
        fs.writeFileSync(process.env.MAP_DB_CAPTURE.replace(/\.png$/i,suffix+'.png'),(await view.capturePage(rect.crop)).toPNG())
      assert.ok(rect.columns && rect.overflow<=1,'invalid three-column layout '+JSON.stringify(rect))
    }
    try{
      await until('!!'+el('button.editDatabase'))
      await wait(1200)
      await js('document.querySelector(".changelog .close")?.click()')
      if(win.isMaximized())win.unmaximize()
      win.setContentSize(1340,860)
      await wait(500)
      await open()
      step='actor form and search'
      assert.equal(await value('name'),actor.name)
      assert.equal(await value('stats.strength'),String(actor.stats.strength))
      assert.ok(await js('!!'+el(root+' .db-image[data-db-image="portraitId"]')))
      await layout()
      const filter=el(root+' .db-filter input')
      await input(filter,'开局状态')
      assert.equal(await js('!!'+el(root+' [data-db-tab="actors"]')),false)
      assert.ok(await js('!!'+el(root+' [data-db-table="system/new-game"]')))
      await input(filter,'')
      const search=el(root+' .db-search')
      await input(search,actor.id)
      assert.deepEqual(await js('[...document.querySelectorAll("#rpgDatabase .db-row")].map(b=>b.dataset.dbRow)'),['168'])
      await input(search,'')
      await row(168)
      await click(root+' .db-nav [data-db-tab=shops]')
      await layout('-shops')
      await table('system/new-game')
      await layout('-opening')
      await table('actors/actors')
      await input(field('name'),'放弃修改')
      await table('system/new-game')
      await input(field('gold'),42)
      await input(field('commanderName'),'取消测试')
      await choose('startId','village')
      await choose('formation.0','actor_169')
      assert.equal(await value('formation.1'),'actor_168')
      await click(root+' [data-db-path="party.1"] > summary')
      await until('!!'+field('party.1.soldiers'))
      assert.equal(await value('party.1.soldiers'),String(before.start.data.defaults.soldiers))
      step='cancel changes to enemy and formation drafts'
      await table('battle/troops')
      await action('goto-enemies')
      assert.equal(await js('document.querySelectorAll("#rpgDatabase .db-row").length'),216)
      assert.equal(await value('id'),'actor_001')
      assert.match(await rowText(0),/海贼/)
      assert.match(await rowText(11),/张角/)
      assert.equal(await value('encounterChapter'),'1')
      assert.equal(await js('!!'+el(root+' .db-status.db-error')),false)
      assert.equal(await value('troopCounts.1'),String(chapter(before,1).troopCounts[1]))
      assert.equal(await value(soldierStat),String(chapter(before,1).groups[0].stats[0]))
      await layout('-soldier')
      await input(field(soldierStat),88)
      await row(11)
      assert.equal(await value('id'),'actor_012')
      assert.equal(await value('stats.strength'),String(before.actors.rows[12].stats.strength))
      assert.equal(await value('weaponIndex'),String(enemyLoadout(before).weaponIndex))
      await layout('-enemy')
      await input(field('stats.strength'),89)
      await input(field('weaponIndex'),7)
      await table('battle/battles')
      await row(0)
      assert.match(await rowText(0),/张梁/)
      assert.match(await rowText(0),/兵士/)
      assert.equal(await js('document.querySelectorAll("#rpgDatabase .db-member[data-enemy-id=actor_004]").length'),2)
      assert.equal(await js('document.querySelectorAll("#rpgDatabase .db-member:disabled").length'),2)
      await layout('-troop')
      await choose('memberSlots.3','actor_013')
      assert.equal(await value('memberSlots.3'),'actor_013')
      await click(root+' .db-member[data-enemy-id=actor_013]')
      assert.equal(await value('id'),'actor_013')
      await table('battle/rift-troops')
      await row(3)
      assert.match(await rowText(3),/第8章兵士/)
      await click(root+' .db-member:last-child')
      assert.equal(await value('id'),'actor_004')
      assert.equal(await value('encounterChapter'),'8')
      assert.equal(await value('groups.3.stats.0'),String(chapter(before,8).groups[3].stats[0]))
      await table('actors/actors')
      assert.equal(await value('name'),'放弃修改','the enemy list keeps its own row selection')
      await row(12)
      assert.equal(await value('stats.strength'),'89')
      assert.equal(await value('weaponIndex'),'7')
      await row(168)
      assert.equal(await value('name'),'放弃修改')
      await cancel()
      assert.deepEqual(snapshot(),before,'cancel must leave the packed tables untouched')
      await open()
      assert.equal(await value('name'),actor.name)
      console.log('PASS actor form, search and cancel across tables')

      step='copy, remove and validate'
      await action('copy')
      assert.notEqual(await value('id'),actor.id)
      await action('delete')
      await action('confirm-delete')
      await row(168)
      await input(field('stats.strength'),300)
      await action('apply')
      await until('!!'+el(root+' .db-status.db-error'))
      assert.deepEqual(snapshot(),before)
      await input(field('stats.strength'),actor.stats.strength)
      for(const id of before.tables){
        step='render '+id
        await table(id)
        const result=await js(`(()=>{
          const db=document.querySelector('#rpgDatabase')
          return {error:db.querySelector('.db-status.db-error')?.textContent,count:db.querySelectorAll('.db-list .db-row').length,
            content:!!db.querySelector('.db-detail :is(input,select,textarea,details,.db-notice,.db-empty)'),
            popup:!!document.querySelector('dialog.split-tables[open]'),
            launcher:!!db.querySelector('[data-db-action="split-tables"]')}
        })()`)
        assert.ok(!result.error && result.content && !result.popup && !result.launcher,id+' '+JSON.stringify(result))
        assert.equal(result.count,counts.get(id),id+' must show its source row count')
      }
      console.log('PASS all '+before.tables.length+' tables inside the database panel')
      await table('actors/classes')
      await action('goto-assignments')
      assert.equal(await js('document.querySelectorAll("#rpgDatabase .db-row").length'),256)
      await table('skills/states')
      await action('goto-rules')
      assert.ok(await js('!!'+el(root+' [data-db-path="limits"]')+' || !!'+field('limits.detoxDuration')))
      await table('battle/formations')
      assert.match(await rowText(1),/鹤翼阵/)
      step='chapter-specific soldier stats, shared enemy drafts and fixed battle slots'
      await enemies()
      await row(0)
      await choose('encounterChapter','2')
      assert.equal(await value(soldierStat),String(chapter(before,2).groups[0].stats[0]))
      await input(field(soldierStat),57)
      await choose('encounterChapter','1')
      assert.equal(await value(soldierStat),String(chapter(before,1).groups[0].stats[0]))
      for(const [index,name] of [[1,'山贼'],[2,'盗贼']]){
        await row(index)
        assert.ok((await rowText(index)).includes(name))
        await choose('encounterChapter','2')
        assert.equal(await value(soldierStat),'57',name+' must share chapter 2 stats with 海贼')
      }
      await row(11)
      await input(field('stats.strength'),98)
      await input(field('weaponIndex'),6)
      await table('battle/battles')
      await row(0)
      await choose('memberSlots.3','actor_012')
      assert.equal(await value('memberSlots.3'),'actor_012')
      assert.deepEqual(snapshot(),before,'enemy drafts must not write through to the project')
      step='apply actor, item and new game edits'
      await table('actors/actors')
      await row(168)
      await input(field('name'),'玄德测试')
      await input(field('stats.strength'),151)
      await click(root+' [data-db-image="portraitId"]')
      await click('dialog.db-image-picker[open] [data-image-id="169"]')
      await choose('slotItems.weapon','item_065')
      await choose('skillIds','skill_001')
      await table('inventory/weapons')
      await row(1)
      assert.equal(await value('itemId'),'item_065')
      await input(field('attack'),38)
      await table('inventory/items')
      await row(65)
      assert.equal(await value('attack'),'38')
      await input(field('price'),123)
      await table('system/new-game')
      await input(field('gold'),37)
      await input(field('commanderName'),'仁德')
      await choose('formation.0','actor_170')
      await click(root+' [data-db-path="party.0"] > summary')
      await until('!!'+field('party.0.soldiers'))
      await input(field('party.0.soldiers'),350)
      await click(root+' [data-db-tab="entities"]')
      await until('!!'+el(root+' .entityList'))
      await click(root+' [data-db-tab="tilesets"]')
      await until('!!'+el(root+' .db-tilesets'))
      await table('actors/actors')
      await row(168)
      assert.equal(await value('stats.strength'),'151')
      assert.deepEqual(snapshot(),before,'switching tabs must not apply drafts')
      await action('apply')
      await until(el(root+' .db-status')+'?.textContent==="已应用"')
      const saved=snapshot()
      const expected=JSON.parse(JSON.stringify(before))
      chapter(expected,2).groups[0].stats[0]=57
      expected.actors.rows[12].stats.strength=98
      enemyLoadout(expected).weaponIndex=6
      expected.battles.rows[0].memberSlots[3]='actor_012'
      expected.actors.rows[168].name='玄德测试'
      expected.actors.rows[168].stats.strength=151
      expected.actors.rows[168].skillIds.push('skill_001')
      expected.visuals.rows.find(r=>r.id===actor.visualId).portraitId=169
      expected.loads.rows.find(r=>r.actorId===actor.id && r.usage==='enemy').slotItems.weapon='item_065'
      expected.weapons.rows[1].attack=38
      expected.items.rows[65].price=123
      expected.start.data.gold=37
      expected.start.data.party[0].soldiers=350
      expected.start.data.party[0].minimumSoldiers=350
      expected.start.data.formation=['actor_170','actor_169','actor_168']
      expected.strings.rows.find(r=>r.sourceKey==='commander').text='仁德'
      assert.deepEqual(saved,expected,'apply must preserve the nested data outside the edited fields')
      step='reopen saved tables at narrow width'
      await cancel()
      await open()
      assert.equal(await value('name'),'玄德测试')
      assert.equal(await value('stats.strength'),'151')
      win.setContentSize(900,680)
      await layout('-narrow')
      await enemies()
      await row(11)
      assert.equal(await value('stats.strength'),'98')
      assert.equal(await value('weaponIndex'),'6')
      await layout('-enemy-narrow')
      await row(0)
      await choose('encounterChapter','2')
      assert.equal(await value(soldierStat),'57')
      await table('battle/battles')
      await row(0)
      assert.equal(await value('memberSlots.3'),'actor_012')
      assert.deepEqual(saved.battles.rows[0].memberSlots,['actor_014','actor_004','actor_004','actor_012',0])
      assert.deepEqual(saved.troops,before.troops)
      console.log('PASS V2 soldiers, enemy officers, shared drafts and fixed battle members')
      await table('inventory/items')
      await row(65)
      assert.equal(await value('price'),'123')
      await table('system/new-game')
      assert.equal(await value('gold'),'37')
      assert.equal(await value('commanderName'),'仁德')
      assert.equal(await value('formation.0'),'actor_170')
      await click(root+' [data-db-path="party.0"] > summary')
      await until('!!'+field('party.0.soldiers'))
      assert.equal(await value('party.0.soldiers'),'350')
      await cancel()
      console.log('PASS cross-table apply, reopen and narrow layout')
      step='V2 visual event editors'
      await require('./event-editing-v2.cjs')({win,view,js,project,el,until,click,input,table,row,action,cancel})
      step='V2 shops, menus and animation resources'
      await require('./catalog-v2.cjs')({win,view,js,project,el,until,click,input,table,row,action,cancel,layout,value,field,choose})
      fs.unlinkSync(project)
      app.exit(0)
    }catch(error){
      console.error(step,tmp,error.stack||error)
      app.exit(1)
    }
  })
})
setTimeout(()=>{console.error('database v2 timeout',step,tmp);app.exit(1)},120000).unref()
require('../../app/assets/main.js')
