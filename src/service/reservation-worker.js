import notifications from '../model/reservation/notification.model.js';
import reservations from '../model/reservation/reservation.model.js';
export function startReservationWorker() {
  let running=null,stopped=false;
  const tick=()=>{
    if(stopped||running)return;
    running=(async()=>{await notifications.dispatchPending();await reservations.reconcileCancellations();})()
      .catch(error=>console.error('Reservation worker failed',error.code||'UNEXPECTED')).finally(()=>{running=null;});
  };
  const timer=setInterval(tick,5000);timer.unref();
  return async()=>{stopped=true;clearInterval(timer);if(running)await running;};
}
