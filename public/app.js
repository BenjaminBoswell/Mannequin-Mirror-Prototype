import { makeRig, copyPose, jointLabel, moveInPlane, moveCoordinates } from './rig.js';

const $ = id => document.getElementById(id);
const storageKey = 'mannequin-mirror-animations-v2';
const svgNamespace = 'http://www.w3.org/2000/svg';
const scale = 3;
const origin = { x: 210, y: 375 };

// A working pose is edited first; capturing copies it into the animation.
let rig;
let pose;
let measuredJoints = [];
let estimatedJoints = [];
let liveFallback = {};
let selectedJoint = 'pelvis';
let animations = [];
let currentAnimation;
let selectedFrame = -1;
let poseIsEdited = false;
let databaseReady = false;
let latestLive = null;
let phoneCaptures = [];
let lastAppliedLive = '';
let livePolling = false;
let lastLivePollAt = 0;
let playback = null;
let drag = null;

function message(text) { $('message').textContent = text; }

function saveLocally() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(animations));
    return true;
  } catch (_error) {
    message('Browser storage is unavailable or full. Connect the database to save your work.');
    return false;
  }
}

function restoreLocalAnimations() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return Array.isArray(stored) ? stored.filter(item => item && typeof item.name === 'string' && Array.isArray(item.frames)) : [];
  } catch (_error) {
    message('Could not read browser storage. Existing data was left untouched.');
    return [];
  }
}

function newAnimation(name = 'My animation') {
  const animation = { localId: `local-${Date.now()}-${Math.random().toString(36).slice(2)}`, name, fps: 6, frames: [] };
  animations.push(animation);
  currentAnimation = animation;
  selectedFrame = -1;
  pose = copyPose(rig.neutral);
  measuredJoints = [];
  estimatedJoints = [];
  liveFallback = {};
  poseIsEdited = false;
  saveLocally();
}

function animationPayload() {
  return { name: currentAnimation.name, fps: currentAnimation.fps, frames: currentAnimation.frames };
}

function currentFrame() {
  return {
    joints: copyPose(pose),
    source: measuredJoints.length || estimatedJoints.length ? 'device' : 'manual',
    measuredJoints: [...measuredJoints],
    estimatedJoints: [...estimatedJoints]
  };
}

// Clear measurement labels when the artist moves a point or its children.
function markManual(moved) {
  measuredJoints = measuredJoints.filter(name => !moved.includes(name));
  estimatedJoints = estimatedJoints.filter(name => !moved.includes(name));
  for (const name of moved) delete liveFallback[name];
  poseIsEdited = true;
}

function editsCommitted() {
  if (!poseIsEdited) return true;
  message('Capture a new frame, update the selected frame, or discard the pose edits first.');
  return false;
}

function chooseJoint(name) {
  selectedJoint = name;
  if (name.startsWith('left_')) $('side').value = 'left';
  if (name.startsWith('right_')) $('side').value = 'right';
  renderPose();
  drawCharts();
}

function addSvg(svg, type, attributes) {
  const element = document.createElementNS(svgNamespace, type);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  svg.append(element);
  return element;
}

function project(point, horizontal) {
  return { x: origin.x + point[horizontal] * scale, y: origin.y - point.y * scale };
}

function isGhost(name, side) {
  return name.startsWith(side === 'left' ? 'right_' : 'left_');
}

// Both views are drawn from the same pose object; no second copy can drift.
function drawView(id, horizontal, sideView) {
  const svg = $(id);
  svg.replaceChildren();
  const side = $('side').value;
  for (const name of rig.names) {
    const parent = rig.definitions[name].parent;
    if (!parent) continue;
    const from = project(pose[parent], horizontal);
    const to = project(pose[name], horizontal);
    addSvg(svg, 'line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y, class: `bone${sideView && isGhost(name, side) ? ' ghost' : ''}` });
  }
  const visibleNames = sideView ? [...rig.names].sort((a, b) => Number(isGhost(b, side)) - Number(isGhost(a, side))) : rig.names;
  for (const name of visibleNames) {
    const point = project(pose[name], horizontal);
    const ghost = sideView && isGhost(name, side);
    const circle = addSvg(svg, 'circle', {
      cx: point.x, cy: point.y, r: name === selectedJoint ? 7 : 6,
      class: `joint${ghost ? ' ghost' : ''}${measuredJoints.includes(name) || estimatedJoints.includes(name) ? ' measured' : ''}${name === selectedJoint ? ' selected' : ''}`,
      'data-joint': name, 'aria-label': jointLabel(name), role: 'button', tabindex: ghost ? '-1' : '0'
    });
    if (ghost) circle.style.pointerEvents = 'none';
    const title = document.createElementNS(svgNamespace, 'title');
    title.textContent = jointLabel(name);
    circle.append(title);
  }
  const label = addSvg(svg, 'text', { x: 14, y: 405, class: 'rig-label' });
  label.textContent = `${horizontal.toUpperCase()} →   Y ↑   ·   CM`;
}

function renderPose() {
  drawView('front-view', 'x', false);
  drawView('side-view', 'z', true);
  $('joint-select').value = selectedJoint;
  $('selected-name').textContent = jointLabel(selectedJoint);
  $('point-origin').textContent = estimatedJoints.includes(selectedJoint) ? 'PHONE ESTIMATE' : measuredJoints.includes(selectedJoint) ? 'DEVICE READING' : 'MANUAL';
  for (const axis of ['x', 'y', 'z']) $('coord-' + axis).value = Number(pose[selectedJoint][axis].toFixed(2));
}

// This line chart changes when the user chooses a different joint.
function drawCharts() {
  if (!currentAnimation) return;
  const chart = $('coordinate-chart');
  chart.replaceChildren();
  $('trace-heading').textContent = `${jointLabel(selectedJoint)} by frame`;
  const points = currentAnimation.frames.map(frame => frame.joints[selectedJoint]).filter(Boolean);
  const centerY = 92;
  addSvg(chart, 'line', { x1: 35, y1: centerY, x2: 400, y2: centerY, stroke: '#cbdad0' });
  if (!points.length) {
    const text = addSvg(chart, 'text', { x: 210, y: 88, 'text-anchor': 'middle', fill: '#81978a', 'font-size': 12 });
    text.textContent = 'Capture frames to see the trace.';
    return;
  }
  const extent = Math.max(1, ...points.flatMap(point => ['x', 'y', 'z'].map(axis => Math.abs(point[axis]))));
  const colors = { x: '#397b64', y: '#c38c50', z: '#6285a4' };
  for (const axis of ['x', 'y', 'z']) {
    const coordinates = points.map((point, index) => ({ x: points.length === 1 ? 210 : 35 + index * 365 / (points.length - 1), y: centerY - point[axis] / extent * 72 }));
    addSvg(chart, 'polyline', { points: coordinates.map(point => `${point.x},${point.y}`).join(' '), fill: 'none', stroke: colors[axis], 'stroke-width': 2 });
    for (const point of coordinates) addSvg(chart, 'circle', { cx: point.x, cy: point.y, r: 3, fill: colors[axis] });
  }
  const label = addSvg(chart, 'text', { x: 8, y: 17, fill: '#81978a', 'font-size': 10 });
  label.textContent = `±${extent.toFixed(1)} cm`;
}

// Both bar charts summarize saved physical-device readings, not demo poses.
function drawBarChart(id, entries, emptyMessage) {
  const svg = $(id);
  svg.replaceChildren();
  if (!entries.length) {
    const text = addSvg(svg, 'text', { x: 210, y: 95, 'text-anchor': 'middle', fill: '#81978a', 'font-size': 12 });
    text.textContent = emptyMessage;
    return;
  }
  // Keep charts readable if someone records many scenarios.
  const rows = entries.slice(0, 4);
  if (entries.length > 4) {
    rows[3] = { label: 'Other scenarios', count: entries.slice(3).reduce((sum, entry) => sum + entry.count, 0) };
  }
  const max = Math.max(1, ...rows.map(entry => entry.count));
  rows.forEach((entry, index) => {
    const y = 20 + index * 40;
    const text = addSvg(svg, 'text', { x: 8, y: y + 14, fill: '#688476', 'font-size': 11 });
    text.textContent = entry.label.length > 17 ? entry.label.slice(0, 16) + '…' : entry.label;
    const title = document.createElementNS(svgNamespace, 'title');
    title.textContent = entry.label;
    text.append(title);
    const width = entry.count / max * 200;
    addSvg(svg, 'rect', { x: 150, y, width, height: 19, fill: '#79a994' });
    const count = addSvg(svg, 'text', { x: 155 + width, y: y + 14, fill: '#436d5a', 'font-size': 11 });
    count.textContent = entry.count.toLocaleString();
  });
}

async function loadReadingSummary() {
  try {
    const response = await fetch('/api/reading-summary');
    if (!response.ok) throw new Error('Database unavailable');
    const summary = await response.json();
    const scenarios = summary.byScenario.map(item => ({ label: item.label, count: Number(item.count) }));
    const sensors = summary.bySensor.map(item => ({ label: jointLabel(item.name), count: Number(item.count) }));
    drawBarChart('scenario-chart', scenarios, 'No device readings saved yet.');
    drawBarChart('sensor-chart', sensors, 'No device readings saved yet.');
  } catch (_error) {
    drawBarChart('scenario-chart', [], 'Connect the database to see readings.');
    drawBarChart('sensor-chart', [], 'Connect the database to see readings.');
  }
}

function svgPosition(event, svg, horizontal) {
  const point = svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const local = point.matrixTransform(svg.getScreenCTM().inverse());
  return { [horizontal]: (local.x - origin.x) / scale, y: (origin.y - local.y) / scale };
}

function setupView(id, horizontal) {
  const svg = $(id);
  svg.addEventListener('pointerdown', event => {
    const name = event.target.dataset.joint;
    if (!name || playback) return;
    event.preventDefault();
    chooseJoint(name);
    drag = { name, horizontal };
    svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener('pointermove', event => {
    if (!drag || drag.horizontal !== horizontal) return;
    const target = svgPosition(event, svg, horizontal);
    const moved = moveInPlane(rig, pose, drag.name, horizontal, 'y', target, $('lock-lengths').checked);
    if (!moved) return message('This pose cannot preserve the bone length in this view. Reset it or turn off Keep bone lengths.');
    markManual(moved);
    renderPose();
  });
  const end = () => { drag = null; };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.dataset.joint) {
      event.preventDefault();
      chooseJoint(event.target.dataset.joint);
    }
  });
}

function renderAnimations() {
  const select = $('animation-select');
  select.replaceChildren();
  for (const animation of animations) {
    const option = document.createElement('option');
    option.value = animation.localId;
    option.textContent = animation.name;
    select.append(option);
  }
  select.value = currentAnimation.localId;
  $('animation-name').value = currentAnimation.name;
  $('fps').value = currentAnimation.fps;
  renderFrames();
  drawCharts();
}

function renderFrames() {
  const frames = currentAnimation.frames;
  $('frame-count').textContent = `${frames.length} ${frames.length === 1 ? 'FRAME' : 'FRAMES'}`;
  $('frame-heading').textContent = selectedFrame < 0 ? 'No frame selected' : `Frame ${selectedFrame + 1}`;
  $('update-frame').disabled = selectedFrame < 0;
  $('delete-frame').disabled = selectedFrame < 0;
  $('play').disabled = !frames.length;
  const list = $('frame-list');
  list.replaceChildren();
  if (!frames.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Capture your first pose to add a frame.';
    list.append(empty);
    return;
  }
  frames.forEach((frame, index) => {
    const button = document.createElement('button');
    button.className = `frame-button${index === selectedFrame ? ' selected' : ''}`;
    button.textContent = String(index + 1).padStart(2, '0');
    const source = document.createElement('small');
    source.textContent = frame.estimatedJoints?.length ? 'PHONE ESTIMATE' : frame.source === 'device' ? 'DEVICE + MANUAL' : 'MANUAL';
    button.append(source);
    button.addEventListener('click', () => { if (editsCommitted()) { stopPlayback(); selectFrame(index); } });
    list.append(button);
  });
}

function selectFrame(index) {
  selectedFrame = index;
  const frame = currentAnimation.frames[index];
  // Default positions fill any joints absent in older or partial data.
  pose = { ...copyPose(rig.neutral), ...copyPose(frame.joints) };
  measuredJoints = [...(frame.measuredJoints || [])];
  estimatedJoints = [...(frame.estimatedJoints || [])];
  liveFallback = {};
  poseIsEdited = false;
  renderPose();
  renderFrames();
}

function stopPlayback() {
  if (playback !== null) clearInterval(playback);
  playback = null;
  $('play').textContent = '▶ Play';
}

function setupEvents() {
  setupView('front-view', 'x');
  setupView('side-view', 'z');
  $('side').addEventListener('change', renderPose);
  $('joint-select').addEventListener('change', event => chooseJoint(event.target.value));
  $('apply-coordinates').addEventListener('click', () => {
    const inputs = ['x', 'y', 'z'].map(axis => $('coord-' + axis));
    if (inputs.some(input => input.value.trim() === '' || !Number.isFinite(Number(input.value)))) return message('Enter a number for each coordinate.');
    const requested = Object.fromEntries(inputs.map((input, index) => [['x', 'y', 'z'][index], Number(input.value)]));
    markManual(moveCoordinates(rig, pose, selectedJoint, requested, $('lock-lengths').checked));
    renderPose();
    message('Coordinates applied. Capture a new frame or update the selected frame.');
  });
  $('reset-pose').addEventListener('click', () => {
    stopPlayback();
    pose = copyPose(rig.neutral); measuredJoints = []; estimatedJoints = []; liveFallback = {}; poseIsEdited = true;
    renderPose(); message('Pose reset to the neutral starting position.');
  });
  $('discard-edits').addEventListener('click', () => {
    stopPlayback();
    if (selectedFrame >= 0) selectFrame(selectedFrame);
    else { pose = copyPose(rig.neutral); measuredJoints = []; estimatedJoints = []; liveFallback = {}; poseIsEdited = false; renderPose(); }
    message('Uncaptured pose edits discarded.');
  });
  $('animation-select').addEventListener('change', event => {
    if (!editsCommitted()) { event.target.value = currentAnimation.localId; return; }
    stopPlayback();
    currentAnimation = animations.find(animation => animation.localId === event.target.value);
    selectedFrame = -1;
    pose = copyPose(rig.neutral); measuredJoints = []; estimatedJoints = []; liveFallback = {}; poseIsEdited = false;
    renderAnimations(); renderPose();
  });
  $('new-animation').addEventListener('click', () => {
    if (!editsCommitted()) return;
    stopPlayback(); newAnimation('New animation'); renderAnimations(); renderPose();
    message('Name the new animation and capture its first frame.');
  });
  $('animation-name').addEventListener('input', event => {
    currentAnimation.name = event.target.value.trim() || 'Untitled animation';
    const option = $('animation-select').selectedOptions[0];
    if (option) option.textContent = currentAnimation.name;
    saveLocally();
  });
  $('fps').addEventListener('change', event => {
    currentAnimation.fps = Math.max(1, Math.min(60, Math.round(Number(event.target.value) || 6)));
    saveLocally(); renderAnimations();
  });
  $('add-frame').addEventListener('click', () => {
    stopPlayback();
    if (currentAnimation.frames.length >= 500) return message('An animation can hold up to 500 frames.');
    currentAnimation.frames.push(currentFrame());
    selectedFrame = currentAnimation.frames.length - 1; poseIsEdited = false;
    saveLocally(); renderFrames(); drawCharts(); message('Frame captured in this browser. Use Save animation for MySQL.');
  });
  $('update-frame').addEventListener('click', () => {
    if (selectedFrame < 0) return;
    stopPlayback(); currentAnimation.frames[selectedFrame] = currentFrame(); poseIsEdited = false;
    saveLocally(); renderFrames(); drawCharts(); message('Selected frame updated in this browser.');
  });
  $('delete-frame').addEventListener('click', () => {
    if (selectedFrame < 0) return;
    if (!editsCommitted()) return;
    stopPlayback(); currentAnimation.frames.splice(selectedFrame, 1);
    if (currentAnimation.frames.length) selectFrame(Math.min(selectedFrame, currentAnimation.frames.length - 1));
    else { selectedFrame = -1; renderFrames(); }
    saveLocally(); drawCharts(); message('Frame removed from the browser copy. Save animation to update MySQL.');
  });
  $('play').addEventListener('click', () => {
    if (playback !== null) return stopPlayback();
    if (!currentAnimation.frames.length) return;
    if (!editsCommitted()) return;
    let index = selectedFrame >= 0 ? selectedFrame : 0;
    selectFrame(index);
    $('play').textContent = '■ Stop';
    playback = setInterval(() => { index = (index + 1) % currentAnimation.frames.length; selectFrame(index); }, 1000 / currentAnimation.fps);
  });
  $('save').addEventListener('click', saveAnimation);
  $('apply-live').addEventListener('click', () => applyLive(true));
  $('follow-live').addEventListener('change', event => { if (event.target.checked) applyLive(true); });
  $('use-phone-capture').addEventListener('click', usePhoneCapture);
}

async function saveAnimation() {
  stopPlayback();
  if (!editsCommitted()) return;
  currentAnimation.name = $('animation-name').value.trim() || 'Untitled animation';
  currentAnimation.fps = Math.max(1, Math.min(60, Math.round(Number($('fps').value) || 6)));
  const localSaved = saveLocally();
  renderAnimations();
  if (!databaseReady) return message(localSaved ? 'Saved in this browser. Connect MySQL and save again to store it in the database.' : 'Could not save in browser storage. Connect the database to save the animation.');
  try {
    const url = currentAnimation.serverId ? `/api/animations/${currentAnimation.serverId}` : '/api/animations';
    const response = await fetch(url, { method: currentAnimation.serverId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(animationPayload()) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Save failed');
    currentAnimation.serverId = result.id;
    saveLocally();
    message('Animation saved in MySQL and in this browser.');
  } catch (error) {
    databaseReady = false;
    $('connection').textContent = 'Browser storage · database offline';
    $('connection-dot').classList.remove('online');
    message(`Database save failed: ${error.message}. Your browser copy is still available.`);
  }
}

function applyLive(force = false) {
  if (!latestLive || (!force && latestLive.receivedAt === lastAppliedLive)) return;
  const incoming = Object.keys(latestLive.joints);
  // A packet is one snapshot. Do not label an omitted older point as a new
  // measurement; restore its earlier manual/reference value instead.
  for (const name of [...measuredJoints, ...estimatedJoints]) {
    if (!incoming.includes(name) && pose[name]) {
      pose[name] = { ...(liveFallback[name] || rig.neutral[name]) };
      delete liveFallback[name];
    }
  }
  const previousMeasured = [...measuredJoints, ...estimatedJoints];
  measuredJoints = [];
  estimatedJoints = [];
  // Align the phone's reference point to its counterpart in the editor.
  // Older right-arm packets use the shoulder; full-body packets use the pelvis.
  const isPhone = latestLive.source === 'phone_estimate';
  const anchorName = latestLive.origin === 'pelvis' ? 'pelvis' : 'right_shoulder';
  const phoneOrigin = isPhone ? latestLive.joints[anchorName] : null;
  const editorOrigin = isPhone && phoneOrigin && pose[anchorName] ? { ...pose[anchorName] } : null;
  if (isPhone && (!phoneOrigin || !editorOrigin)) return;
  // Keep exact received values, even when they conflict with the demo lengths.
  for (const [name, position] of Object.entries(latestLive.joints)) {
    if (pose[name]) {
      if (!previousMeasured.includes(name)) liveFallback[name] = { ...pose[name] };
      pose[name] = isPhone ? {
        x: editorOrigin.x + position.x - phoneOrigin.x,
        y: editorOrigin.y + position.y - phoneOrigin.y,
        z: editorOrigin.z + position.z - phoneOrigin.z
      } : { x: position.x, y: position.y, z: position.z };
      (isPhone ? estimatedJoints : measuredJoints).push(name);
    }
  }
  lastAppliedLive = latestLive.receivedAt;
  poseIsEdited = true;
  renderPose();
  if (force) message('Latest tracker points applied. Capture a frame to record them.');
}

// Phone captures were already saved to MySQL. Merge only their actual points
// into the working pose, then add a frame to the selected animation.
function usePhoneCapture() {
  const capture = phoneCaptures.find(item => String(item.id) === $('phone-captures').value);
  if (!capture) return;
  if (currentAnimation.frames.length >= 500) return message('An animation can hold up to 500 frames.');
  stopPlayback();
  // Freeze the preview while the saved snapshot is added, so incoming live
  // packets do not immediately replace it or block saving the animation.
  $('follow-live').checked = false;
  const anchorName = capture.origin === 'pelvis' ? 'pelvis' : 'right_shoulder';
  const editorReference = pose[anchorName];
  const origin = capture.joints[anchorName];
  if (!editorReference || !origin) return message('This capture is missing its reference point.');
  const anchor = { ...editorReference };
  for (const [name, point] of Object.entries(capture.joints)) {
    if (!pose[name]) continue;
    pose[name] = { x: anchor.x + point.x - origin.x, y: anchor.y + point.y - origin.y, z: anchor.z + point.z - origin.z };
    measuredJoints = measuredJoints.filter(value => value !== name);
    if (!estimatedJoints.includes(name)) estimatedJoints.push(name);
    delete liveFallback[name];
  }
  currentAnimation.frames.push(currentFrame());
  selectedFrame = currentAnimation.frames.length - 1;
  poseIsEdited = false;
  const stored = saveLocally();
  renderFrames(); renderPose(); drawCharts();
  message(stored ? 'Phone estimate added as a frame; live following paused. Save animation to update its database copy.' : 'Frame added in memory, but browser storage failed. Connect the database and save it.');
}

async function loadPhoneCaptures() {
  const select = $('phone-captures');
  if (!databaseReady) {
    select.replaceChildren();
    const option = document.createElement('option');
    option.value = ''; option.textContent = 'Connect MySQL to load phone captures'; select.append(option);
    $('use-phone-capture').disabled = true;
    return;
  }
  const selected = select.value;
  try {
    const response = await fetch('/api/phone-captures');
    if (!response.ok) throw new Error('unavailable');
    phoneCaptures = await response.json();
    select.replaceChildren();
    if (!phoneCaptures.length) {
      const option = document.createElement('option');
      option.value = ''; option.textContent = 'No saved phone captures'; select.append(option);
    } else {
      for (const capture of phoneCaptures) {
        const option = document.createElement('option');
        option.value = capture.id;
        option.textContent = `Phone estimate ${capture.id} · ${new Date(capture.createdAt).toLocaleString()}`;
        select.append(option);
      }
      if (phoneCaptures.some(item => String(item.id) === selected)) select.value = selected;
    }
    $('use-phone-capture').disabled = !phoneCaptures.length;
  } catch (_error) {
    select.replaceChildren();
    const option = document.createElement('option');
    option.value = ''; option.textContent = 'Phone tables unavailable; run the updated schema'; select.append(option);
    $('use-phone-capture').disabled = true;
  }
}

async function pollLive() {
  if (livePolling) return;
  livePolling = true;
  lastLivePollAt = Date.now();
  try {
    const response = await fetch('/api/live-positions');
    if (!response.ok) throw new Error('Unavailable');
    const packet = await response.json();
    const fresh = packet && Date.now() - new Date(packet.receivedAt).getTime() < 10000;
    latestLive = fresh ? packet : null;
    $('live-status').textContent = fresh ? `RECEIVED ${Object.keys(packet.joints).length} POINTS` : packet ? 'POSITION DATA STALE' : 'NO POSITION DATA';
    $('apply-live').disabled = !fresh;
    if (fresh && $('follow-live').checked && playback === null) applyLive();
  } catch (_error) {
    latestLive = null; $('apply-live').disabled = true; $('live-status').textContent = 'DEVICE FEED UNAVAILABLE';
  } finally {
    livePolling = false;
  }
}

async function loadDatabase() {
  try {
    const response = await fetch('/api/animations');
    if (!response.ok) throw new Error('Database or schema unavailable');
    const remote = await response.json();
    databaseReady = true;
    $('connection').textContent = 'Database connected';
    $('connection-dot').classList.add('online');
    $('save-hint').textContent = 'Changes stay in this browser until you choose Save animation for MySQL.';
    for (const item of remote) {
      if (!animations.some(animation => animation.serverId === item.id)) {
        animations.push({ localId: `server-${item.id}`, serverId: item.id, name: item.name, fps: item.fps, frames: item.frames });
      }
    }
    saveLocally(); renderAnimations();
    loadPhoneCaptures();
  } catch (_error) {
    databaseReady = false;
    $('connection').textContent = 'Browser storage · database offline';
    $('connection-dot').classList.remove('online');
  }
}

async function start() {
  try {
    const response = await fetch('rig-data.json');
    if (!response.ok) throw new Error('Could not load the starting skeleton');
    rig = makeRig(await response.json());
    for (const name of rig.names) {
      const option = document.createElement('option'); option.value = name; option.textContent = jointLabel(name); $('joint-select').append(option);
    }
    animations = restoreLocalAnimations();
    if (!animations.length) newAnimation();
    else { currentAnimation = animations[0]; pose = copyPose(rig.neutral); }
    setupEvents(); renderAnimations(); renderPose();
    loadDatabase(); pollLive(); loadReadingSummary();
    // A faster preview helps while following live; idle polling stays lighter.
    setInterval(() => {
      const interval = $('follow-live').checked ? 250 : 1000;
      if (Date.now() - lastLivePollAt >= interval) pollLive();
    }, 250);
    setInterval(() => { if (!databaseReady) loadDatabase(); }, 15000);
    setInterval(loadReadingSummary, 15000);
    setInterval(loadPhoneCaptures, 5000);
  } catch (error) {
    message(`Could not start the editor: ${error.message}. Run the Node server and reload the page.`);
  }
}

start();
