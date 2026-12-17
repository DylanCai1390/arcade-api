import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { logger } from 'hono/logger';
import { auth } from './routes/auth.js';
import { github } from './routes/github.js';
import { gameRoutes } from './routes/games.js';
import { diceRoutes, diceServiceRoutes } from './routes/dice.js';
import { loadUser } from './session.js';

export const app = new Hono();

app.use(logger());
app.use('/api/*', loadUser);

app.route('/api/auth', auth);
app.route('/api/auth/github', github);
app.route('/api/games', gameRoutes);
app.route('/api/dice', diceRoutes);
app.route('/api/service/dice', diceServiceRoutes);

app.notFound((c) => c.json({ error: 'Not found' }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status);
  }
  console.error(err);
  return c.json({ error: 'Something went wrong on the server' }, 500);
});
