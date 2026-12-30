import { openDb } from './db.js';
import { seedDemo } from './seed.js';
const db = openDb(process.env.DATABASE_PATH || 'data/jam3iya.db');
console.log(seedDemo(db) ? 'seeded' : 'already has data');
