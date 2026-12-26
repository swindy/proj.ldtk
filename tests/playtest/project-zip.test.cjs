const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zip = require('../../app/assets/project-zip.cjs')

const manifest = {format:'ldtk-zip', version:1, project:'project.ldtk'}
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '工程 zip-'))
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}))
  return path.join(dir, '地图.ldtk')
}

function entries() {
  return new Map([
    ['project.ldtk', JSON.stringify({externalLevels:true, levels:[{externalRelPath:'levels/村庄.ldtkl'}]})],
    ['levels/村庄.ldtkl', JSON.stringify({identifier:'place_127', tiles:Array(500).fill(123)})],
    ['atlas/actors.png', Buffer.from([0x89,80,78,71,0,1,2,3])],
    ['game/empty', '']
  ])
}

test('JSON fallback and UTF-8 STORE/DEFLATE round trip, including replacement', t => {
  const file = fixture(t)
  assert.equal(zip.isZip(file), false)
  fs.writeFileSync(file, '{"levels":[]}')
  assert.equal(zip.isZip(file), false)
  const data = entries()
  zip.pack(file, data, manifest)
  assert.equal(zip.isZip(file), true)
  const archive = zip.open(file)
  try {
    assert.deepEqual(archive.manifest, manifest)
    assert.equal(archive.project, manifest.project)
    assert.deepEqual(archive.names(), ['manifest.json', ...data.keys()])
    for (const [name, value] of data) assert.deepEqual(archive.read(name), Buffer.from(value))
    assert.throws(() => archive.read('../missing.png'), /unavailable/)
  } finally {
    archive.close()
  }
  assert.throws(() => archive.read('project.ldtk'), /unavailable/)
  assert.ok(fs.statSync(file).size < data.get('levels/村庄.ldtkl').length)
  zip.pack(file, new Map([['地图.ldtk', '{}']]),
    {...manifest, project:'地图.ldtk', format:'ldtk-zip-prototype'})
  const again = zip.open(file)
  try {
    assert.equal(again.read(again.project).toString(), '{}')
  } finally {
    again.close()
  }
})

test('unrelated binary data is read and CRC-checked only when requested', t => {
  const file = fixture(t), data = entries()
  zip.pack(file, data, manifest)
  const buf = fs.readFileSync(file)
  const pos = buf.indexOf(data.get('atlas/actors.png'))
  assert.ok(pos > 0)
  buf[pos] ^= 1
  fs.writeFileSync(file, buf)
  const archive = zip.open(file)
  try {
    assert.equal(archive.read(archive.project).toString(), data.get('project.ldtk'))
    assert.throws(() => archive.read('atlas/actors.png'), /CRC/)
  } finally {
    archive.close()
  }
})

test('DEFLATE output cannot exceed its declared size', t => {
  const file = fixture(t), level = 'levels/村庄.ldtkl'
  zip.pack(file, entries(), manifest)
  const buf = fs.readFileSync(file)
  const central = buf.lastIndexOf(level) - 46
  const local = buf.readUInt32LE(central + 42)
  assert.equal(buf.readUInt16LE(central + 10), 8)
  buf.writeUInt32LE(1, central + 24)
  buf.writeUInt32LE(1, local + 22)
  fs.writeFileSync(file, buf)
  const archive = zip.open(file)
  try {
    assert.throws(() => archive.read(level), {code:'ERR_BUFFER_TOO_LARGE'})
  } finally {
    archive.close()
  }
})

test('failed saves preserve the previous archive and leave no temporary files', t => {
  const file = fixture(t)
  zip.pack(file, entries(), manifest)
  const before = fs.readFileSync(file)
  for (const name of ['../map', 'C:/temp', '/absolute', 'a//b', 'a\\b', 'CON.png',
    'data:stream', 'dir./file', 'manifest.json', 'Atlas/ACTORS.PNG', 'ATLAS', 'project.ldtk/sub']) {
    assert.throws(() => zip.pack(file, entries().set(name, ''), manifest), /LDtk ZIP/, name)
  }
  assert.throws(() => zip.pack(file, entries(), {...manifest, version:2}), /manifest/)
  assert.throws(() => zip.pack(file, entries(), {...manifest, project:'other.ldtk'}), /project/)
  assert.deepEqual(fs.readFileSync(file), before)
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)])
})

test('foreign packages with invalid directory entries are rejected before extraction', t => {
  const file = fixture(t)
  zip.pack(file, entries().set('other.json', ''), manifest)
  const archive = fs.readFileSync(file)
  const entry = archive.lastIndexOf('other.json') - 46
  assert.equal(archive.readUInt32LE(entry), 0x02014b50)
  for (const mutate of [
    b => b.write('../map.png', entry + 46),
    b => b.writeUInt16LE(0xa000, entry + 40), // Unix symbolic link
    b => b.writeUInt16LE(1, entry + 8), // encryption
    b => b.writeUInt16LE(45, entry + 6), // ZIP64
    b => b.writeUInt16LE(0xffff, b.length - 12),
    b => { // unreasonable advertised output size
      b.writeUInt16LE(8, entry + 10)
      b.writeUInt32LE(0x7fffffff, entry + 24)
    }
  ]) {
    const invalid = Buffer.from(archive)
    mutate(invalid)
    fs.writeFileSync(file, invalid)
    assert.throws(() => zip.open(file), /LDtk ZIP/)
  }
  fs.writeFileSync(file, archive.subarray(0, archive.length - 5))
  assert.throws(() => zip.open(file), /directory/)
})
