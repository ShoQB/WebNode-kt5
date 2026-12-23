const prisma = require('../lib/prisma');
const {
  signRefreshToken,
  verifyRefreshToken,
  getTokenExpiresAt,
  hashToken,
} = require('../utils/jwt');
const { toPublicUser } = require('../utils/users');

function buildRefreshToken(user) {
  const token = signRefreshToken(user);
  return {
    token,
    tokenHash: hashToken(token),
    expiresAt: getTokenExpiresAt(token),
  };
}

async function issueRefreshToken(user, db = prisma) {
  const { token, tokenHash, expiresAt } = buildRefreshToken(user);

  // Housekeeping: drop tokens that have already expired.
  await db.refreshToken.deleteMany({ where: { expiresAt: { lte: new Date() } } });

  await db.refreshToken.create({
    data: {
      tokenHash,
      userId: user.id,
      expiresAt,
    },
  });

  return { token, expiresAt };
}

/**
 * Validates a refresh token against the database, revokes it and issues a
 * fresh one (refresh-token rotation). Returns null when the token is unknown,
 * expired, already used or belongs to another user.
 */
async function consumeRefreshToken(token) {
  const payload = verifyRefreshToken(token);
  const tokenHash = hashToken(token);

  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (
    !stored ||
    stored.userId !== Number(payload.sub) ||
    stored.expiresAt.getTime() <= Date.now()
  ) {
    if (stored) {
      await prisma.refreshToken.deleteMany({ where: { id: stored.id } });
    }
    return null;
  }

  const next = buildRefreshToken(stored.user);

  const rotated = await prisma.$transaction(async (tx) => {
    // deleteMany with a count check makes rotation single-use even if two
    // refresh requests with the same token race each other.
    const deleted = await tx.refreshToken.deleteMany({ where: { id: stored.id } });
    if (deleted.count === 0) return false;

    await tx.refreshToken.create({
      data: {
        tokenHash: next.tokenHash,
        userId: stored.user.id,
        expiresAt: next.expiresAt,
      },
    });
    return true;
  });

  if (!rotated) return null;

  return {
    user: toPublicUser(stored.user),
    token: next.token,
    expiresAt: next.expiresAt,
  };
}

async function revokeRefreshToken(token) {
  if (!token) return;
  await prisma.refreshToken.deleteMany({
    where: { tokenHash: hashToken(token) },
  });
}

module.exports = {
  issueRefreshToken,
  consumeRefreshToken,
  revokeRefreshToken,
};
