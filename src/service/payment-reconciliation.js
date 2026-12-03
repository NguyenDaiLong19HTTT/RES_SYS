import {configuration} from '../config/vnpay.js';
import {pendingReconciliations,reconcileGatewayAttempt} from '../model/payment.model.js';

export async function reconcileBatch({list=pendingReconciliations,check=reconcileGatewayAttempt}={}) {
  const rows=await list();
  for(const {id} of rows) {
    try {await check(id);}
    catch(error) {if(!error.status)console.error('Payment reconciliation failed',error.code||'UNEXPECTED');}
  }
}
export function startPaymentReconciliation() {
  let stopped=false,running=null;
  const tick=()=>{
    if(stopped||running||!configuration().ready)return;
    running=reconcileBatch().catch(error=>console.error('Payment reconciliation batch failed',error.code||'UNEXPECTED')).finally(()=>{running=null;});
  };
  const timer=setInterval(tick,10000);timer.unref();tick();
  return async()=>{stopped=true;clearInterval(timer);if(running)await running;};
}
