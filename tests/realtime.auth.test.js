const { prisma, resetDatabase, createUser } = require('./helpers');
const { startRealtimeServer, waitForEvent } = require('./realtimeHelpers');
const { signRefreshToken } = require('../src/utils/jwt');

describe('Socket.IO authentication', () => {
  let rt;

  beforeEach(async () => {
    await resetDatabase();
    rt = await startRealtimeServer();
  });

  afterEach(async () => {
    await rt.close();
  });

  test('runs on the existing Express server and rejects a connection without a token', async () => {
    const health = await fetch(`${rt.url}/`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, service: 'blog-api' });

    // The browser demo is served by the same Express app and port.
    const demo = await fetch(`${rt.url}/chat/`);
    expect(demo.status).toBe(200);
    expect(demo.headers.get('content-type')).toContain('text/html');
    expect(await demo.text()).toContain('WebNode Chat');

    const socket = rt.openSocket();
    const errorPromise = waitForEvent(socket, 'connect_error');
    socket.connect();

    const error = await errorPromise;
    expect(error.message).toBe('Authentication required');
    expect(error.data).toEqual({ code: 'UNAUTHORIZED' });
    expect(socket.connected).toBe(false);
  });

  test('rejects malformed, refresh-type and deleted-account tokens in the handshake middleware', async () => {
    const alice = await createUser(rt.app, { name: 'Alice' });
    const deleted = await createUser(rt.app, { name: 'Deleted' });
    await prisma.user.delete({ where: { id: deleted.id } });

    const invalidTokens = [
      'not-a-jwt',
      signRefreshToken({ id: alice.id, role: alice.role }),
      deleted.accessToken,
    ];

    for (const token of invalidTokens) {
      const socket = rt.openSocket(token);
      const errorPromise = waitForEvent(socket, 'connect_error');
      socket.connect();

      const error = await errorPromise;
      expect(error.message).toBe('Invalid or expired access token');
      expect(error.data).toEqual({ code: 'UNAUTHORIZED' });
      expect(socket.connected).toBe(false);
    }
  });

  test('loads the current user from the database and accepts "Bearer " and Authorization-header tokens', async () => {
    const alice = await createUser(rt.app, { name: 'Before update' });

    // The token was issued with the old name/role; the handshake must read the
    // current row from the database, just like the HTTP authenticate middleware.
    await prisma.user.update({
      where: { id: alice.id },
      data: { name: 'After update', role: 'ADMIN' },
    });

    const first = await rt.connect(`Bearer ${alice.accessToken}`);
    expect(first.users).toEqual([
      { id: alice.id, name: 'After update', role: 'ADMIN' },
    ]);
    expect(first.socket.connected).toBe(true);

    // Node clients may pass the token through handshake headers instead.
    const second = rt.openSocket(undefined, {
      extraHeaders: { authorization: `Bearer ${alice.accessToken}` },
    });
    const connected = waitForEvent(second, 'connect');
    const online = waitForEvent(second, 'users:online');
    second.connect();
    const [, users] = await Promise.all([connected, online]);

    expect(second.connected).toBe(true);
    // The same user with two sockets is listed only once.
    expect(users).toEqual([
      { id: alice.id, name: 'After update', role: 'ADMIN' },
    ]);
  });
});
