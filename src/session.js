import { createMiddleware } from 'hono/factory';
import { sessions, users } from './db.js';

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
