import { Hono } from 'hono';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import {
  BOARD_SIZE,
  createRandomBoard,
  isGameComplete,
  isValidShot,
  sunkShips,
  updateBoard,
} from '@wenjuncai1390/arcade-core';
import { games } from '../db.js';
import { requireUser } from '../session.js';
import { validate } from '../validate.js';

const gameId = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i, 'Game id is not valid'),
});

const coordinate = (axis) =>
  z
    .number(`${axis} must be a number`)
    .int(`${axis} must be a whole number`)
    .min(0, `${axis} must be between 0 and ${BOARD_SIZE - 1}`)
    .max(BOARD_SIZE - 1, `${axis} must be between 0 and ${BOARD_SIZE - 1}`);

const shot = z.object({ x: coordinate('x'), y: coordinate('y') });

const playerName = (user) => user.email.split('@')[0];

function seatOf(game, user) {
  return user ? game.players.findIndex((player) => player.id.equals(user._id)) : -1;
}

function statusOf(game) {
  if (game.winner !== null) return 'finished';
  return game.players.length < 2 ? 'waiting' : 'playing';
}

function summary(game, user) {
  return {
    id: game._id.toString(),
    status: statusOf(game),
    players: game.players.map((player) => ({ id: player.id.toString(), name: player.name })),
    seat: seatOf(game, user),
    turn: game.turn,
    winner: game.winner,
    updatedAt: game.updatedAt,
  };
}

function view(game, user) {
  const seat = seatOf(game, user);
  const finished = statusOf(game) === 'finished';
  const boards = game.boards.map((board, index) =>
    index === seat || finished ? board : { ships: sunkShips(board), shots: board.shots },
  );
  return { ...summary(game, user), boards };
}

export const gameRoutes = new Hono();

gameRoutes.get('/', async (c) => {
  const user = c.get('user');
  const waiting = { 'players.1': { $exists: false }, winner: null };
  const open = await games
    .find(user ? { ...waiting, 'players.id': { $ne: user._id } } : waiting)
    .sort({ createdAt: -1 })
    .limit(20)
    .toArray();
  const mine = user
    ? await games.find({ 'players.id': user._id }).sort({ updatedAt: -1 }).limit(50).toArray()
    : [];

  return c.json(
    {
      open: open.map((game) => summary(game, user)),
      mine: mine.map((game) => summary(game, user)),
    },
    200,
  );
});

gameRoutes.post('/', requireUser, async (c) => {
  const user = c.get('user');
  const now = new Date();
  const game = {
    players: [{ id: user._id, name: playerName(user) }],
    boards: [createRandomBoard(), createRandomBoard()],
    turn: 0,
    winner: null,
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await games.insertOne(game);

  return c.json({ game: view({ ...game, _id: insertedId }, user) }, 201);
});

gameRoutes.get('/:id', validate('param', gameId), async (c) => {
  const user = c.get('user');
  const game = await games.findOne({ _id: new ObjectId(c.req.valid('param').id) });

  if (!game) {
    return c.json({ error: 'Game not found' }, 404);
  }

  const status = statusOf(game);
  if (status !== 'finished') {
    if (!user) {
      return c.json({ error: 'Log in to view a game that is still going' }, 401);
    }
    if (status === 'playing' && seatOf(game, user) === -1) {
      return c.json({ error: 'Only the two players can view this game until it ends' }, 403);
    }
  }

  return c.json({ game: view(game, user) }, 200);
});

gameRoutes.post('/:id/players', requireUser, validate('param', gameId), async (c) => {
  const user = c.get('user');
  const _id = new ObjectId(c.req.valid('param').id);
  const game = await games.findOne({ _id });

  if (!game) {
    return c.json({ error: 'Game not found' }, 404);
  }
  if (seatOf(game, user) !== -1) {
    return c.json({ error: 'You are already in this game' }, 409);
  }
  if (statusOf(game) !== 'waiting') {
    return c.json({ error: 'This game already has two players' }, 409);
  }

  const joined = await games.findOneAndUpdate(
    { _id, 'players.1': { $exists: false } },
    { $push: { players: { id: user._id, name: playerName(user) } }, $set: { updatedAt: new Date() } },
    { returnDocument: 'after' },
  );

  if (!joined) {
    return c.json({ error: 'This game already has two players' }, 409);
  }

  return c.json({ game: view(joined, user) }, 201);
});

gameRoutes.post('/:id/shots', requireUser, validate('param', gameId), validate('json', shot), async (c) => {
  const user = c.get('user');
  const _id = new ObjectId(c.req.valid('param').id);
  const { x, y } = c.req.valid('json');
  const game = await games.findOne({ _id });

  if (!game) {
    return c.json({ error: 'Game not found' }, 404);
  }

  const seat = seatOf(game, user);
  const status = statusOf(game);
  if (seat === -1) {
    return c.json({ error: 'Only the players in this game can fire' }, 403);
  }
  if (status === 'waiting') {
    return c.json({ error: 'Wait for a second player to join' }, 409);
  }
  if (status === 'finished') {
    return c.json({ error: 'This game is over' }, 409);
  }
  if (game.turn !== seat) {
    return c.json({ error: 'It is not your turn' }, 409);
  }

  const target = 1 - seat;
  if (!isValidShot(game.boards[target], x, y)) {
    return c.json({ error: 'You already fired at that square' }, 409);
  }

  const board = updateBoard(game.boards[target], x, y);
  const won = isGameComplete(board);
  const updated = await games.findOneAndUpdate(
    { _id, turn: seat, winner: null },
    {
      $set: {
        [`boards.${target}`]: board,
        turn: won ? seat : target,
        winner: won ? seat : null,
        updatedAt: new Date(),
      },
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    return c.json({ error: 'The game changed before your shot landed. Reload and try again' }, 409);
  }

  const { hit } = board.shots.at(-1);
  const sunk = sunkShips(board).find((ship) => ship.cells.some((cell) => cell.x === x && cell.y === y));

  return c.json({ shot: { x, y, hit, sunk: sunk ? sunk.name : null }, game: view(updated, user) }, 201);
});
