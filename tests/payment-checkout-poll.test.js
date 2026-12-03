import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const script=fs.readFileSync(new URL('../public/js/payment.js',import.meta.url),'utf8');
test('cashier checkout navigates only after server-confirmed payment, without creating another payment',async()=>{
  const live={dataset:{paymentStatus:'/payments/attempts/example/status',currentStatus:'PENDING'},textContent:''};
  let tick,cleared=false,replaced=null,status='PENDING';
  vm.runInNewContext(script,{document:{hidden:false,querySelector:s=>s==='[data-payment-status]'?live:null,querySelectorAll:()=>[]},setInterval:fn=>{tick=fn;return 1;},clearInterval:()=>{cleared=true;},fetch:async(url,options)=>{assert.equal(url,live.dataset.paymentStatus);assert.equal(options.cache,'no-store');return {ok:true,json:async()=>({data:status==='PAID'?{status,receiptUrl:'/payments/receipts/verified'}:{status,message:'Waiting for verified result'}})};},location:{replace:url=>{replaced=url;},reload:()=>assert.fail('Paid checkout should open receipt')}});
  await tick();assert.equal(replaced,null);assert.equal(cleared,false);
  status='PAID';await tick();assert.equal(replaced,'/payments/receipts/verified');assert.equal(cleared,true);
});
