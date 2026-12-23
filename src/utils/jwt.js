const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');

/**
 * Access and refresh tokens are signed with different secrets and carry a
 * `type` claim, so a refresh token can never be used as an access token
 * (and vice versa).
 */
function signAccessToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, type: 'access' },
    config.jwt.accessSecret,
    {
      subject: String(user.id),
      expiresIn: config.jwt.accessTtl,
      issuer: config.jwt.issuer,
      algorithm: 'HS256',
    }
  );
}

function signRefreshToken(user, jti = crypto.randomUUID()) {
  return jwt.sign(
    { id: user.id, role: user.role, type: 'refresh', jti },
    config.jwt.refreshSecret,
    {
      subject: String(user.id),
      expiresIn: config.jwt.refreshTtl,
      issuer: config.jwt.issuer,
      algorithm: 'HS256',
    }
  );
}

function verifyToken(token, secret, expectedType) {
  const payload = jwt.verify(token, secret, {
    issuer: config.jwt.issuer,
    algorithms: ['HS256'],
  });

  if (!payload || payload.type !== expectedType || payload.sub === undefined) {
    const error = new Error('Invalid token type');
    error.name = 'JsonWebTokenError';
    throw error;
  }

  return payload;
}

function verifyAccessToken(token) {
  return verifyToken(token, config.jwt.accessSecret, 'access');
}

function verifyRefreshToken(token) {
  return verifyToken(token, config.jwt.refreshSecret, 'refresh');
}

function getTokenExpiresAt(token) {
  const decoded = jwt.decode(token);
  if (!decoded || typeof decoded !== 'object' || !decoded.exp) {
    throw new Error('Token has no expiration date');
  }
  return new Date(decoded.exp * 1000);
}

/**
 * Refresh tokens are stored in the database only as SHA-256 hashes, so a
 * database leak does not expose usable tokens.
 */
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

module.exports = {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  getTokenExpiresAt,
  hashToken,
};
