'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const character = require('../../app/assets/split-character.cjs')
const split = require('../../app/assets/split-database.cjs')

const ACTORS = 'actors/actors', LOADS = 'actors/loadouts', ASSIGN = 'skills/assignments'
const ITEMS = 'inventory/items', WEAPONS = 'inventory/weapons', ARMORS = 'inventory/armors'
const DROPS = 'inventory/loot-rules', SKILLS = 'skills/skills', PROGRESSION = 'actors/progression'
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ldtk-character-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const game = path.join(dir,'game')
  const data = {
    [ACTORS]:[{id:'hero',legacyId:1,name:'刘备',hp:100,stats:{strength:88}}],
    [LOADS]:[{id:'enemy',actorId:'hero',usage:'enemy',slotItems:{weapon:'sword'}},
      ...['one','two'].map(battleId=>({id:battleId,battleId,actorId:'hero',usage:'boss',slotItems:{weapon:'sword'}}))],
    [ASSIGN]:[{actorId:'hero',actorCode:1,budget:8,schoolId:'school',enemyProfileId:'profile',orderedSkillIds:['fire']},
      {actorId:null,actorCode:2,budget:0,schoolId:'school',enemyProfileId:'profile',metadata:true}],
    'skills/schools':[{id:'school',sourceSlot:0,orderedSkillIds:['fire']}],
    'skills/enemy-profiles':[{id:'profile',sourceSlot:0,orderedSkillIds:[]}],
    [SKILLS]:[{id:'fire',legacyId:1,sourceSlot:1,typeId:'fireType',category:0,name:'火计',cost:1,power:10}],
    [PROGRESSION]:[{level:1,experience:0,nextExperience:10},{level:2,experience:10,nextExperience:null}],
    'system/types':[{id:'swordType',kind:'weapon',code:1},{id:'axeType',kind:'weapon',code:8},
      {id:'fireType',kind:'skill',code:0},{id:'waterType',kind:'skill',code:1},
      {id:'slot_armor',kind:'equipmentSlot',code:1},{id:'slot_shield',kind:'equipmentSlot',code:3}],
    [ITEMS]:[{id:'sword',legacyId:64,name:'剑',kind:'weapon',slot:'weapon',price:40},
      {id:'axe',legacyId:300,name:'斧',kind:'axe',slot:'weapon',price:50}],
    [WEAPONS]:[{itemId:'sword',typeId:'swordType',attack:7,pose:1},{itemId:'axe',typeId:'axeType',attack:99,pose:3}],
    [ARMORS]:[],
    [DROPS]:[...['one','two'].map(battleId=>({id:battleId,kind:'boss',battleId,actorId:'hero',rewardItemId:'sword',
      guaranteedItemId:'sword',condition:{equippedItemId:'sword'},chance:{mode:'guaranteed'}})),
      {id:'bonus',kind:'accessory',chance:{numerator:40,denominator:1000}}]
  }
  for (const [table,rows] of Object.entries(data)) {
    const file = path.join(game,table+'.json')
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,JSON.stringify({rows}))
  }
  fs.writeFileSync(path.join(game,'runtime.json'),JSON.stringify({tables:Object.keys(data)}))
  return split.create(path.join(dir,'levels.ldtk'))
}
function change(db,table,row,key,value,path=key) {
  character.update(db,table,row,key,path,value)
  db.touch(table)
}

test('V2 actor skills follow numeric code and copies use an independent reserved slot',t=>{
  const db = fixture(t), actor = db.rows(ACTORS)[0]
  const [original,reserved] = db.rows(ASSIGN)
  const before = structuredClone(reserved)
  original.actorId = null
  assert.equal(character.assignment(db,actor),original)
  assert.equal(db.name(ASSIGN,original),actor.name)
  const copy = db.add(ACTORS,actor)
  assert.equal(character.assignment(db,copy),reserved)
  assert.equal(reserved.actorId,copy.id)
  assert.equal(reserved.metadata,true)
  assert.deepEqual(reserved.orderedSkillIds,['fire'])
  reserved.orderedSkillIds.length = 0
  assert.deepEqual(original.orderedSkillIds,['fire'])
  const another = db.add(ACTORS)
  assert.equal(character.assignment(db,another).actorId,another.id)
  db.validate()
  db.remove(ACTORS,another)
  db.remove(ACTORS,copy)
  assert.deepEqual(db.rows(ASSIGN),[original,before])
  assert.deepEqual(db.rows(ACTORS),[actor])
  reserved.budget = 20
  assert.throws(()=>db.add(ACTORS,actor),/无法覆盖/)
  assert.equal(reserved.budget,20)
  assert.equal(db.rows(LOADS).length,3)
  assert.deepEqual(db.rows(ACTORS),[actor])
})

test('V2 item copies include independent equipment and new consumables have no weapon data',t=>{
  const db = fixture(t), source = db.rows(ITEMS)[0]
  const copy = db.add(ITEMS,source)
  const stats = db.rows(WEAPONS).find(r=>r.itemId===copy.id)
  assert.equal(stats.attack,7)
  assert.equal(copy.kind,'sword')
  change(db,WEAPONS,stats,'typeId','axeType')
  assert.equal(stats.pose,3)
  assert.equal(copy.kind,'axe')
  assert.equal(source.kind,'weapon')
  assert.equal(db.rows(WEAPONS)[0].typeId,'swordType')
  const normal = db.add(ITEMS)
  assert.equal(normal.kind,'consumable')
  const armor = db.add(ARMORS)
  change(db,ARMORS,armor,'typeId','slot_shield')
  const item = db.find(ITEMS,armor.itemId)
  assert.deepEqual([armor.slot,item.slot,item.kind],['shield','shield','shield'])
  db.validate()
})

test('V2 skill category and adjacent level thresholds edit the values read by the game',t=>{
  const db = fixture(t), skill = db.rows(SKILLS)[0], [first,last] = db.rows(PROGRESSION)
  change(db,SKILLS,skill,'typeId','waterType')
  assert.equal(skill.category,1)
  change(db,PROGRESSION,first,'nextExperience',25)
  assert.equal(last.experience,25)
  change(db,PROGRESSION,last,'experience',40)
  assert.equal(first.nextExperience,40)
  assert.equal(last.nextExperience,null)
  db.validate()
})

test('V2 boss equipment and drops stay linked by battle without changing a second encounter',t=>{
  const db = fixture(t), [one,two,bonus] = db.rows(DROPS), [,first,other] = db.rows(LOADS)
  change(db,DROPS,one,'rewardItemId','axe')
  assert.equal(first.slotItems.weapon,'axe')
  assert.equal(one.guaranteedItemId,'axe')
  assert.equal(one.condition.equippedItemId,'axe')
  assert.equal(two.rewardItemId,'sword')
  assert.equal(other.slotItems.weapon,'sword')
  change(db,LOADS,first.slotItems,'weapon','sword','slotItems.weapon')
  assert.equal(one.rewardItemId,'sword')
  db.validate()
  bonus.chance.denominator = 0
  assert.throws(()=>db.validate(),/概率/)
})

