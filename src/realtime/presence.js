const { toChatUser } = require('../services/chatService');

/**
 * Tracks which users are online across all their open sockets.
 *
 * A user can have several tabs/devices connected at once, so presence is
 * reference-counted per socket: `user:online` is emitted only for the first
 * connection and `user:offline` only when the last connection closes.
 */
class PresenceTracker {
  constructor() {
    /** @type {Map<number, { user: object, sockets: Set<string> }>} */
    this.entries = new Map();
  }

  add(socketId, user) {
    const onlineUser = toChatUser(user);
    const existing = this.entries.get(user.id);

    if (existing) {
      existing.user = onlineUser;
      existing.sockets.add(socketId);
      return { user: onlineUser, becameOnline: false };
    }

    this.entries.set(user.id, {
      user: onlineUser,
      sockets: new Set([socketId]),
    });

    return { user: onlineUser, becameOnline: true };
  }

  remove(socketId, userId) {
    const entry = this.entries.get(userId);
    if (!entry || !entry.sockets.delete(socketId)) {
      return { user: null, becameOffline: false };
    }

    if (entry.sockets.size > 0) {
      return { user: entry.user, becameOffline: false };
    }

    this.entries.delete(userId);
    return { user: entry.user, becameOffline: true };
  }

  isOnline(userId) {
    return this.entries.has(userId);
  }

  list() {
    return [...this.entries.values()]
      .map((entry) => entry.user)
      .sort((a, b) => a.id - b.id);
  }

  get size() {
    return this.entries.size;
  }
}

module.exports = PresenceTracker;
