require('dotenv').config();

// Prisma reads DATABASE_URL directly from process.env, so make sure a safe
// local default is available even when no .env file was created.
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'file:./dev.db';
}

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

module.exports = {
  get nodeEnv() {
    return process.env.NODE_ENV || 'development';
  },
  get isProduction() {
    return process.env.NODE_ENV === 'production';
  },
  get isTest() {
    return process.env.NODE_ENV === 'test';
  },
  port: positiveInt(process.env.PORT, 3000),
  databaseUrl: process.env.DATABASE_URL,
  pagination: {
    defaultLimit: 10,
    maxLimit: 100,
  },
  bodyLimit: '10kb',
  bcryptRounds: positiveInt(process.env.BCRYPT_ROUNDS, 10),
  jwt: {
    accessSecret:
      process.env.JWT_ACCESS_SECRET ||
      process.env.JWT_SECRET ||
      'dev-access-secret-change-me',
    refreshSecret:
      process.env.JWT_REFRESH_SECRET ||
      process.env.JWT_SECRET_REFRESH ||
      'dev-refresh-secret-change-me',
    accessTtl: process.env.JWT_ACCESS_TTL || '15m',
    refreshTtl: process.env.JWT_REFRESH_TTL || '7d',
    issuer: process.env.JWT_ISSUER || 'blog-api',
  },
  authCookieName: 'refreshToken',
  loginRateLimit: {
    windowMs: 15 * 60 * 1000,
    max: 10,
  },
  chat: {
    messageMaxLength: positiveInt(process.env.CHAT_MESSAGE_MAX_LENGTH, 2000),
    roomNameMaxLength: positiveInt(process.env.CHAT_ROOM_NAME_MAX_LENGTH, 50),
    roomHistoryLimit: positiveInt(process.env.CHAT_ROOM_HISTORY_LIMIT, 20),
  },
};
