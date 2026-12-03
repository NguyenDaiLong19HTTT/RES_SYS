const env=(name,fallback)=>process.env[name]||fallback;
export default {
  logLevel:env('LOG_LEVEL','warn'),
  booking:{durationMinutes:Number(env('BOOKING_DURATION_MINUTES',120)),firstStart:env('BOOKING_FIRST_START','09:00'),lastStart:env('BOOKING_LAST_START','21:00'),minLeadMinutes:Number(env('BOOKING_MIN_LEAD_MINUTES',30)),maxAdvanceDays:Number(env('BOOKING_MAX_ADVANCE_DAYS',30)),maxPartySize:Number(env('BOOKING_MAX_PARTY_SIZE',20))},
  publicRateLimit:{max:Number(env('PUBLIC_RATE_LIMIT_MAX',30)),windowMs:Number(env('PUBLIC_RATE_LIMIT_WINDOW_MS',600000))},
  notificationAdapter:'simulator',workerIntervalMs:5000,
};
