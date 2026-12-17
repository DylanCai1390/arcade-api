import { randomBytes } from 'node:crypto';
import { createMiddleware } from 'hono/factory';
import { sessions, users } from './db.js';

const SESSION_LENGTH_MS = 7 * 24 * 60 * 60 * 1000;

export const toUser = (user) => ({ id: user._id.toString(), email: user.email });

export async function createSession(user) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_LENGTH_MS);
  await sessions.insertOne({ _id: token, userId: user._id, expiresAt });
  return { user: toUser(user), token, expiresAt };
}

export const loadUser = createMiddleware(async (c, next) => {
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';

  if (token) {
    const session = await sessions.findOne({ _id: token, expiresAt: { $gt: new Date() } });
    const user = session && (await users.findOne({ _id: session.userId }));
    if (user) {
      c.set('user', user);
      c.set('sessionId', session._id);
    }
  }

  await next();
});

export const requireUser = createMiddleware(async (c, next) => {
  if (!c.get('user')) {
    return c.json({ error: 'Log in to continue' }, 401);
  }
  await next();
});

export const requireService = createMiddleware(async (c, next) => {
  const secret = process.env.SERVICE_SECRET;
  if (!secret || c.req.header('X-Service-Secret') !== secret) {
    return c.json({ error: 'Only the realtime service can use this endpoint' }, 401);
  }
  await next();
});
