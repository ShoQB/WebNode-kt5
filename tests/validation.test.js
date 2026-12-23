const { registerSchema, loginSchema } = require('../src/validation/auth');
const { updateRoleSchema, createUserSchema } = require('../src/validation/user');
const { createSchema, updateSchema } = require('../src/validation/post');

const validationOptions = { abortEarly: false, stripUnknown: true };

describe('Validation schemas (unit tests)', () => {
  test('registerSchema normalizes email and strips unknown fields such as role', () => {
    const { error, value } = registerSchema.validate(
      {
        email: '  USER@Example.COM ',
        password: 'Password123!',
        role: 'ADMIN',
      },
      validationOptions
    );

    expect(error).toBeUndefined();
    expect(value).toEqual({
      email: 'user@example.com',
      password: 'Password123!',
    });
    expect(value).not.toHaveProperty('role');
  });

  test('registerSchema rejects an invalid email and a short password', () => {
    const invalidEmail = registerSchema.validate(
      { email: 'not-an-email', password: 'Password123!' },
      validationOptions
    );
    expect(invalidEmail.error).toBeDefined();
    expect(invalidEmail.error.details.map((detail) => detail.path.join('.'))).toContain('email');

    const shortPassword = registerSchema.validate(
      { email: 'user@example.com', password: '12345' },
      validationOptions
    );
    expect(shortPassword.error).toBeDefined();
    expect(shortPassword.error.details.map((detail) => detail.path.join('.'))).toContain('password');
  });

  test('loginSchema requires both email and password', () => {
    const valid = loginSchema.validate(
      { email: 'user@example.com', password: 'secret' },
      validationOptions
    );
    expect(valid.error).toBeUndefined();

    const missingPassword = loginSchema.validate(
      { email: 'user@example.com' },
      validationOptions
    );
    expect(missingPassword.error).toBeDefined();
    expect(missingPassword.error.details[0].message).toMatch(/password/i);
  });

  test('updateRoleSchema accepts only USER, MODERATOR and ADMIN', () => {
    for (const role of ['USER', 'MODERATOR', 'ADMIN']) {
      const result = updateRoleSchema.validate({ role }, validationOptions);
      expect(result.error).toBeUndefined();
      expect(result.value).toEqual({ role });
    }

    for (const role of ['SUPERADMIN', 'admin', '', undefined]) {
      const result = updateRoleSchema.validate({ role }, validationOptions);
      expect(result.error).toBeDefined();
    }
  });

  test('createUserSchema hashes-ready fields and defaults the role to USER', () => {
    const { error, value } = createUserSchema.validate(
      { email: 'New.User@Example.com', password: 'Password123!', extra: true },
      validationOptions
    );

    expect(error).toBeUndefined();
    expect(value).toEqual({
      email: 'new.user@example.com',
      password: 'Password123!',
      role: 'USER',
    });
  });

  test('createSchema strips authorId and applies defaults', () => {
    const { error, value } = createSchema.validate(
      { title: '  Hello world  ', authorId: 999, tags: ['node'] },
      validationOptions
    );

    expect(error).toBeUndefined();
    expect(value).toEqual({
      title: 'Hello world',
      published: false,
      tags: ['node'],
    });
    expect(value).not.toHaveProperty('authorId');
  });

  test('updateSchema requires at least one field and rejects authorId-only bodies', () => {
    const empty = updateSchema.validate({}, validationOptions);
    expect(empty.error).toBeDefined();

    const onlyAuthorId = updateSchema.validate({ authorId: 2 }, validationOptions);
    expect(onlyAuthorId.error).toBeDefined();

    const valid = updateSchema.validate(
      { title: 'Updated', authorId: 2, published: true },
      validationOptions
    );
    expect(valid.error).toBeUndefined();
    expect(valid.value).toEqual({ title: 'Updated', published: true });
  });
});
