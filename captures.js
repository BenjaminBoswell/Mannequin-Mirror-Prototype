import { readPose } from './phone-pose.js';
import { names } from './public/markers.js';

const pageSize = 100;
const decode = value => typeof value === 'string' ? JSON.parse(value) : value;

// One POSE tap saves one animation frame and its 15 joint readings together.
export async function saveCapture(db, pose) {
  const { markers, ...info } = pose;
  const createdAt = new Date();
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.execute(
      'INSERT INTO phone_rig_poses (created_at, rig_points, pose_info) VALUES (?, ?, ?)',
      [createdAt, JSON.stringify(markers), JSON.stringify(info)]
    );
    const joints = names.map(name => {
      const { x, y, z } = markers[name];
      return [result.insertId, name, x, y, z];
    });
    await connection.query(
      'INSERT INTO joint_positions (phone_rig_poses_id, joint_name, x, y, z) VALUES ?',
      [joints]
    );
    await connection.commit();
    return { id: result.insertId, createdAt, ...pose };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

//history opens up the most recent poses.

export async function listCaptures(db, cursor, chronological) {
  const order = chronological ? 'ASC' : 'DESC';
  const [rows] = await db.query(
    `SELECT id, created_at, rig_points, pose_info FROM phone_rig_poses
     WHERE id > ? ORDER BY id ${order} LIMIT ${pageSize}`, [cursor]
  );
  const captures = [];
  for (const row of rows) {
    const pose = readPose({ ...decode(row.pose_info), markers: decode(row.rig_points) });
    if (pose) captures.push({ id: row.id, createdAt: row.created_at, ...pose });
  }
  return { captures, next: rows.at(-1)?.id ?? cursor, more: rows.length === pageSize };
}

// Count actual joint rows separately so a frame still counts as one pose.
export async function collectionSummary(db) {
  const [rows] = await db.query(
    `SELECT JSON_UNQUOTE(JSON_EXTRACT(p.pose_info, '$.scenario')) AS scenario,
            COUNT(DISTINCT p.id) AS count, MAX(p.id) AS latest_id,
            COUNT(j.joint_name) AS joint_rows
     FROM phone_rig_poses AS p
     LEFT JOIN joint_positions AS j ON j.phone_rig_poses_id = p.id
     GROUP BY scenario`
  );
  const scenarios = ['Collection 1', 'Collection 2', 'Collection 3', 'Collection 4', 'Unassigned']
    .map(name => ({ name, count: 0, jointRows: 0 }));
  let total = 0;
  let jointRows = 0;
  let latestId = 0;
  for (const row of rows) {
    const tag = Number(row.scenario);
    const index = Number.isInteger(tag) && tag >= 1 && tag <= 4 ? tag - 1 : 4;
    scenarios[index].count += Number(row.count);
    scenarios[index].jointRows += Number(row.joint_rows);
    total += Number(row.count);
    jointRows += Number(row.joint_rows);
    latestId = Math.max(latestId, Number(row.latest_id));
  }
  return { total, latestId, jointRows, scenarios };
}
