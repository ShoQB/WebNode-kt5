const config = require('../config');

function refreshCookieOptions(maxAge) {
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/auth',
  };

  if (maxAge !== undefined) {
    options.maxAge = maxAge;
  }

  return options;
}

function setRefreshCookie(res, token, expiresAt) {
  const maxAge = Math.max(0, expiresAt.getTime() - Date.now());
  res.cookie(config.authCookieName, token, refreshCookieOptions(maxAge));
}

function clearRefreshCookie(res) {
  res.clearCookie(config.authCookieName, refreshCookieOptions());
}

function getRefreshCookie(req) {
  return req.cookies ? req.cookies[config.authCookieName] : undefined;
}

module.exports = {
  setRefreshCookie,
  clearRefreshCookie,
  getRefreshCookie,
};
