import { names, poseHints, limbJoints } from './markers.js';

//The browser owns its animations, can append thousands of frames without rewriting any animations.
function result(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function previousAnimations() {
    try{
        const saved = JSON.parse(localStorage.getItem('mannequin-mirror-marker-sequences-v1'));
        if (Array.isArray(saved) && saved.length) return saved;
    }   catch {/*A new broswer begins an empty animation. */}
    return [{ name: 'My animation', fps: 6, frames: [] }];
}

// A backup contains this browser's timelines and its place in the phone feed.
function validBackup(data) {
  if (data?.format !== 'techno-voodoo-v1') return false;
  const { animations, frames, workspace } = data;
  if (!Array.isArray(animations) || !Array.isArray(frames) || !workspace) return false;
  const validId = id => Number.isSafeInteger(id) && id > 0;
  const ids = new Set(animations.map(item => item?.id));
  if (!ids.has(workspace.active) || ids.size !== animations.length) return false;
  if (workspace.cursor !== null && workspace.cursor !== 0 && !validId(workspace.cursor)) return false;
  if (!Array.isArray(workspace.switches) || !workspace.switches.every(entry =>
    (entry?.id === null || ids.has(entry?.id)) && Number.isSafeInteger(entry?.after) && entry.after >= 0)) return false;
  if (!animations.every(item => validId(item?.id) && typeof item.name === 'string' &&
    Number.isInteger(item.fps) && item.fps >= 1 && item.fps <= 60)) return false;

  return frames.every(frame => {
    if (!validId(frame?.id) || !ids.has(frame.animationId)) return false;
    if (Object.keys(frame.markers ?? {}).length !== names.length) return false;
    if (frame.source !== undefined && typeof frame.source !== 'string') return false;
    const hints = poseHints(frame);
    if (hints && !Object.entries(hints).every(([key, degrees]) =>
      Object.hasOwn(limbJoints, key) && Number.isFinite(degrees))) return false;
    return names.every(name => ['x','y','z'].every(axis => Number.isFinite(frame.markers?.[name]?.[axis])));
  });
}

export async function openLibrary(onChange) {
  const request = indexedDB.open('mannequin-mirror-animations', 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    const animations = db.createObjectStore('animations', { keyPath: 'id', autoIncrement: true });
    const frames = db.createObjectStore('frames', { keyPath: 'id', autoIncrement: true });
    frames.createIndex('order', ['animationId', 'id']);
    db.createObjectStore('settings').put({ active: 1, cursor: null, switches: [] }, 'workspace');
    previousAnimations().forEach((animation, index) => {
      const animationId = index + 1;
      animations.add({ id: animationId, name: animation.name, fps: animation.fps });
      for (const frame of animation.frames || []) {
        if (names.every(name => ['x','y','z'].every(axis => Number.isFinite(frame.markers?.[name]?.[axis])))) {
          frames.add({ animationId, source: frame.source, markers: frame.markers });
        }
      }
    });
  };

  const db = await result(request);
  const channel = new BroadcastChannel('mannequin-mirror-library');
  channel.onmessage = event => onChange(event.data);

  // Resolve a write only after the whole transaction safely commits.
  async function transaction(stores, mode, work) {
    const tx = db.transaction(stores, mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('Browser storage write failed.'));
    });
    const tables = Object.fromEntries(stores.map(name => [name, tx.objectStore(name)]));
    try {
      const [value] = await Promise.all([work(tables), done]);
      return value;
    } catch (error) {
      try { tx.abort(); } catch { /* The browser may already have aborted. */ }
      throw error;
    }
  }

  async function write(stores, work) {
    const change = await transaction(stores, 'readwrite', work);
    if (change) {
      channel.postMessage(change);
      await onChange(change);
    }
  }

  const settings = table => result(table.get('workspace'));
  const range = (id, from = 0) => IDBKeyRange.bound([id, from], [id, Infinity]);
  function switchTo(state, id, latestId) {
    state.active = id;
    //IDs from MYSQL a switch applies even if the page is still in flight
    const after = Math.max(latestId || 0, state.cursor || 0, state.switches.at(-1)?.after || 0);
    state.switches.push({ after, id });
  }

  return {
    exportAnimations() {
      return transaction(['settings','animations','frames'], 'readonly', async tables => ({
        format: 'techno-voodoo-v1',
        workspace: await settings(tables.settings),
        animations: await result(tables.animations.getAll()),
        frames: await result(tables.frames.getAll())
      }));
    },
    async importAnimations(data) {
      if (!validBackup(data)) throw new Error('Choose a JSON file exported by Techno Voodoo.');
      await write(['settings','animations','frames'], async tables => {
        // Check and import in one transaction so a second tab cannot lose edits.
        const current = await settings(tables.settings);
        const items = await result(tables.animations.getAll());
        const frameCount = await result(tables.frames.count());
        const empty = items.length === 1 && items[0].name === 'My animation' &&
          items[0].fps === 6 && !current.imported && frameCount === 0 &&
          current.switches.every(entry => entry.id === current.active);
        if (!empty) throw new Error('This browser already has a library. Import into an unused library.');

        tables.animations.clear();
        for (const animation of data.animations) tables.animations.put(animation);
        for (const frame of data.frames) tables.frames.add(frame);
        const cursor = data.workspace.cursor ?? current.cursor;
        tables.settings.put({ ...data.workspace, cursor, imported: true }, 'workspace');
        return { kind: 'reload', imported: true };
      });
    },
    async read(active, lastId, change) {
      return transaction(['settings','animations','frames'], 'readonly', async tables => {
        const state = await settings(tables.settings);
        const replace = active !== state.active || change === 'reload';
        const order = tables.frames.index('order');
        const frames = await result(order.getAll(range(state.active, replace ? 0 : lastId + 1)));
        const animations = await result(tables.animations.getAll());
        // Count every timeline without loading the other animations' poses.
        await Promise.all(animations.map(async animation => {
          animation.frameCount = await result(order.count(range(animation.id)));
        }));
        return { active: state.active, animations, frames, replace };
      });
    },

    cursor() {
      return transaction(['settings'], 'readonly', async tables => (await settings(tables.settings)).cursor);
    },
    async prime(latestId) {
      await write(['settings'], async tables => {
        const state = await settings(tables.settings);
        if (state.cursor === null) {
          state.cursor = latestId;
          tables.settings.put(state, 'workspace');
        }
      });
    },
    async receive(rows, nextId, requestedAfter) {
      await write(['settings','frames'], async tables => {
        const state = await settings(tables.settings);
        // An import can move the cursor back while a request is in flight.
        if (state.cursor === null || nextId <= state.cursor || requestedAfter > state.cursor) return;
        let newest = null;
        for (const pose of rows) {
          if (pose.id <= state.cursor) continue;
          const route = state.switches.findLast(entry => entry.after < pose.id);
          // Older libraries started at 1. Ignore late captures for deleted animations.
          const animationId = route ? route.id : 1;
          if (animationId === null) continue;
          const frame = { animationId, markers: pose.markers, source: 'Phone pose #' + pose.id, captureId: pose.id };
          const hints = poseHints(pose);
          if (hints) frame.limbHints = hints;
          if (pose.spineIK) frame.spineIK = true;
          const id = await result(tables.frames.add(frame));
          if (animationId === state.active) newest = id;
        }
        state.cursor = nextId;
        const last = state.switches.findLastIndex(entry => entry.after < nextId);
        if (last > 0) state.switches.splice(0, last);
        tables.settings.put(state, 'workspace');
        return { kind: 'capture', newest };
      });
    },
    async choose(id, latestId) {
      await write(['settings','animations'], async tables => {
        const state = await settings(tables.settings);
        if (state.active === id || !await result(tables.animations.getKey(id))) return;
        switchTo(state, id, latestId);
        tables.settings.put(state, 'workspace');
        return { kind: 'choose' };
      });
    },
    async create(name, latestId) {
      await write(['settings','animations'], async tables => {
        const state = await settings(tables.settings);
        const id = await result(tables.animations.add({ name, fps: 6 }));
        switchTo(state, id, latestId);
        tables.settings.put(state, 'workspace');
        return { kind: 'choose' };
      });
    },
    // The confirmation applies to the exact timelines and frame counts shown.
    // Recheck inside the write transaction in case a capture or another tab got there first.
    async deleteAnimations(selected, latestId) {
      if (!selected.length) return;
      await write(['settings','animations','frames'], async tables => {
        const state = await settings(tables.settings);
        const items = await result(tables.animations.getAll());
        const ids = new Set(selected.map(item => item.id));
        const keep = items.filter(item => !ids.has(item.id));
        const order = tables.frames.index('order');
        for (const item of selected) {
          const saved = items.find(animation => animation.id === item.id);
          if (!saved || saved.name !== item.name || await result(order.count(range(item.id))) !== item.frameCount) {
            throw new Error('The library changed. Review the selection and try again.');
          }
        }

        if (!keep.length) {
          // Clearing both stores is fast even with thousands of frames.
          tables.frames.clear();
          tables.animations.clear();
          const active = await result(tables.animations.add({ name: 'My animation', fps: 6 }));
          const cursor = latestId == null ? state.cursor : Math.max(state.cursor || 0, latestId);
          tables.settings.put({ active, cursor, switches: [{ after: 0, id: active }] }, 'workspace');
        } else {
          // Fetch just the frame IDs. No need to load thousands of XYZ poses.
          for (const id of ids) {
            const keys = await result(order.getAllKeys(range(id)));
            for (const key of keys) tables.frames.delete(key);
            tables.animations.delete(id);
          }
          if (ids.has(state.active)) switchTo(state, keep[0].id, latestId);

          // Preserve pending captures for survivors and retire deleted destinations.
          const routes = [{ after: 0, id: 1 }, ...state.switches];
          const start = routes.findLastIndex(entry => entry.after <= (state.cursor || 0));
          state.switches = routes.slice(start).map(({ after, id }) => ({
            after, id: ids.has(id) ? null : id
          }));
          tables.settings.put(state, 'workspace');
        }
        return { kind: 'reload' };
      });
    },
    updateAnimation(id, fields) {
      return write(['animations'], async tables => {
        const item = await result(tables.animations.get(id));
        if (!item) return;
        tables.animations.put({ ...item, ...fields });
        return { kind: 'settings' };
      });
    },
    append(frame) {
      return write(['frames','animations'], async tables => {
        if (!await result(tables.animations.getKey(frame.animationId))) return;
        const newest = await result(tables.frames.add(frame));
        return { kind: 'append', newest };
      });
    },
    edit(id, markers) {
      return write(['frames'], async tables => {
        const frame = await result(tables.frames.get(id));
        if (!frame) return;
        tables.frames.put({ ...frame, markers, source: 'Edited frame' });
        return { kind: 'reload' };
      });
    },
    remove(id) {
      return write(['frames'], async tables => {
        await result(tables.frames.delete(id));
        return { kind: 'reload' };
      });
    }
  };
}
