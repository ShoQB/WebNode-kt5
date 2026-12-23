const { Prisma } = require('@prisma/client');

/**
 * Central error handler.
 * - maps known Prisma and body-parser errors to clean HTTP responses;
 * - never exposes stack traces (or internal messages of 5xx errors) in production;
 * - includes the stack in non-production environments to simplify debugging.
 */
function errorHandler(err, req, res, next) {
  const isProduction = process.env.NODE_ENV === 'production';

  if (res.headersSent) {
    return next(err);
  }

  let status = 500;
  let message = 'Internal server error';

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2025') {
      status = 404;
      message = 'Resource not found';
    } else if (err.code === 'P2002') {
      status = 409;
      message = 'Unique constraint violation';
    } else if (err.code === 'P2003') {
      status = 400;
      message = 'Foreign key constraint failed';
    } else {
      status = 500;
      message = isProduction ? 'Internal server error' : err.message;
    }
  } else if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    status = 413;
    message = 'Payload too large: request body must not exceed 10kb';
  } else if (
    err &&
    (err.type === 'entity.parse.failed' ||
      (err instanceof SyntaxError && err.status === 400 && 'body' in err))
  ) {
    status = 400;
    message = 'Invalid JSON body';
  } else {
    const candidate = Number(err && err.status);
    status = Number.isInteger(candidate) && candidate >= 400 && candidate <= 599
      ? candidate
      : 500;

    if (status >= 500) {
      message = isProduction ? 'Internal server error' : err.message || 'Internal server error';
    } else {
      message = (err && err.message) || 'Request failed';
    }
  }

  // Log only server-side failures; client errors (4xx) are expected traffic.
  if (status >= 500 && process.env.NODE_ENV !== 'test') {
    console.error(err);
  }

  const body = { error: message };

  // Stack traces are only added for local development; production (and the
  // test environment) never exposes them.
  if (!isProduction && process.env.NODE_ENV !== 'test' && err && err.stack) {
    body.stack = err.stack;
  }

  return res.status(status).json(body);
}

function notFound(req, res) {
  return res.status(404).json({ error: 'Route not found' });
}

module.exports = { errorHandler, notFound };
