import { openDb } from './db.js';
import { createApp } from './app.js';
import { seedDemo } from './seed.js';
const port = Number(process.env.PORT || 4000);
const db = openDb(process.env.DATABASE_PATH || 'data/jam3iya.db');
if (process.env.SEED_DEMO !== '0' && seedDemo(db)) console.log('[jam3iya] demo seeded (demo@jam3iya.app)');
createApp(db).listen(port, () => console.log(`[jam3iya] API http://localhost:${port}`));
