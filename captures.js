import { readPose } from './phone-pose.js';

const pageSize = 100;
const decode = value => typeof value === 'string' ? JSON.parse(value) : value;

//A phone tap creates the 15 xy and z values and their calibrated points
export async function saveCapture(db, pose) {
  const { markers, ...info } = pose;
  const createdAt = new Date();
  const [result] = await db.execute(
    'INSERT INTO phone_rig_poses (created_at, rig_points, pose_info) VALUES (?, ?, ?)',
    [createdAt, JSON.stringify(markers), JSON.stringify(info)]
  );
  return { id: result.insertId, createdAt, ...pose };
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

// Count the complete collection in MySQL.
export async function collectionSummary(db) {
  const [rows] = await db.query(
    "SELECT JSON_UNQUOTE(JSON_EXTRACT(pose_info, '$.scenario')) AS scenario, " +
    'COUNT(*) AS count, MAX(id) AS latest_id ' +
    'FROM phone_rig_poses GROUP BY scenario'
  );
  const scenarios = ['Collection 1', 'Collection 2', 'Collection 3', 'Collection 4', 'Unassigned']
    .map(name => ({ name, count: 0 }));
  let total = 0;
  let latestId = 0;
  for (const row of rows) {
    const tag = Number(row.scenario);
    const index = Number.isInteger(tag) && tag >= 1 && tag <= 4 ? tag - 1 : 4;
    scenarios[index].count += Number(row.count);
    total += Number(row.count);
    latestId = Math.max(latestId, Number(row.latest_id));
  }
  return { total, latestId, scenarios };
}