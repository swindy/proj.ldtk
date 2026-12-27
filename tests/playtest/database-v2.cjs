'use strict'
// node app/node_modules/electron/cli.js tests/playtest/database-v2.cjs D:/workspace-unity/proj.tun
// Optional MAP_DB_CAPTURE=<absolute path>.png also captures narrow and battle views.
require('./electron-output.cjs')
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
assert.equal(before.tables.length,59)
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
assert.equal(before.troops.rows.length,367)
const troop=before.troops.rows[0]
assert.ok(troop.members.length)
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
    const action=id=>click(root+' [data-db-action="'+id+'"]')
    const records=root+' .db-records ul.niceList.db-list li.db-row'
    const active=records+'.is-selected.active'
    const recordCount=()=>js('document.querySelectorAll('+JSON.stringify(records)+').length')
    async function menu(id){
      if(id==='cut')await js(el(active)+'.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}))')
      else await click(active+' [data-db-action="menu"]')
      const option='.window.contextMenu [data-db-action="'+id+'"]'
      await until('!!'+el(option))
      if(process.env.MAP_DB_CAPTURE && id==='copy')await layout('-record-menu')
      await click(option)
      await until('!'+el(option))
    }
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
      assert.equal(await js(el(root+' .db-image[data-db-image="characterId"]')+'.disabled'),false)
      assert.equal(await recordCount(),before.actors.rows.length)
      assert.equal(await js(el(active)+'.dataset.dbRow'),'168')
      assert.equal(await js('!!'+el(root+' [data-db-action="copy"]')),false)
      assert.ok(await js(el(root+' .db-records [data-db-action=add]')+'.getBoundingClientRect().bottom <= '+
        el(root+' input.db-search')+'.getBoundingClientRect().top'))
      await layout()
      const filter=el(root+' .db-filter input')
      await input(filter,'试玩读取')
      assert.equal(await js('document.querySelectorAll("#rpgDatabase .db-nav [data-db-table]:not([hidden])").length'),12)
      await input(filter,'开局状态')
      assert.equal(await js('!!'+el(root+' [data-db-tab="actors"]')),false)
      assert.ok(await js('!!'+el(root+' [data-db-table="system/new-game"]')))
      await input(filter,'')
      const search=el(root+' input.db-search')
      await input(search,actor.id)
      assert.deepEqual(await js('[...document.querySelectorAll('+JSON.stringify(records)+')].filter(b=>b.getClientRects().length).map(b=>b.dataset.dbRow)'),['168'])
      assert.equal(await js('!!'+el(records+'.draggable')),false)
      await click(root+' .db-records .quickSearch .clear')
      assert.equal(await recordCount(),before.actors.rows.length)
      assert.ok(await js('!!'+el(active+'.draggable')))
      await row(168)
      await click(root+' .db-nav [data-db-tab=shops]')
      await layout('-shops')
      await table('system/new-game')
      await layout('-opening')
      await input(field('newVariable'),'testProgress')
      await click(root+' .db-key-value input[name="newVariable"] + button')
      await input(field('initialVariables.testProgress'),5)
      await table('events/flags')
      const initial=await js(field('enabledAtStart')+'.checked')
      await click(root+' [name="enabledAtStart"]')
      await table('system/new-game')
      await table('events/flags')
      assert.equal(await js(field('enabledAtStart')+'.checked'),!initial)
      await table('scenes/opening')
      await click(root+' .db-detail button')
      assert.equal(await js(el(root)+'.dataset.category'),'common-events')
      assert.ok(await js(el(root+' .ev-summary')+'.textContent.includes("opening_oath")'))
      await table('text/dialogues')
      await row(6)
      assert.equal(await value('eventId'),'dialogue_callback_006')
      await choose('eventId','')
      assert.equal(await value('eventId'),'')
      await table('actors/actors')
      await input(field('name'),'放弃修改')
      assert.match(await rowText(168),/放弃修改/)
      assert.ok(await js('!!'+el(active+' [data-db-action=menu]')))
      await table('system/new-game')
      await input(field('gold'),42)
      await input(field('commanderName'),'取消测试')
      await choose('startId','village')
      await choose('formation.0','actor_169')
      assert.equal(await value('formation.1'),'actor_168')
      await click(root+' [data-db-path="party.1"] > summary')
      await until('!!'+field('party.1.soldiers'))
      assert.equal(await value('party.1.soldiers'),'185')
      assert.equal(await value('party.1.equipment.armor'),before.start.data.party[1].equipment.armor)
      await click(root+' [data-db-path="party.2"] > summary')
      await until('!!'+field('party.2.soldiers'))
      assert.equal(await value('party.2.soldiers'),'180')
      await layout('-members')
      step='cancel changes to enemy and formation drafts'
      await table('battle/troops')
      assert.equal(await js('document.querySelectorAll("#rpgDatabase .db-row").length'),367)
      assert.equal(await value('id'),troop.id)
      assert.equal(await value('members.0'),troop.members[0])
      assert.match(await js(el(root+' .db-troop')+'.textContent'),/兵士/)
      await layout('-troop')
      await click(root+' .db-member[data-enemy-id="'+troop.members[0]+'"]')
      assert.equal(await value('id'),troop.members[0])
      await input(field('hp'),888)
      await action('add')
      assert.ok(Number(await value('hp'))>=1)
      assert.ok(Number(await value('attack'))>=0)
      await choose('members',troop.members[0])
      assert.equal(await value('members.0'),troop.members[0])
      await layout('-enemy')
      await table('battle/battles')
      await row(0)
      assert.match(await rowText(0),/张梁/)
      assert.match(await rowText(0),/兵士/)
      assert.equal(await js('document.querySelectorAll("#rpgDatabase .db-member[data-enemy-id=actor_004]").length'),2)
      await choose('memberSlots.3','actor_013')
      await click(root+' .db-member[data-enemy-id=actor_013]')
      assert.equal(await value('id'),'actor_013')
      await row(168)
      assert.equal(await value('name'),'放弃修改')
      step='native record clipboard and cancel'
      await menu('clipboard-copy')
      await menu('paste')
      assert.equal(await recordCount(),before.actors.rows.length+1)
      assert.equal(await js(el(active)+'.dataset.dbRow'),'169')
      const pasted=await value('id')
      assert.notEqual(pasted,actor.id)
      await menu('cut')
      await input(search,before.actors.rows[166].id)
      await row(166)
      await menu('paste')
      assert.equal(await js(el(active)+'.dataset.dbRow'),'167')
      assert.equal(await value('id'),pasted)
      assert.equal(await recordCount(),before.actors.rows.length+1)
      // Simulate SortableJS moving a DOM item before calling its drop callback.
      await js(`(()=>{
        const list=document.querySelector('#rpgDatabase ul.db-list')
        const sortable=require('sortablejs').get(list)
        const item=list.children[167]
        list.insertBefore(item,list.children[170])
        sortable.option('onSort')({item,from:list,to:list,oldIndex:167,newIndex:169})
      })()`)
      assert.equal(await js(el(active)+'.dataset.dbRow'),'169')
      assert.equal(await value('id'),pasted)
      await row(168)
      assert.equal(await value('id'),actor.id)
      await cancel()
      assert.deepEqual(snapshot(),before,'cancel must leave the packed tables untouched')
      await open()
      assert.equal(await value('name'),actor.name)
      console.log('PASS actor form, search and cancel across tables')

      step='native record menu duplicate, keep, remove and validate'
      await menu('copy')
      const duplicate=await value('id')
      assert.notEqual(duplicate,actor.id)
      await menu('delete')
      await action('keep')
      assert.equal(await value('id'),duplicate)
      assert.equal(await recordCount(),before.actors.rows.length+1)
      await menu('delete')
      await action('confirm-delete')
      assert.equal(await recordCount(),before.actors.rows.length)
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
          return {error:db.querySelector('.db-status.db-error')?.textContent,count:db.querySelectorAll('ul.niceList.db-list li.db-row').length,
            content:!!db.querySelector('.db-detail :is(input,select,textarea,details,.db-notice,.db-empty)'),
            popup:!!document.querySelector('dialog.split-tables[open]'),
            launcher:!!db.querySelector('[data-db-action="split-tables"]')}
        })()`)
        assert.ok(!result.error && result.content && !result.popup && !result.launcher,id+' '+JSON.stringify(result))
        assert.equal(result.count,counts.get(id),id+' must show its source row count')
      }
      console.log('PASS all '+before.tables.length+' tables inside the database panel')
      await table('actors/classes')
      await action('goto-skills')
      assert.equal(await js('document.querySelectorAll("#rpgDatabase .db-row").length'),53)
      await table('skills/states')
      await action('goto-map-events')
      assert.equal(await js('document.querySelectorAll("#rpgDatabase .db-row").length'),1714)
      assert.equal(await js('!!'+el(records+'.draggable')),false)
      assert.equal(await js('!!'+el(root+' .db-records [data-db-action]')),false)
      await table('battle/formations')
      assert.match(await rowText(1),/鹤翼阵/)
      step='runtime troop stats, members and fixed battle slots'
      await table('battle/troops')
      await row(0)
      await input(field('attack'),98)
      await choose('members.0',troop.members[1])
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
      await click(root+' [data-db-image="characterId"]')
      await click('dialog.db-image-picker[open] [data-image-id="170"]')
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
      await choose('party.0.equipment.armor','item_293')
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
      expected.troops.rows[0].attack=98
      expected.troops.rows[0].members[0]=troop.members[1]
      expected.battles.rows[0].memberSlots[3]='actor_012'
      expected.actors.rows[168].name='玄德测试'
      expected.actors.rows[168].stats.strength=151
      expected.actors.rows[168].skillIds.push('skill_001')
      expected.visuals.rows.find(r=>r.id===actor.visualId).portraitId=169
      expected.visuals.rows.find(r=>r.id===actor.visualId).characterId=170
      expected.loads.rows.find(r=>r.actorId===actor.id && r.usage==='enemy').slotItems.weapon='item_065'
      expected.weapons.rows[1].attack=38
      expected.items.rows[65].price=123
      expected.start.data.gold=37
      expected.start.data.party[0].soldiers=350
      expected.start.data.party[0].equipment.armor='item_293'
      expected.start.data.formation=['actor_170','actor_169','actor_168']
      expected.start.data.commanderName='仁德'
      assert.deepEqual(saved,expected,'apply must preserve the nested data outside the edited fields')
      step='reopen saved tables at narrow width'
      await cancel()
      await open()
      assert.equal(await value('name'),'玄德测试')
      assert.equal(await value('stats.strength'),'151')
      win.setContentSize(900,680)
      await layout('-narrow')
      assert.ok(await js(`((item)=>{
        const row=item.getBoundingClientRect(),list=item.parentElement.getBoundingClientRect()
        return row.top>=list.top && row.bottom<=list.bottom
      })(${el(active)})`),'resizing should keep the selected record visible')
      await table('battle/troops')
      await row(0)
      assert.equal(await value('attack'),'98')
      assert.equal(await value('members.0'),troop.members[1])
      await layout('-enemy-narrow')
      await table('battle/battles')
      await row(0)
      assert.equal(await value('memberSlots.3'),'actor_012')
      assert.deepEqual(saved.battles.rows[0].memberSlots,['actor_014','actor_004','actor_004','actor_012',0])
      console.log('PASS V2 troop stats, member jump, shared drafts and fixed battle members')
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
