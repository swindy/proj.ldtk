'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {views,rows,name} = require('../../app/assets/split-content.cjs')

const attack = 'resources/attack-animations', defeat = 'resources/defeat-poses'
function fixture() {
  const data = {
    [attack]:[{units:[{sourceId:2,clip:19},{sourceId:1,clip:11}],
      clips:[{id:11,poses:[]},{id:19,framesPerPose:4,poses:[]}],
      fallbackClips:[{id:19,framesPerPose:5}]}],
    [defeat]:[{units:[{group:0},{group:1},{group:1,walkingGroup:2}],
      profiles:[{group:1,ally:[]},{group:2,ally:[{tile:8}]}]}],
    'resources/actor-visuals':[
      {characterId:12,art:{sourceId:1,walking:'walk_02'}},
      {characterId:13,art:{sourceId:2,walking:'walk_n02'}}
    ],
    'actors/actors':[{legacyId:12,name:'张角'},{legacyId:13,name:'路人'}]
  }
  return {related:table=>data[table] ?? []}
}

test('V2 attack and defeat views share their original resource arrays, not fallback records',()=>{
  const db = fixture()
  for (const view of views) {
    const data = db.related(view.table)[0]
    const list = rows(view.id,db)
    assert.equal(list,view.table===attack ? data.clips : data.profiles)
  }
  rows('attack-clips',db)[1].framesPerPose = 9
  assert.equal(db.related(attack)[0].clips[1].framesPerPose,9)
  assert.equal(db.related(attack)[0].fallbackClips[0].framesPerPose,5)
  rows('defeat-profiles',db)[1].ally[0].tile = 3
  assert.equal(db.related(defeat)[0].profiles[1].ally[0].tile,3)
  assert.deepEqual(rows('attack-clips',{related:()=>[]}),[])
  assert.deepEqual(rows('other',db),[])
})

test('V2 artwork labels follow walking suffixes, clip IDs and walking group overrides',()=>{
  const db = fixture()
  const captions = view=>rows(view.id,db).map(r=>name(view.table,r,db,view.id))
  const [clips,profiles] = views
  assert.deepEqual(captions(clips),['#11 · 0 个姿势','#19 · 张角'])
  assert.deepEqual(captions(profiles),['#1 · 战败姿势','#2 · 张角'])
  db.related('actors/actors')[0].name = '新名字'
  assert.equal(captions(clips)[1],'#19 · 新名字')
})

test('V2 menu captions preserve source entries, menu zero, controls and independent term text',()=>{
  const menu = {legacyId:0,entries:['','<F8:51E9>对话','调查','<BYTE:33>']}
  const before = structuredClone(menu)
  const term = {text:'交谈',source:'reference',sourceMenuId:0}
  assert.equal(name('text/menus',menu),'菜单 0 · 对话 · 调查')
  assert.equal(name('text/ui-strings',term),'交谈 · 菜单 0')
  assert.deepEqual(menu,before)
  assert.equal(name('text/dialogues',{legacyId:0,text:'第一行\n第二行'}),'0 · 第一行 第二行')
  assert.equal(name('text/ui-strings',{text:'通关',source:'campaignText'}),null)
  assert.equal(name('scenes/cues',{label:'剧情'}),null)
})
