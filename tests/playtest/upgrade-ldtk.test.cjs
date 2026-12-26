const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {crc32,deflateRawSync} = require('node:zlib')
const zip = require('../../app/assets/project-zip.cjs')
const storage = require('../../app/assets/project-storage.cjs')
const {upgrade} = require('../../tools/upgrade-ldtk.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'ldtk-升级-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const file = name=>path.join(root,name)
  function write(name,data) {
    fs.mkdirSync(path.dirname(file(name)),{recursive:true})
    fs.writeFileSync(file(name),data)
  }
  return {root,file,write,source:file('旧.ldtk'),target:file('新.ldtk')}
}

// Deliberately independent of the production writer, which refuses old manifests.
function legacyZip(file,entries) {
  const local = [],index = []
  let offset = 0
  for (const [name,data] of Object.entries(entries)) {
    const key = Buffer.from(name), bytes = Buffer.from(data), packed = deflateRawSync(bytes)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20,4)
    header.writeUInt16LE(0x800,6)
    header.writeUInt16LE(8,8)
    header.writeUInt32LE(crc32(bytes),14)
    header.writeUInt32LE(packed.length,18)
    header.writeUInt32LE(bytes.length,22)
    header.writeUInt16LE(key.length,26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50)
    header.copy(entry,6,4)
    entry.writeUInt32LE(offset,42)
    index.push(entry,key)
    local.push(header,key,packed)
    offset += header.length+key.length+packed.length
  }
  const end = Buffer.alloc(22), central = Buffer.concat(index)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(index.length/2,8)
  end.writeUInt16LE(index.length/2,10)
  end.writeUInt32LE(central.length,12)
  end.writeUInt32LE(offset,16)
  fs.writeFileSync(file,Buffer.concat([...local,central,end]))
}

const defaults = fs.readFileSync(path.resolve(__dirname,'../../app/assets/database-v1.json'))
const empty = {version:1,events:[],bindings:{}}
const main = 'project.ldtk'
const manifest = {format:'ldtk-zip',version:1,project:main}

test('prototype ZIP retains all entries, promotes only project-local sheets and never overwrites',t=>{
  const {source,target,write,root} = fixture(t)
  const level = {iid:'a',identifier:'Town',layerInstances:[],text:'内容'.repeat(100000)}
  const header = {iid:'a',identifier:'Town',externalRelPath:'map/关卡.ldtkl',layerInstances:null}
  const project = {externalLevels:true,levels:[header],defs:{tilesets:[
    {uid:20,identifier:'Terrain',path:'tiles.png'},{uid:21,identifier:'Portraits',relPath:'faces.png'}
  ]}}
  const entries = {
    'map/关卡.ldtkl':JSON.stringify(level,null,4),'tiles.png':'terrain','faces.png':'custom',
    'atlas/actors.png':'sprites','atlas/portraits.png':'unused',
    'game/database.json':JSON.stringify({...JSON.parse(defaults),gold:42},null,4),
    'campaign/assets.bin':Buffer.from([1,255,0]),'extension/custom.bin':'private'
  }
  legacyZip(source,{'manifest.json':JSON.stringify({...manifest,format:'ldtk-zip-prototype',custom:true}),
    [main]:JSON.stringify(project),...entries})
  write('game/events.json','unrelated')
  const original = fs.readFileSync(source)
  assert.throws(()=>storage.create(source),/upgrade-ldtk/)
  assert.throws(()=>upgrade(source,source),/目标已存在/)
  assert.deepEqual(upgrade(source,target).added,['game/events.json'])
  assert.deepEqual(fs.readFileSync(source),original)
  const current = zip.open(target)
  try {
    assert.equal(current.manifest.format,'ldtk-zip')
    assert.equal(current.manifest.custom,true)
    const upgraded = JSON.parse(current.read(main))
    assert.deepEqual(upgraded.defs.tilesets.map(t=>[t.uid,t.identifier,t.relPath]),[
      [20,'Terrain','tiles.png'],[21,'Portraits','faces.png'],[22,'Actors','atlas/actors.png']
    ])
    assert.deepEqual(JSON.parse(current.read('game/events.json')),empty)
    for (const [name,data] of Object.entries(entries)) assert.deepEqual(current.read(name),Buffer.from(data))
  } finally {current.close()}
  const output = fs.readFileSync(target)
  assert.throws(()=>upgrade(source,target),/目标已存在/)
  assert.deepEqual(fs.readFileSync(target),output)
  assert.deepEqual(fs.readdirSync(root).sort(),['game',path.basename(source),path.basename(target)].sort())
})

test('missing database in a v1 ZIP requires explicit CLI upgrade and keeps custom events',t=>{
  const {source,target,write} = fixture(t)
  const events = JSON.stringify({...empty,levels:{Town:{blockedTiles:[7]}}},null,2)
  const project = JSON.stringify({defs:{tilesets:[]},levels:[]},null,4)
  legacyZip(source,{'manifest.json':JSON.stringify(manifest),[main]:project,'game/events.json':events})
  write('atlas/actors.png','not in archive')
  write('game/database.json','unrelated')
  assert.throws(()=>zip.open(source),/game\/database\.json/)
  execFileSync(process.execPath,[require.resolve('../../tools/upgrade-ldtk.cjs'),source,target],{windowsHide:true})
  const current = zip.open(target)
  try {
    assert.equal(current.read(main).toString(),project)
    assert.equal(current.read('game/events.json').toString(),events)
    assert.deepEqual(current.read('game/database.json'),defaults)
    assert.ok(!current.names().includes('atlas/actors.png'))
  } finally {current.close()}
})

test('standard JSON with external levels and campaign survives upgrade, export and upgrade again',t=>{
  const {root,file,write,source,target} = fixture(t)
  const header = {iid:'v',identifier:'Village',externalRelPath:'levels/v.ldtkl',layerInstances:null}
  const doc = JSON.stringify({defs:{tilesets:[]},levels:[header],externalLevels:true})
  fs.writeFileSync(source,'\uFEFF'+doc)
  write(header.externalRelPath,JSON.stringify({...header,externalRelPath:null,bgRelPath:'bg.png',layerInstances:[]}))
  const files = {
    'bg.png':'landscape','atlas/actors.png':'walk','atlas/portraits.png':'face',
    'game/database.json':JSON.stringify({...JSON.parse(defaults),gold:777}),
    'game/events.json':JSON.stringify({...empty,extra:'custom'}),
    'campaign/manifest.json':JSON.stringify({format:'campaign-resources-v1',fonts:['res://fonts/a.otf'],
      audio:{'res://music/a.ogg':{size:5}}}),
    'campaign/assets.bin':'bytes','campaign/fonts/a.otf':'font','campaign/music/a.ogg':'audio',
    'campaign/LICENSE':'rights','campaign/licenses/notice.txt':'text'
  }
  for (const [name,data] of Object.entries(files)) write(name,data)
  write('private.txt','secret')
  write('game/temp.json','not a resource')
  assert.deepEqual(upgrade(source,target).added,[])
  const exported = storage.exportJson(target,root)
  const rebuilt = file('copy.ldtk')
  upgrade(exported,rebuilt)
  for (const name of [target,rebuilt]) {
    const current = zip.open(name)
    try {
      for (const [rel,value] of Object.entries(files)) assert.equal(current.read(rel).toString(),value)
      assert.equal(current.names().includes('private.txt'),false)
      assert.equal(current.names().includes('game/temp.json'),false)
      const p = JSON.parse(current.read(main))
      assert.deepEqual(p.defs.tilesets.map(t=>t.identifier),['Actors','Portraits'])
      assert.equal(JSON.parse(current.read(p.levels[0].externalRelPath)).bgRelPath,'bg.png')
    } finally {current.close()}
  }
})

test('failed conversion never publishes incomplete data or leaves staging files',t=>{
  const {root,write,source,target} = fixture(t)
  const doc = JSON.stringify({levels:[]})
  fs.writeFileSync(source,doc)
  write('campaign/manifest.json',JSON.stringify({format:'campaign-resources-v1'}))
  assert.throws(()=>upgrade(source,target),/assets.bin/)
  write('campaign/assets.bin','data')
  write('game/events.json','malformed')
  assert.throws(()=>upgrade(source,target),/events\.json/)
  assert.deepEqual(fs.readdirSync(root).sort(),['campaign','game',path.basename(source)].sort())
  assert.equal(fs.readFileSync(source,'utf8'),doc)
})
