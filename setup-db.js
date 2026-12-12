import { readFile } from 'node:fs/promises';
import { pool } from './database.js';

try {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await pool.query(schema);
  console.log('The phone_rig_poses table is ready.');
} catch (error) {
  console.error('Could not prepare the table. Check the MySQL database, account and permissions.', error.code);
  process.exitCode = 1;
} finally {
  await pool.end();
}
