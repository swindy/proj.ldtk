// These are import conventions only. Consumers always use the tileset's relPath.
const roles = [
  {identifier:'Actors',relPath:'atlas/actors.png',pxWid:1536,pxHei:240,tileGridSize:16},
  {identifier:'Portraits',relPath:'atlas/portraits.png',pxWid:768,pxHei:720,tileGridSize:48}
]

function register(project, role) {
  const defs = project.defs ??= {}
  const tilesets = defs.tilesets ??= []
  // Old exports can have stale nextUid values. Avoid walking tile instances.
  let uid = Math.max(1, project.nextUid ?? 0)
  function reserve(item) {
    if (Number.isInteger(item?.uid)) uid = Math.max(uid,item.uid+1)
  }
  for (const list of Object.values(defs)) if (Array.isArray(list))
    for (const item of list) {
      reserve(item)
      for (const field of item.fieldDefs || []) reserve(field)
    }
  for (const world of [project,...(project.worlds || [])]) {
    reserve(world)
    for (const level of world.levels || []) reserve(level)
  }
  if (!Number.isSafeInteger(uid) || uid>=0x7fffffff) throw Error('图集 UID 超出范围')
  const def = {...role,uid,embedAtlas:null,spacing:0,padding:0,
    __cWid:role.pxWid/role.tileGridSize,__cHei:role.pxHei/role.tileGridSize,
    tags:[],tagsSourceEnumUid:null,enumTags:[],customData:[],savedSelections:[],cachedPixelData:null}
  tilesets.push(def)
  project.nextUid = uid+1
  return def
}

// Upgrade old project-local sidecars without reading the PNG or overwriting a
// renamed tileset. Once migrated, deleting a definition must stay effective.
function adoptLegacy(project, exists) {
  let changed = false
  for (const role of roles) {
    if ((project.defs?.tilesets || []).some(t =>
      t.identifier?.toLowerCase()===role.identifier.toLowerCase() ||
      (t.relPath ?? t.path)===role.relPath)) continue
    if (exists(role.relPath)) {
      register(project,role)
      changed = true
    }
  }
  return changed
}

module.exports = {roles,register,adoptLegacy}
