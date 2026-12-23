const express = require('express');
const prisma = require('../lib/prisma');
const config = require('../config');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { createSchema, updateSchema } = require('../validation/post');
const { postInclude } = require('../utils/users');

const router = express.Router();
const ALL_ROLES = ['USER', 'MODERATOR', 'ADMIN'];

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function uniqueTags(tags) {
  return [...new Set(tags)];
}

// Every post route requires authentication; all three roles are allowed.
router.use(authenticate, authorize(...ALL_ROLES));

// Loads the post for PATCH/DELETE and checks ownership:
// USER may modify only own posts, MODERATOR and ADMIN may modify any post.
async function loadPostForModification(req, res, next) {
  const id = parseId(req.params.id);
  if (id === null) {
    return res.status(400).json({ error: 'Invalid id' });
  }

  try {
    const post = await prisma.post.findUnique({
      where: { id },
      select: { id: true, authorId: true },
    });

    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }

    if (req.user.role === 'USER' && post.authorId !== req.user.id) {
      return res
        .status(403)
        .json({ error: 'Forbidden: you can only modify your own posts' });
    }

    req.post = post;
    return next();
  } catch (error) {
    return next(error);
  }
}

// GET /api/posts — USER, MODERATOR, ADMIN
router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      config.pagination.maxLimit,
      Math.max(1, parseInt(req.query.limit, 10) || config.pagination.defaultLimit)
    );
    const skip = (page - 1) * limit;

    const where = {};
    if (typeof req.query.search === 'string' && req.query.search.length > 0) {
      where.title = { contains: req.query.search };
    }
    if (req.query.published !== undefined) {
      where.published = req.query.published === 'true';
    }
    if (req.query.authorId !== undefined) {
      const authorId = Number(req.query.authorId);
      if (!Number.isInteger(authorId)) {
        return res.status(400).json({ error: 'Invalid authorId' });
      }
      where.authorId = authorId;
    }

    const [total, data] = await Promise.all([
      prisma.post.count({ where }),
      prisma.post.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: postInclude,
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

// GET /api/posts/:id — USER, MODERATOR, ADMIN
router.get('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (id === null) {
      return res.status(400).json({ error: 'Invalid id' });
    }

    const post = await prisma.post.findUnique({
      where: { id },
      include: postInclude,
    });

    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }

    return res.json(post);
  } catch (error) {
    return next(error);
  }
});

// POST /api/posts — USER, MODERATOR, ADMIN.
// The author is always the authenticated user; authorId from the body is ignored.
router.post('/', validate(createSchema), async (req, res, next) => {
  try {
    const { title, content, published, tags } = req.body;

    const post = await prisma.post.create({
      data: {
        title,
        content,
        published,
        author: { connect: { id: req.user.id } },
        tags: {
          connectOrCreate: uniqueTags(tags).map((name) => ({
            where: { name },
            create: { name },
          })),
        },
      },
      include: postInclude,
    });

    return res.status(201).json(post);
  } catch (error) {
    return next(error);
  }
});

// PATCH /api/posts/:id — owner (USER) or any post (MODERATOR, ADMIN)
router.patch(
  '/:id',
  loadPostForModification,
  validate(updateSchema),
  async (req, res, next) => {
    try {
      const { id } = req.post;
      const { title, content, published, tags } = req.body;
      const data = {};

      if (title !== undefined) data.title = title;
      if (content !== undefined) data.content = content;
      if (published !== undefined) data.published = published;

      let post;
      if (tags !== undefined) {
        const tagOperations = uniqueTags(tags).map((name) => ({
          where: { name },
          create: { name },
        }));

        post = await prisma.$transaction(async (tx) => {
          // Clear old relations first, then connect/create the submitted tags.
          await tx.post.update({ where: { id }, data: { tags: { set: [] } } });
          return tx.post.update({
            where: { id },
            data: { ...data, tags: { connectOrCreate: tagOperations } },
            include: postInclude,
          });
        });
      } else {
        post = await prisma.post.update({
          where: { id },
          data,
          include: postInclude,
        });
      }

      return res.json(post);
    } catch (error) {
      return next(error);
    }
  }
);

// DELETE /api/posts/:id — owner (USER) or any post (MODERATOR, ADMIN)
router.delete('/:id', loadPostForModification, async (req, res, next) => {
  try {
    await prisma.post.delete({ where: { id: req.post.id } });
    return res.status(204).send();
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
