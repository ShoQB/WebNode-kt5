const express = require('express');
const bcrypt = require('bcrypt');
const prisma = require('../lib/prisma');
const config = require('../config');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/auth');
const { createLoginRateLimiter } = require('../middleware/rateLimit');
const { registerSchema, loginSchema } = require('../validation/auth');
const { signAccessToken } = require('../utils/jwt');
const {
  setRefreshCookie,
  clearRefreshCookie,
  getRefreshCookie,
} = require('../utils/cookies');
const { publicUserSelect, toPublicUser, userResponse } = require('../utils/users');
const {
  issueRefreshToken,
  consumeRefreshToken,
  revokeRefreshToken,
} = require('../services/tokenService');

// A valid bcrypt hash used when the email does not exist, so that login takes
// roughly the same time for existing and non-existing accounts.
const DUMMY_PASSWORD_HASH =
  '$2b$10$SbPRRWuJYiTEjzN1o0e3Qunym/dvMEwew3llNUmug85.RREC6INh6';

function isJwtError(error) {
  return (
    error &&
    ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)
  );
}

function createAuthRouter() {
  const router = express.Router();
  const loginRateLimiter = createLoginRateLimiter();

  // POST /auth/register — create a USER account with a bcrypt-hashed password.
  router.post('/register', validate(registerSchema), async (req, res, next) => {
    try {
      const { email, password } = req.body;
      const name = req.body.name || email.split('@')[0];

      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        return res.status(409).json({ error: 'Email is already registered' });
      }

      const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

      const user = await prisma.user.create({
        data: {
          email,
          name,
          password: passwordHash,
          // Role is always USER on self-registration; any `role` sent in the
          // request body is stripped by validation.
          role: 'USER',
        },
        select: publicUserSelect,
      });

      return res.status(201).json(userResponse(user));
    } catch (error) {
      // Handles a race between the check above and another registration.
      if (error && error.code === 'P2002') {
        return res.status(409).json({ error: 'Email is already registered' });
      }
      return next(error);
    }
  });

  // POST /auth/login — issue an access token and an httpOnly refresh cookie.
  router.post(
    '/login',
    loginRateLimiter,
    validate(loginSchema),
    async (req, res, next) => {
      try {
        const { email, password } = req.body;
        const user = await prisma.user.findUnique({ where: { email } });

        const passwordMatches = await bcrypt.compare(
          password,
          user ? user.password : DUMMY_PASSWORD_HASH
        );

        if (!user || !passwordMatches) {
          return res.status(401).json({ error: 'Invalid email or password' });
        }

        const accessToken = signAccessToken(user);
        const { token: refreshToken, expiresAt } = await issueRefreshToken(user);
        setRefreshCookie(res, refreshToken, expiresAt);

        return res.json(
          userResponse(toPublicUser(user), {
            accessToken,
            tokenType: 'Bearer',
          })
        );
      } catch (error) {
        return next(error);
      }
    }
  );

  // POST /auth/refresh — rotate the refresh cookie and issue a new access token.
  router.post('/refresh', async (req, res, next) => {
    const token = getRefreshCookie(req);

    if (!token) {
      return res.status(401).json({ error: 'Refresh token is missing' });
    }

    try {
      const result = await consumeRefreshToken(token);

      if (!result) {
        clearRefreshCookie(res);
        return res.status(401).json({ error: 'Invalid or expired refresh token' });
      }

      const accessToken = signAccessToken(result.user);
      setRefreshCookie(res, result.token, result.expiresAt);

      return res.json(
        userResponse(result.user, {
          accessToken,
          tokenType: 'Bearer',
        })
      );
    } catch (error) {
      if (isJwtError(error)) {
        // Expired or malformed token: make sure it cannot be reused and
        // remove the stale cookie.
        try {
          await revokeRefreshToken(token);
        } catch (revokeError) {
          return next(revokeError);
        }
        clearRefreshCookie(res);
        return res.status(401).json({ error: 'Invalid or expired refresh token' });
      }
      return next(error);
    }
  });

  // POST /auth/logout — revoke the refresh token (if any) and clear the cookie.
  router.post('/logout', async (req, res, next) => {
    const token = getRefreshCookie(req);
    let revokeError;

    try {
      await revokeRefreshToken(token);
    } catch (error) {
      revokeError = error;
    }

    clearRefreshCookie(res);

    if (revokeError) {
      return next(revokeError);
    }

    return res.json({ message: 'Logged out successfully' });
  });

  // GET /auth/me — the currently authenticated user.
  router.get('/me', authenticate, (req, res) => {
    return res.json(userResponse(req.user));
  });

  return router;
}

module.exports = createAuthRouter;
module.exports.createAuthRouter = createAuthRouter;
