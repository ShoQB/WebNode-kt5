// Fields that are safe to send to API clients. `password` is intentionally
// never selected or returned.
const publicUserSelect = Object.freeze({
  id: true,
  email: true,
  name: true,
  role: true,
  createdAt: true,
});

const postInclude = Object.freeze({
  author: { select: publicUserSelect },
  tags: true,
});

function toPublicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt,
  };
}

/**
 * Response helper: returns the user both as a nested `user` object and as
 * top-level fields (the style used by the other resources of this API).
 * Optional fields such as `accessToken` are merged in alongside them.
 */
function userResponse(user, extra = {}) {
  return { ...extra, user, ...user };
}

module.exports = {
  publicUserSelect,
  postInclude,
  toPublicUser,
  userResponse,
};
