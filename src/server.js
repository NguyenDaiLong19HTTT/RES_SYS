import app from './app.js';
import db from './config/db.js';
import {startPaymentReconciliation} from './service/payment-reconciliation.js';
import {startReservationWorker} from './service/reservation-worker.js';
const stopReconciliation=startPaymentReconciliation();
const stopReservations=startReservationWorker();
const server=app.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log(`Restaurant MVC :${process.env.PORT||3000}`));
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close(async()=>{await stopReconciliation();await stopReservations();await db.end();process.exit(0);}));
