'use strict'

// A Windows launcher may close its output pipes while the Electron test is still
// running. Let the test finish and report its own exit code without a modal dialog.
function onOutputError(error) {
  if (error.code !== 'EPIPE') throw error
}

process.stdout.on('error', onOutputError)
process.stderr.on('error', onOutputError)
