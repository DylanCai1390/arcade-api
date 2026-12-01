import { serve } from '@hono/node-server';
import { app } from './src/app.js';
import { connect } from './src/db.js';

await connect();

serve({ fetch: app.fetch, port: Number(process.env.PORT) || 3000 }, (info) => {
  console.log(`API listening on port ${info.port}`);
});
