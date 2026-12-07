// These tests use fake schema metadata; a real MySQL migration still needs
// testing against a backed-up database before use on important data.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { migrate } from '../migrate-schema.js';
import pool from '../database.js';

after(async () => pool.end());

test('old foreign keys are renamed once and the migration is rerunnable', async () => {
  const columns = {
    sensor_readings: 'pose_id', joint_positions: 'pose_id',
    animation_frames: 'animation_id', frame_joints: 'frame_id'
  };
  let alters = 0;
  const connection = {
    async execute(sql, values) {
      if (sql.includes('information_schema.COLUMNS')) return [[{ column_name: columns[values[0]] }]];
      return [[{ constraint_name: 'test_fk', delete_rule: 'CASCADE' }]];
    },
    async query(sql) {
      const match = sql.match(/ALTER TABLE `([^`]+)` RENAME COLUMN `([^`]+)` TO `([^`]+)`/);
      assert.ok(match, 'the migration must rename a column');
      assert.equal(columns[match[1]], match[2]);
      columns[match[1]] = match[3];
      alters++;
    }
  };
  await migrate(connection);
  assert.deepEqual(columns, {
    sensor_readings: 'poses_id', joint_positions: 'poses_id',
    animation_frames: 'animations_id', frame_joints: 'animation_frames_id'
  });
  await migrate(connection);
  assert.equal(alters, 4);
});

test('unexpected metadata is rejected before altering that table', async () => {
  let altered = false;
  const connection = {
    async execute() { return [[]]; },
    async query() { altered = true; }
  };
  await assert.rejects(migrate(connection), /Unexpected columns/);
  assert.equal(altered, false);
});
