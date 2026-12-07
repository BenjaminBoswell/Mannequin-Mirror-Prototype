// Upgrade the foreign-key column names used by earlier versions. Run after
// schema.sql, and make a backup before changing an existing database.
// Requires MySQL 8.0 or later. Renaming preserves values, indexes and foreign
// keys (see the MySQL 8.0 manual's ALTER TABLE documentation).
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from './database.js';

const changes = [
  { table: 'sensor_readings', old: 'pose_id', next: 'poses_id', parent: 'poses' },
  { table: 'joint_positions', old: 'pose_id', next: 'poses_id', parent: 'poses' },
  { table: 'animation_frames', old: 'animation_id', next: 'animations_id', parent: 'animations' },
  { table: 'frame_joints', old: 'frame_id', next: 'animation_frames_id', parent: 'animation_frames' }
];

export async function migrate(connection) {
  for (const change of changes) {
      const [columns] = await connection.execute(`SELECT COLUMN_NAME AS column_name
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME IN (?, ?)`,
      [change.table, change.old, change.next]);
      const oldFound = columns.some(column => column.column_name === change.old);
      const newFound = columns.some(column => column.column_name === change.next);
      if (newFound && !oldFound) { console.log(`${change.table}: already current`); continue; }
      if (!oldFound || newFound) throw new Error(`Unexpected columns in ${change.table}. Check schema.sql before retrying.`);

      const [keys] = await connection.execute(`SELECT k.CONSTRAINT_NAME AS constraint_name, r.DELETE_RULE AS delete_rule
        FROM information_schema.KEY_COLUMN_USAGE k
        JOIN information_schema.REFERENTIAL_CONSTRAINTS r
          ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
        WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = ? AND k.COLUMN_NAME = ?
          AND k.REFERENCED_TABLE_NAME = ? AND k.REFERENCED_COLUMN_NAME = 'id'`,
      [change.table, change.old, change.parent]);
      if (keys.length !== 1 || keys[0].delete_rule !== 'CASCADE' || !/^[A-Za-z0-9_]+$/.test(keys[0].constraint_name)) {
        throw new Error(`Unexpected foreign key in ${change.table}; no changes made to that table.`);
      }
      // Identifiers here come from the fixed list above, not user input.
      // MySQL 8 updates indexes and foreign keys when a column is renamed.
      await connection.query(`ALTER TABLE \`${change.table}\` RENAME COLUMN \`${change.old}\` TO \`${change.next}\``);
      console.log(`${change.table}: renamed ${change.old} to ${change.next}`);
  }
  console.log('Schema migration finished. Existing rows were retained.');
}

async function main() {
  let connection;
  try {
    connection = await pool.getConnection();
    await migrate(connection);
  } finally {
    if (connection) connection.release();
    await pool.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error('Schema migration stopped:', error.message);
    process.exitCode = 1;
  });
}
