// After a debug build, run node tests/playtest/archive-cli.cjs [proj.tun directory or .ldtk file] [tun-game.exe].
// Pass --cache-only with a map of at least 8 levels to test lazy loading and incremental saves alone.
// Pass --atlas-only to exercise ZIP textures and save on the sample or a single-atlas starting level.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {randomUUID, createHash} = require('node:crypto')
const {spawnSync} = require('node:child_process')
const storage = require('../../app/assets/project-storage.cjs')
const {upgrade} = require('../../tools/upgrade-ldtk.cjs')
const zip = require('../../app/assets/project-zip.cjs')
const repo = path.resolve(__dirname, '../..')
const cacheOnly = process.argv.includes('--cache-only')
const atlasOnly = process.argv.includes('--atlas-only')
assert.ok(!(cacheOnly && atlasOnly),'Choose one cache test')
const [arg,exe] = process.argv.slice(2).filter(a => a !== '--cache-only' && a !== '--atlas-only')
const input = path.resolve(arg || path.join(repo,'app/extraFiles/packedSamples/Typical_TopDown_example.ldtk'))
const source = fs.statSync(input).isDirectory() ? path.join(input,'Arts/Maps/TunShiTianDi.ldtk') : input
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'LDtk 压缩工程-'))
const digest = data => createHash('sha256').update(data).digest('hex')

function run(name, project, level, verify) {
  const dir = fs.mkdtempSync(path.join(tmp, name+'-'))
  const session = randomUUID()
  const file = path.join(dir, 'request.json')
  fs.writeFileSync(file, JSON.stringify({version:1, session, project, level, exe, verify}))
  // The debug CLI creates its own userData and project fixture under os.tmpdir().
  const env = {...process.env, TEMP:dir, TMP:dir, TMPDIR:dir}
  const p = spawnSync(require('../../app/node_modules/electron'),
    ['app', '--test-case', name, '--request', file],
    {cwd:repo, encoding:'utf8', windowsHide:true, timeout:75000, env})
  assert.ifError(p.error)
  const output = path.join(dir,'editor.json')
  const log = p.stderr.slice(-1200) + p.stdout.slice(-1200)
  assert.ok(fs.existsSync(output), name + ' produced no result\n' + log)
  const result = JSON.parse(fs.readFileSync(output))
  assert.equal(result.session, session)
  assert.equal(result.code, 0, name + ' failed: ' + result.message + '\n' + log)
  assert.equal(p.status, 0, log)
  if (level != null) assert.equal(result.data.level, level)
  return result.data
}

// Compare rendered tile identities independently of JSON formatting and iteration order.
function describe(file) {
  assert.equal(zip.isZip(file), true, file)
  const archive = zip.open(file)
  try {
    const project = JSON.parse(archive.read(archive.project))
    assert.equal(project.externalLevels, true)
    const atlases = project.defs.tilesets.filter(t => t.relPath)
      .map(t => [t.identifier, digest(archive.read(t.relPath))])
    const assets = archive.names().filter(n => /^(baked|game|atlas)\//.test(n)).sort()
      .map(n => [n, digest(archive.read(n))])
    let tiles = 0
    const levels = project.levels.map(header => {
      assert.equal(header.layerInstances, null)
      assert.match(header.externalRelPath, /\.ldtkl$/)
      const level = JSON.parse(archive.read(header.externalRelPath))
      assert.equal(level.iid, header.iid)
      assert.equal(level.identifier, header.identifier)
      const layers = level.layerInstances.map(layer => {
        const grid = (layer.gridTiles || []).map(t => [t.px, t.src, t.t, t.f])
        grid.sort((a,b) => a[0][1] - b[0][1] || a[0][0] - b[0][0])
        tiles += grid.length
        return [layer.__identifier, layer.__tilesetDefUid, grid.length, digest(JSON.stringify(grid)),
          (layer.entityInstances || []).length]
      })
      return {id:level.identifier, iid:level.iid, width:level.pxWid, height:level.pxHei, layers}
    })
    if (!cacheOnly) assert.ok(tiles > 0 && atlases.length > 0, 'The test map needs painted tiles and an atlas')
    return {iid:project.iid, levels, tiles, atlases, assets}
  } finally { archive.close() }
}

function checkCache(project, before, preferred) {
  assert.ok(before.levels.length>=8, 'The cache test needs a project with at least 8 levels')
  const painted = l => l.layers.some(layer => layer[2]>0)
  const target = painted(preferred) ? preferred : before.levels.find(painted) || preferred
  const result = run('archive-cache',project,target.id)
  assert.ok(path.isAbsolute(result.file) && path.relative(tmp,result.file).startsWith('archive-cache-'))
  assert.equal(result.initialLoaded,1)
  assert.equal(result.initialReads,1)
  assert.equal(result.written,1)
  assert.equal(result.copied,before.levels.length-1)

  // Independently verify that every untouched level payload survived byte-for-byte.
  const original = zip.open(project)
  try {
    const saved = zip.open(result.file)
    try {
      const levels = JSON.parse(original.read(original.project)).levels
      const updated = JSON.parse(saved.read(saved.project)).levels
      assert.deepEqual(updated.map(l => l.iid),levels.map(l => l.iid))
      for (const [i,level] of levels.entries()) {
        const previous = original.read(level.externalRelPath)
        const next = saved.read(updated[i].externalRelPath)
        const changed = digest(previous) !== digest(next)
        assert.equal(changed,level.iid===target.iid,level.identifier)
        if (changed) {
          const refs = body => JSON.parse(body).layerInstances.flatMap(li => li.entityInstances.flatMap(e =>
            e.fieldInstances.filter(f => f.__type.includes('EntityRef')).map(f => [e.iid,f.defUid,f.__value])))
          assert.deepEqual(refs(next),refs(previous),'EntityRef targets changed')
        }
      }
    } finally { saved.close() }
  } finally { original.close() }
  const reopened = run('archive-cache',result.file,target.id,result.verify)
  assert.equal(reopened.flips,result.verify.flips)
  console.log('PASS ZIP cache, undo/redo, eviction, save and reopen', target.id,
    {initialReads:result.initialReads, initialLoaded:result.initialLoaded, reads:result.reads,
      retained:result.retained, written:result.written, copied:result.copied, checkedCrossWorldRefs:reopened.references})
}

function checkAtlases(project,before) {
  const single = l => {
    const uids = new Set(l.layers.map(a=>a[1]).filter(uid=>uid!=null))
    return uids.size===1 && l.layers.some(a=>a[2]>0) ? [...uids][0] : null
  }
  const first = before.levels[0]
  const active = single(first)
  const original = zip.open(project)
  try {
    const defs = JSON.parse(original.read(original.project)).defs.tilesets
    const source = defs.find(t=>t.relPath && /\.png$/i.test(t.relPath))
    const pathFor = uid => defs.find(t=>t.uid===uid)?.relPath
    if (!source || !pathFor(active)) {
      assert.ok(!atlasOnly,'Atlas test requires a PNG and a painted starting level with one external tileset')
      return
    }
    const same = before.levels.slice(1).find(l=>single(l)===active)
    const other = before.levels.find(l=>pathFor(single(l)) && pathFor(single(l))!==pathFor(active))
    const result = run('archive-atlas',project,first.id,
      {active,same:same?.iid,other:other?.iid,otherUid:other && single(other)})
    assert.ok(path.isAbsolute(result.file) && path.relative(tmp,result.file).startsWith('archive-atlas-'))
    assert.equal(result.initial,1)
    assert.equal(result.retained,result.limit)
    assert.ok(result.stats.released>=2)
    assert.equal(result.switched,!!other)

    // Check all source images and the test copies independently of the renderer cache.
    const saved = zip.open(result.file)
    try {
      const tilesets = JSON.parse(saved.read(saved.project)).defs.tilesets
      for (const td of defs.filter(t=>t.relPath))
        assert.equal(digest(saved.read(td.relPath)),digest(original.read(td.relPath)),td.identifier)
      const expected = digest(original.read(source.relPath))
      for (let i=0; i<6; i++) {
        const name = 'cache-test/atlas-'+i+'.png'
        assert.equal(digest(saved.read(name)),expected,name)
        const copies = tilesets.filter(t=>t.relPath===name)
        assert.equal(copies.length,i===0 ? 2 : 1,name)
        if (i===5 && source.cachedPixelData)
          assert.deepEqual(copies[0].cachedPixelData,source.cachedPixelData,'Lost cold atlas metadata')
      }
    } finally { saved.close() }
    console.log('PASS ZIP atlas demand, shared textures, eviction, disposal, reload and save',first.id,
      {initial:result.initial,retained:result.retained,switched:result.switched,...result.stats})
  } finally { original.close() }
}

function checkRoundTrip(project, before, target) {
  const fresh = run('archive-new')
  assert.ok(zip.isZip(fresh.file))
  run('validate',fresh.file,fresh.level)
  console.log('PASS default new ZIP project',fresh.level)
  const saved = run('archive-save', project, target.id).file
  assert.ok(path.isAbsolute(saved) && path.relative(tmp, saved).startsWith('archive-save-'),
    'Expected a separate temporary editor fixture, got ' + saved)
  assert.deepEqual(describe(saved),before)
  run('validate', saved, target.id)
  const exported = storage.exportJson(saved,tmp)
  assert.ok(!zip.isZip(exported))
  assert.throws(()=>storage.create(exported),/upgrade-ldtk/)
  const converted = path.join(tmp,'upgraded.ldtk')
  upgrade(exported,converted)
  run('validate',converted,target.id)
  console.log('PASS standard JSON export, strict rejection and explicit upgrade')
  if (exe) {
    const game = run('playtest',saved,target.id)
    assert.ok(game.draws>0)
    console.log('PASS ZIP F6',game.level,game.draws,'draws')
  }
  console.log('PASS ZIP save and reopen', target.id, before.levels.length, 'levels,',
    before.tiles, 'tiles,', before.atlases.length, 'tilesets,', before.assets.length, 'resources')
}

try {
  const original = digest(fs.readFileSync(source))
  const project = path.join(tmp, '测试地图.ldtk')
  fs.copyFileSync(source,project)
  const before = describe(project)
  const inputProject = JSON.parse(storage.readMain(source))
  assert.equal(before.iid,inputProject.iid)
  assert.deepEqual(before.levels.map(l => l.iid),inputProject.levels.map(l => l.iid))
  assert.equal(before.atlases.length,inputProject.defs.tilesets.filter(t => t.relPath).length)
  const target = before.levels.find(l => l.id === 'place_127') || before.levels[0]
  if (!cacheOnly) checkAtlases(project,before)
  if (!atlasOnly && (cacheOnly || before.levels.length>=8)) checkCache(project,before,target)
  if (!cacheOnly && !atlasOnly) checkRoundTrip(project,before,target)
  assert.equal(digest(fs.readFileSync(source)), original)
} finally {
  fs.rmSync(tmp,{recursive:true, force:true, maxRetries:4})
}
