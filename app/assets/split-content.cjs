'use strict'

// These two lists live inside their resource's data object. Return the
// original arrays so edits and the full resource form share a single draft.
const ATTACK = 'resources/attack-animations', DEFEAT = 'resources/defeat-poses'
const views = [
  {id:'attack-clips',label:'攻击动作',table:ATTACK},
  {id:'defeat-profiles',label:'战败动作',table:DEFEAT}
]

function rows(id,db) {
  const view = views.find(v=>v.id===id)
  if (!view) return []
  const data = db.related(view.table)[0]
  // fallbackClips use their own weapon index and may repeat normal clip IDs.
  const items = id==='attack-clips' ? data?.clips : data?.profiles
  return Array.isArray(items) ? items : []
}

function movementName(id,row,db) {
  const attack = id==='attack-clips'
  const units = db.related(attack ? ATTACK : DEFEAT)[0]?.units ?? []
  // BattleAttackArt indexes clips by sourceId, with a governor fallback.
  // BattleFallenArt indexes its units by that same source, not by actor ID.
  const clips = new Map([[0x17,0x3e],[0x34,0x3e],[0x4e,0x3e]])
  if (attack) for (const unit of units)
    if (unit?.sourceId>=0 && unit.clip>0) clips.set(unit.sourceId,unit.clip)
  const actors = new Map(db.related('actors/actors').map(r=>[r.legacyId,r.name]))
  const names = new Set()
  for (const visual of db.related('resources/actor-visuals')) {
    // BattleCharacterArt uses the walking filename. art.sourceId can be
    // different, and walk_nXX denotes a non-battle NPC.
    const match = /^walk_([a-fA-F0-9]{2})$/.exec(visual.art?.walking)
    if (!match) continue
    const source = parseInt(match[1],16)
    const unit = units[source]
    if (attack ? clips.get(source)!==row.id : (unit?.walkingGroup || unit?.group)!==row.group) continue
    const actor = actors.get(visual.characterId) || visual.walk?.name
    if (actor) names.add(actor)
  }
  const key = attack ? row.id : row.group
  const fallback = attack ? (row.poses?.length ?? 0)+' 个姿势' : '战败姿势'
  return '#'+key+' · '+(names.size ? [...names].join('、') : fallback)
}

function name(table,row,db,view) {
  if (view==='attack-clips' || view==='defeat-profiles') return movementName(view,row,db)
  if (row.name) return null
  switch (table) {
    case 'text/menus': {
      // Omit control bytes in list captions only. Keep entries and their
      // original layout intact, including blank lines and placeholders.
      if (!Array.isArray(row.entries)) return null
      const labels = row.entries.map(e=>String(e).replace(/<(?:F[0-9A-F]|BYTE)(?::[0-9A-F]+)?>/gi,'')
        .replace(/\s+/g,' ').trim()).filter(Boolean)
      const title = labels.length ? labels.join(' · ') : '布局与占位符'
      return ('菜单 '+(row.legacyId ?? row.id)+' · '+title).slice(0,120)
    }
    case 'text/ui-strings':
      // The runtime reads this text independently from menu entries.
      if (row.source==='reference' && row.sourceMenuId!=null && row.text)
        return row.text+' · 菜单 '+row.sourceMenuId
      return null
    case 'text/dialogues':
      if (row.text && row.legacyId!=null) return row.legacyId+' · '+row.text.replace(/\s+/g,' ').slice(0,100)
      return null
    case 'compat/source-tables':
      if (row.table==='weaponCoefficients') return '武器伤害系数'
      if (row.table==='defenseCoefficients') return '防御系数'
      return null
    default:
      return null
  }
}

module.exports = {views,rows,name}
