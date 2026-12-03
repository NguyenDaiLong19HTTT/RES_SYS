

import dependency1 from 'node:crypto';
const crypto=dependency1;
import dependency2 from '../../utils/reservation/logger.js';
const logger=dependency2;

export default function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && /^[\w.:-]{1,128}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.set('X-Request-Id', req.id);

  const started = Date.now();
  res.on('finish', () => {
    if (req.path.startsWith('/health')) return;
    logger.info('request', {
      requestId: req.id,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Date.now() - started,
      accountId: req.user?.accountId,
    });
  });
  next();
};
