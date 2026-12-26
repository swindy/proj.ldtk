const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const {spawn} = require('node:child_process')
const {settings, validate} = require('./playtest.cjs')

class PlaytestProcess {
  constructor(dir, launch = spawn, timeout = 30000) {
    this.dir = dir
    this.launch = launch
    this.timeout = timeout
    this.active = null
  }

  start({project,iid,level,mode='level',spawn:position}, notify = () => {}) {
    if (this.active) throw Error('试玩正在运行')
    const cfg = settings(this.dir,iid,project).get()
    if (!cfg) throw Error('请先在 Project 设置中保存本工程的试玩配置')
    const {exe} = validate(project,cfg.exe,cfg.root)
    const json = JSON.parse(require('./project-storage.cjs').readMain(project))
    if (json.iid !== iid) throw Error('工程 IID 不匹配')
    const levels = [...(json.levels || []), ...(json.worlds || []).flatMap(w => w.levels || [])]
    if (mode === 'level' && !levels.some(l => l.identifier === level)) throw Error('找不到关卡 ' + level)
    const session = crypto.randomUUID()
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ldtk-play-'))
    const file = path.join(dir,'request.json')
    let child
    try {
      fs.writeFileSync(file,JSON.stringify({version:1,session,project,mode,level,spawn:position}))
      child = this.launch(exe,['--ldtk-playtest',file],{cwd:path.dirname(exe),stdio:'ignore'})
    } catch(error) {
      fs.rmSync(dir,{recursive:true,force:true})
      throw error
    }
    const state = this.active = {child,session,dir}
    const result = path.join(dir,'runtime.json')
    const ready = new Promise((resolve,reject) => {
      let settled = false
      const finish = (error,data) => {
        if (settled) return
        settled = true
        clearInterval(timer)
        clearTimeout(deadline)
        if (error) {
          reject(error)
          if (this.active === state) this.stop()
        } else resolve(data)
      }
      const timer = setInterval(() => {
        if (!fs.existsSync(result)) return
        try {
          const r = JSON.parse(fs.readFileSync(result,'utf8'))
          if (r.session !== session) return
          if (r.version !== 1 || r.status !== 'ready' || (level && level !== r.level))
            throw Error(r.message || '试玩回执与请求不一致')
          finish(null,r)
        } catch(error) { finish(error) }
      },80)
      const deadline = setTimeout(() => finish(Error('等待试玩窗口超时')),this.timeout)
      child.once('error',error => finish(error))
      child.once('close',code => {
        if (this.active === state) this.active = null
        finish(Error('试玩窗口提前退出 ' + code))
        fs.rm(dir,{recursive:true,force:true,maxRetries:4},() => {})
        notify({session,code})
      })
    })
    return ready
  }

  stop() {
    const state = this.active
    if (!state) return false
    if (!state.stopping) {
      state.stopping = true
      state.child.kill()
    }
    return true
  }
}

function install(app,ipc,dir) {
  const manager = new PlaytestProcess(dir)
  async function stop() {
    const state = manager.active
    if (!state) return false
    const closed = new Promise(resolve => state.child.once('close',resolve))
    manager.stop()
    await closed
    return true
  }
  ipc.handle('playtest:stop',stop)
  ipc.handle('playtest:start',async (ev,req) => {
    if (req.restart && manager.active) {
      const config=settings(dir,req.iid,req.project).get()
      if (!config) throw Error('Missing project settings')
      validate(req.project,config.exe,config.root)
      await stop()
    }
    return manager.start(req, data => {
      if (!ev.sender.isDestroyed()) ev.sender.send('playtest:exit',data)
    })
  })
  app.on('will-quit',() => manager.stop())
  app.on('before-quit',() => manager.stop())
}
module.exports = {PlaytestProcess,install}
