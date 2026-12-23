const express = require('express');
const bcrypt = require('bcrypt');
const prisma = require('../lib/prisma');
const config = require('../config');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const {
  createUserSchema,
  updateUserSchema,
} = require('../validation/user');
const {
  publicUserSelect,
  userResponse,
} = require('../utils/users');

const router = express.Router();

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// All user-management routes require authentication.
router.use(authenticate);

// GET /api/users — MODERATOR, ADMIN
router.get('/', authorize('MODERATOR', 'ADMIN'), async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      config.pagination.maxLimit,
      Math.max(1, parseInt(req.query.limit, 10) || config.pagination.defaultLimit)
    );
    const skip = (page - 1) * limit;

    const [total, data] = await Promise.all([
      prisma.user.count(),
      prisma.user.findMany({
        skip,
        take: limit,
        orderBy: { id: 'asc' },
        select: publicUserSelect,
      }),
    ]);

    return res.json({
      data,
      meta: { total, page, limit, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return next(error);
  }
});

// GET /api/users/:id — MODERATOR, ADMIN
router.get('/:id', authorize('MODERATOR', 'ADMIN'), async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (id === null) {
      return res.status(400).json({ error: 'Invalid id' });
    }

    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        ...publicUserSelect,
        posts: { orderBy: { createdAt: 'desc' } },
      },
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    return res.json(user);
  } catch (error) {
    return next(error);
  }
});

// POST /api/users — ADMIN only. Public registration lives at POST /auth/register.
router.post(
  '/',
  authorize('ADMIN'),
  validate(createUserSchema),
  async (req, res, next) => {
    try {
      const { email, password, role } = req.body;
      const name = req.body.name || email.split('@')[0];
      const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

      const user = await prisma.user.create({
        data: { email, name, password: passwordHash, role },
        select: publicUserSelect,
      });

      return res.status(201).json(userResponse(user));
    } catch (error) {
      return next(error);
    }
  }
);

// PATCH /api/users/:id — ADMIN only. Role changes have a dedicated endpoint.
router.patch(
  '/:id',
  authorize('ADMIN'),
  validate(updateUserSchema),
  async (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      if (id === null) {
        return res.status(400).json({ error: 'Invalid id' });
      }

      const existing = await prisma.user.findUnique({
        where: { id },
        select: { id: true },
      });
      if (!existing) {
        return res.status(404).json({ error: 'User not found' });
      }

      const user = await prisma.user.update({
        where: { id },
        data: req.body,
        select: publicUserSelect,
      });

      return res.json(userResponse(user));
    } catch (error) {
      return next(error);
    }
  }
);

// DELETE /api/users/:id — ADMIN only
router.delete('/:id', authorize('ADMIN'), async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (id === null) {
      return res.status(400).json({ error: 'Invalid id' });
    }

    const existing = await prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      return res.status(404).json({ error: 'User not found' });
    }

    await prisma.user.delete({ where: { id } });
    return res.status(204).send();
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
