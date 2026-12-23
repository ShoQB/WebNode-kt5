const prisma = require('../lib/prisma');
const { verifyAccessToken } = require('../utils/jwt');
const { publicUserSelect } = require('../utils/users');

/**
 * Extracts the token from an `Authorization: Bearer <token>` header.
 * Returns null when the header is missing or uses another scheme.
 */
function extractBearerToken(header) {
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/**
 * Resolves a JWT access token to a fresh database user.
 *
 * Shared by the HTTP `authenticate` middleware and the Socket.IO handshake
 * middleware, so both transports use the same JWT verification rules and the
 * same safe user projection. The user is always loaded from the database, so
 * deleted accounts are rejected and role/name changes apply immediately.
 *
 * Returns null for an invalid/expired token or a missing user; database errors
 * are propagated to the caller.
 */
async function findUserByAccessToken(token, db = prisma) {
  if (typeof token !== 'string' || token.trim().length === 0) {
    return null;
  }

  let payload;
  try {
    payload = verifyAccessToken(token.trim());
  } catch (error) {
    return null;
  }

  const userId = Number(payload.sub);
  if (!Number.isInteger(userId) || userId <= 0) {
    return null;
  }

  return db.user.findUnique({
    where: { id: userId },
    select: publicUserSelect,
  });
}

module.exports = {
  extractBearerToken,
  findUserByAccessToken,
};
