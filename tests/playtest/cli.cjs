const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'中文 CLI-'))
const runtime=path.resolve(process.argv[2])
const file=path.join(tmp,'request.json')
const project=path.join(runtime,'Arts/Maps/TunShiTianDi.ldtk')
const exe=path.join(runtime,'Game/src-tauri/target/release/tun-game.exe')
const source=fs.readFileSync(project)
function run(name,level,code) {
  const session=require('node:crypto').randomUUID()
  fs.writeFileSync(file,JSON.stringify({version:1,session,project,exe,level}))
  const p=spawnSync(require('../../app/node_modules/electron'),['app','--test-case',name,'--request',file],{
    encoding:'utf8',timeout:70000,env:{...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader'}})
  assert.ifError(p.error)
  const result=JSON.parse(fs.readFileSync(path.join(tmp,'editor.json')))
  console.log(name,result,p.stderr.slice(-300))
  assert.equal(result.session,session)
  assert.equal(result.code,code)
  assert.equal(p.status,code)
  if(name==='playtest' && code===0){
    assert.equal(result.data.tile0,58)
    assert.ok(result.data.draws>0)
  }
  assert.deepEqual(fs.readFileSync(project),source)
}
try {
  run('validate','missing_level',3)
  run('validate','place_127',0)
  run('playtest','place_127',0)
} finally {fs.rmSync(tmp,{recursive:true,force:true})}
