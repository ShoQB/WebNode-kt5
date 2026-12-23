const { resetDatabase, createUser } = require('./helpers');
const {
  startRealtimeServer,
  waitForEvent,
  expectNoEvent,
} = require('./realtimeHelpers');

describe('Socket.IO presence', () => {
  let rt;

  beforeEach(async () => {
    await resetDatabase();
    rt = await startRealtimeServer();
  });

  afterEach(async () => {
    await rt.close();
  });

  test('sends the online list on connection and broadcasts user:online only to others', async () => {
    const alice = await createUser(rt.app, { name: 'Alice' });
    const bob = await createUser(rt.app, { name: 'Bob' });

    const aliceClient = await rt.connect(alice.accessToken);
    expect(aliceClient.users).toEqual([
      { id: alice.id, name: 'Alice', role: 'USER' },
    ]);

    // The user who just connected is not notified about themselves.
    await expectNoEvent(aliceClient.socket, 'user:online', { timeout: 150 });

    const bobOnlineAtAlice = waitForEvent(aliceClient.socket, 'user:online');
    const bobClient = await rt.connect(bob.accessToken);
    const onlineEvent = await bobOnlineAtAlice;

    // The payload comes from the database and never exposes email/password.
    expect(onlineEvent).toEqual({ id: bob.id, name: 'Bob', role: 'USER' });
    expect(Object.keys(onlineEvent).sort()).toEqual(['id', 'name', 'role']);

    // The newcomer gets the whole current list, including themselves.
    expect(bobClient.users).toEqual([
      { id: alice.id, name: 'Alice', role: 'USER' },
      { id: bob.id, name: 'Bob', role: 'USER' },
    ]);
    await expectNoEvent(bobClient.socket, 'user:online', { timeout: 150 });
  });

  test('tracks multiple sockets per user and broadcasts user:offline only after the last one closes', async () => {
    const alice = await createUser(rt.app, { name: 'Alice' });
    const bob = await createUser(rt.app, { name: 'Bob' });

    const aliceClient = await rt.connect(alice.accessToken);

    const bobOnlineAtAlice = waitForEvent(aliceClient.socket, 'user:online');
    const bobFirst = await rt.connect(bob.accessToken);
    await bobOnlineAtAlice;

    // Second tab/device of the same user: no duplicate user:online, no
    // duplicate entry in the online list.
    const bobSecond = await rt.connect(bob.accessToken);
    expect(bobSecond.users).toEqual([
      { id: alice.id, name: 'Alice', role: 'USER' },
      { id: bob.id, name: 'Bob', role: 'USER' },
    ]);
    await expectNoEvent(aliceClient.socket, 'user:online', { timeout: 200 });

    // Closing one tab keeps the user online.
    bobFirst.socket.disconnect();
    await expectNoEvent(aliceClient.socket, 'user:offline', { timeout: 250 });

    // Closing the last socket notifies the other connected users.
    const bobOfflineAtAlice = waitForEvent(aliceClient.socket, 'user:offline');
    bobSecond.socket.disconnect();
    const offlineEvent = await bobOfflineAtAlice;
    expect(offlineEvent).toEqual({ id: bob.id, name: 'Bob', role: 'USER' });

    // The tracker forgets offline users: a later connection does not see Bob.
    const charlie = await createUser(rt.app, { name: 'Charlie' });
    const charlieClient = await rt.connect(charlie.accessToken);
    expect(charlieClient.users).toEqual([
      { id: alice.id, name: 'Alice', role: 'USER' },
      { id: charlie.id, name: 'Charlie', role: 'USER' },
    ]);
  });
});
