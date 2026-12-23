const { rateLimit } = require('express-rate-limit');

/**
 * Login rate limiter: at most 10 requests per IP per 15 minutes.
 * A fresh limiter (and therefore a fresh counter) is created for every app
 * instance, which keeps tests isolated from each other.
 */
function createLoginRateLimiter(options = {}) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({
        error: 'Too many login attempts, please try again after 15 minutes',
      }),
    ...options,
  });
}

module.exports = { createLoginRateLimiter };
