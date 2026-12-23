const chatService = require('../services/chatService');
const ChatError = require('./chatError');
const {
  sendMessageSchema,
  roomNameSchema,
  roomMessageSchema,
} = require('../validation/chat');

function roomChannel(roomId) {
  return `room:${roomId}`;
}

function validatePayload(schema, payload) {
  const { error, value } = schema.validate(payload ?? {}, {
    abortEarly: false,
    stripUnknown: true,
  });

  if (error) {
    throw new ChatError(
      'VALIDATION_ERROR',
      'Validation failed',
      error.details.map((detail) => detail.message)
    );
  }

  return value;
}

/**
 * Reports an event failure both as an acknowledgement (when the client
 * supplied a callback) and as a `chat:error` event (for fire-and-forget
 * clients that do not use acknowledgements).
 */
function emitError(socket, ack, event, error) {
  const payload = error.toJSON();

  socket.emit('chat:error', { event, error: payload });

  if (typeof ack === 'function') {
    ack({ ok: false, error: payload });
  }
}

/**
 * Wraps a handler so that:
 *  - `payload` is the first emitted argument (optional);
 *  - the last function argument is treated as an acknowledgement callback;
 *  - successful results are returned as `{ ok: true, ...result }`;
 *  - domain errors become `{ ok: false, error }` + `chat:error`;
 *  - unexpected errors are logged and hidden behind INTERNAL_ERROR.
 */
function registerEventHandler(socket, event, handler) {
  socket.on(event, (payload, maybeAck) => {
    const hasPayload = typeof payload !== 'function';
    const ack = typeof maybeAck === 'function'
      ? maybeAck
      : typeof payload === 'function'
        ? payload
        : undefined;
    const data = hasPayload ? payload : undefined;

    Promise.resolve()
      .then(() => handler(data))
      .then((result) => {
        if (typeof ack === 'function') {
          ack({ ok: true, ...result });
        }
      })
      .catch((error) => {
        if (error instanceof ChatError) {
          emitError(socket, ack, event, error);
          return;
        }

        console.error(`Socket event "${event}" failed:`, error);
        emitError(
          socket,
          ack,
          event,
          new ChatError('INTERNAL_ERROR', 'Internal server error')
        );
      });
  });
}

/**
 * Registers chat event handlers on an authenticated socket.
 *
 * Events:
 *   message:send  { content }            -> ack { ok, message }, broadcasts message:new
 *   room:join     { room }               -> ack { ok, room, history }
 *   room:leave    { room }               -> ack { ok, room }
 *   room:message  { room, content }      -> ack { ok, message }, broadcasts room:message
 */
function registerChatHandlers(io, socket) {
  registerEventHandler(socket, 'message:send', async (payload) => {
    const { content } = validatePayload(sendMessageSchema, payload);

    const message = await chatService.createMessage({
      authorId: socket.user.id,
      content,
    });

    io.emit('message:new', message);
    return { message };
  });

  registerEventHandler(socket, 'room:join', async (payload) => {
    const { room: name } = validatePayload(roomNameSchema, payload);

    const room = await chatService.ensureRoom(name);
    await socket.join(roomChannel(room.id));
    const history = await chatService.getRoomHistory(room.id);

    return { room, history };
  });

  registerEventHandler(socket, 'room:leave', async (payload) => {
    const { room: name } = validatePayload(roomNameSchema, payload);

    const room = await chatService.findRoomByName(name);
    if (!room) {
      throw new ChatError('ROOM_NOT_FOUND', 'Room not found');
    }

    await socket.leave(roomChannel(room.id));
    return { room };
  });

  registerEventHandler(socket, 'room:message', async (payload) => {
    const { room: name, content } = validatePayload(roomMessageSchema, payload);

    const room = await chatService.findRoomByName(name);
    if (!room) {
      throw new ChatError('ROOM_NOT_FOUND', 'Room not found');
    }

    const channel = roomChannel(room.id);
    if (!socket.rooms.has(channel)) {
      throw new ChatError(
        'NOT_IN_ROOM',
        'Join the room before sending messages'
      );
    }

    const message = await chatService.createMessage({
      authorId: socket.user.id,
      roomId: room.id,
      content,
    });

    io.to(channel).emit('room:message', message);
    return { message };
  });
}

module.exports = {
  registerChatHandlers,
  roomChannel,
};
