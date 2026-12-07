// Routes receive web or Arduino requests, validate the data, then call the
// model. Database details live in database.js; SQL lives in model.js.
import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as model from './model.js';
import pool from './database.js';
import { sendSMS } from './twilio.js';

const filename = fileURLToPath(import.meta.url);
const publicDirectory = path.join(path.dirname(filename), 'public');
const app = express();
app.use(express.json({ limit: '5mb' }));

// Action 1: show the dashboard. The rest of the public folder contains CSS,
// browser JavaScript and rig data; no credentials are placed there.
app.get('/', (_req, res) => res.sendFile(path.join(publicDirectory, 'index.html')));
app.use(express.static(publicDirectory));

// Protect the SMS endpoint with a key held by the person running the demo.
app.post('/api/sms', async (req, res) => {
  const smsKey = process.env.SMS_API_KEY;
  if (!smsKey) return res.status(503).json({ error: 'Set SMS_API_KEY before sending SMS.' });
  if (req.get('x-sms-key') !== smsKey) return res.status(401).json({ error: 'Invalid SMS key.' });

  const { to, body } = req.body || {};
  if (typeof to !== 'string' || !/^\+[1-9]\d{1,14}$/.test(to.trim())) {
    return res.status(400).json({ error: 'Provide a recipient number in E.164 format (for example, +12025550123).' });
  }
  const message = typeof body === 'string' ? body.trim() : '';
  if (message.length < 1 || message.length > 1600) {
    return res.status(400).json({ error: 'Provide a message body between 1 and 1600 characters.' });
  }

  try {
    const result = await sendSMS(to.trim(), message);
    res.status(202).json(result);
  } catch (error) {
    if (error.code === 'SMS_NOT_CONFIGURED') {
      return res.status(503).json({ error: 'Set the Twilio account SID, auth token, and sender number before sending SMS.' });
    }
    console.error('Twilio SMS request failed.', Number.isInteger(error.code) ? error.code : 'No Twilio error code');
    res.status(502).json({ error: 'Could not send SMS through Twilio. Check the server log and Twilio Console.' });
  }
});

// A shared helper keeps database errors helpful without exposing credentials.
function databaseError(res, message, error) {
  console.error(message, error.message);
  res.status(503).json({ error: message });
}

app.get('/api/status', async (_req, res) => {
  try {
    await model.checkDatabase();
    res.json({ database: 'connected' });
  } catch (error) {
    databaseError(res, 'Cannot connect to the database. Check your settings and schema.', error);
  }
});

// Action 2: read saved sensor poses for the dashboard.
app.get('/api/poses', async (_req, res) => {
  try { res.json(await model.getPoses()); }
  catch (error) { databaseError(res, 'Could not load poses. Check the database connection and schema.', error); }
});

// Action 3: read saved animations for playback in the dashboard.
app.get('/api/animations', async (_req, res) => {
  try { res.json(await model.getAnimations()); }
  catch (error) { databaseError(res, 'Could not load animations. Check the database connection and schema.', error); }
});

// These summaries count real device rows separately from demo/manual poses.
// The two smaller GROUP BY queries avoid sending every reading to the charts.
app.get('/api/reading-summary', async (_req, res) => {
  try { res.json(await model.getReadingSummary()); }
  catch (error) { databaseError(res, 'Could not load reading totals. Check the database connection and schema.', error); }
});

app.get('/api/summary', async (_req, res) => {
  try { res.json(await model.getSummary()); }
  catch (error) { databaseError(res, 'Could not load totals. Check the database connection and schema.', error); }
});

// A device needs the same private key in its sketch and on the server.
// This is basic local protection; HTTPS is needed to protect it in transit.
function deviceAuthorized(req, res) {
  if (!process.env.DEVICE_API_KEY) {
    res.status(503).json({ error: 'Set DEVICE_API_KEY before accepting device data.' });
    return false;
  }
  if (req.get('x-device-key') !== process.env.DEVICE_API_KEY) {
    res.status(401).json({ error: 'Invalid device key.' });
    return false;
  }
  return true;
}

// Action 4: save one real device capture (or an explicitly labeled demo).
// A single pose contains one or two sensor readings; the model saves them as
// separate MySQL rows, in one transaction.
app.post('/api/poses', async (req, res) => {
  const { source, label, sensors } = req.body || {};
  if (!['demo', 'device'].includes(source)) return res.status(400).json({ error: 'Source must be demo or device.' });
  if (source === 'device' && !deviceAuthorized(req, res)) return;
  if (typeof label !== 'string' || !label.trim() || label.trim().length > 100) {
    return res.status(400).json({ error: 'Label must be between 1 and 100 characters.' });
  }
  if (!Array.isArray(sensors) || sensors.length < 1 || sensors.length > 2 ||
      sensors.some(sensor => !sensor || !['upper_arm', 'forearm'].includes(sensor.name) ||
        typeof sensor.pitch !== 'number' || !Number.isFinite(sensor.pitch) ||
        typeof sensor.roll !== 'number' || !Number.isFinite(sensor.roll)) ||
      new Set(sensors.map(sensor => sensor.name)).size !== sensors.length) {
    return res.status(400).json({ error: 'Provide one or two unique sensors with finite pitch and roll numbers.' });
  }
  try {
    const pose = await model.savePose({ source, label: label.trim(), sensors });
    res.status(201).json(pose);
  } catch (error) {
    databaseError(res, 'Could not save the pose. Check the database connection and schema.', error);
  }
});

// A joint point has numeric XYZ coordinates in centimeters, Y up.
function validJoints(joints) {
  if (!joints || typeof joints !== 'object' || Array.isArray(joints)) return false;
  const entries = Object.entries(joints);
  return entries.length > 0 && entries.length <= 100 && entries.every(([name, point]) =>
    name.trim().length > 0 && name.length <= 100 && point && typeof point === 'object' &&
    ['x', 'y', 'z'].every(axis => typeof point[axis] === 'number' && Number.isFinite(point[axis]))
  );
}

function validAnimation(animation) {
  return animation && typeof animation.name === 'string' &&
    animation.name.trim().length > 0 && animation.name.trim().length <= 100 &&
    Number.isInteger(animation.fps) && animation.fps >= 1 && animation.fps <= 60 &&
    Array.isArray(animation.frames) && animation.frames.length <= 500 &&
    animation.frames.every(frame => {
      if (!frame || !['manual', 'device'].includes(frame.source) || !validJoints(frame.joints)) return false;
      const measured = frame.measuredJoints || [];
      const estimated = frame.estimatedJoints || [];
      return Array.isArray(measured) && Array.isArray(estimated) &&
        new Set(measured).size === measured.length && new Set(estimated).size === estimated.length &&
        [...measured, ...estimated].every(name => typeof name === 'string' && Object.hasOwn(frame.joints, name)) &&
        !estimated.some(name => measured.includes(name)) &&
        (frame.source !== 'manual' || (measured.length === 0 && estimated.length === 0));
    });
}

// A phone packet is either the original right arm or the full-body experiment.
// The points are estimates in centimeters relative to the named reference.
const phoneArms = ['right_shoulder', 'right_elbow', 'right_hand'];
const phoneBody = [
  'right_shoulder', 'right_elbow', 'right_hand', 'left_shoulder', 'left_elbow', 'left_hand',
  'head', 'neck', 'spine', 'pelvis', 'right_knee', 'right_foot', 'left_knee', 'left_foot'
];
function phoneOrigin(joints, origin) {
  const reference = origin === undefined ? 'shoulder' : origin;
  const required = reference === 'shoulder' ? phoneArms : reference === 'pelvis' ? phoneBody : null;
  if (!required || !validJoints(joints) || Object.keys(joints).length !== required.length ||
      !required.every(name => Object.hasOwn(joints, name))) return null;
  return reference;
}

// Device packets can supply the six arm points. Phone packets have their own
// complete-pose validation below. Live data is temporary until saved as a frame.
const trackedJoints = new Set(['left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow', 'left_hand', 'right_hand']);
let latestPositions = null;
app.get('/api/live-positions', (_req, res) => res.json(latestPositions));
app.post('/api/live-positions', (req, res) => {
  if (!deviceAuthorized(req, res)) return;
  const joints = req.body && req.body.joints;
  const source = (req.body && req.body.source) || 'device';
  if (!['device', 'phone_estimate'].includes(source)) return res.status(400).json({ error: 'Unknown position source.' });
  const origin = source === 'phone_estimate' ? phoneOrigin(joints, req.body.origin) : null;
  if (source === 'phone_estimate' && !origin) {
    return res.status(400).json({ error: 'Provide a complete shoulder-relative right arm or pelvis-relative 14-point body.' });
  }
  if (source === 'device' && (!validJoints(joints) || Object.keys(joints).some(name => !trackedJoints.has(name)))) {
    return res.status(400).json({ error: 'Provide XYZ numbers for one or more tracked shoulder, elbow, or hand joints.' });
  }
  latestPositions = { joints, source, ...(origin ? { origin } : {}), receivedAt: new Date().toISOString() };
  res.status(201).json(latestPositions);
});

// A complete packet is required before saving: missing markers cannot become zero.
app.post('/api/phone-captures', async (req, res) => {
  if (!deviceAuthorized(req, res)) return;
  const joints = req.body && req.body.joints;
  const origin = phoneOrigin(joints, req.body && req.body.origin);
  if (!origin) {
    return res.status(400).json({ error: 'Provide a complete shoulder-relative right arm or pelvis-relative 14-point body.' });
  }
  try { res.status(201).json(await model.savePhoneCapture(joints, origin)); }
  catch (error) { databaseError(res, 'Could not save the phone capture. Run the updated schema and check the database.', error); }
});

app.get('/api/phone-captures', async (_req, res) => {
  try { res.json(await model.getPhoneCaptures()); }
  catch (error) { databaseError(res, 'Could not load phone captures. Run the updated schema and check the database.', error); }
});

async function saveAnimation(req, res) {
  if (!validAnimation(req.body)) {
    return res.status(400).json({ error: 'Use a name, 1–60 fps, and up to 500 frames with finite XYZ joint values and a manual or device source.' });
  }
  const id = req.method === 'POST' ? null : Number(req.params.id);
  if (id !== null && (!Number.isSafeInteger(id) || id < 1)) return res.status(400).json({ error: 'Invalid animation id.' });
  const animation = { name: req.body.name.trim(), fps: req.body.fps, frames: req.body.frames };
  try {
    const result = await model.saveAnimation(animation, id);
    res.status(id === null ? 201 : 200).json(result);
  } catch (error) {
    if (error.code === 'NOT_FOUND') return res.status(404).json({ error: error.message });
    databaseError(res, 'Could not save animation. Check the database connection and schema.', error);
  }
}
app.post('/api/animations', saveAnimation);
app.put('/api/animations/:id', saveAnimation);

// Invalid JSON should return a readable message rather than a server crash.
app.use((error, _req, res, _next) => {
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
  console.error(error);
  res.status(500).json({ error: 'Unexpected server error.' });
});

const port = Number(process.env.PORT || 3000);
if (process.argv[1] && path.resolve(process.argv[1]) === filename) {
  app.listen(port, () => console.log(`Mannequin Mirror running at http://localhost:${port}`));
}
export { app, pool };
