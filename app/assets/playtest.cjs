const fs = require('node:fs')
const path = require('node:path')

function canonical(value, directory, label) {
  if (!path.isAbsolute(value)) throw Error(label + '需要绝对路径')
  try {
    const full = fs.realpathSync.native(value)
    const stat = fs.statSync(full)
    if (directory ? stat.isDirectory() : stat.isFile()) return full
  } catch {}
  throw Error(label + '不存在或无法访问：' + value)
}

function validate(project, exe, root) {
  exe = canonical(exe, false, '游戏程序')
  if (path.basename(exe).toLowerCase() !== 'tun-game.exe') throw Error('请选择 tun-game.exe')
  root = canonical(root, true, '地图根目录')
  const rel = path.relative(root, canonical(project, false, 'LDtk 工程'))
  if (path.isAbsolute(rel) || rel.split(path.sep)[0] === '..')
    throw Error('工程不在指定的地图根目录下：' + project)
  return {exe, root}
}

function settings(dir, iid, project) {
  const file = path.join(dir, 'playtest.json')
  const key = JSON.stringify([iid, path.resolve(project)])
  function read() {
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
  }
  return {
    get: () => read()[key] || null,
    set(exe, root) {
      const config = validate(project, exe.trim(), root.trim())
      const all = read()
      all[key] = config
      fs.mkdirSync(dir, {recursive:true})
      fs.writeFileSync(file + '.tmp', JSON.stringify(all, null, 2))
      fs.renameSync(file + '.tmp', file)
      return config
    }
  }
}

module.exports = {settings, validate}
