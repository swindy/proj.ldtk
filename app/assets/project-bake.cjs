'use strict'
// Build a derived index only from the currently saved LDtk level bodies and game tables.
const {createHash} = require('node:crypto')
const fingerprint = x => createHash('sha256').update(x).digest('hex')
const digest = x => fingerprint(JSON.stringify(x))
const levelsOf = p => [...(p.levels || []), ...(p.worlds || []).flatMap(w => w.levels || [])]
const layersOf = h => {
  if (!Array.isArray(h.layerInstances)) throw Error('缺少图层 ' + h.identifier)
  return h.layerInstances
}

// 每个区块记录其在原生图块数组中的连续索引区间。索引不复制图块或碰撞格。
function pages(layer) {
  const grid = layer.__gridSize
  const ox = layer.__pxTotalOffsetX ?? layer.pxOffsetX ?? 0
  const oy = layer.__pxTotalOffsetY ?? layer.pxOffsetY ?? 0
  const key = layer.gridTiles?.length ? 'gridTiles' : 'autoLayerTiles'
  const tiles = layer[key] ?? []
  const buckets = new Map()
  if (!Number.isInteger(grid) || grid <= 0) throw Error('无效图层网格 ' + layer.iid)
  for (const [i,t] of tiles.entries()) {
    const x = t.px[0] + ox, y = t.px[1] + oy
    if (![x,y,t.t].every(Number.isInteger)) throw Error('无效图块 ' + layer.iid + ' ' + i)
    // 含非整格偏移的图块可能同时覆盖两个区块。
    for (let cy=Math.floor(y/512);cy<=Math.floor((y+grid-1)/512);cy++)
      for (let cx=Math.floor(x/512);cx<=Math.floor((x+grid-1)/512);cx++) {
        const id = cx + ',' + cy
        if (!buckets.has(id)) buckets.set(id,{cx,cy,ranges:[]})
        const ranges=buckets.get(id).ranges, last=ranges.at(-1)
        if (last && last[0]+last[1]===i) last[1]++
        else ranges.push([i,1])
      }
  }
  return {tileArray:key,tileCount:tiles.length,offsetPx:[ox,oy],grid,sourceHash:digest(layer),
    layerIid:layer.iid,defUid:layer.layerDefUid,name:layer.__identifier,
    tilesetUid:layer.overrideTilesetUid??layer.__tilesetDefUid??null,
    editorVisible:layer.visible!==false,chunks:[...buckets.values()]}
}
function generate(z, project, load) {
  const names = new Set(z.names())
  const atlases = (project.defs?.tilesets || []).map(t => {
    if (t.relPath && !names.has(t.relPath)) throw Error('图集缺失 ' + t.relPath)
    return {uid:t.uid,path:t.relPath,grid:t.tileGridSize,definitionHash:digest(t),
      imageHash:t.relPath?fingerprint(z.read(t.relPath)):null}
  })
  const cc = new Set()
  const levels=levelsOf(project).map(h => {
    const l=load(h)
    if (l.iid!==h.iid || !l.iid || cc.has(l.iid)) throw Error('关卡 IID 错误 ' + h.identifier)
    cc.add(l.iid)
    const layers=layersOf(l).filter(a=>['Tiles','IntGrid','AutoLayer'].includes(a.__type))
      .map(a=>pages(a))
    for(const a of layers) if (a.tilesetUid!=null&&!atlases.some(t=>t.uid===a.tilesetUid))
      throw Error('找不到图集 ' + a.tilesetUid)
    return {levelIid:l.iid,name:l.identifier,path:h.externalRelPath??null,
      originPx:[l.worldX,l.worldY],sizePx:[l.pxWid,l.pxHei],levelHash:digest(l),layers}
  })
  const extraDependencies=['game/events/common-events.json','game/events/map-events.json','game/events/variables.json'].filter(n=>names.has(n)).map(n=>({path:n,hash:fingerprint(z.read(n))}))
  const data={version:1,extraDependencies,chunkPx:512,rangeFormat:'start,count',projectIid:project.iid,
    definitionsHash:digest(project.defs || {}),atlases,levels}
  return {...data,sourceHash:digest(data)}
}

module.exports = {generate}
