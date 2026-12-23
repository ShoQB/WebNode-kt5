const prisma = require('../lib/prisma');
const config = require('../config');

// Safe user fields included in chat messages and online lists.
// Email and password are intentionally not selected.
const chatUserSelect = Object.freeze({
  id: true,
  name: true,
  role: true,
});

const chatMessageInclude = Object.freeze({
  author: { select: chatUserSelect },
  room: { select: { id: true, name: true } },
});

function toChatUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    role: user.role,
  };
}

function serializeRoom(room) {
  return {
    id: room.id,
    name: room.name,
    createdAt: room.createdAt,
  };
}

function serializeMessage(message) {
  return {
    id: message.id,
    content: message.content,
    room: message.room
      ? { id: message.room.id, name: message.room.name }
      : null,
    author: toChatUser(message.author),
    createdAt: message.createdAt,
  };
}

/**
 * Returns an existing room or creates it (join is idempotent).
 */
async function ensureRoom(name, db = prisma) {
  const room = await db.chatRoom.upsert({
    where: { name },
    update: {},
    create: { name },
  });

  return serializeRoom(room);
}

async function findRoomByName(name, db = prisma) {
  const room = await db.chatRoom.findUnique({ where: { name } });
  return room ? serializeRoom(room) : null;
}

/**
 * Persists a chat message. `roomId` is null for the global chat and set for
 * room messages. Returns the message in the shape emitted to clients.
 */
async function createMessage({ authorId, content, roomId = null }, db = prisma) {
  const message = await db.chatMessage.create({
    data: {
      content,
      author: { connect: { id: authorId } },
      ...(roomId === null ? {} : { room: { connect: { id: roomId } } }),
    },
    include: chatMessageInclude,
  });

  return serializeMessage(message);
}

/**
 * Returns the latest messages of a room in chronological order.
 */
async function getRoomHistory(
  roomId,
  limit = config.chat.roomHistoryLimit,
  db = prisma
) {
  const take = Math.max(1, limit);

  const messages = await db.chatMessage.findMany({
    where: { roomId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take,
    include: chatMessageInclude,
  });

  return messages.reverse().map(serializeMessage);
}

module.exports = {
  chatUserSelect,
  chatMessageInclude,
  toChatUser,
  serializeRoom,
  serializeMessage,
  ensureRoom,
  findRoomByName,
  createMessage,
  getRoomHistory,
};
