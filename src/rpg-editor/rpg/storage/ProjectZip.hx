package rpg.storage;

private typedef Entry = {
	final flags:Int;
	final method:Int;
	final crc:Int;
	final packed:Int;
	final length:Int;
	final offset:Int;
	final nameSize:Int;
	final compressedCrc:Null<Int>;
}

private typedef RawEntry = {
	final entry:Entry;
	final openSource:Void->Int;
	final copy:(fd:Int, output:Int, scratch:Buffer)->Int;
}

typedef ZipReader = {
	final project:String;
	final manifest:Dynamic;
	final revision:String;
	final names:Void->Array<String>;
	final info:String->{length:Int, crc:Int, method:Int, packed:Int};
	final read:String->Buffer;
	final raw:String->{};
	final reuse:(name:String, value:Dynamic)->Dynamic;
	final close:Void->Void;
}

/** Synchronous, seekable ZIP32 storage with UTF-8 paths and STORE or DEFLATE per file. */
class ProjectZip {
	// Keep the public writer shared with Node callers, without exposing raw ZIP handles.
	public static final api = {isZip:isZip, open:open, openLegacy:openLegacy, pack:pack};

	static inline final LOCAL = 0x04034b50;
	static inline final CENTRAL = 0x02014b50;
	static inline final END = 0x06054b50;
	static inline final MIB = 1024 * 1024;
	static inline final MAX_TOTAL = 2048.0 * MIB;
	static inline final MAX_INDEX = 32 * MIB;
	static inline final UPGRADE_HINT = "请先运行 node tools/upgrade-ldtk.cjs 旧工程.ldtk 新工程.ldtk";
	static final rawEntries = new js.lib.WeakMap<RawEntry>();
	static final zlib:Dynamic = Lib.require("node:zlib");

	static inline function maxSize(name:String):Int return name == "manifest.json" ? 65536 : 512 * MIB;

	// A private central-directory field additionally checks DEFLATE bytes during a raw copy.
	// Archives written by other tools remain readable without it.
	static inline final PACKED_CRC = 0x4c44;

	static function packedChecksum(index:Buffer, start:Int, size:Int):Null<Int> {
		final end = start + size;
		check(end <= index.length, "truncated central directory extra fields");
		var pos = start;
		while (pos + 4 <= end) {
			final type = index.readUInt16LE(pos);
			final length = index.readUInt16LE(pos + 2);
			pos += 4;
			check(pos + length <= end, "invalid central directory extra field");
			if (type == PACKED_CRC && length == 8 && index.toString("latin1", pos, pos + 4) == "LDZ1")
				return index.readUInt32LE(pos + 4);
			pos += length;
		}
		return null;
	}

	// Electron 24's Node predates zlib.crc32.
	static final crcTable = [for (i in 0...256) {
		var value = i;
		for (_ in 0...8) value = (value >>> 1) ^ ((value & 1) != 0 ? 0xedb88320 : 0);
		value;
	}];

	static function crc32(data:Buffer, previous:Int = 0):Int {
		if (zlib.crc32 != null) return zlib.crc32(data, previous);
		var crc = ~previous;
		for (i in 0...data.length) crc = (crc >>> 8) ^ crcTable[(crc ^ data[i]) & 255];
		return ~crc >>> 0;
	}

	static function check(ok:Bool, reason:String) {
		if (!ok) throw new Error("LDtk ZIP: " + reason);
	}

	// Validate both imported and written trees, including file aliases on Windows.
	static function validateTree() {
		final seen = new Set<String>();
		final files = new Set<String>();
		final directories = new Set<String>();
		final invalid = ~/[ .]$|[\\<>:"|?*\x00-\x1f]/;
		final reserved = ~/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
		var total:Float = 0;
		return function(name:String, size:Int, directory:Bool) {
			final parts = name.split("/");
			check(parts.length <= 128 && Buffer.byteLength(name) <= 4096 &&
				Lambda.foreach(parts, p -> p.length > 0 && !invalid.match(p) && !reserved.match(p)), "invalid path " + name);
			final key = pathKey(name);
			check(!seen.has(key), "duplicate path " + name);
			seen.add(key);
			var i = key.indexOf("/");
			while (i >= 0) {
				final dir = key.substring(0, i);
				check(!files.has(dir), "file used as directory " + name);
				directories.add(dir);
				i = key.indexOf("/", i + 1);
			}
			if (!directory) {
				check(!directories.has(key), "directory used as file " + name);
				files.add(key);
			}
			total += size;
			check(size <= maxSize(name) && total <= MAX_TOTAL, "size limit exceeded " + name);
		}
	}

	static function validateManifest(manifest:Dynamic, entries:JsMap<String, Dynamic>, legacy = false) {
		final split = !legacy && Syntax.strictEq(manifest?.version, 2);
		check((Syntax.strictEq(manifest?.format, "ldtk-zip") || (legacy && Syntax.strictEq(manifest?.format, "ldtk-zip-prototype"))) &&
			(Syntax.strictEq(manifest.version, 1) || split), "unsupported manifest · " + UPGRADE_HINT);
		check(isString(manifest.project) && ~/^[^\/]+\.ldtk$/i.match(manifest.project) &&
			entries.has(manifest.project), "missing or invalid project entry");
		if (split) {
			check(manifest.game == "game/runtime.json" && entries.has(manifest.game), "v2 manifest requires game/runtime.json");
			check(!entries.has("game/database.json") && !entries.has("game/events.json"),
				"v2 manifest cannot include v1 database or events");
		} else if (!legacy) {
			final missing = [for (name in ["game/database.json", "game/events.json"]) if (!entries.has(name)) name];
			check(missing.length == 0, "工程缺少 " + missing.join("、") + " · " + UPGRADE_HINT);
		}
	}

	public static function isZip(file:String):Bool {
		var fd:Null<Int> = null;
		return withCleanup(() -> {
			try {
				fd = fs.openSync(file, "r");
				final header = Buffer.alloc(4);
				return fs.readSync(fd, header, 0, 4, 0) == 4 && header.readUInt32LE() == LOCAL;
			} catch (error:Dynamic) {
				if (error.code == "ENOENT") return false;
				throw error;
			}
		}, () -> { if (fd != null) fs.closeSync(fd); });
	}

	static function readAt(fd:Int, position:Int, length:Int, ?buf:Buffer):Buffer {
		buf ??= Buffer.allocUnsafe(length);
		var pos = 0;
		while (pos < length) {
			final n:Int = fs.readSync(fd, buf, pos, length - pos, position + pos);
			check(n > 0, "unexpected end of file");
			pos += n;
		}
		return buf;
	}

	static function readDirectory(fd:Int) {
		final size:Int = fs.fstatSync(fd).size;
		check(size >= 22 && size < 4294967295.0, "invalid or ZIP64 archive");
		// Our writer never adds a comment, so the common case only needs 22 bytes.
		var tail = readAt(fd, size - 22, 22);
		if (tail.readUInt32LE() != END || tail.readUInt16LE(20) != 0)
			tail = readAt(fd, size > 65557 ? size - 65557 : 0, size < 65557 ? size : 65557);
		var end = tail.length - 22;
		while (end >= 0 && (tail.readUInt32LE(end) != END ||
			end + 22 + tail.readUInt16LE(end + 20) != tail.length)) end--;
		check(end >= 0, "missing central directory");
		final count = tail.readUInt16LE(end + 10);
		final bytes = tail.readUInt32LE(end + 12);
		final start = tail.readUInt32LE(end + 16);
		check(count < 0xffff && tail.readUInt32LE(end + 4) == 0 && tail.readUInt16LE(end + 8) == count,
			"ZIP64 or split archives are unsupported");
		check(bytes <= MAX_INDEX && start + bytes == size - tail.length + end, "invalid directory size");
		final index = readAt(fd, start, bytes);
		final entries = new JsMap<String, Entry>();
		final validate = validateTree();
		var pos = 0;
		for (_ in 0...count) {
			check(pos + 46 <= bytes && index.readUInt32LE(pos) == CENTRAL, "invalid directory entry");
			final flags = index.readUInt16LE(pos + 8);
			final method = index.readUInt16LE(pos + 10);
			final crc = index.readUInt32LE(pos + 16);
			final packed = index.readUInt32LE(pos + 20);
			final length = index.readUInt32LE(pos + 24);
			final nameSize = index.readUInt16LE(pos + 28);
			final offset = index.readUInt32LE(pos + 42);
			final type = index.readUInt16LE(pos + 40) & 0xf000;
			check(index.readUInt16LE(pos + 6) <= 20, "ZIP64 or unsupported ZIP version");
			check(type == 0 || type == 0x8000 || type == 0x4000, "links and special files are unsupported");
			check((flags & ~0x080e) == 0 && index.readUInt16LE(pos + 34) == 0, "unsupported ZIP flags");
			check((method == 0 && packed == length) || method == 8, "unsupported compression");
			final nameBytes = index.subarray(pos + 46, pos + 46 + nameSize);
			final name = nameBytes.toString("utf8");
			check(Buffer.from(name).equals(nameBytes), "invalid UTF-8 path");
			final directory = StringTools.endsWith(name, "/");
			validate(directory ? name.substring(0, name.length - 1) : name, length, directory);
			check(packed <= maxSize(name) && offset + 30 + nameSize + packed <= start, "invalid size " + name);
			final extra = index.readUInt16LE(pos + 30);
			final compressedCrc = packedChecksum(index, pos + 46 + nameSize, extra);
			if (!directory) entries.set(name, {
				flags:flags, method:method, crc:crc, packed:packed, length:length, offset:offset,
				nameSize:nameSize, compressedCrc:compressedCrc
			});
			pos += 46 + nameSize + extra + index.readUInt16LE(pos + 32);
		}
		check(pos == bytes, "invalid central directory length");
		return {entries:entries, start:start};
	}

	public static function open(file:String):ZipReader {
		check(isZip(file), "仅支持 ZIP 单文件工程 · " + UPGRADE_HINT);
		return openSnapshot({file:Path.resolve(file)});
	}

	// Only the standalone upgrader may inspect older manifests or missing game files.
	public static function openLegacy(file:String):ZipReader {
		return openSnapshot({file:Path.resolve(file)}, true);
	}

	static function openSnapshot(location:{file:String}, legacy = false):ZipReader {
		// A persistent handle blocks atomic replacement on Windows. Pin the directory
		// to one revision and hold a descriptor only during synchronous I/O.
		var closed = false;
		var revision:String = null;
		function openSource():Int {
			check(!closed, "archive closed");
			final fd:Int = fs.openSync(location.file, "r");
			try {
				final key = revisionOf(fs.fstatSync(fd, {bigint:true}));
				revision ??= key;
				check(revision == key, "archive changed, reopen the project");
				return fd;
			} catch (error:Dynamic) {
				fs.closeSync(fd);
				throw error;
			}
		}
		final fd = openSource();
		return withCleanup(function():ZipReader {
			final directory = readDirectory(fd);
			final entries = directory.entries;
			function lookup(name:String):Entry {
				check(!closed && entries.has(name), "entry unavailable " + name);
				return entries.get(name);
			}
			function info(name:String) {
				final e = lookup(name);
				return {length:e.length, crc:e.crc, method:e.method, packed:e.packed};
			}
			function payload(input:Int, name:String):Int {
				final e = lookup(name);
				final header = readAt(input, e.offset, 30 + e.nameSize);
				final dataStart = e.offset + header.length + header.readUInt16LE(28);
				check(header.readUInt32LE() == LOCAL && header.readUInt16LE(6) == e.flags &&
					header.readUInt16LE(8) == e.method && header.readUInt16LE(26) == e.nameSize &&
					header.subarray(30).equals(Buffer.from(name)) && dataStart + e.packed <= directory.start,
					"invalid local header " + name);
				// Sizes and CRC can follow the data if the writer streamed it.
				if ((e.flags & 8) == 0)
					check(header.readUInt32LE(14) == e.crc && header.readUInt32LE(18) == e.packed &&
						header.readUInt32LE(22) == e.length, "inconsistent size or CRC " + name);
				return dataStart;
			}
			function readAtEntry(input:Int, name:String):Buffer {
				final e = lookup(name);
				final bytes = readAt(input, payload(input, name), e.packed);
				if (e.compressedCrc != null) check(crc32(bytes) == e.compressedCrc, "compressed CRC mismatch " + name);
				final data:Buffer = e.method == 0 ? bytes : zlib.inflateRawSync(bytes, {maxOutputLength:Math.max(1, e.length)});
				check(data.length == e.length && crc32(data) == e.crc, "size or CRC mismatch " + name);
				return data;
			}
			function read(name:String):Buffer {
				lookup(name);
				final input = openSource();
				return withCleanup(() -> readAtEntry(input, name), () -> fs.closeSync(input));
			}
			// Opaque references cannot supply arbitrary file offsets or ZIP metadata.
			function raw(name:String):{} {
				final entry = lookup(name);
				final ref = Object.freeze({});
				rawEntries.set(ref, {
					entry:entry, openSource:openSource,
					copy:(input, output, scratch) -> {
						final start = payload(input, name);
						var checksum = 0;
						var i = 0;
						while (i < entry.packed) {
							final chunk = scratch.subarray(0, Std.int(Math.min(scratch.length, entry.packed - i)));
							readAt(input, start + i, chunk.length, chunk);
							checksum = crc32(chunk, checksum);
							fs.writeFileSync(output, chunk);
							i += chunk.length;
						}
						final expected = entry.method == 0 ? entry.crc : entry.compressedCrc;
						check(expected == null || expected == checksum, "raw copy CRC mismatch " + name);
						return checksum;
					}
				});
				return ref;
			}
			function reuse(name:String, value:Dynamic):Dynamic {
				if (!entries.has(name)) return value;
				final entry = lookup(name);
				final bytes:Buffer = isString(value) ? Buffer.from(value) : value;
				check(Buffer.isBuffer(bytes), "invalid file data " + name);
				return entry.length == bytes.length && entry.crc == crc32(bytes) ? raw(name) : value;
			}
			final manifest:Dynamic = Json.parse(readAtEntry(fd, "manifest.json").toString("utf8"));
			validateManifest(manifest, entries, legacy);
			return {
				project:manifest.project, manifest:manifest, revision:revision, names:() -> arrayFrom(entries.keys()),
				info:info, read:read, raw:raw, reuse:reuse, close:() -> { closed = true; }
			};
		}, () -> fs.closeSync(fd));
	}

	static function writeArchive(fd:Int, entries:JsMap<String, Dynamic>, manifest:Dynamic, inputs:JsMap<Void->Int, Int>) {
		final validate = validateTree();
		final index = new Array<Buffer>();
		var offset = 0;
		var bytes = 0;
		var scratch:Buffer = null;
		function add(name:String, value:Dynamic) {
			check(isString(name), "invalid entry name");
			final filename = Buffer.from(name);
			check(filename.toString("utf8") == name, "invalid UTF-8 path");
			final source = rawEntries.get(value);
			final raw:Buffer = isString(value) ? Buffer.from(value) : value;
			check(source != null || Buffer.isBuffer(raw), "invalid file data " + name);
			final length = source != null ? source.entry.length : raw.length;
			validate(name, length, false);
			var data:Buffer = null;
			if (source == null) {
				final compressed:Buffer = ~/\.(png|jpe?g|gif|webp|ogg|mp3|zip)$/i.match(name)
					? raw : zlib.deflateRawSync(raw, {level:6});
				data = compressed.length < raw.length ? compressed : raw;
			}
			final method = source != null ? source.entry.method : data == raw ? 0 : 8;
			final packed = source != null ? source.entry.packed : data.length;
			final header = Buffer.alloc(30);
			header.writeUInt32LE(LOCAL);
			header.writeUInt16LE(20, 4);
			header.writeUInt16LE(0x0800, 6); // UTF-8
			header.writeUInt16LE(method, 8);
			header.writeUInt16LE(33, 12); // Fixed DOS date for reproducible output
			header.writeUInt32LE(source != null ? source.entry.crc : crc32(raw), 14);
			header.writeUInt32LE(packed, 18);
			header.writeUInt32LE(length, 22);
			header.writeUInt16LE(filename.length, 26);
			final record = Buffer.alloc(46);
			record.writeUInt32LE(CENTRAL);
			record.writeUInt16LE(20, 4);
			header.copy(record, 6, 4);
			record.writeUInt32LE(offset, 42);
			offset += header.length + filename.length + packed;
			bytes += record.length + filename.length + (method == 8 ? 12 : 0);
			check(bytes <= MAX_INDEX && offset + bytes + 22 < 4294967295.0, "directory or archive size limit exceeded");
			fs.writeFileSync(fd, header);
			fs.writeFileSync(fd, filename);
			var checksum:Null<Int> = null;
			if (source != null) {
				if (!inputs.has(source.openSource)) inputs.set(source.openSource, source.openSource());
				scratch ??= Buffer.allocUnsafe(64 * 1024);
				checksum = source.copy(inputs.get(source.openSource), fd, scratch);
			} else fs.writeFileSync(fd, data);
			index.push(record);
			index.push(filename);
			if (method == 8) {
				final extra = Buffer.alloc(12);
				extra.writeUInt16LE(PACKED_CRC);
				extra.writeUInt16LE(8, 2);
				extra.write("LDZ1", 4);
				extra.writeUInt32LE(checksum ?? crc32(data), 8);
				record.writeUInt16LE(extra.length, 30);
				index.push(extra);
			}
		}
		add("manifest.json", Json.stringify(manifest));
		for (name => value in entries) add(name, value);
		fs.writeFileSync(fd, Buffer.concat(index));
		final end = Buffer.alloc(22);
		end.writeUInt32LE(END);
		end.writeUInt16LE(entries.size + 1, 8);
		end.writeUInt16LE(entries.size + 1, 10);
		end.writeUInt32LE(bytes, 12);
		end.writeUInt32LE(offset, 16);
		fs.writeFileSync(fd, end);
	}

	public static function pack(file:String, entries:JsMap<String, Dynamic>, manifest:Dynamic, ?prepare:ZipReader->Dynamic):Dynamic {
		validateManifest(manifest, entries);
		check(entries.size + 1 < 0xffff, "too many entries for ZIP32");
		final tmp = Path.join(Path.dirname(file), ".ldtk-" + uuid() + ".tmp");
		final fd:Int = fs.openSync(tmp, "wx");
		final location = {file:tmp};
		var reader:ZipReader = null;
		try {
			withCleanup(() -> {
				final inputs = new JsMap<Void->Int, Int>();
				withCleanup(() -> writeArchive(fd, entries, manifest, inputs), () -> {
					for (input in inputs) fs.closeSync(input);
				});
				fs.fsyncSync(fd);
			}, () -> fs.closeSync(fd));
			// Prepare the next snapshot before publishing. On failure, the previous ZIP
			// and its reader both remain valid.
			if (prepare != null) reader = openSnapshot(location);
			final result = prepare != null ? prepare(reader) : Lib.undefined;
			fs.renameSync(tmp, file);
			location.file = Path.resolve(file);
			return result;
		} catch (error:Dynamic) {
			reader?.close();
			fs.unlinkSync(tmp);
			throw error;
		}
	}
}
