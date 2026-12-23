const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../src/config');
const {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  getTokenExpiresAt,
  hashToken,
} = require('../src/utils/jwt');

describe('JWT utilities (unit tests)', () => {
  const user = { id: 42, role: 'MODERATOR' };

  test('signAccessToken / verifyAccessToken round-trip the user id and role', () => {
    const token = signAccessToken(user);
    const payload = verifyAccessToken(token);

    expect(payload).toMatchObject({
      id: 42,
      sub: '42',
      role: 'MODERATOR',
      type: 'access',
      iss: 'blog-api',
    });
    expect(typeof payload.exp).toBe('number');
    expect(payload.exp).toBeGreaterThan(payload.iat);
  });

  test('access and refresh tokens are not interchangeable', () => {
    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);

    // Different secrets already make cross-use fail at the signature check.
    expect(() => verifyRefreshToken(accessToken)).toThrow(/invalid signature/i);
    expect(() => verifyAccessToken(refreshToken)).toThrow(/invalid signature/i);

    // Even with a valid signature, the `type` claim is enforced.
    const wrongType = jwt.sign(
      { id: 42, role: 'MODERATOR', type: 'refresh' },
      config.jwt.accessSecret,
      { subject: '42', expiresIn: '15m', issuer: config.jwt.issuer }
    );
    expect(() => verifyAccessToken(wrongType)).toThrow(/invalid token type/i);

    const payload = verifyRefreshToken(refreshToken);
    expect(payload).toMatchObject({ id: 42, sub: '42', type: 'refresh' });
    expect(typeof payload.jti).toBe('string');
  });

  test('refresh tokens include a unique jti and therefore differ', () => {
    const first = signRefreshToken(user);
    const second = signRefreshToken(user);

    expect(first).not.toBe(second);
    expect(verifyRefreshToken(first).jti).not.toBe(verifyRefreshToken(second).jti);
  });

  test('expired tokens are rejected', () => {
    const expired = jwt.sign(
      { id: 42, role: 'MODERATOR', type: 'access' },
      config.jwt.accessSecret,
      { subject: '42', expiresIn: -10, issuer: config.jwt.issuer }
    );

    expect(() => verifyAccessToken(expired)).toThrow(/jwt expired/i);
  });

  test('tokens signed with another secret or tampered with are rejected', () => {
    const token = signAccessToken(user);
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    const foreign = jwt.sign(
      { id: 42, role: 'ADMIN', type: 'access' },
      'some-other-secret',
      { subject: '42', expiresIn: '15m', issuer: config.jwt.issuer }
    );

    expect(() => verifyAccessToken(tampered)).toThrow();
    expect(() => verifyAccessToken(foreign)).toThrow(/invalid signature/i);
  });

  test('getTokenExpiresAt returns the token expiration as a Date', () => {
    const refreshToken = signRefreshToken(user);
    const expiresAt = getTokenExpiresAt(refreshToken);
    const payload = verifyRefreshToken(refreshToken);

    expect(expiresAt).toBeInstanceOf(Date);
    expect(expiresAt.getTime()).toBe(payload.exp * 1000);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  test('hashToken produces a stable SHA-256 hex digest', () => {
    const token = 'sample-token';
    const expected = crypto.createHash('sha256').update(token).digest('hex');

    expect(hashToken(token)).toBe(expected);
    expect(hashToken(token)).toHaveLength(64);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken('another-token')).not.toBe(hashToken(token));
  });
});
