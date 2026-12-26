'use strict'

const fs = require('node:fs')
const path = require('node:path')
const css = fs.readFileSync(path.join(__dirname,'map-event-dialog.css'),'utf8')

// Native <dialog> elements live outside LDtk's .window wrapper. Share the
// document's app.min.css control classes and scope the remaining layout here.
function attach(dialog) {
  const doc = dialog.ownerDocument
  if (!doc.getElementById('mapEventStyle')) {
    const style = doc.createElement('style')
    style.id = 'mapEventStyle'
    style.textContent = css
    doc.head.append(style)
  }
  dialog.classList.add('event-window')
}

function icon(element,name) {
  const image = element.ownerDocument.createElement('span')
  image.className = 'icon '+name
  image.setAttribute('aria-hidden','true')
  element.prepend(image)
}

module.exports = {attach,icon}
