import {inventoryDatabase,branchIds} from './inventory-db.js';
export function orderDatabase() {
  const base=inventoryDatabase();
  const state=base.state;
  for(const [id,role,branchId] of [['server2','NHAN_VIEN_PHUC_VU',branchIds[1]],['reception','NHAN_VIEN_TIEP_NHAN',branchIds[0]],['chef','NHAN_VIEN_BEP',branchIds[0]]])state.accounts.push({...state.accounts[1],id,email:id+'@example.com',role,branch_id:branchId});
  state.tables=[{id:'table-1',branchId:branchIds[0],name:'Bàn 01',capacity:2,status:'ACTIVE'},{id:'table-2',branchId:branchIds[0],name:'Bàn 02',capacity:4,status:'ACTIVE'},{id:'other-table',branchId:branchIds[1],name:'Bàn 01',capacity:2,status:'ACTIVE'}];
  state.dishes=[{id:'dish-1',name:'Phở bò đặc biệt',category:'Món chính',unitPriceVnd:'85000',status:'ACTIVE',icon:'🍲'},{id:'dish-2',name:'Trà đào cam sả',category:'Đồ uống',unitPriceVnd:'39000',status:'ACTIVE',icon:'🥤'},{id:'deleted-dish',name:'Món đã xóa',category:'Món chính',unitPriceVnd:'50000',status:'DELETED',icon:'🍲'}];
  state.branchDishes=[
    {branchId:branchIds[0],dishId:'dish-1',isAvailable:true,priceVnd:'85000'},
    {branchId:branchIds[0],dishId:'dish-2',isAvailable:true,priceVnd:'39000'},
    {branchId:branchIds[1],dishId:'dish-1',isAvailable:true,priceVnd:'120000'},
    {branchId:branchIds[1],dishId:'dish-2',isAvailable:false,priceVnd:'39000'},
  ];
  state.orders=[];state.orderItems=[];state.orderTransactions=[];state.lockedTables=[];
  let clock=0,tail=Promise.resolve();
  const stamp=()=>`2026-10-27 01:${String(clock++).padStart(2,'0')}:00.000`;
  async function execute(raw,params=[]) {
    const sql=raw.replace(/\s+/g,' ').trim();
    if(sql.startsWith('SELECT id FROM payment_attempts'))return [[]];
      if(sql.startsWith('SELECT id,status FROM reservations WHERE table_id='))return [[]];
    if(sql.includes('FROM dining_tables t LEFT JOIN orders'))return [state.tables.filter(t=>t.branchId===params[0]&&t.status==='ACTIVE').map(t=>{const orders=state.orders.filter(o=>o.tableId===t.id);return {...t,last_order_updated_at:orders.map(o=>o.updatedAt).sort().at(-1)||null,occupied:Number(orders.some(o=>o.status==='SUBMITTED'&&o.paymentStatus==='UNPAID'))};})];
    if(sql.includes('FROM dining_tables WHERE id = ?')){if(sql.endsWith('FOR UPDATE'))state.lockedTables.push(params[0]);return [state.tables.filter(t=>t.id===params[0]&&t.branchId===params[1]&&t.status==='ACTIVE')];}
    if(sql.includes('FROM dishes d LEFT JOIN branch_dishes')) {
      const branchId=params[0],selectedIds=sql.includes('d.id IN (')?params.slice(1):null;
      const rows=state.dishes.filter(d=>d.status==='ACTIVE'&&(!selectedIds||selectedIds.includes(d.id))).flatMap(d=>{
        const setting=state.branchDishes.find(item=>item.branchId===branchId&&item.dishId===d.id);
        if(setting&&!setting.isAvailable)return [];
        return [{...d,id:d.id,name:d.name,unitPriceVnd:setting?.priceVnd??d.unitPriceVnd,price_vnd:setting?.priceVnd??d.unitPriceVnd,imageUrl:d.imageUrl}];
      });
      return [rows];
    }
    if(sql.includes("FROM orders WHERE table_id = ?"))return [state.orders.filter(o=>o.tableId===params[0]&&o.branchId===params[1]&&o.status==='SUBMITTED'&&o.paymentStatus==='UNPAID').map(o=>({...o}))];
    if(sql.includes('FROM orders o JOIN dining_tables'))return [state.orders.filter(o=>o.id===params[0]&&o.branchId===params[1]).map(o=>({...o,tableName:state.tables.find(t=>t.id===o.tableId).name}))];
    if(sql.startsWith('SELECT id, menu_item_id AS dishId'))return [state.orderItems.filter(i=>i.orderId===params[0]).map(i=>({...i}))];
    if(sql.startsWith('SELECT id, unit_price_vnd AS unitPriceVnd'))return [state.orderItems.filter(i=>i.orderId===params[0]&&i.dishId===params[1]).map(i=>({...i}))];
    if(sql.startsWith('INSERT INTO orders')) {
      if(state.orders.some(o=>o.branchId===params[2]&&o.tableId===params[3]&&o.paymentStatus==='UNPAID'))throw Object.assign(new Error('duplicate'),{code:'ER_DUP_ENTRY'});
      const time=stamp();state.orders.push({id:params[0],code:params[1],branchId:params[2],tableId:params[3],status:'SUBMITTED',paymentStatus:'UNPAID',totalVnd:'0',version:1,createdBy:params[4],createdAt:time,updatedAt:time});return [[]];
    }
    if(sql.startsWith('INSERT INTO order_items')) {state.orderItems.push({id:params[0],orderId:params[1],dishId:params[2],name:params[3],unitPriceVnd:params[4],quantity:params[5],lineTotalVnd:params[6]});return [[]];}
    if(sql.startsWith('UPDATE order_items SET quantity')) {const item=state.orderItems.find(i=>i.id===params[2]);item.quantity=params[0];item.lineTotalVnd=params[1];return [[]];}
    if(sql.startsWith('SELECT COALESCE(SUM(line_total_vnd)'))return [[{total:state.orderItems.filter(i=>i.orderId===params[0]).reduce((n,i)=>n+BigInt(i.lineTotalVnd),0n).toString()}]];
    if(sql.startsWith('UPDATE orders SET total_vnd')) {const order=state.orders.find(o=>o.id===params[1]);order.totalVnd=params[0];order.version++;order.updatedAt=stamp();return [[]];}
    return base.execute(raw,params);
  }
  async function getConnection() {
    let snapshot,unlock;
    return {execute,query:execute,
      async beginTransaction(){const previous=tail;tail=new Promise(resolve=>{unlock=resolve;});await previous;snapshot=structuredClone({orders:state.orders,orderItems:state.orderItems});state.orderTransactions.push('begin');},
      async commit(){state.orderTransactions.push('commit');},
      async rollback(){Object.assign(state,snapshot);state.orderTransactions.push('rollback');},
      release(){unlock?.();}
    };
  }
  return {state,execute,query:execute,getConnection};
}
