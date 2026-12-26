const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zip = require('../../app/assets/project-zip.cjs')
const {collect, openArchive, validateArchive} = require('../../app/assets/project-resources.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ldtk 打包-'))
  t.after(() => fs.rmSync(root, {recursive:true, force:true}))
  const file = name => path.join(root, name)
  function write(name, value) {
    fs.mkdirSync(path.dirname(file(name)), {recursive:true})
    fs.writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value))
  }
  function roundTrip({entries, manifest}, inspect) {
    const archive = file('output.ldtk')
    zip.pack(archive, entries, manifest)
    const reader = zip.open(archive)
    try {
      validateArchive(reader)
      inspect?.(reader, JSON.parse(reader.read(reader.project)))
    } finally {
      reader.close()
    }
  }
  return {file, write, roundTrip}
}

test('LDtk editor samples retain serialized field data, references and layer content', t => {
  const {roundTrip} = fixture(t)
  const samples = path.resolve(__dirname, '../../app/extraFiles/samples')
  for (const name of ['Test_file_for_API_showing_all_features.ldtk', 'SeparateLevelFiles.ldtk']) {
    const original = path.join(samples, name)
    const source = JSON.parse(fs.readFileSync(original))
    roundTrip(collect(original,{newProject:true}), (reader, project) => {
      assert.deepEqual(project.defs, source.defs)
      assert.deepEqual(project.toc, source.toc)
      assert.equal(project.levels.length, source.levels.length)
      for (const [i, header] of project.levels.entries()) {
        const entry = source.levels[i]
        const body = entry.externalRelPath
          ? JSON.parse(fs.readFileSync(path.join(samples, entry.externalRelPath))) : entry
        assert.deepEqual(JSON.parse(reader.read(header.externalRelPath)), body)
        assert.deepEqual(header.fieldInstances, entry.fieldInstances)
        assert.equal(header.layerInstances, null)
        if (entry.externalRelPath) assert.equal(header.externalRelPath, entry.externalRelPath)
      }
      if (name.startsWith('Test_file')) {
        for (const rel of ['README.md', 'externEnums.txt', 'atlas/Beach by deepnight.png'])
          assert.deepEqual(reader.read(rel), fs.readFileSync(path.join(samples, rel)))
        assert.equal(reader.names().some(n => n.startsWith('embedAtlas/')), false)
      }
    })
  }
})

test('inline projects split levels by IID for multiple worlds without touching originals', t => {
  const {file, write, roundTrip} = fixture(t)
  const layer = {gridTiles:[{t:2, px:[1,3]}]}
  const worlds = ['alpha', 'beta'].map(iid => ({
    levels:[{identifier:'Town', iid, layerInstances:[layer]}]
  }))
  const project = {worlds, levels:[], defs:{}, externalLevels:false}
  write('source.ldtk', project)
  roundTrip(collect(file('source.ldtk'),{newProject:true}), (reader, output) => {
    assert.equal(output.externalLevels, true)
    for (const world of output.worlds) {
      const [header] = world.levels
      assert.equal(header.layerInstances, null)
      assert.equal(header.externalRelPath, 'levels/' + header.iid + '.ldtkl')
      const body = JSON.parse(reader.read(header.externalRelPath))
      assert.equal(body.externalRelPath, null)
      assert.deepEqual(body.layerInstances, [layer])
    }
  })
  assert.deepEqual(JSON.parse(fs.readFileSync(file('source.ldtk'))), project)
  roundTrip(collect(file('new.ldtk'), {newProject:true,projectJson:'{"levels":[]}'}))
  assert.equal(fs.existsSync(file('new.ldtk')), false)
})

test('all project references survive moving and importing shared files, including editor values and ToC', t => {
  const {file, write, roundTrip} = fixture(t)
  write('shared/foo.png', 'tiles')
  write('other/foo.png', 'backdrop')
  write('src/配置.txt', 'names')
  write('src/manifest.json', 'my own manifest')
  const atlas = '../shared/foo.png', bg = '../other/foo.png'
  const value = name => ({id:'V_String', params:[name]})
  const refs = [atlas, null, 'manifest.json']
  const def = {uid:12, identifier:'File', type:'F_Path', isArray:true, defaultOverride:value(bg)}
  const field = {defUid:12, __type:'Array<FilePath>', __value:refs,
    realEditorValues:[value(atlas), null, value('manifest.json')]}
  const layer = {__tilesetRelPath:atlas, entityInstances:[{fieldInstances:[field]}]}
  const project = {
    defs:{
      tilesets:[{relPath:atlas}, {relPath:null, embedAtlas:'LdtkIcons'}],
      externalEnums:[{externalRelPath:'配置.txt'}],
      entities:[{identifier:'NPC', fieldDefs:[def]}]
    },
    toc:[{identifier:'NPC', instancesData:[{fields:{File:refs}}]}],
    levels:[{identifier:'Test', layerInstances:[layer], bgRelPath:bg,
      fieldInstances:[{__type:'FilePath', __value:bg, realEditorValues:[value(bg)]}]}]
  }
  roundTrip(collect(file('stage/map.ldtk'), {
    newProject:true,sourceDir:file('src'), projectJson:JSON.stringify(project)
  }), (reader, output) => {
    const [header] = output.levels
    const level = JSON.parse(reader.read(header.externalRelPath))
    const [layer] = level.layerInstances
    const [field] = layer.entityInstances[0].fieldInstances
    const [tiles, nullable, other] = field.__value
    assert.equal(tiles, output.defs.tilesets[0].relPath)
    assert.equal(tiles, layer.__tilesetRelPath)
    assert.equal(nullable, null)
    assert.deepEqual(field.realEditorValues, [value(tiles), null, value(other)])
    assert.deepEqual(output.toc[0].instancesData[0].fields.File, field.__value)
    assert.equal(header.bgRelPath, level.bgRelPath)
    assert.equal(header.fieldInstances[0].__value, level.bgRelPath)
    assert.deepEqual(output.defs.entities[0].fieldDefs[0].defaultOverride, value(level.bgRelPath))
    assert.equal(reader.read(tiles).toString(), 'tiles')
    assert.equal(reader.read(level.bgRelPath).toString(), 'backdrop')
    assert.equal(reader.read(other).toString(), 'my own manifest')
    assert.equal(reader.read('配置.txt').toString(), 'names')
    assert.ok(!reader.names().some(name => name.includes('..')))
  })
})

test('staged level wins over source, inline edits win over stale external paths', t => {
  const {file, write, roundTrip} = fixture(t)
  const rel = 'my map/Town.ldtkl'
  const header = {iid:'town', identifier:'Town', externalRelPath:rel, layerInstances:null}
  const project = {externalLevels:true, levels:[header]}
  write('stage/map.ldtk', project)
  for (const dir of ['stage', 'src'])
    write(dir + '/' + rel, {...header, externalRelPath:null, layerInstances:[{origin:dir}]})
  const check = expected => reader => {
    assert.equal(JSON.parse(reader.read(rel)).layerInstances[0].origin, expected)
  }
  roundTrip(collect(file('stage/map.ldtk'), {newProject:true,sourceDir:file('src')}), check('stage'))
  header.layerInstances = [{origin:'edited'}]
  roundTrip(collect(file('stage/map.ldtk'), {newProject:true,projectJson:JSON.stringify(project)}), check('edited'))
})

test('level bodies are requested individually and duplicate levels receive independent backing names', t => {
  const {file, write, roundTrip} = fixture(t)
  const source = file('source.ldtk')
  write('source.ldtk', {levels:[
    {iid:'a',identifier:'First',layerInstances:[]},
    {iid:'b',identifier:'Second',layerInstances:[]}
  ]})
  write('game/database.json',{version:1})
  write('game/events.json',{version:1,events:[],bindings:{}})
  const {entries,manifest} = collect(source)
  entries.set('levels/b.ldtkl',JSON.stringify({iid:'wrong',identifier:'Second',layerInstances:[]}))
  const filename = file('lazy.ldtk')
  zip.pack(filename,entries,manifest)
  const reader = zip.open(filename)
  try {
    const requested = [], read = reader.read
    reader.read = name => {
      if (name.endsWith('.ldtkl')) requested.push(name)
      return read(name)
    }
    const previous = openArchive(reader)
    assert.deepEqual(requested,[])
    const first = previous.readLevel('a')
    const clone = {...first,iid:'c',identifier:'Clone',externalRelPath:'levels/a.ldtkl'}
    const projectJson = JSON.stringify({levels:[{iid:'a'},clone]})
    roundTrip(collect(source,{previous,projectJson}), (saved,project) => {
      assert.deepEqual(project.levels.map(h=>h.externalRelPath),['levels/a.ldtkl','levels/c.ldtkl'])
      assert.equal(JSON.parse(saved.read('levels/c.ldtkl')).identifier,'Clone')
      assert.ok(!saved.names().includes('levels/b.ldtkl'))
    })
    assert.deepEqual(requested,['levels/a.ldtkl'])
    assert.throws(()=>previous.readLevel('b'),/不匹配/)
    assert.deepEqual(requested,['levels/a.ldtkl','levels/b.ldtkl'])
  } finally {reader.close()}
})

test('atlas names are checked without image reads, including a path supplied only by a layer', t => {
  const {file, write, roundTrip} = fixture(t)
  const definitions = ['atlas/tiles.png','shared.png','atlas/actors.png','atlas/portraits.png']
  const images = [...definitions,'atlas/layer.png']
  for (const name of images) write('src/'+name,name.repeat(100))
  write('src/game/database.json',{animations:[{asset:'shared.png'}]})
  write('src/game/events.json',{version:1,events:[],bindings:{}})
  const project = {
    defs:{tilesets:definitions.map(relPath=>({relPath}))},
    levels:[{iid:'town',layerInstances:[{__tilesetRelPath:'atlas/layer.png'}]}]
  }
  write('src/map.ldtk',project)
  const {entries,manifest} = collect(file('src/map.ldtk'))
  const archive = file('in.ldtk')
  zip.pack(archive,entries,manifest)
  const reader = zip.open(archive)
  try {
    const materialized = []
    const read = reader.read
    reader.read = name => {
      assert.ok(!images.includes(name),'unexpected image read: '+name)
      return read(name)
    }
    const previous = openArchive(reader,name=>materialized.push(name))
    assert.deepEqual(materialized,['game/events.json','game/database.json','shared.png'])
    assert.equal(previous.atlasNames.has('atlas/layer.png'),false)
    project.levels[0] = previous.readLevel('town')
    assert.deepEqual(materialized,['game/events.json','game/database.json','shared.png'])
    assert.deepEqual(previous.atlasNames,new Set(images))
    // No working images exist. Rebuilding the level must reuse its atlas.
    for (const name of ['game/events.json','game/database.json'])
      write('work/'+name,reader.read(name).toString())
    roundTrip(collect(file('work/map.ldtk'),{previous,projectJson:JSON.stringify(project)}),saved=>{
      for (const name of images) assert.equal(saved.read(name).toString(),name.repeat(100))
    })
  } finally {reader.close()}
})

test('RPG and baked data copied without unrelated settings, backups or tools', t => {
  const {file, write, roundTrip} = fixture(t)
  write('map.ldtk', {levels:[],defs:{tilesets:[{relPath:'atlas/actors.png'},{relPath:'atlas/portraits.png'}]}})
  write('game/database.json', {animations:[{asset:'fx/a.png'}], items:[{id:'potion'}]})
  const include = ['game/events.json', 'game/fx/a.png', 'atlas/actors.png', 'atlas/portraits.png',
    'baked/ldtk/ldtk-bundle.json', 'baked/ldtk/pool.bin', 'baked/place_127/manifest.json']
  const exclude = ['playtest.json', 'map/backups/map.ldtk', 'tools/local.py', 'another.ldtk',
    'baked/.cache/state.json', 'baked/backups/stale.ldtk', 'baked/build.mjs']
  for (const name of [...include, ...exclude]) write(name, '{}')
  roundTrip(collect(file('map.ldtk')), reader => {
    for (const name of include) assert.equal(reader.read(name).toString(), '{}')
    for (const name of exclude) assert.ok(!reader.names().includes(name))
    assert.equal(reader.manifest.hd2d, 'baked/ldtk/ldtk-bundle.json')
    assert.equal(reader.manifest.tilemap, 'baked/place_127/manifest.json')
    const database = JSON.parse(reader.read('game/database.json'))
    assert.equal(database.animations[0].asset, 'game/fx/a.png')
    assert.deepEqual(database.items, [{id:'potion'}])
  })
})

test('missing resources, mismatched levels and package references outside the archive fail clearly', t => {
  const {file, write, roundTrip} = fixture(t)
  const save = project => collect(file('new.ldtk'), {newProject:true,projectJson:JSON.stringify(project)})
  assert.throws(() => save({defs:{tilesets:[{relPath:'absent.png'}]}}), /absent\.png/)
  const header = {iid:'a', externalRelPath:'Town.ldtkl'}
  assert.throws(() => save({levels:[header]}), /Town\.ldtkl/)
  write('Town.ldtkl', {iid:'b', layerInstances:[]})
  assert.throws(() => save({levels:[header]}), /不匹配/)
  const result = save({levels:[{iid:'a', layerInstances:[]}]})
  const main = JSON.parse(result.entries.get('project.ldtk'))
  for (const relPath of ['../tiles.png','missing.png','manifest.json','levels/a.ldtkl']) {
    const altered = new Map(result.entries)
    altered.set('project.ldtk',JSON.stringify({...main,defs:{tilesets:[{relPath}]}}))
    assert.throws(()=>roundTrip({...result,entries:altered}),/资源路径/)
  }
  for (const unsafe of ['../assets.png', 'C:/file', 'no-such-file.png']) {
    const field = {__type:'FilePath', __value:null, realEditorValues:[{id:'V_String', params:[unsafe]}]}
    result.entries.set('levels/a.ldtkl', JSON.stringify({iid:'a', layerInstances:[], fieldInstances:[field]}))
    assert.throws(() => roundTrip(result), /资源路径/)
  }
})
