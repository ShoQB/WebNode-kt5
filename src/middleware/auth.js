const prisma = require('../lib/prisma');
const { verifyAccessToken } = require('../utils/jwt');
const { publicUserSelect } = require('../utils/users');

/**
 * Requires a valid `Authorization: Bearer <accessToken>` header.
 * The user (and the current role) is loaded from the database on every
 * request, so role changes and account deletions take effect immediately.
 */
async function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);

  if (!match) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  let payload;
  try {
    payload = verifyAccessToken(match[1].trim());
  } catch (error) {
    return res.status(401).json({ error: 'Invalid or expired access token' });
  }

  const userId = Number(payload.sub);
  if (!Number.isInteger(userId)) {
    return res.status(401).json({ error: 'Invalid or expired access token' });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: publicUserSelect,
    });

    if (!user) {
      return res.status(401).json({ error: 'Invalid or expired access token' });
    }

    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

/**
 * Allows the route only for the listed roles. Must be used after authenticate.
 */
function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
    }

    return next();
  };
}

module.exports = { authenticate, authorize };
