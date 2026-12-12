import { names, parents, limbJoints } from './public/markers.js';

const tReferences = ['flat_t_pose_reference', 'neutral_t_pose_reference'];
const scaleSources = ['user_measured_torso', 'height_scaled_estimate',
  'mixed_measured_torso_and_height_scaled_segments', ...tReferences];
const calibratedModels = {
  orthographic_planar_torso: ['known_lengths_branch_selected', 'inferred_orthographic_branch_selected'],
  orthographic_torso_projection_fraction: ['known_lengths_branch_selected', 'inferred_orthographic_torso_and_branches_assumed'],
  perspective_planar_torso: ['camera_ray_fixed_lengths', 'inferred_perspective_branch_selected'],
  perspective_head_target_spine: ['camera_ray_fixed_lengths_with_spine_ik', 'inferred_head_target_spine_ik'],
  orthographic_head_target_spine: ['known_lengths_with_spine_ik', 'inferred_head_target_spine_ik']
};
const axes = ['x', 'y', 'z'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const between = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;

// A straight limb has zero flexion. Use the fitted 3D bones so the check
// works with the limb pointing across the screen or along the camera axis.
function matchesFlexion(markers, name, expectedDegrees) {
  const [root, middle, end] = limbJoints[name].map(joint => markers[joint]);
  const upper = axes.map(axis => middle[axis] - root[axis]);
  const lower = axes.map(axis => end[axis] - middle[axis]);
  const dot = upper.reduce((sum, value, i) => sum + value * lower[i], 0);
  const cosine = dot / (Math.hypot(...upper) * Math.hypot(...lower));
  const degrees = Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
  return Math.abs(degrees - expectedDegrees) <= 1;
}

function completeRig(markers) {
  if (!isObject(markers) || Object.keys(markers).length !== names.length) return false;
  for (const name of names) {
    const point = markers[name];
    if (!isObject(point) || Object.keys(point).length !== 3) return false;
    if (!axes.every(axis => between(point[axis], -500, 500))) return false;
  }
  return axes.every(axis => Math.abs(markers.pelvis[axis]) < 0.001);
}

// Version 2 omits the fixed labels from the original phone packet. Expand them
// once so a stored pose reads the same way whichever app version sent it.
function captureInfo(packet) {
  const common = { units: 'cm', origin: 'pelvis', coordinateFrame: 'camera_axes_pelvis_relative' };
  if (packet.version === undefined) {
    if (!Object.entries(common).every(([key, value]) => packet[key] === value)) return null;
    if (packet.source === 'phone_color_estimate' && packet.quality === 'approximate' &&
        packet.kneeHint === undefined && packet.limbHints === undefined && packet.spineIK === undefined) {
      return { ...common, source: packet.source, quality: packet.quality };
    }
  }
  const compact = packet.version === 2;
  const spine = packet.spineIK === true;
  if (packet.spineIK !== undefined && !spine) return null;
  const perspective = compact ? packet.projection === 'perspective' :
    ['perspective_planar_torso','perspective_head_target_spine'].includes(packet.assumption);
  if (packet.projection !== undefined && (!compact || !perspective)) return null;
  const hint = packet.kneeHint;
  const limbHints = packet.limbHints;
  const fieldCount = 7 + Number(packet.scenario !== undefined) + Number(packet.projection !== undefined) +
    Number(hint !== undefined) + Number(limbHints !== undefined) + Number(spine);
  if (compact && (typeof packet.planarTorso !== 'boolean' || Object.keys(packet).length !== fieldCount)) return null;
  const planar = compact ? packet.planarTorso :
    ['perspective_planar_torso','orthographic_planar_torso'].includes(packet.assumption);
  if (spine && (planar || !tReferences.includes(packet.scaleSource))) return null;
  if (perspective && (!tReferences.includes(packet.scaleSource) || (!planar && !spine))) return null;
  let assumption = perspective ? 'perspective_planar_torso' :
    planar ? 'orthographic_planar_torso' : 'orthographic_torso_projection_fraction';
  if (spine) assumption = perspective ? 'perspective_head_target_spine' : 'orthographic_head_target_spine';
  const [depthMethod, quality] = calibratedModels[assumption];
  const info = {
    ...common, source: 'phone_color_inferred', depthMethod, assumption, quality
  };
  if (spine) info.spineIK = true;
  if (limbHints !== undefined) {
    if (hint !== undefined || !tReferences.includes(packet.scaleSource) || !isObject(limbHints) ||
        Object.keys(limbHints).length === 0) return null;
    for (const [name, angle] of Object.entries(limbHints)) {
      if (!Object.hasOwn(limbJoints, name) || ![30,60,90].includes(angle) ||
          !matchesFlexion(packet.markers, name, angle)) return null;
    }
    info.depthMethod = 'fixed_lengths_with_user_limb_hints';
    info.quality = 'inferred_with_user_limb_hints';
  } else if (hint !== undefined) {
    if (!tReferences.includes(packet.scaleSource) || !isObject(hint) || Object.keys(hint).length !== 2 ||
        !['left','right'].includes(hint.side) || ![30,60,90].includes(hint.degrees)) return null;
    const [hip, knee] = limbJoints[hint.side + '_knee'].map(name => packet.markers[name]);
    if (knee.z > hip.z + .001 || !matchesFlexion(packet.markers, hint.side + '_knee', hint.degrees)) return null;
    info.depthMethod = 'fixed_lengths_with_user_knee_hint';
    info.quality = 'inferred_with_user_knee_hint';
  }
  if (!compact && (packet.version !== undefined || !Object.entries(info).every(([key, value]) => packet[key] === value))) return null;
  const { scaleSource, torsoProjectionFraction, depthBranches, segmentLengthsCm } = packet;
  if (!scaleSources.includes(scaleSource) || !between(torsoProjectionFraction, Number.EPSILON, 1)) return null;
  if (tReferences.includes(scaleSource) && !planar && !spine) return null;
  if (planar && torsoProjectionFraction !== 1) return null;
  if (![depthBranches, segmentLengthsCm].every(list => Array.isArray(list) && list.length === names.length)) return null;
  if (hint !== undefined) info.kneeHint = { side: hint.side, degrees: hint.degrees };
  if (limbHints !== undefined) info.limbHints = { ...limbHints };
  return { ...info, scaleSource, torsoProjectionFraction, depthBranches, segmentLengthsCm };
}

function matchesCalibration(markers, info) {
  for (const [i, name] of names.entries()) {
    const sign = info.depthBranches[i];
    const length = info.segmentLengthsCm[i];
    if (name === 'pelvis') {
      if (sign !== 0 || length !== 0) return false;
      continue;
    }
    const planarChest = name === 'upper_spine' && info.assumption.endsWith('_planar_torso');
    const flatSpineEdge = name === 'upper_spine' && info.spineIK && sign === 0;
    if (planarChest ? sign !== 0 : !flatSpineEdge && sign !== -1 && sign !== 1) return false;
    if (!between(length, Number.EPSILON, 500)) return false;
    const parent = markers[parents[name]];
    const point = markers[name];
    const projected = Math.hypot(point.x - parent.x, point.y - parent.y);
    const dz = point.z - parent.z;
    if (sign === 0 ? Math.abs(dz) > 0.001 : sign * dz < -0.001) return false;
    const tolerance = Math.max(0.02, length * 0.005);
    if (Math.abs(Math.hypot(projected, dz) - length) > tolerance) return false;
    if (name === 'upper_spine' && Math.abs(projected - length * info.torsoProjectionFraction) > tolerance) return false;
  }
  return true;
}

export function readPose(packet) {
  if (!isObject(packet) || !completeRig(packet.markers)) return null;
  const info = captureInfo(packet);
  if (!info || (info.depthBranches && !matchesCalibration(packet.markers, info))) return null;
  if (packet.scenario !== undefined) {
    if (!Number.isInteger(packet.scenario) || !between(packet.scenario, 1, 4)) return null;
    info.scenario = packet.scenario;
  }
  return { ...info, markers: packet.markers };
}
