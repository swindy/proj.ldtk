const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {crc32,deflateSync} = require('node:zlib')
const {importAtlases} = require('../../tools/import-rpg-atlases.cjs')
const zip = require('../../app/assets/project-zip.cjs')

function png(w,h,shade) {
  const be = n=>{const buf=Buffer.alloc(4);buf.writeUInt32BE(n);return buf}
  function chunk(name,...parts) {
    const body=Buffer.concat([Buffer.from(name),...parts])
    return Buffer.concat([be(body.length-4),body,be(crc32(body))])
  }
  const row=Buffer.alloc(w*4+1,shade)
  row[0]=0
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',be(w),be(h),Buffer.from([8,6,0,0,0])),
    chunk('IDAT',deflateSync(Buffer.concat(Array(h).fill(row)))),chunk('IEND')])
}

test('explicit import backs up ZIP, preserves level data and refuses replacement conflicts',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ldtk-rpg-import-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const [file,walk,face,backup]=['地图.ldtk','walk.png','face.png','previous.bak'].map(x=>path.join(dir,x))
  const level={iid:'room',uid:33,identifier:'Room',externalRelPath:null,layerInstances:[]}
  const json=JSON.stringify({nextUid:8,defs:{tilesets:[]},levels:[level]})
  const storage = require('../../app/assets/project-storage.cjs')
  storage.importProject(file,file,json)
  const original = fs.readFileSync(file)
  fs.writeFileSync(walk,png(1536,240,125))
  fs.writeFileSync(face,png(768,720,30))
  assert.throws(()=>importAtlases(file,face,walk,backup),/Actors/)
  assert.deepEqual(fs.readFileSync(file),original)
  importAtlases(file,walk,face,backup)
  assert.deepEqual(fs.readFileSync(backup),original)
  const reader=zip.open(file)
  try {
    const data=JSON.parse(reader.read(reader.project))
    assert.deepEqual(data.defs.tilesets.map(t=>[t.uid,t.identifier,t.relPath,t.tileGridSize]),[
      [34,'Actors','atlas/actors.png',16],[35,'Portraits','atlas/portraits.png',48]])
    assert.equal(data.nextUid,36)
    assert.deepEqual(JSON.parse(reader.read(data.levels[0].externalRelPath)),level)
    assert.deepEqual(reader.read('atlas/actors.png'),fs.readFileSync(walk))
    assert.deepEqual(reader.read('atlas/portraits.png'),fs.readFileSync(face))
  } finally {reader.close()}
  const saved=fs.readFileSync(file)
  assert.throws(()=>importAtlases(file,walk,face,backup),/EEXIST/)
  fs.writeFileSync(walk,png(1536,240,210))
  assert.throws(()=>importAtlases(file,walk,face,backup+'.2'),/保留已有图片/)
  assert.deepEqual(fs.readFileSync(file),saved)
  assert.deepEqual(fs.readFileSync(backup),original)
})
