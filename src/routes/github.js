import { Hono } from 'hono';
import { z } from 'zod';
import { users } from '../db.js';
import { createSession } from '../session.js';
import { validate } from '../validate.js';

const stateQuery = z.object({ state: z.string().min(16, 'The login state is missing') });
const codeBody = z.object({ code: z.string().min(1, 'The GitHub code is missing') });

async function getAccessToken(code) {
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: process.env.GITHUB_CLIENT_ID,
      client_secret: process.env.GITHUB_CLIENT_SECRET,
      code,
    }),
  });
  const data = await response.json();
  return data.access_token ?? null;
}

async function getFromGitHub(path, accessToken) {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': 'arcade-api' },
  });
  return response.ok ? response.json() : null;
}

export const github = new Hono();

github.get('/url', validate('query', stateQuery), (c) => {
  const params = new URLSearchParams({
    client_id: process.env.GITHUB_CLIENT_ID,
    scope: 'user:email',
    state: c.req.valid('query').state,
  });
  return c.json({ url: `https://github.com/login/oauth/authorize?${params}` }, 200);
});

github.post('/', validate('json', codeBody), async (c) => {
  const accessToken = await getAccessToken(c.req.valid('json').code);
  if (!accessToken) {
    return c.json({ error: 'GitHub did not accept the login. Try again' }, 401);
  }

  const profile = await getFromGitHub('/user', accessToken);
  const emails = await getFromGitHub('/user/emails', accessToken);
  const primary = emails?.find((e) => e.primary && e.verified);
  if (!profile || !primary) {
    return c.json({ error: 'Your GitHub account needs a verified primary email to log in here' }, 400);
  }

  const githubId = profile.id;
  const email = primary.email.toLowerCase();

  let user = await users.findOne({ githubId });
  if (!user) {
    user = await users.findOneAndUpdate({ email }, { $set: { githubId } }, { returnDocument: 'after' });
  }
  if (!user) {
    const newUser = { email, githubId, createdAt: new Date() };
    const { insertedId } = await users.insertOne(newUser);
    user = { ...newUser, _id: insertedId };
  }

  return c.json(await createSession(user), 200);
});
