// The model is the only part of the application that writes SQL. Routes in
// server.js call these functions instead of building database queries.
import pool from './database.js';

async function checkDatabase() {
  // Check both the connection and the required tables/foreign-key names.
  await pool.query(`SELECT p.id, s.id, a.id, f.id, j.id
    FROM poses p LEFT JOIN sensor_readings s ON s.poses_id = p.id
    LEFT JOIN animations a ON 1 = 0
    LEFT JOIN animation_frames f ON f.animations_id = a.id
    LEFT JOIN frame_joints j ON j.animation_frames_id = f.id LIMIT 0`);
}

async function getPoses() {
  const [rows] = await pool.query(`
    SELECT p.id, p.created_at, p.source, p.label, s.name, s.pitch, s.roll
    FROM poses p JOIN sensor_readings s ON s.poses_id = p.id
    ORDER BY p.created_at DESC, p.id DESC, s.id ASC
  `);
  const poses = new Map();
  for (const row of rows) {
    if (!poses.has(row.id)) poses.set(row.id, {
      id: row.id, createdAt: row.created_at.toISOString(),
      source: row.source, label: row.label, sensors: []
    });
    poses.get(row.id).sensors.push({ name: row.name, pitch: row.pitch, roll: row.roll });
  }
  return [...poses.values()];
}

// A transaction groups related writes. A failure rolls the whole pose or
// animation back, so a frame cannot be saved with only half of its points.
async function transaction(work) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try { await connection.rollback(); } catch (rollbackError) { console.error('Rollback failed:', rollbackError.message); }
    throw error;
  } finally {
    connection.release();
  }
}

async function savePose(pose) {
  return transaction(async connection => {
    const createdAt = new Date();
    const [result] = await connection.execute(
      'INSERT INTO poses (created_at, source, label) VALUES (?, ?, ?)',
      [createdAt, pose.source, pose.label]
    );
    // Parameter placeholders (?) keep data separate from SQL instructions.
    for (const sensor of pose.sensors) {
      await connection.execute(
        'INSERT INTO sensor_readings (poses_id, name, pitch, roll) VALUES (?, ?, ?, ?)',
        [result.insertId, sensor.name, sensor.pitch, sensor.roll]
      );
    }
    return { id: result.insertId, createdAt: createdAt.toISOString(), ...pose };
  });
}

async function getAnimations() {
  // LEFT JOIN also returns an animation that has not received a frame yet.
  const [rows] = await pool.query(`
    SELECT a.id, a.name AS animation_name, a.fps, f.id AS frame_id,
           f.frame_number, f.source, f.measured_joints, j.name AS joint_name, j.x, j.y, j.z
    FROM animations a
    LEFT JOIN animation_frames f ON f.animations_id = a.id
    LEFT JOIN frame_joints j ON j.animation_frames_id = f.id
    ORDER BY a.id, f.frame_number, j.id
  `);
  const animations = new Map();
  for (const row of rows) {
    if (!animations.has(row.id)) animations.set(row.id, { id: row.id, name: row.animation_name, fps: row.fps, frames: [] });
    if (row.frame_id === null) continue;
    const animation = animations.get(row.id);
    if (!animation.frames[row.frame_number]) {
      animation.frames[row.frame_number] = { source: row.source, joints: Object.create(null) };
      if (row.measured_joints !== null) {
        const metadata = typeof row.measured_joints === 'string' ? JSON.parse(row.measured_joints) : row.measured_joints;
        // Older frames stored a plain array. New phone frames keep separate
        // lists so an estimated camera position is not called a measurement.
        if (Array.isArray(metadata)) animation.frames[row.frame_number].measuredJoints = metadata;
        else if (metadata) {
          animation.frames[row.frame_number].measuredJoints = metadata.measuredJoints || [];
          animation.frames[row.frame_number].estimatedJoints = metadata.estimatedJoints || [];
        }
      }
    }
    if (row.joint_name !== null) animation.frames[row.frame_number].joints[row.joint_name] = { x: row.x, y: row.y, z: row.z };
  }
  return [...animations.values()];
}

async function saveAnimation(animation, id) {
  return transaction(async connection => {
    if (id === null) {
      const [result] = await connection.execute('INSERT INTO animations (name, fps) VALUES (?, ?)', [animation.name, animation.fps]);
      id = result.insertId;
    } else {
      const [existing] = await connection.execute('SELECT id FROM animations WHERE id = ? FOR UPDATE', [id]);
      if (!existing.length) {
        const error = new Error('Animation not found.');
        error.code = 'NOT_FOUND';
        throw error;
      }
      await connection.execute('UPDATE animations SET name = ?, fps = ? WHERE id = ?', [animation.name, animation.fps, id]);
      await connection.execute('DELETE FROM animation_frames WHERE animations_id = ?', [id]);
    }
    for (let index = 0; index < animation.frames.length; index++) {
      const frame = animation.frames[index];
      const provenance = frame.estimatedJoints?.length
        ? { measuredJoints: frame.measuredJoints || [], estimatedJoints: frame.estimatedJoints }
        : frame.measuredJoints;
      const [result] = await connection.execute(
        'INSERT INTO animation_frames (animations_id, frame_number, source, measured_joints) VALUES (?, ?, ?, ?)',
        [id, index, frame.source, provenance === undefined ? null : JSON.stringify(provenance)]
      );
      for (const [name, point] of Object.entries(frame.joints)) {
        await connection.execute('INSERT INTO frame_joints (animation_frames_id, name, x, y, z) VALUES (?, ?, ?, ?, ?)',
          [result.insertId, name, point.x, point.y, point.z]);
      }
    }
    return { id, ...animation };
  });
}

// A phone snapshot is saved atomically, without inventing other body points.
async function savePhoneCapture(joints, origin = 'shoulder') {
  return transaction(async connection => {
    const createdAt = new Date();
    const [capture] = await connection.execute(
      'INSERT INTO phone_captures (created_at, origin) VALUES (?, ?)',
      [createdAt, origin]
    );
    for (const [name, point] of Object.entries(joints)) {
      await connection.execute(
        'INSERT INTO phone_capture_joints (phone_captures_id, name, x, y, z) VALUES (?, ?, ?, ?, ?)',
        [capture.insertId, name, point.x, point.y, point.z]
      );
    }
    return { id: capture.insertId, createdAt: createdAt.toISOString(), source: 'phone_estimate', units: 'cm', origin, joints };
  });
}

async function getPhoneCaptures() {
  const [rows] = await pool.query(`
    SELECT c.id, c.created_at, c.origin, j.name, j.x, j.y, j.z
    FROM (SELECT id, created_at, origin FROM phone_captures ORDER BY id DESC LIMIT 100) c
    JOIN phone_capture_joints j ON j.phone_captures_id = c.id
    ORDER BY c.id DESC, j.id ASC
  `);
  const captures = new Map();
  for (const row of rows) {
    if (!captures.has(row.id)) captures.set(row.id, {
      id: row.id, createdAt: row.created_at.toISOString(), source: 'phone_estimate',
      units: 'cm', origin: row.origin, joints: Object.create(null)
    });
    captures.get(row.id).joints[row.name] = { x: row.x, y: row.y, z: row.z };
  }
  return [...captures.values()];
}

async function getSummary() {
  const [rows] = await pool.query('SELECT source, COUNT(*) AS total FROM poses GROUP BY source');
  const [sensorRows] = await pool.query('SELECT COUNT(*) AS total FROM sensor_readings');
  return { posesBySource: Object.fromEntries(rows.map(row => [row.source, row.total])), sensorReadings: sensorRows[0].total };
}

async function getReadingSummary() {
  // Each sensor_readings row is one data point, not one complete pose.
  // Only device rows are counted; manual/demo frames are excluded.
  const [byScenario] = await pool.query(`SELECT p.label AS label, COUNT(*) AS count
    FROM sensor_readings s JOIN poses p ON s.poses_id = p.id
    WHERE p.source = 'device' GROUP BY p.label ORDER BY p.label`);
  const [bySensor] = await pool.query(`SELECT s.name AS name, COUNT(*) AS count
    FROM sensor_readings s JOIN poses p ON s.poses_id = p.id
    WHERE p.source = 'device' GROUP BY s.name ORDER BY s.name`);
  return { byScenario, bySensor };
}

export { checkDatabase, getPoses, savePose, getAnimations, saveAnimation, getSummary, getReadingSummary, savePhoneCapture, getPhoneCaptures };
