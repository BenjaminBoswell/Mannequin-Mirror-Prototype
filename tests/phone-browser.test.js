// Exercise the real browser functions with a small stand-in for the editor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const apply = source.slice(source.indexOf('function applyLive('), source.indexOf('// Phone captures were already saved'));
const capture = source.slice(source.indexOf('function usePhoneCapture('), source.indexOf('async function loadPhoneCaptures('));

function editor(packet) {
  const pose = { pelvis: { x: 10, y: 20, z: 30 }, right_shoulder: { x: 13, y: 30, z: 30 },
    right_hand: { x: 14, y: 30, z: 30 }, left_foot: { x: 12, y: 0, z: 30 },
    chest: { x: 10, y: 28, z: 30 } };
  const elements = { 'phone-captures': { value: '2' }, 'follow-live': { checked: true } };
  const context = { pose, rig: { neutral: structuredClone(pose) }, latestLive: packet,
    lastAppliedLive: null, liveFallback: {}, measuredJoints: [], estimatedJoints: [], poseIsEdited: false,
    phoneCaptures: [{ id: 2, ...packet }], currentAnimation: { frames: [] }, selectedFrame: 0,
    $: id => elements[id], renderPose() {}, renderFrames() {}, drawCharts() {}, stopPlayback() {},
    saveLocally: () => true, currentFrame: () => ({ source: 'device' }), message() {} };
  vm.createContext(context);
  vm.runInContext(apply + '\n' + capture, context);
  return { context, elements };
}

test('full-body live and saved packets anchor on pelvis without inventing chest points', () => {
  const packet = { source: 'phone_estimate', origin: 'pelvis', receivedAt: 'now', joints: {
    pelvis: { x: 0, y: 0, z: 0 }, right_hand: { x: 4, y: 3, z: 2 }, left_foot: { x: -2, y: -15, z: 1 }
  } };
  const live = editor(packet).context;
  live.applyLive();
  assert.deepEqual({ ...live.pose.right_hand }, { x: 14, y: 23, z: 32 });
  assert.deepEqual({ ...live.pose.left_foot }, { x: 8, y: 5, z: 31 });
  assert.deepEqual(live.pose.chest, { x: 10, y: 28, z: 30 });
  assert.equal(live.estimatedJoints.includes('chest'), false);
  const saved = editor(packet);
  saved.context.usePhoneCapture();
  assert.deepEqual({ ...saved.context.pose.right_hand }, { x: 14, y: 23, z: 32 });
  assert.equal(saved.context.estimatedJoints.includes('right_hand'), true);
  assert.equal(saved.context.estimatedJoints.includes('chest'), false);
  assert.equal(saved.context.currentAnimation.frames.length, 1);
  assert.equal(saved.elements['follow-live'].checked, false);
});

test('legacy right-arm packets without an origin remain shoulder-relative', () => {
  const packet = { source: 'phone_estimate', receivedAt: 'now', joints: {
    right_shoulder: { x: 0, y: 0, z: 0 }, right_hand: { x: -4, y: -3, z: 2 }
  } };
  const live = editor(packet).context;
  live.applyLive();
  assert.deepEqual({ ...live.pose.right_hand }, { x: 9, y: 27, z: 32 });
  assert.deepEqual(live.pose.pelvis, { x: 10, y: 20, z: 30 });
});
