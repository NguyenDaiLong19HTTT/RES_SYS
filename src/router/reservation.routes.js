

import dependency1 from 'express';
const express=dependency1;
import dependency2 from '../middleware/reservation/auth.js';
const { authenticate, requirePermission: allow }=dependency2;
import dependency3 from '../utils/reservation/validate.js';
const { isId }=dependency3;
import dependency4 from '../utils/reservation/errors.js';
const { badRequest }=dependency4;
import dependency5 from '../controller/reservation.controller.js';
const controller=dependency5;
import requestId from '../middleware/reservation/requestId.js';
import http from '../middleware/reservation/http.js';
import errors from '../middleware/reservation/error.js';
import branches from '../utils/reservation/branchClient.js';

// --- Public: customers book without an account (UC01) ---------------------------------------
const publicRouter = express.Router();
publicRouter.post('/reservations', controller.rateLimitPublic, controller.createPublic);

// --- Reception staff ---------------------------------------------------------------------------
const staffRouter = express.Router();

for (const name of ['id', 'branchId']) {
  staffRouter.param(name, (_req, _res, next, value) => {
    next(isId(value) ? undefined : badRequest('INVALID_ID', `Tham số ${name} không hợp lệ`, { field: name }));
  });
}

staffRouter.use(authenticate);

staffRouter.get('/branches/:branchId/tables/availability', allow('table:read'), controller.availability);
staffRouter.get('/branches/:branchId/tables/schedule', allow('table:read'), controller.schedule);
staffRouter.get('/reservations', allow('reservation:read'), controller.list);

// Declared before /reservations/:id so "notifications" is not taken as an id.
staffRouter.get('/reservations/notifications', allow('notification:read'), controller.listNotifications);

staffRouter.get('/reservations/:id', allow('reservation:read'), controller.get);
staffRouter.post('/reservations/:id/confirm', allow('reservation:confirm'), controller.confirm);
staffRouter.patch('/reservations/:id', allow('reservation:update'), controller.update);
staffRouter.post('/reservations/:id/cancel', allow('reservation:cancel'), controller.cancel);

const router=express.Router();
router.use(requestId,http.securityHeaders,http.requireJson);
router.get('/branches',async(_req,res)=>res.json({data:await branches.listBranches()}));
router.use(publicRouter,staffRouter);
router.use(errors.notFoundHandler,errors.errorHandler);
export default router;
