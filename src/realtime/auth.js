const { findUserByAccessToken } = require('../services/authService');

function createAuthError(message, code = 'UNAUTHORIZED') {
  const error = new Error(message);
  error.data = { code };
  return error;
}

/**
 * Accepts either a raw JWT (`auth: { token: '<jwt>' }`) or an
 * `Authorization: Bearer <jwt>` value.
 */
function normalizeToken(value) {
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const match = /^Bearer\s+(.+)$/i.exec(trimmed);
  return (match ? match[1] : trimmed).trim() || null;
}

/**
 * Token sources, in priority order:
 *  1. `io(url, { auth: { token: accessToken } })` — recommended;
 *  2. `io(url, { extraHeaders: { authorization: 'Bearer ...' } })` — Node clients;
 *  3. a reverse proxy may forward the `Authorization` header during handshake.
 *
 * Tokens in query strings are intentionally not supported (they leak to logs).
 */
function extractSocketToken(socket) {
  const auth = socket.handshake && socket.handshake.auth;
  const authToken = auth && typeof auth === 'object' ? auth.token : undefined;

  const fromAuth = normalizeToken(authToken);
  if (fromAuth) return fromAuth;

  const headers = (socket.handshake && socket.handshake.headers) || {};
  return normalizeToken(headers.authorization);
}

/**
 * Socket.IO handshake middleware. Verifies the JWT access token with the same
 * service used by the HTTP API and loads the current user from the database.
 * On success `socket.user` contains the safe public user (no password).
 */
async function socketAuthMiddleware(socket, next) {
  const token = extractSocketToken(socket);

  if (!token) {
    return next(createAuthError('Authentication required'));
  }

  try {
    const user = await findUserByAccessToken(token);

    if (!user) {
      return next(createAuthError('Invalid or expired access token'));
    }

    socket.user = user;
    return next();
  } catch (error) {
    // Never leak database/internal details in the handshake error.
    console.error('Socket authentication failed:', error);
    return next(createAuthError('Authentication failed'));
  }
}

module.exports = {
  socketAuthMiddleware,
  extractSocketToken,
  normalizeToken,
};
