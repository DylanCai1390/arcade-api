import { MongoClient } from 'mongodb';

const client = new MongoClient(process.env.MONGODB_URI);
const db = client.db();

export const users = db.collection('users');
export const sessions = db.collection('sessions');
export const games = db.collection('games');
export const diceGames = db.collection('diceGames');

export async function connect() {
  await client.connect();
  await users.createIndex({ email: 1 }, { unique: true });
  await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await games.createIndex({ 'players.id': 1, updatedAt: -1 });
}
