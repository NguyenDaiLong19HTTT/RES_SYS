import db from '../config/db.js';
import branches from '../utils/reservation/branchClient.js';
export async function home(_req,res) {
  const [locations,[dishes]]=await Promise.all([
    branches.listBranches(),
    db.execute("SELECT id,name,category,price_vnd,description,image_url FROM dishes WHERE status='ACTIVE' ORDER BY created_at DESC,id LIMIT 12")
  ]);
  res.render('customer/home',{locations:locations.filter(b=>b.status==='ACTIVE'),dishes,money:value=>Number(value).toLocaleString('vi-VN')+' ₫'});
}
