import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { sessions, users } from '../db.js';
import { requireUser } from '../session.js';
import { createTicket } from '../ticket.js';
import { validate } from '../validate.js';

const SESSION_LENGTH_MS = 7 * 24 * 60 * 60 * 1000;

const credentials = z.object({
  email: z.email('Enter a valid email address').transform((email) => email.toLowerCase()),
  password: z
    .string('Enter a password')
    .min(8, 'Password must be at least 8 characters')
    .max(72, 'Password must be at most 72 characters'),
});

const toUser = (user) => ({ id: user._id.toString(), email: user.email });

export const auth = new Hono();

auth.post('/signup', validate('json', credentials), async (c) => {
  const { email, password } = c.req.valid('json');
  const passwordHash = await bcrypt.hash(password, 10);

  try {
    const { insertedId } = await users.insertOne({ email, passwordHash, createdAt: new Date() });
    return c.json({ user: { id: insertedId.toString(), email } }, 201);
  } catch (err) {
    if (err.code === 11000) {
      return c.json({ error: 'An account with this email already exists' }, 409);
    }
    throw err;
  }
});

auth.post('/login', validate('json', credentials), async (c) => {
  const { email, password } = c.req.valid('json');
  const user = await users.findOne({ email });

  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return c.json({ error: 'Email or password is incorrect' }, 401);
  }

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_LENGTH_MS);
  await sessions.insertOne({ _id: token, userId: user._id, expiresAt });

  return c.json({ user: toUser(user), token, expiresAt }, 200);
});

auth.post('/logout', requireUser, async (c) => {
  await sessions.deleteOne({ _id: c.get('sessionId') });
  return c.json({ message: 'Logged out' }, 200);
});

auth.get('/me', requireUser, (c) => {
  return c.json({ user: toUser(c.get('user')) }, 200);
});

auth.post('/ticket', requireUser, (c) => {
  return c.json({ ticket: createTicket(c.get('user')) }, 201);
});
