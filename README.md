# arcade-api

The backend for Battleship in [Wenjun Cai’s Arcade](https://github.com/DylanCai1390/arcade). It is a [Hono](https://hono.dev) app on Node that stores accounts, sessions, and games in MongoDB. The game rules come from [@wenjuncai1390/arcade-core](https://www.npmjs.com/package/@wenjuncai1390/arcade-core), so the server decides where ships go, whose turn it is, whether a shot hits, and when the game ends.

Only the SvelteKit app talks to this API. Browsers never call it directly.

CS 5610 Web Development, Fall 2026, Project 3: Battleship.

## Running it locally

You need Node 22.17 or newer and a MongoDB connection string.

```sh
npm install
cp .env.example .env
npm run dev
```

Put your connection string in `.env` as `MONGODB_URI`. The `.env` file is ignored by Git. The API listens on `PORT`, or on port 3000 if `PORT` is not set.

On Render, the build command is `npm install`, the start command is `npm start`, and `MONGODB_URI` and `NODE_VERSION=24` are set as environment variables. Free Render services sleep after about 15 minutes without traffic, so the first request after a break can take up to a minute.

## Project structure

```
server.js              Connects to MongoDB, then starts the server
src/
├── app.js             Routes, request logging, and the 404 and error fallbacks
├── db.js              MongoDB collections and indexes
├── session.js         Finds the logged-in user from the session token
├── validate.js        Turns a failed schema check into a 400 response
└── routes/
    ├── auth.js        Sign up, log in, log out, current user
    └── games.js       Listing, creating, joining, viewing, and firing
```

## Data

| Collection | What it holds |
| --- | --- |
| `users` | `email` (unique index, stored in lowercase), `passwordHash`, `createdAt` |
| `sessions` | `_id` (a random 256-bit token), `userId`, `expiresAt`. A TTL index removes a session once it expires |
| `games` | `players` (one or two `{ id, name }`), `boards` (one per player, in the same order), `turn` and `winner` (a player’s index, or `null`), `createdAt`, `updatedAt` |

Passwords are hashed with bcrypt before they are stored. No response ever includes a password hash, and other players are shown by the part of their email before the `@`, never by their full email.

## Authentication

`POST /api/auth/login` returns a session token. The SvelteKit server keeps it in an httpOnly cookie and sends it to this API in the `Authorization` header:

```
Authorization: Bearer <token>
```

Sessions last seven days. Logging out deletes the session from the database, so the token stops working at once.

## Errors

Every error has the same shape:

```json
{ "error": "It is not your turn" }
```

| Status | Meaning |
| --- | --- |
| `400` | The request body or game id is not valid |
| `401` | No one is logged in, or the email and password do not match |
| `403` | Logged in, but not a player in this game |
| `404` | The game or route does not exist |
| `409` | The request clashes with the current state, such as an email that is taken or a square that was already fired at |
| `500` | Something unexpected went wrong on the server |

## Boards

A board follows the arcade-core format. `x` is the column and `y` is the row, both from `0` to `9`.

```json
{
  "ships": [{ "name": "destroyer", "cells": [{ "x": 4, "y": 1 }, { "x": 4, "y": 2 }] }],
  "shots": [{ "x": 4, "y": 1, "hit": true }, { "x": 0, "y": 0, "hit": false }]
}
```

Each game response includes both boards, but only the viewer’s own board lists all of its ships. The opponent’s board lists only the ships that have been sunk, so the browser never receives the location of a ship that is still afloat. Once a game is over, both boards are shown in full.

A game’s `status` is `waiting` (one player), `playing`, or `finished`. `seat` is the viewer’s index in `players`, or `-1` for someone who is not playing. `turn` and `winner` are player indexes.

## Endpoints

### `POST /api/auth/signup`

Creates an account. It does not log the user in.

Body:

```json
{ "email": "player@example.com", "password": "at least 8 characters" }
```

| Status | When |
| --- | --- |
| `201` | `{ "user": { "id", "email" } }` |
| `400` | The email is not valid, or the password is shorter than 8 or longer than 72 characters |
| `409` | An account with this email already exists |

### `POST /api/auth/login`

Checks the email and password and starts a session. The body is the same as for signup.

| Status | When |
| --- | --- |
| `200` | `{ "user": { "id", "email" }, "token", "expiresAt" }` |
| `400` | The body is not valid |
| `401` | The email and password do not match an account |

### `POST /api/auth/logout`

Ends the current session.

| Status | When |
| --- | --- |
| `200` | `{ "message": "Logged out" }` |
| `401` | No one is logged in |

### `GET /api/auth/me`

| Status | When |
| --- | --- |
| `200` | `{ "user": { "id", "email" } }` |
| `401` | No one is logged in |

### `GET /api/games`

Lists up to 20 of the newest games waiting for a second player, and up to 50 of the logged-in user’s games, most recently played first. Anyone can call it. Without a session, `mine` is empty.

| Status | When |
| --- | --- |
| `200` | `{ "open": [game summary], "mine": [game summary] }` |

A game summary is `{ id, status, players, seat, turn, winner, updatedAt }`, without boards. `open` leaves out the user’s own waiting games, which appear in `mine`.

### `POST /api/games`

Creates a game with the logged-in user as the first player. Both fleets are placed at random right away. The first player fires first once someone joins.

| Status | When |
| --- | --- |
| `201` | `{ "game": game }` |
| `401` | No one is logged in |

### `GET /api/games/:id`

Returns one game, with the opponent’s ships left out.

| Status | When |
| --- | --- |
| `200` | `{ "game": game }` |
| `400` | The id is not a valid game id |
| `401` | The game is not over and no one is logged in |
| `403` | The game is being played and the user is not one of its players |
| `404` | No game has this id |

A finished game can be viewed by anyone, including visitors who are not logged in. A waiting game can be viewed by any logged-in user, so they can join it.

### `POST /api/games/:id/players`

Joins a waiting game as the second player.

| Status | When |
| --- | --- |
| `201` | `{ "game": game }` |
| `400` | The id is not a valid game id |
| `401` | No one is logged in |
| `404` | No game has this id |
| `409` | The user is already in this game, or the game already has two players |

### `POST /api/games/:id/shots`

Fires at a square on the opponent’s board.

Body:

```json
{ "x": 3, "y": 7 }
```

| Status | When |
| --- | --- |
| `201` | `{ "shot": { "x", "y", "hit", "sunk" }, "game": game }`. `sunk` is the name of the ship this shot sank, or `null` |
| `400` | The id is not valid, or `x` or `y` is not a whole number from 0 to 9 |
| `401` | No one is logged in |
| `403` | The user is not a player in this game |
| `404` | No game has this id |
| `409` | The game has not started or is over, it is not the user’s turn, or the square was already fired at |

The server checks every rule before it saves the shot, then hands the turn to the other player. If the shot sinks the last ship, the shooter becomes the winner and the game is over.
