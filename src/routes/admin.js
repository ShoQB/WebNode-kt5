const express = require('express');
const prisma = require('../lib/prisma');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { updateRoleSchema } = require('../validation/user');
const { publicUserSelect, userResponse } = require('../utils/users');

const router = express.Router();

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// Every /admin route requires an authenticated ADMIN.
router.use(authenticate, authorize('ADMIN'));

// PATCH /admin/users/:id/role — ADMIN only
router.patch('/users/:id/role', validate(updateRoleSchema), async (req, res, next) => {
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
      data: { role: req.body.role },
      select: publicUserSelect,
    });

    return res.json(userResponse(user));
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
