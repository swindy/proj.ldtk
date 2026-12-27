// Synchronous, seekable storage for the editor's LDtk packages. ZIP32 only,
// with UTF-8 paths and one STORE or DEFLATE stream per file.
const fs = require('node:fs')
const path = require('node:path')
const {randomUUID} = require('node:crypto')
const zlib = require('node:zlib')

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50
const MiB = 1024 * 1024
const MAX_TOTAL = 2048 * MiB, MAX_INDEX = 32 * MiB
const maxSize = name => name === 'manifest.json' ? 65536 : 512 * MiB
const rawEntries = new WeakMap()

// ZIP's CRC covers the uncompressed data. An optional, private central-directory
// extra field lets us also detect damaged DEFLATE bytes during a raw copy.
// Archives written by other tools remain readable without the field.
const PACKED_CRC = 0x4c44
function packedChecksum(index, start, size) {
  const end = start + size
  check(end <= index.length, 'truncated central directory extra fields')
  for (let pos = start; pos + 4 <= end;) {
    const type = index.readUInt16LE(pos), length = index.readUInt16LE(pos + 2)
    pos += 4
    check(pos + length <= end, 'invalid central directory extra field')
    if (type === PACKED_CRC && length === 8 && index.toString('latin1',pos,pos+4) === 'LDZ1')
      return index.readUInt32LE(pos + 4)
    pos += length
  }
}

// Electron 24's Node predates zlib.crc32.
const crcTable = Uint32Array.from({length:256}, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})
const crc32 = zlib.crc32 || ((data, previous = 0) => {
  let crc = ~previous
  for (let i = 0; i < data.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ data[i]) & 255]
  return ~crc >>> 0
})

function check(ok, reason) {
  if (!ok) throw Error('LDtk ZIP: ' + reason)
}

// Use the same rules when creating archives and when opening foreign ones.
// This also prevents two entries from targeting the same file on Windows.
function validateTree() {
  const seen = new Set(), files = new Set(), directories = new Set()
  let total = 0
  return (name, size, directory = false) => {
    const parts = name.split('/')
    check(parts.length <= 128 && Buffer.byteLength(name) <= 4096 && parts.every(p =>
      p && !/[ .]$|[\\<>:"|?*\x00-\x1f]/.test(p) &&
      !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(p)
    ), 'invalid path ' + name)
    const key = name.normalize('NFC').toUpperCase()
    check(!seen.has(key), 'duplicate path ' + name)
    seen.add(key)
    for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i + 1)) {
      const dir = key.slice(0, i)
      check(!files.has(dir), 'file used as directory ' + name)
      directories.add(dir)
    }
    if (!directory) {
      check(!directories.has(key), 'directory used as file ' + name)
      files.add(key)
    }
    total += size
    check(size <= maxSize(name) && total <= MAX_TOTAL, 'size limit exceeded ' + name)
  }
}

const upgradeHint = '请先运行 node tools/upgrade-ldtk.cjs 旧工程.ldtk 新工程.ldtk'
function validateManifest(manifest, entries, legacy = false) {
  const split = !legacy && manifest?.version === 2
  check((manifest?.format === 'ldtk-zip' || (legacy && manifest?.format === 'ldtk-zip-prototype')) &&
    (manifest.version === 1 || split), 'unsupported manifest · ' + upgradeHint)
  check(typeof manifest.project === 'string' && /^[^/]+\.ldtk$/i.test(manifest.project) &&
    entries.has(manifest.project), 'missing or invalid project entry')
  if (split) {
    check(manifest.game === 'game/runtime.json' && entries.has(manifest.game),
      'v2 manifest requires game/runtime.json')
    check(!entries.has('game/database.json') && !entries.has('game/events.json'),
      'v2 manifest cannot include v1 database or events')
  } else if (!legacy) {
    const missing = ['game/database.json','game/events.json'].filter(name=>!entries.has(name))
    check(!missing.length, '工程缺少 ' + missing.join('、') + ' · ' + upgradeHint)
  }
}

function isZip(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const header = Buffer.alloc(4)
    return fs.readSync(fd, header, 0, 4, 0) === 4 && header.readUInt32LE() === LOCAL
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

function readAt(fd, position, length, buf = Buffer.allocUnsafe(length)) {
  for (let pos = 0; pos < length;) {
    const n = fs.readSync(fd, buf, pos, length - pos, position + pos)
    check(n > 0, 'unexpected end of file')
    pos += n
  }
  return buf
}

function readDirectory(fd) {
  const size = fs.fstatSync(fd).size
  check(size >= 22 && size < 0xffffffff, 'invalid or ZIP64 archive')
  // Our writer never adds a comment, so the common case only needs 22 bytes.
  let tail = readAt(fd, size - 22, 22)
  if (tail.readUInt32LE() !== END || tail.readUInt16LE(20) !== 0)
    tail = readAt(fd, Math.max(0, size - 65557), Math.min(size, 65557))
  let end = tail.length - 22
  while (end >= 0 && (tail.readUInt32LE(end) !== END ||
    end + 22 + tail.readUInt16LE(end + 20) !== tail.length)) end--
  check(end >= 0, 'missing central directory')
  const count = tail.readUInt16LE(end + 10)
  const bytes = tail.readUInt32LE(end + 12)
  const start = tail.readUInt32LE(end + 16)
  check(count < 0xffff && tail.readUInt32LE(end + 4) === 0 && tail.readUInt16LE(end + 8) === count,
    'ZIP64 or split archives are unsupported')
  check(bytes <= MAX_INDEX && start + bytes === size - tail.length + end, 'invalid directory size')
  const index = readAt(fd, start, bytes)
  const entries = new Map(), validate = validateTree()
  let pos = 0
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= bytes && index.readUInt32LE(pos) === CENTRAL, 'invalid directory entry')
    const flags = index.readUInt16LE(pos + 8), method = index.readUInt16LE(pos + 10)
    const crc = index.readUInt32LE(pos + 16), packed = index.readUInt32LE(pos + 20)
    const length = index.readUInt32LE(pos + 24), nameSize = index.readUInt16LE(pos + 28)
    const offset = index.readUInt32LE(pos + 42)
    const type = index.readUInt16LE(pos + 40) & 0xf000
    check(index.readUInt16LE(pos + 6) <= 20, 'ZIP64 or unsupported ZIP version')
    check(!type || type === 0x8000 || type === 0x4000, 'links and special files are unsupported')
    check((flags & ~0x080e) === 0 && index.readUInt16LE(pos + 34) === 0, 'unsupported ZIP flags')
    check((method === 0 && packed === length) || method === 8, 'unsupported compression')
    const nameBytes = index.subarray(pos + 46, pos + 46 + nameSize)
    const name = nameBytes.toString('utf8')
    check(Buffer.from(name).equals(nameBytes), 'invalid UTF-8 path')
    const directory = name.endsWith('/')
    validate(directory ? name.slice(0, -1) : name, length, directory)
    check(packed <= maxSize(name) && offset + 30 + nameSize + packed <= start, 'invalid size ' + name)
    const extra = index.readUInt16LE(pos + 30)
    const compressedCrc = packedChecksum(index, pos + 46 + nameSize, extra)
    if (!directory) entries.set(name, {flags, method, crc, packed, length, offset, nameSize, compressedCrc})
    pos += 46 + nameSize + extra + index.readUInt16LE(pos + 32)
  }
  check(pos === bytes, 'invalid central directory length')
  return {entries, start}
}

function open(file) {
  check(isZip(file), '仅支持 ZIP 单文件工程 · ' + upgradeHint)
  return openSnapshot({file:path.resolve(file)})
}

// Only the standalone upgrader may inspect an older manifest or missing game files.
function openLegacy(file) {
  return openSnapshot({file:path.resolve(file)},true)
}

function openSnapshot(location, legacy = false) {
  // A persistent read handle blocks atomic replacement on Windows. Pin the
  // directory to one file revision and only hold an fd during synchronous I/O.
  let closed = false, revision
  function openSource() {
    check(!closed, 'archive closed')
    const fd = fs.openSync(location.file, 'r')
    try {
      const s = fs.fstatSync(fd, {bigint:true})
      const key = [s.dev,s.ino,s.size,s.mtimeNs].join('-')
      revision ??= key
      check(revision === key, 'archive changed, reopen the project')
      return fd
    } catch (error) {
      fs.closeSync(fd)
      throw error
    }
  }
  function withFile(fn) {
    const fd = openSource()
    try { return fn(fd) }
    finally { fs.closeSync(fd) }
  }
  return withFile(fd => {
    const {entries, start} = readDirectory(fd)
    function lookup(name) {
      check(!closed && entries.has(name), 'entry unavailable ' + name)
      return entries.get(name)
    }
    function info(name) {
      const {length, crc, method, packed} = lookup(name)
      return {length, crc, method, packed}
    }
    function payload(fd, name) {
      const {offset, flags, method, crc, packed, length, nameSize} = lookup(name)
      const header = readAt(fd, offset, 30 + nameSize)
      const dataStart = offset + header.length + header.readUInt16LE(28)
      check(header.readUInt32LE() === LOCAL && header.readUInt16LE(6) === flags &&
        header.readUInt16LE(8) === method && header.readUInt16LE(26) === nameSize &&
        header.subarray(30).equals(Buffer.from(name)) && dataStart + packed <= start,
        'invalid local header ' + name)
      if (!(flags & 8)) // Sizes and CRC can follow the data if the writer streamed it.
        check(header.readUInt32LE(14) === crc && header.readUInt32LE(18) === packed &&
          header.readUInt32LE(22) === length, 'inconsistent size or CRC ' + name)
      return dataStart
    }
    function readAtEntry(fd, name) {
      const {method, crc, packed, length, compressedCrc} = lookup(name)
      const bytes = readAt(fd, payload(fd, name), packed)
      if (compressedCrc != null) check(crc32(bytes) === compressedCrc, 'compressed CRC mismatch ' + name)
      const data = method === 0 ? bytes : zlib.inflateRawSync(bytes, {maxOutputLength:Math.max(1, length)})
      check(data.length === length && crc32(data) === crc, 'size or CRC mismatch ' + name)
      return data
    }
    function read(name) {
      lookup(name)
      return withFile(fd => readAtEntry(fd, name))
    }
    // Opaque references cannot supply arbitrary file offsets or ZIP metadata.
    function raw(name) {
      const entry = lookup(name)
      const ref = Object.freeze({})
      rawEntries.set(ref, {...entry, openSource, copy(fd,output,scratch) {
        const start = payload(fd,name)
        let checksum = 0
        for (let i = 0; i < entry.packed; i += scratch.length) {
          const chunk = scratch.subarray(0, Math.min(scratch.length,entry.packed-i))
          readAt(fd, start+i, chunk.length, chunk)
          checksum = crc32(chunk,checksum)
          fs.writeFileSync(output,chunk)
        }
        const expected = entry.method === 0 ? entry.crc : entry.compressedCrc
        check(expected == null || expected === checksum, 'raw copy CRC mismatch ' + name)
        return checksum
      }})
      return ref
    }
    function reuse(name, value) {
      if (!entries.has(name)) return value
      const {length, crc} = lookup(name)
      const bytes = typeof value === 'string' ? Buffer.from(value) : value
      check(Buffer.isBuffer(bytes), 'invalid file data ' + name)
      return length === bytes.length && crc === crc32(bytes) ? raw(name) : value
    }
    const manifest = JSON.parse(readAtEntry(fd,'manifest.json').toString('utf8'))
    validateManifest(manifest, entries, legacy)
    return {project:manifest.project, manifest, revision, names:() => Array.from(entries.keys()),
      info, read, raw, reuse, close:()=>{ closed = true }}
  })
}

function writeArchive(fd, entries, manifest, inputs) {
  const validate = validateTree(), index = []
  let offset = 0, bytes = 0, scratch
  function add(name, value) {
    check(typeof name === 'string', 'invalid entry name')
    const filename = Buffer.from(name)
    check(filename.toString('utf8') === name, 'invalid UTF-8 path')
    const source = rawEntries.get(value)
    const raw = typeof value === 'string' ? Buffer.from(value) : value
    check(source || Buffer.isBuffer(raw), 'invalid file data ' + name)
    const length = source ? source.length : raw.length
    validate(name, length)
    let data
    if (!source) {
      const compressed = /\.(png|jpe?g|gif|webp|ogg|mp3|zip)$/i.test(name)
        ? raw : zlib.deflateRawSync(raw, {level:6})
      data = compressed.length < raw.length ? compressed : raw
    }
    const method = source ? source.method : data === raw ? 0 : 8
    const packed = source ? source.packed : data.length
    const header = Buffer.alloc(30)
    header.writeUInt32LE(LOCAL)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x0800, 6) // UTF-8
    header.writeUInt16LE(method, 8)
    header.writeUInt16LE(33, 12) // fixed DOS date (1980-01-01) for reproducible output
    header.writeUInt32LE(source ? source.crc : crc32(raw), 14)
    header.writeUInt32LE(packed, 18)
    header.writeUInt32LE(length, 22)
    header.writeUInt16LE(filename.length, 26)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(CENTRAL)
    record.writeUInt16LE(20, 4)
    header.copy(record, 6, 4)
    record.writeUInt32LE(offset, 42)
    offset += header.length + filename.length + packed
    bytes += record.length + filename.length + (method === 8 ? 12 : 0)
    check(bytes <= MAX_INDEX && offset + bytes + 22 < 0xffffffff, 'directory or archive size limit exceeded')
    fs.writeFileSync(fd, header)
    fs.writeFileSync(fd, filename)
    let checksum
    if (source) {
      if (!inputs.has(source.openSource)) inputs.set(source.openSource,source.openSource())
      scratch ??= Buffer.allocUnsafe(64 * 1024)
      checksum = source.copy(inputs.get(source.openSource),fd,scratch)
    } else fs.writeFileSync(fd, data)
    index.push(record, filename)
    if (method === 8) {
      const extra = Buffer.alloc(12)
      extra.writeUInt16LE(PACKED_CRC)
      extra.writeUInt16LE(8,2)
      extra.write('LDZ1',4)
      extra.writeUInt32LE(checksum ?? crc32(data),8)
      record.writeUInt16LE(extra.length,30)
      index.push(extra)
    }
  }
  add('manifest.json', JSON.stringify(manifest))
  for (const [name, value] of entries) add(name, value)
  fs.writeFileSync(fd, Buffer.concat(index))
  const end = Buffer.alloc(22)
  end.writeUInt32LE(END)
  end.writeUInt16LE(entries.size + 1, 8)
  end.writeUInt16LE(entries.size + 1, 10)
  end.writeUInt32LE(bytes, 12)
  end.writeUInt32LE(offset, 16)
  fs.writeFileSync(fd, end)
}

function pack(file, entries, manifest, prepare) {
  validateManifest(manifest, entries)
  check(entries.size + 1 < 0xffff, 'too many entries for ZIP32')
  const tmp = path.join(path.dirname(file), '.ldtk-' + randomUUID() + '.tmp')
  const fd = fs.openSync(tmp, 'wx')
  const location = {file:tmp}
  let reader
  try {
    try {
      const inputs = new Map()
      try { writeArchive(fd, entries, manifest, inputs) }
      finally { for (const input of inputs.values()) fs.closeSync(input) }
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    // The editor can prepare its next directory snapshot before publishing the
    // file. If that fails, both the previous ZIP and its reader remain valid.
    if (prepare) reader = openSnapshot(location)
    const result = prepare?.(reader)
    fs.renameSync(tmp, file)
    location.file = path.resolve(file)
    return result
  } catch (error) {
    reader?.close()
    fs.unlinkSync(tmp)
    throw error
  }
}

module.exports = {isZip, open, openLegacy, pack}
