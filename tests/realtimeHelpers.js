const http = require('http');
const { io: createSocketIoClient } = require('socket.io-client');
const { createApp } = require('./helpers');
const { createRealtimeServer } = require('../src/realtime');

const EVENT_TIMEOUT = 2500;

/**
 * Starts an isolated Express app + Socket.IO server on an ephemeral port.
 */
async function startRealtimeServer() {
  const app = createApp();
  const httpServer = http.createServer(app);
  const io = createRealtimeServer(httpServer);

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', resolve);
  });

  const { port } = httpServer.address();
  const url = `http://127.0.0.1:${port}`;
  const clients = new Set();

  function openSocket(token, options = {}) {
    const clientOptions = {
      autoConnect: false,
      forceNew: true,
      reconnection: false,
      transports: ['websocket'],
      ...options,
    };

    if (token !== undefined) {
      clientOptions.auth = { ...(options.auth || {}), token };
    }

    const socket = createSocketIoClient(url, clientOptions);
    clients.add(socket);
    return socket;
  }

  async function connect(token, options = {}) {
    const socket = openSocket(token, options);
    const connected = waitForEvent(socket, 'connect');
    const online = waitForEvent(socket, 'users:online');

    socket.connect();
    const [, users] = await Promise.all([connected, online]);

    return { socket, users };
  }

  async function close() {
    for (const socket of clients) {
      socket.removeAllListeners();
      socket.disconnect();
    }
    clients.clear();

    await new Promise((resolve) => io.close(resolve));
  }

  return { app, httpServer, io, url, openSocket, connect, close };
}

function waitForEvent(socket, event, { timeout = EVENT_TIMEOUT, predicate } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeout);

    function onEvent(...args) {
      if (predicate && !predicate(...args)) return;
      cleanup();
      resolve(args.length <= 1 ? args[0] : args);
    }

    function cleanup() {
      clearTimeout(timer);
      socket.off(event, onEvent);
    }

    socket.on(event, onEvent);
  });
}

async function expectNoEvent(socket, event, { timeout = 200 } = {}) {
  let received = false;
  let payload;

  const onEvent = (...args) => {
    received = true;
    payload = args.length <= 1 ? args[0] : args;
  };

  socket.on(event, onEvent);
  await new Promise((resolve) => setTimeout(resolve, timeout));
  socket.off(event, onEvent);

  if (received) {
    throw new Error(
      `Unexpected socket event "${event}": ${JSON.stringify(payload)}`
    );
  }
}

function emitWithAck(socket, event, payload, { timeout = EVENT_TIMEOUT } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for acknowledgement of "${event}"`));
    }, timeout);

    socket.emit(event, payload, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

module.exports = {
  startRealtimeServer,
  waitForEvent,
  expectNoEvent,
  emitWithAck,
};
