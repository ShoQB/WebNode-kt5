const { Server } = require('socket.io');
const PresenceTracker = require('./presence');
const { socketAuthMiddleware } = require('./auth');
const { registerChatHandlers } = require('./handlers');

/**
 * Attaches a Socket.IO server to the existing HTTP server created by Express.
 *
 * Handshake flow:
 *   client connects with `auth: { token: <access JWT> }`
 *     -> socketAuthMiddleware verifies the JWT via the shared auth service
 *        and loads the user from the database
 *     -> connection is accepted with `socket.user` attached, or rejected
 *        with `connect_error` (`error.data.code === 'UNAUTHORIZED'`).
 *
 * On connection the user receives `users:online` (the full list of online
 * users, including themselves). Other clients receive `user:online` only on
 * the user's first socket and `user:offline` only after their last socket
 * disconnects.
 *
 * @param {import('http').Server} httpServer
 * @param {{ serveClient?: boolean, cors?: object, presence?: PresenceTracker }} [options]
 */
function createRealtimeServer(httpServer, options = {}) {
  const io = new Server(httpServer, {
    serveClient: options.serveClient !== undefined ? options.serveClient : true,
    ...(options.cors ? { cors: options.cors } : {}),
  });

  const presence = options.presence || new PresenceTracker();
  io.presence = presence;

  // Authentication runs once per handshake, before any connection/event.
  io.use(socketAuthMiddleware);

  io.on('connection', (socket) => {
    const { user, becameOnline } = presence.add(socket.id, socket.user);

    // The newly connected socket always gets the current online list.
    socket.emit('users:online', presence.list());

    // Other sockets are notified only when this is the user's first socket.
    if (becameOnline) {
      socket.broadcast.emit('user:online', user);
    }

    registerChatHandlers(io, socket);

    socket.on('disconnect', () => {
      const { user: offlineUser, becameOffline } = presence.remove(
        socket.id,
        socket.user.id
      );

      // Only the last socket of a user produces a user:offline notification.
      // At this point the disconnecting socket has already left the namespace,
      // so only the remaining clients receive the broadcast.
      if (becameOffline) {
        socket.broadcast.emit('user:offline', offlineUser);
      }
    });
  });

  return io;
}

module.exports = { createRealtimeServer, PresenceTracker };
