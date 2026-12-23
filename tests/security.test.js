const request = require('supertest');
const {
  createApp,
  prisma,
  uniqueEmail,
  resetDatabase,
} = require('./helpers');
const { errorHandler } = require('../src/middleware/errorHandler');

function mockResponse() {
  return {
    headersSent: false,
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

describe('Security measures', () => {
  let app;

  beforeEach(async () => {
    await resetDatabase();
    app = createApp();
  });

  test('helmet sets X-Frame-Options and X-Content-Type-Options on responses', async () => {
    const res = await request(app).get('/');

    expect(res.status).toBe(200);
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
    // Socket.IO needs same-origin WebSocket connections in addition to 'self'.
    expect(res.headers['content-security-policy']).toContain(
      "connect-src 'self' ws: wss:"
    );
    expect(res.headers['x-powered-by']).toBeUndefined();

    // Security headers are present on error responses too.
    const notFound = await request(app).get('/does-not-exist');
    expect(notFound.status).toBe(404);
    expect(notFound.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(notFound.headers['x-content-type-options']).toBe('nosniff');
  });

  test('rejects request bodies larger than 10kb with 413', async () => {
    const email = uniqueEmail('too-big');
    const payload = {
      email,
      password: 'Password123!',
      name: 'a'.repeat(11 * 1024),
    };
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeGreaterThan(10 * 1024);

    const res = await request(app).post('/auth/register').send(payload);

    expect(res.status).toBe(413);
    expect(res.body.error).toMatch(/payload too large/i);
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  test('rejects malformed JSON with a clean 400 response', async () => {
    const res = await request(app)
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "broken"');

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid JSON body');
    expect(res.body.stack).toBeUndefined();
  });

  test('error handler hides stack trace and internal error details in production', () => {
    const previousEnv = process.env.NODE_ENV;
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    process.env.NODE_ENV = 'production';

    try {
      const error = new Error('SQLITE_ERROR: no such table: secret_table');
      error.stack = 'Error: SQLITE_ERROR at C:\\app\\src\\secret.js:42:13';
      const res = mockResponse();

      errorHandler(error, {}, res, jest.fn());

      expect(res.statusCode).toBe(500);
      expect(res.body).toEqual({ error: 'Internal server error' });
      expect(res.body.stack).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('SQLITE_ERROR');
      expect(JSON.stringify(res.body)).not.toContain('secret.js');
    } finally {
      process.env.NODE_ENV = previousEnv;
      consoleSpy.mockRestore();
    }
  });

  test('production error responses hide stack traces for oversized bodies and invalid JSON', async () => {
    const previousEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    try {
      const big = await request(app)
        .post('/auth/register')
        .send({ email: uniqueEmail('prod-big'), password: 'Password123!', name: 'x'.repeat(12000) });

      expect(big.status).toBe(413);
      expect(big.body.stack).toBeUndefined();
      expect(big.body.error).toMatch(/payload too large/i);

      const invalidJson = await request(app)
        .post('/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email":');

      expect(invalidJson.status).toBe(400);
      expect(invalidJson.body.stack).toBeUndefined();
      expect(invalidJson.body.error).toBe('Invalid JSON body');
    } finally {
      process.env.NODE_ENV = previousEnv;
    }
  });

  test('error handler still exposes the stack in development for debugging', () => {
    const previousEnv = process.env.NODE_ENV;
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    process.env.NODE_ENV = 'development';

    try {
      const error = new Error('Debuggable failure');
      const res = mockResponse();

      errorHandler(error, {}, res, jest.fn());

      expect(res.statusCode).toBe(500);
      expect(res.body.error).toBe('Debuggable failure');
      expect(res.body.stack).toContain('Error: Debuggable failure');
    } finally {
      process.env.NODE_ENV = previousEnv;
      consoleSpy.mockRestore();
    }
  });
});
