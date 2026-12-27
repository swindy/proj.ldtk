'use strict'
// Called by database-v2.cjs on its private copy, after closing the event library.
const assert = require('node:assert/strict')
const zip = require('../../app/assets/project-zip.cjs')

module.exports = async function testCatalog({win,js,project,el,until,click,input,table,row,action,cancel,layout,value,field,choose}) {
  const root = '#rpgDatabase'
  const tab = id=>click(root+' .db-nav [data-db-tab="'+id+'"]')
  const count = ()=>js('document.querySelectorAll("#rpgDatabase .db-list .db-row").length')
  const set = (name,v)=>input(field(name),v)
  async function open() {
    await click('button.editDatabase')
    await tab('shops')
    await row(0)
    await until('!!'+field('goods.0.itemId'))
  }
  async function expand(...paths) {
    for (const path of paths) {
      const details = root+' .db-detail [data-db-path="'+path+'"]'
      await until('!!'+el(details))
      if (!await js(el(details)+'.open')) await click(details+' > summary')
    }
  }
  function read() {
    const pack = zip.open(project)
    try {
      const get = id=>JSON.parse(pack.read('game/'+id+'.json'))
      return {runtime:get('runtime'),events:get('events/common-events'),items:get('inventory/items'),
        attack:get('resources/attack-animations'),defeat:get('resources/defeat-poses'),
        animations:get('resources/animations'),terms:get('text/terms'),strings:get('text/ui-strings')}
    } finally { pack.close() }
  }
  const before = read(), expected = structuredClone(before)
  const program = id=>expected.events.rows.find(e=>e.id===id).program
  assert.equal(before.attack.data.clips.length,93)
  assert.equal(before.defeat.data.profiles.length,90)
  win.setContentSize(1320,870)
  await open()
  assert.equal(await count(),40)
  assert.equal(await value('id'),'market_000')
  assert.equal(await value('goods.0.itemId'),'item_064')
  await choose('goods.0.itemId','item_104')
  await action('edit-shop-event')
  const dialog = '#mapEventDialog[open]'
  await until('!!'+el(dialog+' .map-commands-row[data-type=OpenShop]'))
  await click(dialog+' [data-action=cancel]')
  await until('!'+el(dialog))
  assert.equal(await value('goods.0.itemId'),'item_104')
  await table('text/terms')
  await action('goto-ui-strings')
  assert.equal(await count(),before.strings.rows.length)
  await row(0)
  assert.equal(await value('text'),before.strings.rows[0].text)
  await table('resources/animations')
  await action('goto-attack-clips')
  assert.equal(await count(),93)
  await row(1)
  await layout('-attack')
  assert.equal(await value('id'),String(before.attack.data.clips[1].id))
  assert.equal(await js(field('id')+'.readOnly'),true)
  await set('framesPerPose',9)
  await tab('defeat-profiles')
  assert.equal(await count(),90)
  await row(0)
  assert.equal(await js(field('group')+'.readOnly'),true)
  await expand('enemy','enemy.0')
  await until('!!'+field('enemy.0.x'))
  await set('enemy.0.x',-12)
  await cancel()
  assert.deepEqual(read(),before,'cancel must discard all shop and animation edits')

  await open()
  assert.equal(await value('goods.0.itemId'),'item_064')
  await choose('goods.0.itemId','item_104')
  program('market_000').find(c=>c.type==='OpenShop').goods[0].itemId='item_104'
  await row(37)
  assert.equal(await value('id'),'shop_food')
  await set('services.0.cost',125)
  program('shop_food').find(c=>c.type==='OpenShop').services[0].cost=125
  await row(38)
  assert.equal(await value('id'),'shop_lookup')
  assert.equal(await value('shopLookupEarly.0'),String(program('shop_lookup')[0].shopLookupEarly[0]))
  await choose('shopLookupEarly.1','0')
  program('shop_lookup')[0].shopLookupEarly[1]=0
  await row(39)
  assert.equal(await value('id'),'inn_price')
  await set('innPriceByParentPlace.0',24)
  program('inn_price')[0].innPriceByParentPlace[0]=24

  await tab('attack-clips')
  await row(1)
  assert.equal(await value('framesPerPose'),String(before.attack.data.clips[1].framesPerPose))
  await set('framesPerPose',6)
  expected.attack.data.clips[1].framesPerPose=6
  await table('resources/attack-animations')
  await expand('clips','clips.1')
  await until('!!'+field('clips.1.framesPerPose'))
  assert.equal(await value('clips.1.framesPerPose'),'6')
  await tab('defeat-profiles')
  await row(0)
  await expand('enemy','enemy.0')
  await until('!!'+field('enemy.0.x'))
  assert.equal(await value('enemy.0.x'),String(before.defeat.data.profiles[0].enemy[0].x))
  await set('enemy.0.x',-9)
  expected.defeat.data.profiles[0].enemy[0].x=-9
  await table('resources/defeat-poses')
  await expand('profiles','profiles.0','profiles.0.enemy','profiles.0.enemy.0')
  await until('!!'+field('profiles.0.enemy.0.x'))
  assert.equal(await value('profiles.0.enemy.0.x'),'-9')
  assert.deepEqual(read(),before,'following links must not save the draft')
  await action('apply')
  await until(el(root+' .db-status')+'?.textContent==="已应用"')
  await cancel()
  assert.deepEqual(read(),expected,'preserve event branches, fallback clips and resource metadata')
  console.log('PASS V2 shop stock, food, location lookup, inn prices, attack clips and defeat profiles')
}
