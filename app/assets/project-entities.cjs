// Optional editor index. A missing record is unknown, while [] means the
// level was inspected and contains no entities. Never open a level to fill it.
const ENTRY = 'editor/entities.json'
const eventFields = new Set(['eventId','characterId','direction'])

function summarize(level) {
  if (!Array.isArray(level?.layerInstances)) return null
  const rows = []
  for (const layer of level.layerInstances) {
    for (const entity of layer.entityInstances || []) {
      const refs = new Map()
      const fieldInstances = []
      for (const {__identifier,__type,__value,defUid} of entity.fieldInstances || []) {
        if (eventFields.has(__identifier))
          fieldInstances.push({__identifier,__type,__value})
        if (__type === 'EntityRef' || __type === 'Array<EntityRef>') {
          for (const ref of Array.isArray(__value) ? __value : [__value])
            if (typeof ref?.entityIid === 'string' && ref.entityIid && !refs.has(ref.entityIid))
              refs.set(ref.entityIid,defUid)
        }
      }
      const row = {
        iid:entity.iid, layerIid:layer.iid ?? null, __identifier:entity.__identifier,
        __grid:entity.__grid?.slice() ?? [], fieldInstances, refs:[...refs.keys()]
      }
      // Endpoints in level space let the renderer draw cross-level links
      // without retaining the target's tiles or entity instances.
      if (entity.px && entity.__pivot && entity.width != null && entity.height != null) {
        const x = entity.px[0] + (layer.__pxTotalOffsetX ?? 0)
        const y = entity.px[1] + (layer.__pxTotalOffsetY ?? 0)
        row.link = [x,y,Math.round(x+(0.5-entity.__pivot[0])*entity.width),
          Math.round(y+(0.5-entity.__pivot[1])*entity.height)]
        if (refs.size) {
          row.refFields = [...refs.values()].map(uid => uid ?? null)
          if (/^#[a-f0-9]{6}$/i.test(entity.__smartColor))
            row.color = Number.parseInt(entity.__smartColor.slice(1),16)
        }
      }
      rows.push(row)
    }
  }
  return rows
}

function validRow(row) {
  return typeof row?.iid === 'string' && row.iid.length > 0 &&
    (row.layerIid === null || typeof row.layerIid === 'string') &&
    typeof row.__identifier === 'string' &&
    (row.link == null || (Array.isArray(row.link) && row.link.length === 4 && row.link.every(Number.isInteger))) &&
    Array.isArray(row.__grid) && row.__grid.every(Number.isInteger) &&
    Array.isArray(row.fieldInstances) && row.fieldInstances.every(f => eventFields.has(f?.__identifier)) &&
    Array.isArray(row.refs) && row.refs.every(iid => typeof iid === 'string' && iid.length > 0) &&
    (row.color == null || Number.isInteger(row.color)) &&
    (row.refFields == null || (Array.isArray(row.refFields) && row.refFields.length === row.refs.length &&
      row.refFields.every(id => id == null || Number.isInteger(id))))
}

function open(reader) {
  const index = new Map()
  if (reader && reader.names().includes(ENTRY)) {
    try {
      const doc = JSON.parse(reader.read(ENTRY))
      if (doc?.version === 1 && doc.levels && typeof doc.levels === 'object' && !Array.isArray(doc.levels))
        for (const [iid,rows] of Object.entries(doc.levels))
          if (Array.isArray(rows) && rows.every(validRow)) index.set(iid,rows)
    } catch {
      // The index is derived; old archives and unreadable indexes start cold.
      index.clear()
    }
  }
  return view(index)
}

// Share immutable per-level summaries until a save replaces an entire row list.
function view(index) {
  return {
    fork() { return view(new Map(index)) },
    rows(iid) { return index.get(iid) ?? null },
    set(iid,rows) {
      if (rows == null) index.delete(iid)
      else index.set(iid,rows)
    },
    serialize(liveIids) {
      const levels = Object.create(null)
      for (const iid of liveIids) if (index.has(iid)) levels[iid] = index.get(iid)
      return JSON.stringify({version:1,levels})
    }
  }
}

module.exports = {ENTRY,summarize,open}
