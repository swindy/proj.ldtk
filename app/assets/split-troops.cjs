'use strict'

const {controls} = require('./split-catalog-controls.cjs')
const TROOPS = 'battle/troops', ACTORS = 'actors/actors'

function preview(box,db,table,row,ui,node) {
  box.replaceChildren()
  const troop = table===TROOPS
  const members = troop ? row.members ?? [] : row.memberSlots ?? row.members
  for (const [index,member] of members.entries()) {
    const unit = db.memberActor(member,table)
    const name = db.memberName(member,table) || '空位'
    const cell = node(box,'button','db-member')
    cell.type = 'button'
    cell.title = (index+1)+' · '+name+(unit ? ' · '+unit.id : '')
    if (unit) {
      cell.dataset.enemyId = unit.id
      cell.onclick = ()=>ui.showMember(troop ? TROOPS : ACTORS,unit)
    } else cell.disabled = true
    const sprite = node(cell,'span','db-member-sprite')
    if (unit) ui.battler(sprite,troop ? unit.battlerId :
      db.find('resources/actor-visuals',unit.visualId)?.battlerId ?? unit.legacyId)
    if (!sprite.childElementCount) sprite.textContent = index+1
    node(cell,'span',null,name)
  }
}

function render(db,row,ui,form) {
  const {base,left,right,node,section,button,take} = form
  const {number,flag,references,picker,update,callers} = controls(db,TROOPS,row,ui,form)
  const pair = parent=>node(parent,'div','db-pair')
  take('level','levelOffset','portraitId','characterId','battlerId')
  const levels = pair(base)
  const mode = node(levels,'label','db-field')
  node(mode,'span',null,'等级方式')
  const select = node(mode,'select')
  select.name = 'levelMode'
  node(select,'option',null,'固定等级').value = 'level'
  node(select,'option',null,'跟随队伍等级').value = 'levelOffset'
  select.value = row.levelOffset==null ? 'level' : 'levelOffset'
  select.onchange = ()=>{
    if (select.value==='levelOffset') row.levelOffset = 0
    else { delete row.levelOffset; row.level ??= 1 }
    update(true)
  }
  if (row.levelOffset==null) number(levels,'level','等级',{min:1,max:99,fallback:1})
  else number(levels,'levelOffset','队伍等级偏移',{min:-98,max:98})
  ui.images(section(left,'敌人图像'),row,()=>update())

  const stats = section(left,'战斗能力')
  for (const [a,b] of [
    [['hp','兵力',{min:1}],['sp','策略点',{fallback:0}]],
    [['attack','攻击力'],['defense','防御力',{fallback:0}]],
    [['strength','武力',{max:255,optional:true}],['intelligence','智力',{max:255,optional:true}]],
    [['hpGrowth','兵力成长',{fallback:0}],['attackGrowth','攻击成长',{fallback:0}]]
  ]) {
    const line = pair(stats)
    number(line,...a)
    number(line,...b)
  }
  references(section(left,'技能与计策'),'skills','技能','skills/skills')

  // TurnBattle includes the selected unit once, then each ID in members
  // once in order. Repetitions are valid and groups are not nested.
  const members = section(right,'同行成员 · '+(row.members?.length ?? 0)+'/6')
  node(members,'small','db-shared','当前敌人领队出战。可重复添加成员，成员自身的编队不随行。')
  if (row.members?.length) preview(node(members,'div','db-troop'),db,TROOPS,row,ui,node)
  references(members,'members','成员',TROOPS,{duplicates:true,max:6})

  const rewards = section(right,'战斗奖励')
  const amounts = pair(rewards)
  number(amounts,'gold','金钱',{max:0xffffff,fallback:0})
  number(amounts,'experience','经验值',{max:0xffffff,fallback:0})
  const battle = pair(rewards)
  number(battle,'chapter','章节',{max:8,fallback:0})
  flag(battle,'siege','攻城')
  node(rewards,'small','db-shared','领队章节为 1–8 时，按章节、兵力和等级额外计算战斗经验。')
  const drop = node(rewards,'label','db-field')
  node(drop,'span',null,'掉落物品')
  take('drop')
  picker(drop,'drop','掉落物品','inventory/items',row.drop,'无',id=>{
    if (id) row.drop = id
    else delete row.drop
    update()
  })
  const owners = db.rows(TROOPS).filter(t=>t.members?.includes(row.id))
  if (owners.length) {
    const source = section(right,'所属敌群')
    for (const unit of owners) button(source,unit.name+' · '+unit.id,()=>ui.showMember(TROOPS,unit))
  }
  callers(right,'Battle','troopId')
}

module.exports = {render,preview}
