import { readFile } from 'node:fs/promises';
import { pool } from './database.js';

try {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  // Run the two table definitions and the migration in order.
  for (const statement of schema.split(';')) {
    if (statement.trim()) await pool.query(statement);
  }
  console.log('The phone_rig_poses and joint_positions tables are ready.');
} catch (error) {
  console.error('Could not prepare the tables. Check the MySQL database, account and permissions.', error.code);
  process.exitCode = 1;
} finally {
  await pool.end();
}
