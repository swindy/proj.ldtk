'use strict'

const {controls} = require('./split-catalog-controls.cjs')
const SHOPS = 'inventory/shops'

// Encounter.openShop can combine goods, food and lodging in one record.
// Switching the lodging price mode leaves the other services untouched.
function render(db,row,ui,form) {
  const {base,left,right,node,section,button,take} = form
  const {number,flag,actions,update,references,callers} = controls(db,SHOPS,row,ui,form)
  flag(base,'repeat','交易后继续营业')
  flag(base,'sell','允许玩家出售物品',enabled=>{ if (!enabled) row.acceptAll = false })
  flag(base,'acceptAll','收购所有可出售物品').disabled = !row.sell
  if (row.sell && !row.acceptAll) node(base,'small','db-shared','仅收购货架上的可出售物品。')

  const lodging = section(left,'住宿服务')
  take('rest','restPerMember')
  const mode = node(lodging,'select')
  mode.name = 'restMode'
  mode.setAttribute('aria-label','住宿计价方式')
  node(mode,'option',null,'不提供住宿').value = 'none'
  node(mode,'option',null,'按人数收费').value = 'restPerMember'
  node(mode,'option',null,'全队固定收费').value = 'rest'
  mode.value = row.restPerMember!=null ? 'restPerMember' : row.rest>0 ? 'rest' : 'none'
  mode.onchange = ()=>{
    const price = row.restPerMember ?? row.rest ?? 0
    delete row.rest
    delete row.restPerMember
    if (mode.value==='rest') row.rest = Math.max(1,price)
    if (mode.value==='restPerMember') row.restPerMember = price
    update(true)
  }
  if (mode.value==='rest') number(lodging,'rest','全队费用',{min:1})
  if (mode.value==='restPerMember') number(lodging,'restPerMember','每人费用（0 为免费）')

  const stock = section(right,'商品列表 · '+(row.items?.length ?? 0))
  references(stock,'items','商品','inventory/items')
  node(stock,'small','db-shared','售价来自「物品」，列表顺序即上架顺序。')

  take('food')
  const food = section(right,'兵粮套餐 · '+(row.food?.length ?? 0))
  for (const [i,record] of (row.food ?? []).entries()) {
    const line = node(food,'div','db-reference')
    const pair = node(line,'div','db-pair')
    number(pair,'cost','售价',{record,path:'food.'+i+'.cost',max:0xffffff})
    number(pair,'amount','兵粮数量',{record,path:'food.'+i+'.amount',min:1,max:0xffffff})
    actions(line,'food',i)
  }
  button(food,'＋ 添加兵粮套餐',()=>{
    row.food ??= []
    row.food.push({cost:100,amount:300})
    update(true)
  }).name = 'food'
  callers(left,'Shop','shopId')
}

module.exports = {render}
