const app = require('./app');
const config = require('./config');
const prisma = require('./lib/prisma');
const { createRealtimeServer } = require('./realtime');

const server = app.listen(config.port, () => {
  console.log(`Server listening on http://localhost:${config.port}`);
  console.log(`Socket.IO ready on ws://localhost:${config.port}`);
});

// Socket.IO is attached to the same HTTP server as Express, so HTTP routes
// and WebSocket/HTTP long-polling share one port.
const io = createRealtimeServer(server);
server.io = io;

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`${signal} received, shutting down gracefully...`);

  // Close active Socket.IO clients and the HTTP server, then release Prisma.
  io.disconnectSockets(true);
  io.close(async () => {
    try {
      await prisma.$disconnect();
      process.exit(0);
    } catch (error) {
      console.error('Error while shutting down:', error);
      process.exit(1);
    }
  });

  // Force exit if connections do not close in time.
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = server;
