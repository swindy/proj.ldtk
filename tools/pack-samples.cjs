// Keep upstream JSON samples as source fixtures. The editor only sees ZIPs.
const fs = require('node:fs')
const path = require('node:path')
const {randomUUID} = require('node:crypto')
const {upgrade} = require('./upgrade-ldtk.cjs')

const root = path.resolve(__dirname,'../app/extraFiles')
const sources = path.join(root,'samples')
const output = path.join(root,'packedSamples')
fs.mkdirSync(output,{recursive:true})
for (const file of fs.readdirSync(sources).filter(name=>name.endsWith('.ldtk'))) {
  const staged = path.join(output,'.'+randomUUID()+'.ldtk')
  try {
    upgrade(path.join(sources,file),staged)
    fs.renameSync(staged,path.join(output,file))
  } finally {
    if (fs.existsSync(staged)) fs.unlinkSync(staged)
  }
}
