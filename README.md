# arcade-api

The backend for [Wenjun Cai’s Arcade](https://github.com/DylanCai1390/arcade). It is a [Hono](https://hono.dev) app on Node that stores accounts, sessions, Battleship games, and Liar’s Dice games in MongoDB. The game rules come from [@wenjuncai1390/arcade-core](https://www.npmjs.com/package/@wenjuncai1390/arcade-core), so the server decides where ships go, whose turn it is, whether a shot hits, and when the game ends.

Only the SvelteKit app and the [realtime service](https://github.com/DylanCai1390/arcade-realtime) talk to this API. Browsers never call it directly.

CS 5610 Web Development, Fall 2026, Project 4: Live Game Night. Project 3 added Battleship. Project 4 adds Liar’s Dice rooms, socket tickets, and Log in with GitHub.

## Running it locally

You need Node 22.17 or newer and a MongoDB connection string.

```sh
npm install
cp .env.example .env
npm run dev
```

Fill in `.env`. The file is ignored by Git. The API listens on `PORT`, or on port 3000 if `PORT` is not set.

| Variable | What it is |
| --- | --- |
| `MONGODB_URI` | The MongoDB connection string |
| `SERVICE_SECRET` | A long random string. The realtime service sends it with every call. It must match the realtime service’s value |
| `TICKET_SECRET` | A different long random string, used to sign socket tickets. It must match the realtime service’s value |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | From a GitHub OAuth app. Use one app for development, with the callback `http://localhost:5173/auth/github/callback`, and another for production, with the live site’s `/auth/github/callback` |

`openssl rand -hex 32` makes a good secret.

On Render, the build command is `npm install`, the start command is `npm start`, and the variables above plus `NODE_VERSION=24` are set as environment variables. Free Render services sleep after about 15 minutes without traffic, so the first request after a break can take up to a minute.

## Project structure

```
server.js              Connects to MongoDB, then starts the server
src/
├── app.js             Routes, request logging, and the 404 and error fallbacks
├── db.js              MongoDB collections and indexes
├── session.js         Creates sessions, finds the logged-in user, and checks the service secret
├── ticket.js          Signs socket tickets
├── validate.js        Turns a failed schema check into a 400 response
└── routes/
    ├── auth.js        Sign up, log in, log out, current user, socket tickets
    ├── github.js      Log in with GitHub
    ├── games.js       Battleship: listing, creating, joining, viewing, and firing
    └── dice.js        Liar’s Dice: creating and viewing rooms, and the realtime service’s start and finish calls
```

## Data

| Collection | What it holds |
| --- | --- |
| `users` | `email` (unique index, stored in lowercase), `passwordHash` (missing for accounts made through GitHub), `githubId` (once the account has logged in with GitHub), `createdAt` |
| `sessions` | `_id` (a random 256-bit token), `userId`, `expiresAt`. A TTL index removes a session once it expires |
| `games` | Battleship. `players` (one or two `{ id, name }`), `boards` (one per player, in the same order), `turn` and `winner` (a player’s index, or `null`), `createdAt`, `updatedAt` |
| `diceGames` | Liar’s Dice. `_id` (the 6-character room code), `status` (`waiting`, `playing`, or `finished`), `players` (`{ id, name }`, saved when the game starts), `winner` (`{ id, name }` or `null`), `createdBy`, `createdAt`, `startedAt`, `finishedAt`, `updatedAt` |

Passwords are hashed with bcrypt before they are stored. No response ever includes a password hash, and other players are shown by the part of their email before the `@`, never by their full email.

## Authentication

`POST /api/auth/login` returns a session token. The SvelteKit server keeps it in an httpOnly cookie and sends it to this API in the `Authorization` header:

```
Authorization: Bearer <token>
```

Sessions last seven days. Logging out deletes the session from the database, so the token stops working at once.

### Socket tickets

The realtime service needs to know which user a socket belongs to, but the session token never leaves the SvelteKit server. Instead, `POST /api/auth/ticket` gives the logged-in user a ticket:

```
<base64url of { userId, name, expiresAt }>.<HMAC-SHA256 of that part, signed with TICKET_SECRET>
```

A ticket expires 30 seconds after it is made. The realtime service checks the signature and the time with the same `TICKET_SECRET`, so it does not need to call the API to know who connected.

### Log in with GitHub

1. The SvelteKit server makes a random `state`, keeps it in a cookie, and asks `GET /api/auth/github/url?state=…` for GitHub’s login address.
2. GitHub sends the player back to the SvelteKit server with a one-time code. The SvelteKit server checks the `state` and sends the code to `POST /api/auth/github`.
3. This API trades the code for a GitHub token with `GITHUB_CLIENT_SECRET`, then reads the player’s GitHub id and their primary email. The token is used for those two requests only and is never stored or sent on.
4. It finds or makes the user, and returns a normal session, the same as a password login.

**When the email matches a password account:** if GitHub says the email is the account’s primary email and is verified, this API logs the player into the existing account and saves their GitHub id on it. GitHub has already checked that they own that email. The password keeps working. If the GitHub account has no verified primary email, the login is refused, so no one can claim an email they have not proven. An account made through GitHub has no password, so the password form will not log into it.

### Service secret

The `/api/service/…` endpoints are only for the realtime service. They need the header `X-Service-Secret` to equal `SERVICE_SECRET`, and answer `401` to anything else, including a logged-in user. The service secret is separate from the ticket secret, so knowing one does not let anyone forge the other.

## Errors

Every error has the same shape:

```json
{ "error": "It is not your turn" }
```

| Status | Meaning |
| --- | --- |
| `400` | The request body or game id is not valid |
| `401` | No one is logged in, the email and password do not match, or the service secret is missing or wrong |
| `403` | Logged in, but not a player in this game |
| `404` | The game or route does not exist |
| `409` | The request clashes with the current state, such as an email that is taken, a square that was already fired at, or a Liar’s Dice game that has already started |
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

## Account endpoints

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

### `POST /api/auth/ticket`

Makes a socket ticket for the logged-in user.

| Status | When |
| --- | --- |
| `201` | `{ "ticket" }` |
| `401` | No one is logged in |

### `GET /api/auth/github/url?state=…`

| Status | When |
| --- | --- |
| `200` | `{ "url" }`, GitHub’s login address with this API’s client id and the given `state` |
| `400` | `state` is missing or shorter than 16 characters |

### `POST /api/auth/github`

Body: `{ "code": "the code GitHub sent back" }`

| Status | When |
| --- | --- |
| `200` | `{ "user": { "id", "email" }, "token", "expiresAt" }` |
| `400` | The code is missing, or the GitHub account has no verified primary email |
| `401` | GitHub did not accept the code |

## Battleship endpoints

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

## Liar’s Dice endpoints

A Liar’s Dice game is `{ id, status, players, winner }`. `id` is the room code, six capital letters and digits. The live game, with the dice, is kept by the realtime service. This API stores who played and who won, so finished games survive the realtime service restarting.

### `POST /api/dice`

Makes a new room with a random code. It starts with no players: players join through the realtime service.

| Status | When |
| --- | --- |
| `201` | `{ "game": game }` |
| `401` | No one is logged in |

### `GET /api/dice/:id`

| Status | When |
| --- | --- |
| `200` | `{ "game": game }` |
| `400` | The code is not valid |
| `401` | No one is logged in |
| `404` | No room has this code |
| `409` | The game has started (or finished) and the user is not one of its players |

### `POST /api/service/dice/:id/start`

Realtime service only. Marks the game as started and saves its players.

Body: `{ "players": [{ "id", "name" }] }`

| Status | When |
| --- | --- |
| `200` | `{ "game": game }` |
| `400` | The code or body is not valid |
| `401` | The service secret is missing or wrong |
| `409` | No room has this code, or its game has already started |

### `POST /api/service/dice/:id/finish`

Realtime service only. Saves the winner and marks the game as finished. Sending the same result twice is safe, which matters because the realtime service retries until a save gets through.

Body: `{ "winner": { "id", "name" } }`

| Status | When |
| --- | --- |
| `200` | `{ "message": "Saved" }` |
| `400` | The code or body is not valid |
| `401` | The service secret is missing or wrong |
| `404` | No room has this code |
