const Joi = require('joi');

const email = Joi.string()
  .trim()
  .lowercase()
  .email({ tlds: { allow: false } })
  .max(254)
  .required();

const registerSchema = Joi.object({
  email,
  password: Joi.string().min(6).max(72).required(),
  name: Joi.string().trim().min(1).max(100).optional(),
});

const loginSchema = Joi.object({
  email,
  password: Joi.string().required(),
});

module.exports = { registerSchema, loginSchema };
