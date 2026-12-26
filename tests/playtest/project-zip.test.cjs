const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const {randomBytes} = require('node:crypto')
const zip = require('../../app/assets/project-zip.cjs')

const {missingGameData} = require('../../app/assets/project-resources.cjs')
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
    ...missingGameData(),['game/empty', '']
  ])
}

test('JSON detection and UTF-8 STORE/DEFLATE round trip, including replacement', t => {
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
  assert.throws(()=>zip.pack(file,data,{...manifest,format:'ldtk-zip-prototype'}),/upgrade-ldtk/)
  assert.throws(()=>zip.pack(file,new Map([[manifest.project,'{}']]),manifest),/game\/database\.json/)
  zip.pack(file, new Map([...missingGameData(),['地图.ldtk', '{}']]),{...manifest,project:'地图.ldtk'})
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

function location(buf, name) {
  const central = buf.lastIndexOf(name) - 46
  assert.equal(buf.readUInt32LE(central), 0x02014b50)
  const local = buf.readUInt32LE(central + 42)
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
  return {local, start, data:buf.subarray(start,start + buf.readUInt32LE(central + 20))}
}

test('same-path incremental save copies large unchanged entries without decoding or recompressing', t => {
  const file = fixture(t), level = 'levels/村庄.ldtkl', image = 'atlas/actors.png'
  const data = entries().set(image, randomBytes(150000)).set(level, randomBytes(160000).toString('hex'))
  zip.pack(file, data, manifest)
  const before = fs.readFileSync(file)
  const source = zip.open(file)
  t.after(() => source.close())
  const compressed = source.info(level)
  assert.equal(compressed.length, data.get(level).length)
  assert.ok(compressed.method === 8 && compressed.packed > 65536)
  assert.equal(source.info(image).method, 0)
  assert.throws(() => source.info('missing'), /unavailable/)
  const next = new Map([
    ...['game/database.json','game/events.json'].map(name=>[name,source.raw(name)]),
    [source.project, source.raw(source.project)],
    [level, source.raw(level)],
    [image, source.reuse(image, data.get(image))],
    ['新增.txt',source.reuse('新增.txt','new')]
  ])
  const compress = zlib.deflateRawSync, inflate = zlib.inflateRawSync, read = fs.readSync
  const encoded = []
  try {
    fs.readSync = (fd,buf,pos,size,start) => {
      assert.ok(size <= 65536, 'unexpected large read '+size)
      return read(fd,buf,pos,size,start)
    }
    zlib.inflateRawSync = () => assert.fail('inflated an unchanged entry')
    zlib.deflateRawSync = (buf,opts) => {
      encoded.push(buf.toString())
      return compress(buf,opts)
    }
    zip.pack(file,next,source.manifest)
  } finally {
    zlib.deflateRawSync = compress
    zlib.inflateRawSync = inflate
    fs.readSync = read
  }
  assert.deepEqual(encoded,[JSON.stringify(manifest),'new'])
  const after = fs.readFileSync(file)
  for (const name of [image,level])
    assert.deepEqual(location(before,name).data,location(after,name).data)
  assert.throws(() => source.read('game/empty'),/changed/) // Snapshot offsets are now stale.
  const result = zip.open(file)
  try {
    assert.deepEqual(result.info(level),compressed)
    assert.deepEqual(result.read(image),data.get(image))
    assert.equal(result.read(level).toString(),data.get(level))
    assert.equal(result.read('新增.txt').toString(),'new')
    assert.throws(() => result.read('game/empty'),/unavailable/)
  } finally { result.close() }
})

test('reuse distinguishes equal-length edits and copies UTF-8 content across archives', t => {
  const file = fixture(t), dest = path.join(path.dirname(file),'copy.ldtk')
  const data = entries().set('text','甲')
  zip.pack(file,data,manifest)
  const src = zip.open(file)
  try {
    assert.equal(src.reuse('text','乙'),'乙')
    const next = new Map([...missingGameData(),['project.ldtk',src.raw('project.ldtk')], ['text','乙'],
      ['original',src.reuse('text','甲')], ['empty',src.raw('game/empty')]])
    zip.pack(dest,next,manifest)
  } finally { src.close() }
  const copy = zip.open(dest)
  try {
    assert.equal(copy.read('original').toString(),'甲')
    assert.equal(copy.read('text').toString(),'乙')
    assert.equal(copy.read('empty').length,0)
  } finally { copy.close() }
})

test('raw-copy corruption, invalid headers, stale references and interrupted writes keep the original intact', t => {
  const file = fixture(t), level = 'levels/村庄.ldtkl'
  zip.pack(file,entries(),manifest)
  const bytes = fs.readFileSync(file)
  for (const [name,field] of [[level,'start'],['atlas/actors.png','start'],[level,'local']]) {
    const invalid = Buffer.from(bytes)
    invalid[location(bytes,name)[field]] ^= 1
    fs.writeFileSync(file,invalid)
    const src = zip.open(file)
    try {
      assert.throws(() => zip.pack(file,entries().set(name,src.raw(name)),manifest),/CRC|header/)
      assert.deepEqual(fs.readFileSync(file),invalid)
    } finally { src.close() }
  }
  fs.writeFileSync(file,bytes)
  const src = zip.open(file)
  const next = entries().set(level,src.raw(level))
  const write = fs.writeFileSync
  try {
    fs.writeFileSync = (fd,b) => {
      if (b.equals(location(bytes,level).data)) throw Error('simulated full disk')
      return write(fd,b)
    }
    assert.throws(() => zip.pack(file,next,manifest),/full disk/)
  } finally {
    fs.writeFileSync = write
    src.close()
  }
  assert.throws(() => zip.pack(file,next,manifest),/closed/)
  assert.deepEqual(fs.readFileSync(file),bytes)
  assert.deepEqual(fs.readdirSync(path.dirname(file)),[path.basename(file)])
})
