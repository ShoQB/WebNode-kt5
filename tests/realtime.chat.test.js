const { prisma, resetDatabase, createUser } = require('./helpers');
const {
  startRealtimeServer,
  waitForEvent,
  expectNoEvent,
  emitWithAck,
} = require('./realtimeHelpers');
const config = require('../src/config');

describe('Socket.IO chat and rooms', () => {
  let rt;

  beforeEach(async () => {
    await resetDatabase();
    rt = await startRealtimeServer();
  });

  afterEach(async () => {
    await rt.close();
  });

  test('message:send trims and persists a message, broadcasts message:new to everyone and returns an ack', async () => {
    const alice = await createUser(rt.app, { name: 'Alice' });
    const bob = await createUser(rt.app, { name: 'Bob' });
    const aliceClient = await rt.connect(alice.accessToken);
    const bobClient = await rt.connect(bob.accessToken);

    const aliceMessage = waitForEvent(aliceClient.socket, 'message:new');
    const bobMessage = waitForEvent(bobClient.socket, 'message:new');

    const ack = await emitWithAck(aliceClient.socket, 'message:send', {
      content: '  Hello, world!  ',
      unknownField: 'is stripped',
    });

    expect(ack.ok).toBe(true);
    expect(ack.message).toEqual({
      id: expect.any(Number),
      content: 'Hello, world!',
      room: null,
      author: { id: alice.id, name: 'Alice', role: 'USER' },
      createdAt: expect.any(String),
    });
    expect(ack.message.author).not.toHaveProperty('email');
    expect(ack.message.author).not.toHaveProperty('password');

    const [receivedByAlice, receivedByBob] = await Promise.all([
      aliceMessage,
      bobMessage,
    ]);
    expect(receivedByAlice).toEqual(ack.message);
    expect(receivedByBob).toEqual(ack.message);

    const stored = await prisma.chatMessage.findMany();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: ack.message.id,
      content: 'Hello, world!',
      roomId: null,
      authorId: alice.id,
    });
  });

  test('rejects invalid message:send payloads and reports them via chat:error and the ack', async () => {
    const alice = await createUser(rt.app, { name: 'Alice' });
    const bob = await createUser(rt.app, { name: 'Bob' });
    const aliceClient = await rt.connect(alice.accessToken);
    const bobClient = await rt.connect(bob.accessToken);

    const invalidPayloads = [
      undefined,
      {},
      { content: '   ' },
      { content: ['not', 'a', 'string'] },
      { content: 'x'.repeat(config.chat.messageMaxLength + 1) },
    ];

    for (const payload of invalidPayloads) {
      const errorEvent = waitForEvent(aliceClient.socket, 'chat:error');
      const ack = await emitWithAck(aliceClient.socket, 'message:send', payload);
      const event = await errorEvent;

      expect(ack.ok).toBe(false);
      expect(ack.error.code).toBe('VALIDATION_ERROR');
      expect(ack.error.message).toBe('Validation failed');
      expect(ack.error.details.length).toBeGreaterThan(0);
      expect(event).toEqual({ event: 'message:send', error: ack.error });
    }

    await expectNoEvent(bobClient.socket, 'message:new', { timeout: 150 });
    expect(await prisma.chatMessage.count()).toBe(0);
  });

  test('supports room:join/room:leave/room:message with isolation, DB history and membership checks', async () => {
    const alice = await createUser(rt.app, { name: 'Alice' });
    const bob = await createUser(rt.app, { name: 'Bob' });
    const aliceClient = await rt.connect(alice.accessToken);
    const bobClient = await rt.connect(bob.accessToken);

    // Room names are trimmed and lowercased; joining creates the DB row.
    const aliceJoin = await emitWithAck(aliceClient.socket, 'room:join', {
      room: '  General  ',
    });
    expect(aliceJoin.ok).toBe(true);
    expect(aliceJoin.room).toEqual({
      id: expect.any(Number),
      name: 'general',
      createdAt: expect.any(String),
    });
    expect(aliceJoin.history).toEqual([]);

    const generalRoom = await prisma.chatRoom.findUnique({
      where: { name: 'general' },
    });
    expect(generalRoom).not.toBeNull();
    expect(generalRoom.id).toBe(aliceJoin.room.id);

    // Bob is connected but sits in another room.
    const bobJoinRandom = await emitWithAck(bobClient.socket, 'room:join', {
      room: 'random',
    });
    expect(bobJoinRandom.ok).toBe(true);
    expect(bobJoinRandom.room.name).toBe('random');
    expect(bobJoinRandom.history).toEqual([]);
    expect(await prisma.chatRoom.count()).toBe(2);

    // A room message reaches only members of that room and is persisted.
    const bobShouldNotHear = expectNoEvent(bobClient.socket, 'room:message', {
      timeout: 250,
    });
    const aliceFirstMessage = waitForEvent(aliceClient.socket, 'room:message');
    const firstAck = await emitWithAck(aliceClient.socket, 'room:message', {
      room: 'GENERAL',
      content: '  Hello room  ',
    });
    const firstReceived = await aliceFirstMessage;
    await bobShouldNotHear;

    expect(firstAck.ok).toBe(true);
    expect(firstAck.message).toEqual({
      id: expect.any(Number),
      content: 'Hello room',
      room: { id: generalRoom.id, name: 'general' },
      author: { id: alice.id, name: 'Alice', role: 'USER' },
      createdAt: expect.any(String),
    });
    expect(firstReceived).toEqual(firstAck.message);

    const stored = await prisma.chatMessage.findMany();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: firstAck.message.id,
      content: 'Hello room',
      roomId: generalRoom.id,
      authorId: alice.id,
    });

    // A non-member cannot post to a room, even though the room exists.
    const bobError = waitForEvent(bobClient.socket, 'chat:error');
    const aliceShouldNotHear = expectNoEvent(aliceClient.socket, 'room:message', {
      timeout: 200,
    });
    const notJoinedAck = await emitWithAck(bobClient.socket, 'room:message', {
      room: 'general',
      content: 'Sneaky message',
    });
    const notJoinedError = await bobError;
    await aliceShouldNotHear;

    expect(notJoinedAck).toEqual({
      ok: false,
      error: {
        code: 'NOT_IN_ROOM',
        message: 'Join the room before sending messages',
      },
    });
    expect(notJoinedError).toEqual({
      event: 'room:message',
      error: notJoinedAck.error,
    });
    expect(
      await prisma.chatMessage.count({ where: { roomId: generalRoom.id } })
    ).toBe(1);

    // Joining an existing room returns it with its latest history.
    const bobJoinGeneral = await emitWithAck(bobClient.socket, 'room:join', {
      room: 'general',
    });
    expect(bobJoinGeneral.ok).toBe(true);
    expect(bobJoinGeneral.room).toEqual(aliceJoin.room);
    expect(bobJoinGeneral.history).toEqual([firstAck.message]);

    // Both members receive subsequent room messages, including the sender.
    const aliceSecondMessage = waitForEvent(aliceClient.socket, 'room:message');
    const bobSecondMessage = waitForEvent(bobClient.socket, 'room:message');
    const secondAck = await emitWithAck(bobClient.socket, 'room:message', {
      room: 'general',
      content: 'Second message',
    });
    const [secondForAlice, secondForBob] = await Promise.all([
      aliceSecondMessage,
      bobSecondMessage,
    ]);
    expect(secondAck.ok).toBe(true);
    expect(secondAck.message.author).toEqual({
      id: bob.id,
      name: 'Bob',
      role: 'USER',
    });
    expect(secondForAlice).toEqual(secondAck.message);
    expect(secondForBob).toEqual(secondAck.message);

    // After leaving, Alice no longer receives room events.
    const leaveAck = await emitWithAck(aliceClient.socket, 'room:leave', {
      room: 'GENERAL',
    });
    expect(leaveAck).toEqual({ ok: true, room: aliceJoin.room });

    const aliceLeftNoise = expectNoEvent(aliceClient.socket, 'room:message', {
      timeout: 250,
    });
    const bobThirdMessage = waitForEvent(bobClient.socket, 'room:message');
    const thirdAck = await emitWithAck(bobClient.socket, 'room:message', {
      room: 'general',
      content: 'Third message',
    });
    const thirdForBob = await bobThirdMessage;
    await aliceLeftNoise;

    expect(thirdAck.ok).toBe(true);
    expect(thirdForBob).toEqual(thirdAck.message);

    // Rejoining returns the persisted history in chronological order.
    const rejoin = await emitWithAck(aliceClient.socket, 'room:join', {
      room: 'general',
    });
    expect(rejoin.ok).toBe(true);
    expect(rejoin.history.map((message) => message.content)).toEqual([
      'Hello room',
      'Second message',
      'Third message',
    ]);
    expect(rejoin.history.map((message) => message.id)).toEqual([
      firstAck.message.id,
      secondAck.message.id,
      thirdAck.message.id,
    ]);
    expect(await prisma.chatMessage.count()).toBe(3);
  });

  test('validates room names and returns ROOM_NOT_FOUND when leaving an unknown room', async () => {
    const alice = await createUser(rt.app, { name: 'Alice' });
    const aliceClient = await rt.connect(alice.accessToken);

    const validationError = waitForEvent(aliceClient.socket, 'chat:error');
    const joinAck = await emitWithAck(aliceClient.socket, 'room:join', {
      room: 'bad room!',
    });
    const joinError = await validationError;

    expect(joinAck.ok).toBe(false);
    expect(joinAck.error.code).toBe('VALIDATION_ERROR');
    expect(joinAck.error.details.length).toBeGreaterThan(0);
    expect(joinError).toEqual({ event: 'room:join', error: joinAck.error });
    expect(await prisma.chatRoom.count()).toBe(0);

    const leaveAck = await emitWithAck(aliceClient.socket, 'room:leave', {
      room: 'does-not-exist',
    });
    expect(leaveAck).toEqual({
      ok: false,
      error: { code: 'ROOM_NOT_FOUND', message: 'Room not found' },
    });
  });
});
