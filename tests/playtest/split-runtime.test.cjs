'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const storage = require('../../app/assets/project-storage.cjs')
const split = require('../../app/assets/split-database.cjs')
const {runtimeTables} = require('../../app/assets/split-tables.cjs')
const {beforePlay} = require('../../app/assets/split-validate.cjs')
const game = process.env.TUN_GAME || 'D:/workspace-unity/proj.tun/Game'
const sample = path.resolve(game,'../Arts/Maps/Campaign117.ldtk')
const available = fs.existsSync(sample) && fs.existsSync(path.join(game,'src/game/TableDatabase.hx'))

test('Campaign117 edits load in the Game table normalizer, event compiler and game application',{skip:!available},t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'split-runtime-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=path.join(dir,'copy.ldtk')
  fs.copyFileSync(sample,file)
  const session=storage.create(file)
  let troop, shop
  try {
    const db=split.create(session.workPath)
    for (const table of db.tables) db.touch(table)
    db.validate()
    const start=db.rows('system/new-game')[0]
    const member=start.party.find(m=>m.actorId==='actor_169')
    member.soldiers=204
    member.equipment.armor=null
    start.gold=123
    start.experience=27
    db.find('actors/actors',member.actorId).skillIds=['skill_001']
    troop=db.add('battle/troops')
    troop.members=['troop_004_1','troop_004_1']
    shop=db.add('inventory/shops')
    shop.items=['item_065']
    const common=db.find('events/common-events','shop_dispatch')
    common.pages[0].commands=[{type:'If',condition:{type:'Switch',key:'tested',value:true},
      yes:[{type:'Shop',shopId:shop.id,key:'result'}],
      no:[{type:'Battle',actorId:member.actorId,troopId:troop.id,key:'won'}]}]
    db.save()
    beforePlay(split.create(session.workPath))
  } finally { session.close() }
  const output=execFileSync('haxe',['-cp','src','-cp','test-src','-cp',__dirname,'--run',
    'SplitRuntimeCheck',file,troop.id,shop.id],{cwd:game,encoding:'utf8',windowsHide:true})
  const loaded=JSON.parse(output.trim())
  assert.deepEqual(new Set(loaded.tables),runtimeTables)
  assert.deepEqual(loaded.warnings,[])
  assert.equal(loaded.soldiers,204)
  assert.equal(loaded.defense,20)
  assert.equal(loaded.gold,123)
  assert.equal(loaded.experience,27)
  assert.deepEqual(loaded.skills,['skill_001'])
  assert.deepEqual(loaded.troop,troop.members)
  assert.deepEqual(loaded.items,shop.items)
  assert.deepEqual(loaded.pages,[16])
})
