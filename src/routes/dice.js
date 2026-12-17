import { randomInt } from 'node:crypto';
import { Hono } from 'hono';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { diceGames } from '../db.js';
import { requireService, requireUser } from '../session.js';
import { validate } from '../validate.js';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

const roomCode = z.object({
  id: z.string().regex(/^[A-Z0-9]{6}$/, 'Room code is not valid'),
});

const player = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i, 'Player id is not valid'),
  name: z.string().min(1).max(100),
});

const startBody = z.object({ players: z.array(player).min(1) });
const finishBody = z.object({ winner: player });

function newCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_LETTERS[randomInt(CODE_LETTERS.length)];
  }
  return code;
}

function view(game) {
  return {
    id: game._id,
    status: game.status,
    players: game.players.map((p) => ({ id: p.id.toString(), name: p.name })),
    winner: game.winner ? { id: game.winner.id.toString(), name: game.winner.name } : null,
  };
}

export const diceRoutes = new Hono();

diceRoutes.post('/', requireUser, async (c) => {
  const now = new Date();

  for (let attempt = 0; attempt < 5; attempt++) {
    const game = {
      _id: newCode(),
      status: 'waiting',
      players: [],
      winner: null,
      createdBy: c.get('user')._id,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await diceGames.insertOne(game);
      return c.json({ game: view(game) }, 201);
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }

  return c.json({ error: 'Could not make a new room. Try again' }, 500);
});

diceRoutes.get('/:id', requireUser, validate('param', roomCode), async (c) => {
  const user = c.get('user');
  const game = await diceGames.findOne({ _id: c.req.valid('param').id });

  if (!game) {
    return c.json({ error: 'There is no room with that code' }, 404);
  }

  const inGame = game.players.some((p) => p.id.equals(user._id));
  if (game.status !== 'waiting' && !inGame) {
    return c.json({ error: 'This game has already started' }, 409);
  }

  return c.json({ game: view(game) }, 200);
});

export const diceServiceRoutes = new Hono();

diceServiceRoutes.use(requireService);

diceServiceRoutes.post('/:id/start', validate('param', roomCode), validate('json', startBody), async (c) => {
  const { id } = c.req.valid('param');
  const { players } = c.req.valid('json');
  const now = new Date();

  const game = await diceGames.findOneAndUpdate(
    { _id: id, status: 'waiting' },
    {
      $set: {
        status: 'playing',
        players: players.map((p) => ({ id: new ObjectId(p.id), name: p.name })),
        startedAt: now,
        updatedAt: now,
      },
    },
    { returnDocument: 'after' },
  );

  if (!game) {
    return c.json({ error: 'This room does not exist or its game has already started' }, 409);
  }

  return c.json({ game: view(game) }, 200);
});

diceServiceRoutes.post('/:id/finish', validate('param', roomCode), validate('json', finishBody), async (c) => {
  const { id } = c.req.valid('param');
  const { winner } = c.req.valid('json');
  const now = new Date();

  const result = await diceGames.updateOne(
    { _id: id },
    {
      $set: {
        status: 'finished',
        winner: { id: new ObjectId(winner.id), name: winner.name },
        finishedAt: now,
        updatedAt: now,
      },
    },
  );

  if (result.matchedCount === 0) {
    return c.json({ error: 'There is no room with that code' }, 404);
  }

  return c.json({ message: 'Saved' }, 200);
});
