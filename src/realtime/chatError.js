/**
 * Expected, client-facing realtime error (validation, missing room, etc.).
 * `code` is a stable machine-readable identifier; `message` is human-readable.
 */
class ChatError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'ChatError';
    this.code = code;
    this.details = details;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

module.exports = ChatError;
