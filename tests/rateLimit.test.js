const request = require('supertest');
const {
  createApp,
  resetDatabase,
  registerUser,
} = require('./helpers');

describe('Rate limiting on POST /auth/login', () => {
  let app;

  beforeEach(async () => {
    await resetDatabase();
    app = createApp();
  });

  test('allows 10 requests per 15 minutes and blocks the 11th with 429', async () => {
    const { email, password } = await registerUser(app);

    // Requests 1..10: all reach the login handler and fail with 401.
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const res = await request(app)
        .post('/auth/login')
        .send({ email, password: 'WrongPassword123!' });
      expect(res.status).toBe(401);
    }

    // Request 11: blocked by the limiter, even though the credentials are valid.
    const blocked = await request(app).post('/auth/login').send({ email, password });

    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/too many login attempts/i);
    expect(blocked.body.accessToken).toBeUndefined();
  });

  test('rate limit counters are isolated per app instance', async () => {
    const { email, password } = await registerUser(app);

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(app).post('/auth/login').send({ email, password: 'wrong-password' });
    }
    const blocked = await request(app).post('/auth/login').send({ email, password });
    expect(blocked.status).toBe(429);

    const freshApp = createApp();
    const allowed = await request(freshApp).post('/auth/login').send({ email, password });
    expect(allowed.status).toBe(200);
  });
});
