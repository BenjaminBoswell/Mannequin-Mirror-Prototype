// These HTTP tests replace MySQL with a small fake connection. They check the
// API contract and transaction handling; they do not prove MySQL is installed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { app, pool } from '../server.js';

process.env.DEVICE_API_KEY = 'test-key';

const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
after(async () => {
  await new Promise(resolve => server.close(resolve));
  await pool.end();
});

async function request(path, options = {}) {
  const response = await fetch(`${base}${path}`, options);
  return { status: response.status, body: await response.json() };
}

function json(method, body, extraHeaders = {}) {
  return { method, headers: { 'Content-Type': 'application/json', ...extraHeaders }, body: JSON.stringify(body) };
}

test('live input requires a key and returns only the latest device packet', async () => {
  assert.equal((await request('/api/live-positions')).body, null);
  const body = { joints: { left_hand: { x: 1, y: 2, z: 3 } } };
  assert.equal((await request('/api/live-positions', json('POST', body))).status, 401);
  const saved = await request('/api/live-positions', json('POST', body, { 'X-Device-Key': 'test-key' }));
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.body.joints, body.joints);
  assert.ok(!Number.isNaN(Date.parse(saved.body.receivedAt)));
  assert.deepEqual((await request('/api/live-positions')).body, saved.body);
  assert.equal((await request('/api/live-positions', json('POST', { joints: { head: { x: 0, y: 1, z: 2 } } }, { 'X-Device-Key': 'test-key' }))).status, 400);
});

test('device captures require a key and insert each sensor as its own row', async () => {
  const operations = [];
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async execute(sql, values) {
      operations.push({ sql, values });
      return [{ insertId: sql.startsWith('INSERT INTO poses') ? 12 : 13 }];
    },
    async commit() { operations.push('commit'); },
    async rollback() { operations.push('rollback'); },
    release() {}
  });
  const capture = { source: 'device', label: 'Scenario 1', sensors: [
    { name: 'upper_arm', pitch: 12, roll: 4 },
    { name: 'forearm', pitch: 24, roll: 8 }
  ] };
  assert.equal((await request('/api/poses', json('POST', capture))).status, 401);
  const result = await request('/api/poses', json('POST', capture, { 'X-Device-Key': 'test-key' }));
  assert.equal(result.status, 201);
  assert.equal(result.body.label, 'Scenario 1');
  assert.equal(operations.filter(item => item.sql && item.sql.includes('INSERT INTO sensor_readings')).length, 2);
  assert.ok(operations.includes('commit'));
});

test('reading summaries count device sensor rows by scenario and by sensor', async () => {
  pool.query = async sql => {
    assert.match(sql, /WHERE p\.source = 'device'/);
    return sql.includes('GROUP BY p.label')
      ? [[{ label: 'Scenario 1', count: 2 }]]
      : [[{ name: 'upper_arm', count: 1 }, { name: 'forearm', count: 1 }]];
  };
  const result = await request('/api/reading-summary');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    byScenario: [{ label: 'Scenario 1', count: 2 }],
    bySensor: [{ name: 'upper_arm', count: 1 }, { name: 'forearm', count: 1 }]
  });
});

test('frames retain the list of measured joints and invalid provenance is rejected', async () => {
  const operations = [];
  const connection = {
    async beginTransaction() { operations.push('begin'); },
    async execute(sql, values) {
      operations.push({ sql, values });
      if (sql.startsWith('INSERT INTO animations')) return [{ insertId: 12 }];
      if (sql.startsWith('INSERT INTO animation_frames')) return [{ insertId: 23 }];
      return [{ affectedRows: 1 }];
    },
    async commit() { operations.push('commit'); },
    async rollback() { operations.push('rollback'); },
    release() { operations.push('release'); }
  };
  pool.getConnection = async () => connection;
  const animation = {
    name: 'Reach', fps: 12,
    frames: [{ source: 'device', measuredJoints: ['left_hand'], joints: {
      left_hand: { x: 1, y: 2, z: 3 }, head: { x: 0, y: 10, z: 0 }
    } }]
  };
  const result = await request('/api/animations', json('POST', animation));
  assert.equal(result.status, 201);
  assert.deepEqual(result.body, { id: 12, ...animation });
  const frameInsert = operations.find(item => item.sql && item.sql.startsWith('INSERT INTO animation_frames'));
  assert.equal(frameInsert.values[3], '["left_hand"]');
  assert.ok(operations.includes('commit'));
  const invalid = structuredClone(animation);
  invalid.frames[0].source = 'manual';
  assert.equal((await request('/api/animations', json('POST', invalid))).status, 400);
  invalid.frames[0].source = 'device';
  invalid.frames[0].measuredJoints = ['right_hand'];
  assert.equal((await request('/api/animations', json('POST', invalid))).status, 400);
});

test('reading animations keeps an empty animation and reconstructs measured joints', async () => {
  pool.query = async () => [[
    { id: 1, animation_name: 'Empty', fps: 12, frame_id: null },
    { id: 2, animation_name: 'Move', fps: 24, frame_id: 4, frame_number: 0, source: 'device', measured_joints: '["left_hand"]', joint_name: 'left_hand', x: 1, y: 2, z: 3 }
  ]];
  const result = await request('/api/animations');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, [
    { id: 1, name: 'Empty', fps: 12, frames: [] },
    { id: 2, name: 'Move', fps: 24, frames: [{ source: 'device', measuredJoints: ['left_hand'], joints: { left_hand: { x: 1, y: 2, z: 3 } } }] }
  ]);
});

test('a failed replacement is rolled back', async () => {
  const operations = [];
  pool.getConnection = async () => ({
    async beginTransaction() { operations.push('begin'); },
    async execute(sql) {
      if (sql.startsWith('SELECT')) return [[{ id: 7 }]];
      if (sql.startsWith('INSERT INTO animation_frames')) throw new Error('simulated failure');
      return [{ affectedRows: 1 }];
    },
    async commit() { operations.push('commit'); },
    async rollback() { operations.push('rollback'); },
    release() { operations.push('release'); }
  });
  const result = await request('/api/animations/7', json('PUT', {
    name: 'Walk', fps: 12, frames: [{ source: 'manual', joints: { head: { x: 0, y: 1, z: 0 } } }]
  }));
  assert.equal(result.status, 503);
  assert.deepEqual(operations, ['begin', 'rollback', 'release']);
});

test('phone capture requires the device key and all three right-arm estimates', async () => {
  const operations = [];
  pool.getConnection = async () => ({
    async beginTransaction() { operations.push('begin'); },
    async execute(sql, values) {
      operations.push({ sql, values });
      return [{ insertId: sql.startsWith('INSERT INTO phone_captures') ? 45 : 46 }];
    },
    async commit() { operations.push('commit'); },
    async rollback() { operations.push('rollback'); },
    release() { operations.push('release'); }
  });
  const joints = {
    right_shoulder: { x: 0, y: 0, z: 0 },
    right_elbow: { x: -8, y: -4, z: 2 },
    right_hand: { x: -16, y: -8, z: 3 }
  };
  assert.equal((await request('/api/phone-captures', json('POST', { joints }))).status, 401);
  assert.equal((await request('/api/phone-captures', json('POST', { joints: { right_hand: joints.right_hand } }, { 'X-Device-Key': 'test-key' }))).status, 400);
  const saved = await request('/api/phone-captures', json('POST', { joints }, { 'X-Device-Key': 'test-key' }));
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.body.joints, joints);
  assert.equal(saved.body.source, 'phone_estimate');
  assert.equal(saved.body.origin, 'shoulder');
  assert.equal(saved.body.units, 'cm');
  assert.equal(operations.filter(operation => operation.sql?.startsWith('INSERT INTO phone_capture_joints')).length, 3);
  assert.ok(operations.includes('commit'));
});

test('full-body phone packets require all fourteen points and preserve the pelvis reference', async () => {
  const names = ['right_shoulder', 'right_elbow', 'right_hand', 'left_shoulder', 'left_elbow', 'left_hand',
    'head', 'neck', 'spine', 'pelvis', 'right_knee', 'right_foot', 'left_knee', 'left_foot'];
  const joints = Object.fromEntries(names.map((name, index) => [name, { x: index, y: index ? -index : 0, z: index / 2 }]));
  const packet = { source: 'phone_estimate', origin: 'pelvis', joints };
  const headers = { 'X-Device-Key': 'test-key' };
  const incomplete = { ...joints };
  delete incomplete.left_foot;
  assert.equal((await request('/api/live-positions', json('POST', { ...packet, joints: incomplete }, headers))).status, 400);
  assert.equal((await request('/api/phone-captures', json('POST', { ...packet, joints: incomplete }, headers))).status, 400);
  assert.equal((await request('/api/live-positions', json('POST', { ...packet, origin: 'shoulder' }, headers))).status, 400);
  const live = await request('/api/live-positions', json('POST', packet, headers));
  assert.equal(live.status, 201);
  assert.equal(live.body.origin, 'pelvis');
  assert.deepEqual(live.body.joints, joints);

  const operations = [];
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async execute(sql, values) { operations.push({ sql, values }); return [{ insertId: 47 }]; },
    async commit() {}, async rollback() {}, release() {}
  });
  const saved = await request('/api/phone-captures', json('POST', packet, headers));
  assert.equal(saved.status, 201);
  assert.equal(saved.body.origin, 'pelvis');
  assert.deepEqual(saved.body.joints, joints);
  assert.equal(operations.find(row => row.sql.startsWith('INSERT INTO phone_captures')).values[1], 'pelvis');
  assert.equal(operations.filter(row => row.sql.startsWith('INSERT INTO phone_capture_joints')).length, 14);
  assert.ok(!Object.hasOwn(saved.body.joints, 'left_hip'));
  assert.ok(!Object.hasOwn(saved.body.joints, 'chest'));
});

test('saved phone captures return the estimated points without fabricated body joints', async () => {
  const timestamp = new Date('2026-11-30T12:00:00Z');
  pool.query = async () => [[
    { id: 45, created_at: timestamp, origin: 'shoulder', name: 'right_shoulder', x: 0, y: 0, z: 0 },
    { id: 45, created_at: timestamp, origin: 'shoulder', name: 'right_elbow', x: -8, y: -4, z: 2 },
    { id: 45, created_at: timestamp, origin: 'shoulder', name: 'right_hand', x: -16, y: -8, z: 3 }
  ]];
  const result = await request('/api/phone-captures');
  assert.equal(result.status, 200);
  assert.deepEqual(Object.keys(result.body[0].joints), ['right_shoulder', 'right_elbow', 'right_hand']);
  assert.equal(result.body[0].source, 'phone_estimate');
});

test('a failed phone capture rolls back all of its point rows', async () => {
  const operations = [];
  pool.getConnection = async () => ({
    async beginTransaction() { operations.push('begin'); },
    async execute(sql) {
      if (sql.startsWith('INSERT INTO phone_capture_joints')) throw new Error('simulated failure');
      return [{ insertId: 45 }];
    },
    async commit() { operations.push('commit'); },
    async rollback() { operations.push('rollback'); },
    release() { operations.push('release'); }
  });
  const joints = Object.fromEntries(['right_shoulder', 'right_elbow', 'right_hand'].map(name => [name, { x: 0, y: 0, z: 0 }]));
  const result = await request('/api/phone-captures', json('POST', { joints }, { 'X-Device-Key': 'test-key' }));
  assert.equal(result.status, 503);
  assert.deepEqual(operations, ['begin', 'rollback', 'release']);
});

test('phone-estimated joint labels survive database animation saves and reads', async () => {
  const operations = [];
  pool.getConnection = async () => ({
    async beginTransaction() {},
    async execute(sql, values) {
      operations.push({ sql, values });
      return [{ insertId: sql.startsWith('INSERT INTO animations') ? 18 : 19 }];
    },
    async commit() {}, async rollback() {}, release() {}
  });
  const frame = { source: 'device', measuredJoints: [], estimatedJoints: ['right_hand'], joints: { right_hand: { x: 2, y: 3, z: 4 } } };
  const saved = await request('/api/animations', json('POST', { name: 'Phone', fps: 6, frames: [frame] }));
  assert.equal(saved.status, 201);
  const insert = operations.find(item => item.sql.startsWith('INSERT INTO animation_frames'));
  assert.deepEqual(JSON.parse(insert.values[3]), { measuredJoints: [], estimatedJoints: ['right_hand'] });
  pool.query = async () => [[{ id: 18, animation_name: 'Phone', fps: 6, frame_id: 19, frame_number: 0, source: 'device', measured_joints: insert.values[3], joint_name: 'right_hand', x: 2, y: 3, z: 4 }]];
  const read = await request('/api/animations');
  assert.deepEqual(read.body[0].frames[0], frame);
  const invalid = structuredClone(frame);
  invalid.measuredJoints = ['right_hand'];
  assert.equal((await request('/api/animations', json('POST', { name: 'Invalid', fps: 6, frames: [invalid] }))).status, 400);
});
