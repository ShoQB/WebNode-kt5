const Joi = require('joi');

const roles = ['USER', 'MODERATOR', 'ADMIN'];

const updateRoleSchema = Joi.object({
  role: Joi.string()
    .valid(...roles)
    .required(),
});

const createUserSchema = Joi.object({
  email: Joi.string()
    .trim()
    .lowercase()
    .email({ tlds: { allow: false } })
    .max(254)
    .required(),
  password: Joi.string().min(6).max(72).required(),
  name: Joi.string().trim().min(1).max(100).optional(),
  role: Joi.string()
    .valid(...roles)
    .default('USER'),
});

const updateUserSchema = Joi.object({
  email: Joi.string()
    .trim()
    .lowercase()
    .email({ tlds: { allow: false } })
    .max(254),
  name: Joi.string().trim().min(1).max(100),
}).min(1);

module.exports = { roles, updateRoleSchema, createUserSchema, updateUserSchema };
