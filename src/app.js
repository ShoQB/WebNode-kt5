const express = require('express');
const path = require('path');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const config = require('./config');
const createAuthRouter = require('./routes/auth');
const postsRouter = require('./routes/posts');
const usersRouter = require('./routes/users');
const adminRouter = require('./routes/admin');
const { errorHandler, notFound } = require('./middleware/errorHandler');

/**
 * Builds a fully configured Express application (without listening).
 * A factory is exported so tests can create isolated app instances
 * (including fresh rate-limit counters).
 */
function createApp() {
  const app = express();

  app.disable('x-powered-by');

  // Security headers: X-Frame-Options, X-Content-Type-Options,
  // Content-Security-Policy, Strict-Transport-Security, etc.
  // `connect-src` additionally allows same-origin WebSocket traffic for
  // Socket.IO (HTTP long-polling is already covered by 'self').
  const cspDirectives = {
    ...helmet.contentSecurityPolicy.getDefaultDirectives(),
    'connect-src': ["'self'", 'ws:', 'wss:'],
  };
  app.use(helmet({ contentSecurityPolicy: { directives: cspDirectives } }));

  // Limit request bodies to 10kb; larger payloads are rejected with 413.
  app.use(express.json({ limit: config.bodyLimit }));
  app.use(cookieParser());

  // Browser demo of the Socket.IO chat (uses the same JWT auth endpoints).
  app.use('/chat', express.static(path.join(__dirname, '..', 'public', 'chat')));

  app.get('/', (req, res) => res.json({ ok: true, service: 'blog-api' }));

  app.use('/auth', createAuthRouter());
  app.use('/api/posts', postsRouter);
  app.use('/api/users', usersRouter);
  app.use('/admin', adminRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

const app = createApp();
// `require('./app')` returns a ready-to-use Express app, while
// `const { createApp } = require('./app')` creates an isolated instance.
app.createApp = createApp;

module.exports = app;
