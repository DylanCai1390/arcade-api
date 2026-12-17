import { createHmac } from 'node:crypto';

const TICKET_LENGTH_MS = 30 * 1000;

export function createTicket(user) {
  const data = {
    userId: user._id.toString(),
    name: user.email.split('@')[0],
    expiresAt: Date.now() + TICKET_LENGTH_MS,
  };
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  const signature = createHmac('sha256', process.env.TICKET_SECRET).update(body).digest('base64url');
  return `${body}.${signature}`;
}
