const Joi = require('joi');

// `authorId` is deliberately not accepted from the client: it is always taken
// from the authenticated user's access token.
const createSchema = Joi.object({
  title: Joi.string().trim().min(1).max(200).required(),
  content: Joi.string().allow(null, '').max(10000),
  published: Joi.boolean().default(false),
  tags: Joi.array().items(Joi.string().trim().min(1).max(50)).default([]),
});

const updateSchema = Joi.object({
  title: Joi.string().trim().min(1).max(200),
  content: Joi.string().allow(null, '').max(10000),
  published: Joi.boolean(),
  tags: Joi.array().items(Joi.string().trim().min(1).max(50)),
}).min(1);

module.exports = { createSchema, updateSchema };
