import { names, label, poseHints } from './markers.js';
import { draw, scaleFor } from './plot.js';
import { moveInPlane, rigFrom } from './rig.js';
import { openLibrary } from './library.js';

const el = id => document.getElementById(id);
const pageSize = 16;

//Created when the artist wants a neutral pose to edit inside the website.
function neutral() {
  const pose = { head: [0, 10.5], upper_spine: [0, 6], pelvis: [0, 0] };
  for (const [side, sign] of [['right', -1], ['left', 1]]) {
    pose[side + '_shoulder'] = [3 * sign, 6];
    pose[side + '_elbow'] = [7 * sign, 6];
    pose[side + '_hand'] = [11 * sign, 6];
    pose[side + '_leg_1'] = [2 * sign, 0];
    pose[side + '_leg_2'] = [2 * sign, -5];
    pose[side + '_leg_3'] = [2 * sign, -10];
  }
  return Object.fromEntries(Object.entries(pose).map(([name, [x, y]]) => [name, { x, y, z: 0 }]));
}

export async function setupStudio(captureBoundary, showFrameCounts) {
  let active, animations = [], frames = [], index = 0;
  let live = null, liveError = false, timer = null, playbackScale, drag = null, notice = '';
  let updates = Promise.resolve();
  const viewer = el('source');
  const sideFilter = el('half');
  const sidePreference = 'mannequin-mirror-side-view';
  const viewerPreference = 'techno-voodoo-viewer';
  let preferLive = false;
  try {
    preferLive = localStorage.getItem(viewerPreference) === 'live';
    const savedSide = localStorage.getItem(sidePreference);
    if (savedSide === 'left' || savedSide === 'right') sideFilter.value = savedSide;
  } catch { /* Both controls still work for this page visit. */ }
  const current = () => animations.find(item => item.id === active);
  const selected = () => frames[index];

//Process changes in order, working for both live and website edits in another tab.
  const library = await openLibrary(change => {
    updates = updates.catch(() => {}).then(() => synchronize(change));
    return updates;
  });
  async function synchronize(change) {
    const firstOpen = active === undefined || change.imported;
    const oldId = selected()?.id;
    const data = await library.read(active, frames.at(-1)?.id || 0, change.kind);
    const switched = data.active !== active;
    if (switched) el('transfer-status').textContent = '';
    active = data.active;
    animations = data.animations;
    showFrameCounts(animations);
    if (data.replace) frames = data.frames;
    else frames.push(...data.frames);
    if (timer && frames.length < 2) stop();

    const incoming = change.newest && frames.at(-1)?.id === change.newest;
    if (incoming || switched || firstOpen) {
      stop();
      drag = null;
      index = Math.max(0, frames.length - 1);
      // Captures and animation changes move the strip without leaving LIVE.
      if (firstOpen) viewer.value = preferLive || !frames.length ? 'live' : 'frame';
      else if (change.kind === 'append') viewer.value = 'frame';
    } else if (data.replace) {
      const found = frames.findIndex(frame => frame.id === oldId);
      index = found >= 0 ? found : Math.max(0, Math.min(index, frames.length - 1));
    }
    renderControls();
    renderPose();
  }

  //All displays, read from the set of markers. This code gives me a headache
    const cells = new Map();
  for (const name of names) {
    const row = el('values').insertRow();
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = label(name);
    row.append(heading);
    cells.set(name, ['x','y','z'].map(() => row.insertCell()));
  }
  function renderPose() {
    const isLive = viewer.value === 'live';
    const frame = selected();
    const markers = isLive ? live?.markers : drag?.markers ?? frame?.markers;
    const empty = isLive ? 'Waiting for the phone' : 'Capture the first frame';
    const options = { empty, selected: drag?.name, scale: drag?.scale ?? playbackScale };
    draw(el('front'), 'x', markers, options);
    draw(el('side'), 'z', markers, { ...options, side: sideFilter.value });

    for (const [name, axes] of cells) {
      ['x','y','z'].forEach((axis, i) => { axes[i].textContent = markers?.[name]?.[axis].toFixed(2) ?? '—'; });
    }
    let status = 'Waiting for the first frame';
    if (isLive) status = liveError ? 'Phone feed unavailable' : live ? 'Live phone preview' : 'Waiting for LIVE on the phone';
    else if (frame) status = (timer ? 'Playing' : current().name) + ' · Frame ' + (index + 1) + ' of ' + frames.length + ' · ' + frame.source;
    const displayed = isLive ? live : frame;
    if (displayed?.spineIK) status += isLive ? ' · Spine IK' : ' · Phone used spine IK';
    const hints = poseHints(displayed);
    if (hints) {
      const prefix = isLive ? 'Estimated with ' : 'Phone captured with ';
      const entries = Object.entries(hints).map(([joint, angle]) => angle + '° ' + label(joint));
      status += ' · ' + prefix + entries.join(', ') + (entries.length === 1 ? ' bend hint' : ' bend hints');
    }
    el('pose-status').textContent = notice || status;
  }
  function stop() { clearInterval(timer); timer = null; playbackScale = undefined; }

  function selectFrame(i) {
    stop();
    viewer.value = 'frame';
    index = i;
    renderControls();
    renderPose();
  }
  function stripButton(text, title, action, selected = false) {
    const button = document.createElement('button');
    button.textContent = text;
    button.setAttribute('aria-label', title);
    if (selected) button.setAttribute('aria-current', 'step');
    button.onclick = action;
    return button;
  }
  function renderStrip() {
    const strip = el('frames');
    const start = Math.floor(index / pageSize) * pageSize;
    const end = Math.min(start + pageSize, frames.length);
    const buttons = [];
    if (start) buttons.push(stripButton('‹', 'Previous 16 frames', () => selectFrame(start - 1)));
    for (let i = start; i < end; i++) {
      buttons.push(stripButton(String(i + 1), 'Frame ' + (i + 1), () => selectFrame(i), i === index));
    }
    if (end < frames.length) buttons.push(stripButton('›', 'Next 16 frames', () => selectFrame(end)));
    strip.replaceChildren(...buttons);
    if (!frames.length) strip.textContent = 'No frames yet';
  }
  function renderControls() {
    el('sequence').replaceChildren(...animations.map(item => new Option(item.name, item.id)));
    el('sequence').value = active;
    if (document.activeElement !== el('sequence-name')) el('sequence-name').value = current().name;
    if (document.activeElement !== el('fps')) el('fps').value = current().fps;
    el('frame-count').textContent = frames.length + (frames.length === 1 ? ' frame' : ' frames');
    el('play').textContent = timer ? 'Stop' : 'Play';
    el('play').disabled = frames.length < 2;
    for (const id of ['remove','duplicate']) el(id).disabled = !selected() || Boolean(timer) || viewer.value === 'live';
    renderStrip();
  }
  function report(error) {
    console.error(error.name);
    notice = 'Browser storage unavailable. Check available space and reopen the studio.';
    renderPose();
  }
  function append(markers, source, original) {
    library.append({ animationId: active, markers, source,
      limbHints: poseHints(original), spineIK: original?.spineIK }).catch(report);
  }
  async function switchAnimation(id) {
    el('sequence').disabled = el('new-sequence').disabled = el('manage-animations').disabled = true;
    try {
      const boundary = await captureBoundary();
      if (id) await library.choose(id, boundary);
      else {
        // Deleting a timeline can leave a gap in the numbered names.
        let number = animations.length + 1;
        while (animations.some(item => item.name === 'Animation ' + number)) number++;
        await library.create('Animation ' + number, boundary);
        el('sequence-name').select();
      }
      if (boundary === null) {
        el('connection-status').textContent = 'Offline switch · unread captures will go to this animation.';
      }
    } catch (error) { report(error); }
    finally { el('sequence').disabled = el('new-sequence').disabled = el('manage-animations').disabled = false; }
  }
  el('new-sequence').onclick = () => switchAnimation();
  // Transfer animations between browser addresses with a local file.
  const transfer = el('transfer-status');
  setupCleanup(() => animations, library, captureBoundary, transfer);
  const fileInput = el('animation-file');
  el('export-animations').onclick = async () => {
    try {
      const data = await library.exportAnimations();
      const file = new Blob([JSON.stringify(data)], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = 'techno-voodoo-animations.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      transfer.textContent = 'Exported ' + data.frames.length + ' frames.';
    } catch {
      transfer.textContent = 'Could not export animations. Check browser storage.';
    }
  };
  el('import-animations').onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      await library.importAnimations(data);
      transfer.textContent = 'Imported ' + data.frames.length + ' frames.';
    } catch (error) {
      transfer.textContent = error instanceof SyntaxError ? 'Choose an exported JSON file.' : error.message;
    } finally {
      fileInput.value = '';
    }
  };
  el('sequence').onchange = event => switchAnimation(Number(event.target.value));
  el('sequence-name').onchange = event => {
    const name = event.target.value.trim() || 'Untitled';
    event.target.value = name;
    library.updateAnimation(active, { name }).catch(report);
  };
  el('fps').onchange = event => {
    const fps = Math.max(1, Math.min(60, Math.round(Number(event.target.value) || 6)));
    event.target.value = fps;
    stop();
    library.updateAnimation(active, { fps }).catch(report);
  };
  el('add-frame').onclick = () => append(neutral(), 'Neutral drawing');
  el('duplicate').onclick = () => append(selected().markers, 'Copy of frame ' + (index + 1), selected());
  el('remove').onclick = () => library.remove(selected().id).catch(report);
  el('play').onclick = () => {
    if (timer) stop();
    else {
      index = 0;
      viewer.value = 'frame';
      // Keep a steady camera scale throughout playback as the limbs move.
      playbackScale = frames.reduce((scale, frame) => Math.min(scale, scaleFor(frame.markers)), Infinity);
      timer = setInterval(() => {
        index = (index + 1) % frames.length;
        renderStrip();
        renderPose();
      }, 1000 / current().fps);
    }
    renderControls();
    renderPose();
  };
  viewer.onchange = () => {
    stop();
    live = null;
    preferLive = viewer.value === 'live';
    try { localStorage.setItem(viewerPreference, viewer.value); }
    catch { /* The viewer can still be changed without saving the preference. */ }
    renderControls();
    renderPose();
  };
  sideFilter.onchange = () => {
    renderPose();
    try { localStorage.setItem(sidePreference, sideFilter.value); }
    catch { /* Browser storage can be unavailable in a restricted embed. */ }
  };

  // A drag edits the frame copy. the original capture still has its data in MySQL.
    function wireDrag(svg, axis) {
    svg.onpointerdown = event => {
      const name = event.target.dataset.name;
      if (!name || name === 'pelvis' || drag || timer || viewer.value === 'live' || !selected()) return;
      const original = selected().markers;
      drag = { pointer: event.pointerId, frameId: selected().id, name, original, markers: original, scale: scaleFor(original), rig: rigFrom(original) };
      svg.setPointerCapture(event.pointerId);
    };
    svg.onpointermove = event => {
      if (drag?.pointer !== event.pointerId || !svg.hasPointerCapture(event.pointerId)) return;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
      const target = { [axis]: (point.x - 180) / drag.scale, y: (150 - point.y) / drag.scale };
      // Evaluate from the frame at pointer-down. Sliding back to the starting
      // depth restores the original intermediate joints within the same drag.
      drag.markers = structuredClone(drag.original);
      moveInPlane(drag.rig, drag.markers, drag.name, axis, 'y', target, el('lock').checked);
      drag.moved = true;
      renderPose();
    };
    svg.onlostpointercapture = () => {
      const edit = drag;
      drag = null;
      if (edit?.moved) library.edit(edit.frameId, edit.markers).catch(report);
    };
  }
  wireDrag(el('front'), 'x');
  wireDrag(el('side'), 'z');
  await synchronize({ kind: 'reload' });
  return {
    library,
    isLive: () => viewer.value === 'live',
    showLive(pose, error) {
      live = pose;
      liveError = error;
      if (viewer.value === 'live') renderPose();
    }
  };
}

// Take a snapshot so a capture arriving during review cannot change what was selected.
function setupCleanup(getAnimations, library, captureBoundary, status) {
  const dialog = el('animation-cleanup');
  const list = el('cleanup-list');
  const all = el('select-all');
  const remove = el('delete-selected');
  const cancel = el('cancel-cleanup');
  const count = el('cleanup-count');
  let items = [];
  const selected = () => items.filter(item => item.box.checked);
  const amount = (n, word) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');

  function updateCount() {
    const chosen = selected();
    const frames = chosen.reduce((sum, item) => sum + item.frameCount, 0);
    all.checked = chosen.length === items.length;
    all.indeterminate = chosen.length > 0 && !all.checked;
    remove.disabled = !chosen.length;
    count.textContent = amount(chosen.length, 'animation') + ' · ' + amount(frames, 'frame') + ' selected';
  }

  el('manage-animations').onclick = () => {
    list.replaceChildren();
    items = getAnimations().map(animation => {
      const label = document.createElement('label');
      label.className = 'check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = animation.id;
      const size = document.createElement('small');
      size.textContent = amount(animation.frameCount, 'frame');
      const current = box.value === el('sequence').value ? ' (current)' : '';
      label.append(box, animation.name + current, size);
      list.append(label);
      return { ...animation, box };
    });
    updateCount();
    dialog.showModal();
  };
  list.onchange = updateCount;
  all.onchange = () => {
    for (const item of items) item.box.checked = all.checked;
    updateCount();
  };
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
  remove.onclick = async () => {
    const chosen = selected();
    const frames = chosen.reduce((sum, item) => sum + item.frameCount, 0);
    const names = chosen.length === 1 ? '“' + chosen[0].name + '”' : amount(chosen.length, 'animation');
    const fresh = all.checked ? ' A new empty animation will open.' : '';
    const message = 'Delete ' + names + ' and ' + amount(frames, 'frame') + ' from this browser?' +
      fresh + '\n\nThis cannot be undone. Phone captures in MySQL will be kept.';
    if (!chosen.length || !window.confirm(message)) return;

    cancel.disabled = remove.disabled = all.disabled = true;
    for (const item of items) item.box.disabled = true;
    count.textContent = 'Updating the library…';
    try {
      await library.deleteAnimations(chosen, await captureBoundary());
      const destination = el('sequence').selectedOptions[0].textContent;
      status.textContent = 'Deleted ' + amount(chosen.length, 'animation') + ' and ' +
        amount(frames, 'frame') + '. New captures go to “' + destination + '”.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      cancel.disabled = all.disabled = false;
      dialog.close();
    }
  };
}
