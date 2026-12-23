const Joi = require('joi');
const config = require('../config');

// Room names are normalized to lowercase so that "General" and "general" are
// the same room, and are limited to URL/log-safe characters.
const roomName = Joi.string()
  .trim()
  .lowercase()
  .min(1)
  .max(config.chat.roomNameMaxLength)
  .pattern(/^[a-z0-9_-]+$/)
  .required();

const messageContent = Joi.string()
  .trim()
  .min(1)
  .max(config.chat.messageMaxLength)
  .required();

// message:send — a message in the global chat.
const sendMessageSchema = Joi.object({
  content: messageContent,
});

// room:join, room:leave — identify a room by name.
const roomNameSchema = Joi.object({
  room: roomName,
});

// room:message — a message posted to a room the socket has joined.
const roomMessageSchema = Joi.object({
  room: roomName,
  content: messageContent,
});

module.exports = {
  sendMessageSchema,
  roomNameSchema,
  roomMessageSchema,
};
