const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/lib/prisma');

const { createApp } = app;

let sequence = 0;

function uniqueEmail(prefix = 'user') {
  sequence += 1;
  return `${prefix}.${Date.now()}.${sequence}@example.com`;
}

async function resetDatabase() {
  await prisma.chatMessage.deleteMany();
  await prisma.chatRoom.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.post.deleteMany();
  await prisma.tag.deleteMany();
  await prisma.user.deleteMany();
}

async function registerUser(appInstance, overrides = {}) {
  const data = {
    email: uniqueEmail(),
    password: 'Password123!',
    name: 'Test User',
    ...overrides,
  };

  const res = await request(appInstance).post('/auth/register').send(data);

  return { res, data, user: res.body.user, email: data.email, password: data.password };
}

/**
 * Registers a user through the public API, optionally promotes the account
 * directly in the database, then logs in through /auth/login.
 */
async function createUser(appInstance, { role = 'USER', ...overrides } = {}) {
  const { res, data, user } = await registerUser(appInstance, overrides);

  if (res.status !== 201) {
    throw new Error(
      `Failed to register test user: ${res.status} ${JSON.stringify(res.body)}`
    );
  }

  if (role !== 'USER') {
    await prisma.user.update({ where: { id: user.id }, data: { role } });
  }

  const login = await request(appInstance)
    .post('/auth/login')
    .send({ email: data.email, password: data.password });

  if (login.status !== 200) {
    throw new Error(`Failed to log in test user: ${login.status} ${JSON.stringify(login.body)}`);
  }

  return {
    id: login.body.user.id,
    email: data.email,
    password: data.password,
    name: data.name,
    role,
    accessToken: login.body.accessToken,
    user: login.body.user,
  };
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

async function createPost(appInstance, token, overrides = {}) {
  return request(appInstance)
    .post('/api/posts')
    .set(auth(token))
    .send({ title: 'Test post', content: 'Post content', ...overrides });
}

function cookiePair(setCookieHeader, name = 'refreshToken') {
  const cookie = (setCookieHeader || []).find((item) => item.startsWith(`${name}=`));
  return cookie ? cookie.split(';')[0] : null;
}

module.exports = {
  createApp,
  prisma,
  uniqueEmail,
  resetDatabase,
  registerUser,
  createUser,
  auth,
  createPost,
  cookiePair,
};
