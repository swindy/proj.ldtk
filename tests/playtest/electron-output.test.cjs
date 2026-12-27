'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {spawn, spawnSync} = require('node:child_process')
const {once} = require('node:events')
const guard = require.resolve('./electron-output.cjs')

test('closing the launcher pipes leaves the Electron test in control of its exit code', async () => {
  const child = spawn(process.execPath, ['-r', guard, '-e', `
    process.stdin.once('data', () => {
      console.log('first result')
      console.error('first diagnostic')
      setImmediate(() => {
        console.log('second result')
        console.error('second diagnostic')
        process.exitCode = 7
      })
    })
    console.log('ready')
  `], {windowsHide:true, timeout:10000})
  const exit = once(child, 'exit')
  await once(child.stdout, 'data')
  const closed = Promise.all([once(child.stdout, 'close'), once(child.stderr, 'close')])
  child.stdout.destroy()
  child.stderr.destroy()
  await closed
  child.stdin.end('continue')
  assert.deepEqual(await exit, [7, null])
})

test('the Electron test still reports other output errors', () => {
  const result = spawnSync(process.execPath, ['-r', guard, '-e', `
    process.stdout.emit('error', Object.assign(new Error('output full'), {code:'ENOSPC'}))
  `], {windowsHide:true, encoding:'utf8'})
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /output full/)
})
