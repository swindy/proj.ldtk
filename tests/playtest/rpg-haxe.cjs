'use strict'

const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ldtk-rpg-haxe-'))
const output = path.join(dir,'rpg.cjs')
try {
  execFileSync('haxe',[
    '-cp','src/rpg-editor','-cp','tests/playtest','-lib','hxnodejs',
    '-main','RpgTests','-js',output
  ],{cwd:path.resolve(__dirname,'../..'),stdio:'inherit',windowsHide:true})
  module.exports = require(output)
} finally {
  fs.rmSync(output,{force:true})
  fs.rmdirSync(dir)
}
