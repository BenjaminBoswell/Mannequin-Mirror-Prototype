import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pool } from './database.js';
import { readPose } from './phone-pose.js';
import { collectionSummary, listCaptures, saveCapture } from './captures.js';

const publicFiles = fileURLToPath(new URL('./public/', import.meta.url));
const hash = value => createHash('sha256').update(value).digest();

function requireDevice(req, res, next) {
  const expected = process.env.DEVICE_API_KEY;
  if (!expected) return res.status(503).json({ error: 'Configure the website device key first.' });
  const supplied = req.get('X-Device-Key') || '';
  if (!timingSafeEqual(hash(expected), hash(supplied))) return res.status(401).json({ error: 'Check the device key.' });
  next();
}

function requirePose(req, res, next) {
  const pose = readPose(req.body);
  if (!pose) return res.status(400).json({ error: 'Send a complete, calibrated 15-marker rig in pelvis-relative centimeters.' });
  res.locals.pose = pose;
  next();
}


export function createApp(db = pool) {
  const app = express();
  let live = null;
  app.disable('x-powered-by');
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use(express.json({ limit: '32kb' }));
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/', (_req, res) => res.sendFile('index.html', { root: publicFiles }));

  // LIVE replaces the previous preview. Only an explicit POSE writes to MySQL.
  app.get('/api/live-color-markers', (_req, res) => {
    if (live && Date.now() - Date.parse(live.receivedAt) > 2000) live = null;
    res.json(live);
  });
  app.post('/api/live-color-markers', requireDevice, requirePose, (_req, res) => {
    live = { ...res.locals.pose, receivedAt: new Date().toISOString() };
    res.status(201).json(live);
  });

  app.post('/api/color-captures', requireDevice, requirePose, async (_req, res, next) => {
    try {
      res.status(201).json(await saveCapture(db, res.locals.pose));
    } catch (error) { next(error); }
  });

  app.get('/api/color-captures', async (req, res, next) => {
    try {
      const chronological = req.query.since !== undefined;
      const raw = req.query.since ?? req.query.after ?? '0';
      const cursor = Number(raw);
      if ((chronological && req.query.after !== undefined) || typeof raw !== 'string' ||
          !/^\d+$/.test(raw) || !Number.isSafeInteger(cursor)) {
        return res.status(400).json({ error: 'Use one nonnegative capture ID for since or after.' });
      }
      const page = await listCaptures(db, cursor, chronological);
      if (chronological) {
        res.set('X-Next-Capture-Id', String(page.next));
        res.set('X-More-Captures', String(page.more));
      }
      res.json(page.captures);
    } catch (error) { next(error); }
  });

  app.get('/api/capture-summary', async (_req, res, next) => {
    try { res.json(await collectionSummary(db)); }
    catch (error) { next(error); }
  });

  app.use(express.static(publicFiles));
  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Pose exceeds the upload limit.' });
    console.error('Pose storage unavailable', error.code || error.name);
    res.status(503).json({ error: 'MySQL is unavailable. Check the connection and phone_rig_poses table.' });
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, '0.0.0.0', () => console.log(`Techno Voodoo is listening on port ${port}.`));
}
