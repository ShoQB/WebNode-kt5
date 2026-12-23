const request = require('supertest');
const {
  createApp,
  prisma,
  resetDatabase,
  createUser,
  auth,
  createPost,
} = require('./helpers');

describe('RBAC: posts, users and role management', () => {
  let app;
  let owner;
  let otherUser;
  let moderator;
  let admin;

  beforeEach(async () => {
    await resetDatabase();
    app = createApp();

    owner = await createUser(app, { role: 'USER', name: 'Owner' });
    otherUser = await createUser(app, { role: 'USER', name: 'Other User' });
    moderator = await createUser(app, { role: 'MODERATOR', name: 'Moderator' });
    admin = await createUser(app, { role: 'ADMIN', name: 'Admin' });
  });

  describe('GET /api/posts and POST /api/posts', () => {
    test('GET /api/posts requires authentication and is available to all roles', async () => {
      const anonymous = await request(app).get('/api/posts');
      expect(anonymous.status).toBe(401);

      for (const user of [owner, moderator, admin]) {
        const res = await request(app).get('/api/posts').set(auth(user.accessToken));
        expect(res.status).toBe(200);
        expect(Array.isArray(res.body.data)).toBe(true);
        expect(res.body.meta).toEqual({ total: 0, page: 1, limit: 10, pages: 0 });
      }
    });

    test('POST /api/posts requires authentication', async () => {
      const res = await request(app).post('/api/posts').send({ title: 'Anonymous post' });
      expect(res.status).toBe(401);
      expect(await prisma.post.count()).toBe(0);
    });

    test('all roles can create a post; authorId always comes from the token, not the body', async () => {
      for (const [user, index] of [
        [owner, 1],
        [moderator, 2],
        [admin, 3],
      ]) {
        const res = await createPost(app, user.accessToken, {
          title: `Post by ${user.role}`,
          // An attempt to spoof another author must be ignored.
          authorId: otherUser.id,
          tags: ['node', 'node', 'express'],
        });

        expect(res.status).toBe(201);
        expect(res.body.title).toBe(`Post by ${user.role}`);
        expect(res.body.authorId).toBe(user.id);
        expect(res.body.author).toMatchObject({ id: user.id, email: user.email });
        expect(res.body.author).not.toHaveProperty('password');
        expect(res.body.tags.map((tag) => tag.name).sort()).toEqual(['express', 'node']);
      }

      expect(await prisma.post.count()).toBe(3);

      const list = await request(app)
        .get('/api/posts?limit=2&page=1')
        .set(auth(owner.accessToken));
      expect(list.status).toBe(200);
      expect(list.body.data).toHaveLength(2);
      expect(list.body.meta.total).toBe(3);
      expect(list.body.data[0].author).not.toHaveProperty('password');
    });
  });

  describe('PATCH /api/posts/:id and DELETE /api/posts/:id', () => {
    test('a USER can update and delete their own post', async () => {
      const created = await createPost(app, owner.accessToken, { title: 'My post' });
      expect(created.status).toBe(201);

      const updated = await request(app)
        .patch(`/api/posts/${created.body.id}`)
        .set(auth(owner.accessToken))
        .send({ title: 'Updated by owner', content: 'New content', tags: ['updated'] });

      expect(updated.status).toBe(200);
      expect(updated.body.title).toBe('Updated by owner');
      expect(updated.body.tags.map((tag) => tag.name)).toEqual(['updated']);

      const deleted = await request(app)
        .delete(`/api/posts/${created.body.id}`)
        .set(auth(owner.accessToken));

      expect(deleted.status).toBe(204);
      expect(await prisma.post.findUnique({ where: { id: created.body.id } })).toBeNull();
    });

    test('another USER gets 403 when deleting or updating someone else\'s post', async () => {
      const created = await createPost(app, owner.accessToken, { title: 'Owner only' });
      const postId = created.body.id;

      const patchAttempt = await request(app)
        .patch(`/api/posts/${postId}`)
        .set(auth(otherUser.accessToken))
        .send({ title: 'Hacked' });
      expect(patchAttempt.status).toBe(403);
      expect(patchAttempt.body.error).toMatch(/own posts/i);

      const deleteAttempt = await request(app)
        .delete(`/api/posts/${postId}`)
        .set(auth(otherUser.accessToken));
      expect(deleteAttempt.status).toBe(403);

      const stillThere = await prisma.post.findUnique({ where: { id: postId } });
      expect(stillThere).not.toBeNull();
      expect(stillThere.title).toBe('Owner only');
    });

    test('MODERATOR can update and delete any post', async () => {
      const created = await createPost(app, owner.accessToken, { title: 'Moderated post' });
      const postId = created.body.id;

      const updated = await request(app)
        .patch(`/api/posts/${postId}`)
        .set(auth(moderator.accessToken))
        .send({ title: 'Edited by moderator', published: true });
      expect(updated.status).toBe(200);
      expect(updated.body.title).toBe('Edited by moderator');
      expect(updated.body.published).toBe(true);

      const deleted = await request(app)
        .delete(`/api/posts/${postId}`)
        .set(auth(moderator.accessToken));
      expect(deleted.status).toBe(204);
      expect(await prisma.post.findUnique({ where: { id: postId } })).toBeNull();
    });

    test('ADMIN can update and delete any post', async () => {
      const first = await createPost(app, owner.accessToken, { title: 'Admin edit target' });
      const second = await createPost(app, otherUser.accessToken, { title: 'Admin delete target' });

      const updated = await request(app)
        .patch(`/api/posts/${first.body.id}`)
        .set(auth(admin.accessToken))
        .send({ title: 'Edited by admin' });
      expect(updated.status).toBe(200);
      expect(updated.body.title).toBe('Edited by admin');

      const deleted = await request(app)
        .delete(`/api/posts/${second.body.id}`)
        .set(auth(admin.accessToken));
      expect(deleted.status).toBe(204);
      expect(await prisma.post.findUnique({ where: { id: second.body.id } })).toBeNull();
    });

    test('modifying a non-existent post returns 404 and invalid ids return 400', async () => {
      const missing = await request(app)
        .delete('/api/posts/999999')
        .set(auth(admin.accessToken));
      expect(missing.status).toBe(404);

      const invalid = await request(app)
        .patch('/api/posts/not-a-number')
        .set(auth(owner.accessToken))
        .send({ title: 'x' });
      expect(invalid.status).toBe(400);
    });
  });

  describe('GET /api/users', () => {
    test('is forbidden for USER and allowed for MODERATOR and ADMIN (without password hashes)', async () => {
      const anonymous = await request(app).get('/api/users');
      expect(anonymous.status).toBe(401);

      const asUser = await request(app).get('/api/users').set(auth(owner.accessToken));
      expect(asUser.status).toBe(403);

      for (const user of [moderator, admin]) {
        const res = await request(app).get('/api/users').set(auth(user.accessToken));
        expect(res.status).toBe(200);
        expect(res.body.meta.total).toBe(4);
        expect(res.body.data).toHaveLength(4);
        for (const item of res.body.data) {
          expect(item).not.toHaveProperty('password');
        }
      }
    });

    test('single user endpoint is also restricted to MODERATOR and ADMIN', async () => {
      const forbidden = await request(app)
        .get(`/api/users/${owner.id}`)
        .set(auth(owner.accessToken));
      expect(forbidden.status).toBe(403);

      const allowed = await request(app)
        .get(`/api/users/${owner.id}`)
        .set(auth(moderator.accessToken));
      expect(allowed.status).toBe(200);
      expect(allowed.body.email).toBe(owner.email);
      expect(allowed.body).not.toHaveProperty('password');
    });
  });

  describe('PATCH /admin/users/:id/role', () => {
    test('is allowed only for ADMIN', async () => {
      const anonymous = await request(app)
        .patch(`/admin/users/${otherUser.id}/role`)
        .send({ role: 'MODERATOR' });
      expect(anonymous.status).toBe(401);

      const asUser = await request(app)
        .patch(`/admin/users/${otherUser.id}/role`)
        .set(auth(owner.accessToken))
        .send({ role: 'MODERATOR' });
      expect(asUser.status).toBe(403);

      const asModerator = await request(app)
        .patch(`/admin/users/${otherUser.id}/role`)
        .set(auth(moderator.accessToken))
        .send({ role: 'ADMIN' });
      expect(asModerator.status).toBe(403);

      const unchanged = await prisma.user.findUnique({ where: { id: otherUser.id } });
      expect(unchanged.role).toBe('USER');
    });

    test('ADMIN changes a role and the new permissions apply to already issued tokens', async () => {
      const res = await request(app)
        .patch(`/admin/users/${otherUser.id}/role`)
        .set(auth(admin.accessToken))
        .send({ role: 'MODERATOR' });

      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({ id: otherUser.id, role: 'MODERATOR' });
      expect(res.body.user).not.toHaveProperty('password');

      const stored = await prisma.user.findUnique({ where: { id: otherUser.id } });
      expect(stored.role).toBe('MODERATOR');

      // The token issued before the promotion is still accepted, and the
      // current role is read from the database rather than from the token.
      const users = await request(app)
        .get('/api/users')
        .set(auth(otherUser.accessToken));
      expect(users.status).toBe(200);

      // Demoting back to USER revokes the elevated access immediately.
      const demote = await request(app)
        .patch(`/admin/users/${otherUser.id}/role`)
        .set(auth(admin.accessToken))
        .send({ role: 'USER' });
      expect(demote.status).toBe(200);

      const forbiddenAgain = await request(app)
        .get('/api/users')
        .set(auth(otherUser.accessToken));
      expect(forbiddenAgain.status).toBe(403);
    });

    test('validates the role, the id and the target user', async () => {
      const invalidRole = await request(app)
        .patch(`/admin/users/${otherUser.id}/role`)
        .set(auth(admin.accessToken))
        .send({ role: 'SUPERADMIN' });
      expect(invalidRole.status).toBe(400);

      const invalidId = await request(app)
        .patch('/admin/users/abc/role')
        .set(auth(admin.accessToken))
        .send({ role: 'ADMIN' });
      expect(invalidId.status).toBe(400);

      const missingUser = await request(app)
        .patch('/admin/users/999999/role')
        .set(auth(admin.accessToken))
        .send({ role: 'ADMIN' });
      expect(missingUser.status).toBe(404);
    });
  });
});
