const request = require('supertest');
const bcrypt = require('bcrypt');
const {
  createApp,
  prisma,
  resetDatabase,
  registerUser,
  uniqueEmail,
  cookiePair,
} = require('./helpers');
const { verifyAccessToken } = require('../src/utils/jwt');

describe('Authentication (/auth)', () => {
  let app;

  beforeEach(async () => {
    await resetDatabase();
    app = createApp();
  });

  describe('POST /auth/register', () => {
    test('registers a new user, hashes the password with bcrypt and never returns it', async () => {
      const email = uniqueEmail('alice');
      const password = 'Password123!';

      const res = await request(app)
        .post('/auth/register')
        .send({ email, password, name: 'Alice' });

      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({ email, name: 'Alice', role: 'USER' });
      expect(res.body.email).toBe(email);
      expect(res.body).not.toHaveProperty('password');
      expect(res.body.user).not.toHaveProperty('password');

      const stored = await prisma.user.findUnique({ where: { email } });
      expect(stored).not.toBeNull();
      expect(stored.password).not.toBe(password);
      expect(stored.password).toMatch(/^\$2[aby]\$\d{2}\$/);
      await expect(bcrypt.compare(password, stored.password)).resolves.toBe(true);
    });

    test('rejects a duplicate email (case-insensitive) with 409', async () => {
      const email = uniqueEmail('duplicate');

      const first = await request(app)
        .post('/auth/register')
        .send({ email, password: 'Password123!', name: 'First' });
      expect(first.status).toBe(201);

      const second = await request(app)
        .post('/auth/register')
        .send({ email: email.toUpperCase(), password: 'AnotherPass123!', name: 'Second' });

      expect(second.status).toBe(409);
      expect(second.body.error).toMatch(/already registered/i);
      expect(await prisma.user.count({ where: { email } })).toBe(1);
    });

    test('always creates USER accounts and ignores a role sent in the body', async () => {
      const email = uniqueEmail('escalation');

      const res = await request(app)
        .post('/auth/register')
        .send({ email, password: 'Password123!', role: 'ADMIN' });

      expect(res.status).toBe(201);
      expect(res.body.role).toBe('USER');
      const stored = await prisma.user.findUnique({ where: { email } });
      expect(stored.role).toBe('USER');
    });

    test('validates email and password', async () => {
      const invalidEmail = await request(app)
        .post('/auth/register')
        .send({ email: 'not-an-email', password: 'Password123!' });
      expect(invalidEmail.status).toBe(400);
      expect(invalidEmail.body.error).toBe('Validation failed');

      const shortPassword = await request(app)
        .post('/auth/register')
        .send({ email: uniqueEmail('short'), password: '123' });
      expect(shortPassword.status).toBe(400);
      expect(shortPassword.body.details.join(' ')).toMatch(/password/i);
    });
  });

  describe('POST /auth/login', () => {
    test('logs in, returns an access token and sets an httpOnly refresh cookie', async () => {
      const { email, password, user } = await registerUser(app);

      const res = await request(app).post('/auth/login').send({ email, password });

      expect(res.status).toBe(200);
      expect(typeof res.body.accessToken).toBe('string');
      expect(res.body.user).toMatchObject({ id: user.id, email, role: 'USER' });
      expect(res.body).not.toHaveProperty('password');
      expect(res.body.user).not.toHaveProperty('password');
      // The refresh token must not be exposed to JavaScript through the body.
      expect(res.body.refreshToken).toBeUndefined();

      const payload = verifyAccessToken(res.body.accessToken);
      expect(payload).toMatchObject({ id: user.id, sub: String(user.id), role: 'USER', type: 'access' });

      const cookies = res.headers['set-cookie'] || [];
      const refreshCookie = cookies.find((cookie) => cookie.startsWith('refreshToken='));
      expect(refreshCookie).toBeDefined();
      expect(refreshCookie).toMatch(/HttpOnly/i);
      expect(refreshCookie).toMatch(/SameSite=Strict/i);
      expect(refreshCookie).toMatch(/Path=\/auth/);
      expect(refreshCookie).toMatch(/Max-Age=\d+/);
    });

    test('rejects a wrong password with 401 and does not set a cookie', async () => {
      const { email } = await registerUser(app);

      const res = await request(app)
        .post('/auth/login')
        .send({ email, password: 'WrongPassword123!' });

      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/invalid email or password/i);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(res.body.accessToken).toBeUndefined();
    });

    test('rejects an unknown email with the same 401 response', async () => {
      const res = await request(app)
        .post('/auth/login')
        .send({ email: uniqueEmail('nobody'), password: 'Password123!' });

      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/invalid email or password/i);
    });
  });

  describe('GET /auth/me (protected route)', () => {
    test('returns the current user when a valid access token is provided', async () => {
      const { email, password, user } = await registerUser(app);
      const login = await request(app).post('/auth/login').send({ email, password });

      const res = await request(app)
        .get('/auth/me')
        .set('Authorization', `Bearer ${login.body.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({ id: user.id, email, name: 'Test User', role: 'USER' });
      expect(res.body).not.toHaveProperty('password');
      expect(res.body.user).not.toHaveProperty('password');
    });

    test('rejects requests without a token or with an invalid token', async () => {
      const noToken = await request(app).get('/auth/me');
      expect(noToken.status).toBe(401);
      expect(noToken.body.error).toMatch(/authentication required/i);

      const badToken = await request(app)
        .get('/auth/me')
        .set('Authorization', 'Bearer not.a.valid.token');
      expect(badToken.status).toBe(401);
      expect(badToken.body.error).toMatch(/invalid or expired/i);
    });
  });

  describe('POST /auth/refresh', () => {
    async function loginAgent(email, password) {
      const agent = request.agent(app);
      const login = await agent.post('/auth/login').send({ email, password });
      expect(login.status).toBe(200);
      return { agent, login };
    }

    test('issues a new access token from the httpOnly refresh cookie and rotates the refresh token', async () => {
      const { email, password, user } = await registerUser(app);
      const { agent, login } = await loginAgent(email, password);

      const oldRefreshCookie = cookiePair(login.headers['set-cookie']);
      expect(oldRefreshCookie).toMatch(/^refreshToken=/);

      const refreshed = await agent.post('/auth/refresh');

      expect(refreshed.status).toBe(200);
      expect(typeof refreshed.body.accessToken).toBe('string');
      expect(refreshed.body.user).toMatchObject({ id: user.id, email });
      expect(verifyAccessToken(refreshed.body.accessToken).sub).toBe(String(user.id));

      const newRefreshCookie = cookiePair(refreshed.headers['set-cookie']);
      expect(newRefreshCookie).toMatch(/^refreshToken=/);
      expect(newRefreshCookie).not.toBe(oldRefreshCookie);

      // The rotated-out token is single-use and cannot be replayed.
      const replay = await request(app)
        .post('/auth/refresh')
        .set('Cookie', oldRefreshCookie);
      expect(replay.status).toBe(401);

      // The newly issued cookie (stored by the agent) keeps working.
      const secondRefresh = await agent.post('/auth/refresh');
      expect(secondRefresh.status).toBe(200);
      expect(typeof secondRefresh.body.accessToken).toBe('string');
    });

    test('returns 401 when the refresh cookie is missing', async () => {
      const res = await request(app).post('/auth/refresh');
      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/refresh token is missing/i);
    });

    test('rejects an access token placed into the refresh cookie', async () => {
      const { email, password } = await registerUser(app);
      const login = await request(app).post('/auth/login').send({ email, password });

      const res = await request(app)
        .post('/auth/refresh')
        .set('Cookie', `refreshToken=${login.body.accessToken}`);

      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/invalid or expired refresh token/i);
    });
  });

  describe('POST /auth/logout', () => {
    test('clears the refresh cookie and revokes the refresh token', async () => {
      const { email, password } = await registerUser(app);
      const agent = request.agent(app);
      const login = await agent.post('/auth/login').send({ email, password });
      const oldRefreshCookie = cookiePair(login.headers['set-cookie']);

      const logout = await agent.post('/auth/logout');

      expect(logout.status).toBe(200);
      expect(logout.body.message).toMatch(/logged out/i);
      const clearCookie = (logout.headers['set-cookie'] || []).find((cookie) =>
        cookie.startsWith('refreshToken=')
      );
      expect(clearCookie).toBeDefined();
      expect(clearCookie).toMatch(/^refreshToken=;/);
      expect(clearCookie).toMatch(/Expires=Thu, 01 Jan 1970 00:00:00 GMT/);

      // The browser/agent no longer has the cookie...
      const afterLogout = await agent.post('/auth/refresh');
      expect(afterLogout.status).toBe(401);

      // ...and even a saved copy of the old cookie is revoked server-side.
      const replayOldCookie = await request(app)
        .post('/auth/refresh')
        .set('Cookie', oldRefreshCookie);
      expect(replayOldCookie.status).toBe(401);
    });

    test('is idempotent when there is no refresh cookie', async () => {
      const res = await request(app).post('/auth/logout');
      expect(res.status).toBe(200);
      expect(res.headers['set-cookie'].join(';')).toMatch(/refreshToken=;/);
    });
  });
});
