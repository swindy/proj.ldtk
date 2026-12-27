'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zip = require('../../app/assets/project-zip.cjs')
const storage = require('../../app/assets/project-storage.cjs')
const split = require('../../app/assets/split-database.cjs')
const campaign = require('../../app/assets/split-campaign.cjs')

const actors = 'actors/actors', loads = 'actors/loadouts', start = 'system/new-game'
const events = 'events/map-events'

function fixture(t,extra={}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ldtk-db-v2-'))
  const file = path.join(dir,'地图.ldtk')
  const manifest = {format:'ldtk-zip',version:2,project:'levels.ldtk',game:'game/runtime.json'}
  const tables = {
    [start]:{data:{gold:10,extra:[1,2]}},
    [actors]:{artSource:'source',rows:[{id:'actor_001',legacyId:1,name:'刘备',visualId:'portrait',
      hp:100,stats:{strength:100,custom:3},levelRange:[1,99]}]},
    [loads]:{rows:[{id:'load',actorId:'actor_001',usage:'enemy',slotItems:{weapon:null}}]},
    'resources/actor-visuals':{rows:[{id:'portrait'}]},
    'actors/classes':{rows:[]},
    'inventory/items':{rows:[{id:'item_064',legacyId:64,name:'棍子',price:50,slot:'weapon'}]},
    'inventory/weapons':{rows:[{itemId:'item_064',attack:10,traits:[]}]},
    [events]:{rows:[{entityIid:'npc',order:0,anchors:[],pages:[{trigger:'ActionButton',conditions:[],
      commands:[{type:'AddActor',actorId:'actor_001'}]}]},
      {entityIid:'door',order:1,anchors:[],pages:[]}]},
    ...extra
  }
  const entries = new Map([
    [manifest.project,JSON.stringify({iid:'world',levels:[],defs:{tilesets:[]}})],
    [manifest.game,JSON.stringify({version:1,modules:['core'],tables:Object.keys(tables)})]
  ])
  for (const [id,table] of Object.entries(tables))
    entries.set('game/'+id+'.json',JSON.stringify({version:1,...table}))
  zip.pack(file,entries,manifest)
  const session = storage.create(file)
  t.after(()=>{session.close(); fs.rmSync(dir,{recursive:true,force:true})})
  function saved(id) {
    const reader = zip.open(file)
    try {return JSON.parse(reader.read('game/'+id+'.json'))}
    finally {reader.close()}
  }
  return {db:split.create(session.workPath),saved}
}

test('opening settings resolve role-specific anchor keys, party slots and independent soldiers',t=>{
  const strings='text/ui-strings'
  const {db,saved}=fixture(t,{
    [actors]:{rows:[{id:'a'},{id:'b'},{id:'c'}]},
    [events]:{rows:[{entityIid:'village',anchors:[{role:'start',key:'spawn'},{role:'return',key:'world'}],pages:[]}]},
    [strings]:{rows:[{id:'text1',source:'reference',sourceKey:'commander',text:'菜单'},
      {id:'text2',source:'campaignText',sourceKey:'commander',text:'开局主将'}]},
    [start]:{data:{startId:'spawn',returnPoints:['world'],commanderName:'原始记录',defaults:{soldiers:100},
      formation:['b','a'],party:[{actorId:'a',slot:2,minimumSoldiers:50},{actorId:'b',slot:1,soldiers:185}]}}
  })
  const config=db.rows(start)[0]
  assert.equal(campaign.soldiers(db,config,config.party[0]),100)
  assert.equal(campaign.soldiers(db,config,config.party[1]),185)
  assert.deepEqual(campaign.anchors(db).map(a=>a.key),['spawn','world'])
  campaign.setMember(config,config.party[0],'b')
  assert.deepEqual(config.formation,['a','b'])
  campaign.setMember(config,config.party[1],'c')
  assert.deepEqual(config.formation,['c','b'])
  assert.deepEqual(config.party.map(m=>m.actorId),['b','c'])
  db.touch(start)
  db.rows(events)[0].enabled=false
  assert.throws(()=>db.save(),/起点/)
  db.rows(events)[0].enabled=true
  config.returnPoints=['spawn']
  assert.throws(()=>db.save(),/返回点/)
  config.returnPoints=['world']
  config.startId='absent'
  assert.throws(()=>db.save(),/起点/)
  config.startId='spawn'
  config.party[1].slot=2
  assert.throws(()=>db.save(),/位置/)
  config.party[1].slot=1
  config.party[0].soldiers=0
  assert.throws(()=>db.save(),/兵力/)
  assert.equal(saved(strings).rows[1].text,'开局主将')
  config.party[0].soldiers=150
  db.save()
  assert.deepEqual(saved(strings).rows.map(r=>r.text),['菜单','开局主将'])
  assert.equal(saved(start).data.commanderName,'原始记录')
  assert.deepEqual(saved(start).data,config)
})

test('troop members resolve in the troop table while fixed battle and rift slots use actors',t=>{
  const army = ['占位','海贼','山贼','盗贼','兵士','NPC'].map((name,legacyId)=>({
    id:'person_'+String(legacyId).padStart(3,'0'),legacyId,name,npcTemplate:legacyId===5
  }))
  const groups = army.slice(1,5).map(a=>({actorId:a.id,stats:[32,23,4],weaponIndex:3,defenseIndex:1}))
  const encounters = 'battle/encounters', battles = 'battle/battles', troops = 'battle/troops', rift = 'battle/rift-troops'
  const {db,saved} = fixture(t,{
    [actors]:{rows:army},
    [loads]:{rows:army.map(a=>({id:'load_'+a.id,usage:'enemy',actorId:a.id}))},
    [troops]:{rows:[{id:'group_A',name:'敌将',hp:40,attack:10,members:['person_003','person_003']},
      {id:'person_003',name:'士兵',hp:30,attack:5,battlerId:4}]},
    [events]:{rows:[{entityIid:'npc',order:0,anchors:[],pages:[{trigger:'ActionButton',conditions:[],
      commands:[{type:'Battle',actorId:'person_003',troopId:'group_A',key:'battle_result'}]}]}]},
    [battles]:{rows:[{id:'group',memberSlots:['person_003','person_004','person_004',0,0]}]},
    [rift]:{rows:[{id:'rift',members:[{id:8,actorId:'person_002'},{mode:'createTroop',troopCode:4,chapter:8}]}]},
    [encounters]:{rows:[{id:'chapter_1',kind:'chapter',chapter:1,groups},{id:'chapter_2',kind:'chapter',chapter:2,groups}]}
  })
  assert.equal(db.tabs.find(tab=>tab.id==='troops').table,troops)
  assert.equal(db.tabs.some(tab=>tab.id==='enemies' && tab.view),false)
  const enemies=db.enemyRows()
  assert.deepEqual(enemies.map(a=>a.name),['海贼','山贼','盗贼','兵士'])
  assert.equal(db.rows(actors)[2],enemies[1])
  assert.equal(db.name(battles,db.rows(battles)[0]),'盗贼、兵士、兵士')
  assert.equal(db.name(rift,db.rows(rift)[0]),'山贼、第8章兵士')
  const [party,soldier] = db.rows(troops)
  assert.equal(db.memberActor(party.members[0],troops),soldier)
  assert.equal(db.memberName('person_003',troops),'士兵')
  assert.equal(db.memberName('person_003',battles),'盗贼')
  assert.throws(()=>db.remove(troops,soldier),/引用/)
  assert.throws(()=>db.remove(troops,party),/引用/)
  const copy = db.add(troops,party)
  copy.members.pop()
  soldier.hp = 60
  db.save()
  assert.deepEqual(saved(encounters).rows.map(chapter=>chapter.groups[0].stats[0]),[32,32])
  assert.deepEqual(saved(actors).rows,army)
  assert.deepEqual(saved(troops).rows.map(r=>r.members?.length),[2,undefined,1])
  assert.equal(saved(troops).rows[1].hp,60)
})

test('new shops and troops save, clone and validate current game fields without touching events',t=>{
  const shops = 'inventory/shops', troops = 'battle/troops', common = 'events/common-events'
  const {db,saved} = fixture(t,{
    [shops]:{rows:[]},[troops]:{rows:[]},
    [common]:{rows:[{id:'shop_dispatch',pages:[{trigger:'ActionButton',conditions:[],commands:[]}]}]}
  })
  const original = saved(common)
  assert.deepEqual(db.tabs.filter(tab=>tab.id==='shops').map(tab=>tab.table),[shops])
  const shop=db.add(shops), unit=db.add(troops)
  const copy=db.add(shops,shop)
  copy.items.pop()
  copy.restPerMember=0
  assert.deepEqual(shop.items,['item_064'])
  assert.equal(Object.hasOwn(unit,'memberSlots'),false)
  assert.deepEqual(unit.members,[])
  assert.ok(unit.hp>0 && unit.attack>=0)
  db.save()
  assert.deepEqual(saved(troops).rows,[unit])
  assert.deepEqual(saved(shops).rows,[shop,copy])
  assert.deepEqual(saved(common),original)
  db.touch(troops)
  db.touch(shops)
  for (const [record,key,invalid] of [
    [unit,'hp',0],[unit,'attack',-1],[unit,'members',['missing']],
    [unit,'members',Array(7).fill(unit.id)],[unit,'drop','unknown'],
    [shop,'items',['missing']],[shop,'items',['item_064','item_064']],
    [copy,'rest',1],[copy,'restPerMember',-1],[copy,'food',[{cost:2,amount:0}]],
    [shop,'acceptAll',true]
  ]) {
    const before = {...record}
    record[key] = invalid
    assert.throws(()=>db.save(),key)
    if (Object.hasOwn(before,key)) record[key] = before[key]
    else delete record[key]
  }
  db.remove(troops,unit)
  db.remove(shops,shop)
  db.save()
  assert.deepEqual(saved(shops).rows,[copy])
  assert.deepEqual(saved(troops).rows,[])
})

test('shop deletion follows nested Shop instructions and ignores a matching event ID',t=>{
  const shops='inventory/shops', common='events/common-events'
  const {db,saved}=fixture(t,{
    [shops]:{rows:[{id:'shop_food',name:'粮店',food:[{cost:10,amount:30}]}]},
    [common]:{rows:[{id:'shop_food',pages:[{trigger:'ActionButton',conditions:[],
      commands:[{type:'Shop',shopId:'shop_food',key:'shopResult'}]}]}]}
  })
  const shop=db.rows(shops)[0]
  assert.throws(()=>db.remove(shops,shop),/引用/)
  db.rows(common)[0].pages[0].commands=[]
  db.touch(common)
  db.remove(shops,shop)
  db.save()
  assert.deepEqual(saved(shops).rows,[])
  assert.equal(saved(common).rows[0].id,'shop_food')
})

test('V2 runtime validation rejects bad rows before publication and retains a correctable draft',t=>{
  const skills='skills/skills', text='text/dialogues', common='events/common-events', items='inventory/items'
  const {db,saved}=fixture(t,{
    [skills]:{rows:[{id:'fire',name:'火',cost:1,power:3}]},
    [text]:{rows:[{id:'intro',eventId:'start'}]},
    [common]:{rows:[{id:'start',program:[]}]}
  })
  const s=db.rows(start)[0], actor=db.rows(actors)[0], skill=db.rows(skills)[0]
  const dialogue=db.rows(text)[0], item=db.rows(items)[0]
  const keys=[actors,skills,text,start,items,common]
  const before=keys.map(saved)
  for (const table of keys) db.touch(table)
  s.gold=60
  for (const [row,key,value,reason] of [
    [s,'sp',65536,/sp/],[s,'gold',0x1000000,/gold/],[s,'experience',0.1,/整数/],
    [s,'initialVariables',{town:2147483648},/town/],[s,'introEvent','unknown',/开场事件/],
    [actor,'skillIds',['fire','fire'],/重复/],[actor,'skillIds',['ice'],/ice/],
    [actor.stats,'attack',-1,/attack/],[actor,'hp',0,/兵力/],
    [item,'price',65536,/价格/],[skill,'cost',65536,/消耗/],[skill,'name','',/名称/],
    [dialogue,'eventId','unknown',/对白/]
  ]) {
    const original=Object.getOwnPropertyDescriptor(row,key)
    row[key]=value
    assert.throws(()=>db.save(),reason)
    assert.ok(db.changed())
    assert.deepEqual(keys.map(saved),before)
    if (original) Object.defineProperty(row,key,original)
    else delete row[key]
  }
  s.initialItems=[item.id,item.id]
  s.introEvent='start'
  actor.skillIds=['fire']
  db.save()
  assert.deepEqual(saved(start).data,s)
  assert.deepEqual(saved(actors).rows[0].skillIds,['fire'])
})

test('v2 edits rows and singleton data together, preserving extensions across repeated saves',t=>{
  const {db,saved} = fixture(t)
  const expected = saved(actors)
  assert.equal(db.tabs[0].table,actors)
  assert.equal(db.canAdd(start),false)
  db.find(actors,'actor_001').stats.strength = 123
  db.touch(actors)
  db.rows(start)[0].gold = 42
  db.touch(start)
  assert.deepEqual(saved(actors),expected)
  assert.equal(split.create(db.path).rows(start)[0].gold,10)
  db.save()
  assert.equal(db.changed(),false)
  expected.rows[0].stats.strength = 123
  assert.deepEqual(saved(actors),expected)
  assert.deepEqual(saved(start),{version:1,data:{gold:42,extra:[1,2]}})
  db.rows(actors)[0].name = '玄德'
  db.touch(actors)
  db.save()
  db.save()
  expected.rows[0].name = '玄德'
  assert.deepEqual(saved(actors),expected)
})

test('v2 keeps a conflicting draft without publishing its other edits',t=>{
  const {db,saved} = fixture(t)
  const other = split.create(db.path)
  db.rows(actors)[0].name = '保留草稿'
  db.touch(actors)
  db.rows(start)[0].gold = 20
  db.touch(start)
  other.rows(start)[0].gold = 30
  other.touch(start)
  other.save()
  assert.throws(()=>db.save(),/已更新/)
  assert.ok(db.changed())
  assert.equal(db.rows(actors)[0].name,'保留草稿')
  assert.equal(saved(actors).rows[0].name,'刘备')
  assert.equal(saved(start).data.gold,30)
})

test('v2 clones nested actor data and loadouts, and blocks deletion through event references',t=>{
  const {db,saved} = fixture(t)
  const hero = db.rows(actors)[0]
  assert.throws(()=>db.remove(actors,hero),/引用/)
  assert.equal(db.rows(loads).length,1)
  const copy = db.add(actors,hero)
  const extra = db.add(actors)
  db.add('actors/classes')
  copy.stats.strength = 9
  assert.equal(hero.stats.strength,100)
  assert.notEqual(copy.id,hero.id)
  assert.notEqual(copy.legacyId,hero.legacyId)
  assert.notEqual(extra.id,copy.id)
  const load = db.rows(loads).find(r=>r.actorId===copy.id)
  assert.equal(load.usage,'enemy')
  assert.notEqual(load.slotItems,db.rows(loads)[0].slotItems)
  db.save()
  assert.equal(saved(loads).rows.length,3)
  db.remove(actors,copy)
  db.save()
  assert.deepEqual(saved(actors).rows,[hero,extra])
  assert.deepEqual(saved(loads).rows.map(r=>r.actorId),[hero.id,extra.id])
  assert.equal(saved('actors/classes').rows.length,1)
})

test('v2 rejects invalid numbers, inverted level ranges and missing actor visuals before save',t=>{
  const {db,saved} = fixture(t)
  const row = db.rows(actors)[0]
  db.touch(actors)
  for (const n of [-1,256,1.5,NaN]) {
    row.stats.strength = n
    assert.throws(()=>db.save())
  }
  row.stats.strength = 255
  row.levelRange = [10,1]
  assert.throws(()=>db.save(),/等级/)
  row.levelRange = [1,10]
  row.visualId = 'missing'
  assert.throws(()=>db.save(),/图像/)
  assert.equal(saved(actors).rows[0].stats.strength,100)
  row.visualId = 'portrait'
  db.save()
  assert.equal(saved(actors).rows[0].stats.strength,255)
})

test('v2 protects map-event slots and validates their entity keys and nested fields',t=>{
  const {db,saved} = fixture(t)
  const [npc,door] = db.rows(events)
  assert.equal(db.key(events),'entityIid')
  assert.throws(()=>db.add(events),/固定/)
  assert.throws(()=>db.remove(events,npc),/固定/)
  db.touch(events)
  door.entityIid = npc.entityIid
  assert.throws(()=>db.save())
  door.entityIid = 'unbound'
  assert.throws(()=>db.save(),/固定编号/)
  door.entityIid = 'door'
  door.pages = null
  assert.throws(()=>db.save(),/事件页/)
  door.pages = []
  door.name = '城门'
  db.save()
  assert.deepEqual(saved(events).rows,[npc,door])
})

test('v2 equipment copies have distinct base items and delete only their own records',t=>{
  const {db,saved} = fixture(t)
  const items = 'inventory/items', weapons = 'inventory/weapons'
  const copy = db.add(weapons,db.rows(weapons)[0])
  copy.attack = 123
  const item = db.find(items,copy.itemId)
  assert.equal(item.name,'棍子 副本')
  item.price = -1
  assert.throws(()=>db.save(),/非负/)
  item.price = 100
  db.save()
  assert.equal(saved(items).rows[1].price,100)
  assert.equal(saved(weapons).rows[0].attack,10)
  const load = db.rows(loads)[0]
  load.slotItems.weapon = copy.itemId
  assert.throws(()=>db.remove(weapons,copy),/引用/)
  load.slotItems.weapon = null
  db.remove(weapons,copy)
  db.save()
  assert.equal(saved(items).rows.length,1)
  assert.equal(saved(weapons).rows.length,1)
})
