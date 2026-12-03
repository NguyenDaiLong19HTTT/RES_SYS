const controller={};


import dependency1 from '../config/reservation.js';
const config=dependency1;
import dependency2 from '../middleware/reservation/rateLimit.js';
const { rateLimit }=dependency2;
import dependency3 from '../utils/reservation/http.js';
const { requireIfMatch, idempotencyKey, setEtag, sendResult }=dependency3;
import dependency4 from '../model/reservation/reservation.model.js';
const reservations=dependency4;
import dependency5 from '../model/reservation/table.model.js';
const tables=dependency5;
import dependency6 from '../model/reservation/notification.model.js';
const notifications=dependency6;
import dependency7 from '../view/reservation/response.js';
const view=dependency7;

const ctx = (req) => ({ requestId: req.id, idempotencyKey: idempotencyKey(req) });
const asyncAction = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

controller.rateLimitPublic = rateLimit(config.publicRateLimit);
controller.createPublic = asyncAction(async (req, res) => sendResult(res, await reservations.createPublic(req.body, ctx(req))));
controller.availability = asyncAction(async (req, res) => res.json(view.envelope(await tables.availability(req.user, req.params.branchId, req.query))));
controller.schedule = asyncAction(async (req, res) => res.json(view.envelope(await tables.schedule(req.user, req.params.branchId, req.query))));
controller.list = asyncAction(async (req, res) => res.json(view.collection(await reservations.listReservations(req.user, req.query))));
controller.listNotifications = asyncAction(async (req, res) => res.json(view.collection(await notifications.listForBranch(req.user, req.query))));
controller.get = asyncAction(async (req, res) => {
  const data = await reservations.getReservation(req.user, req.params.id);
  setEtag(res, data.version);
  res.json(view.envelope(data));
});
controller.confirm = asyncAction(async (req, res) => sendResult(res, await reservations.confirmReservation(req.user, req.params.id, req.body, requireIfMatch(req), ctx(req))));
controller.update = asyncAction(async (req, res) => {
  const result = await reservations.updateReservation(req.user, req.params.id, req.body, requireIfMatch(req), ctx(req));
  setEtag(res, result.data.version);
  res.json(result);
});
controller.cancel = asyncAction(async (req, res) => {
  const data = await reservations.cancelReservation(req.user, req.params.id, req.body, requireIfMatch(req), ctx(req));
  setEtag(res, data.version);
  res.json(view.envelope(data));
});

export default controller;
