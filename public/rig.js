import { names, parents } from './markers.js';

//Each phone frame can come from 2 sets of sized mannequins that i have (will make more in the future)

export function rigFrom(markers) {
  const definitions = {};
  for (const name of names) {
    const point = markers[name], parent = markers[parents[name]];
    const restLengthCm = parent ? Math.hypot(point.x - parent.x, point.y - parent.y, point.z - parent.z) : 0;
    definitions[name] = { parent: parents[name], restLengthCm };
  }
  return { definitions, names };
}

function descendants(rig, name) {
  const result = [name];
  for (let index = 0; index < result.length; index++) {
    for (const candidate of rig.names) {
      if (rig.definitions[candidate].parent === result[index]) result.push(candidate);
    }
  }
  return result;
}

function shiftBranch(rig, pose, name, delta) {
  const moved = descendants(rig, name);
  for (const joint of moved) {
    for (const axis of ['x', 'y', 'z']) pose[joint][axis] += delta[axis] || 0;
  }
  return moved;
}

//Project a point onto a circle that can be edited on two axis.
function constrainToParent(rig, pose, name, target, horizontal, vertical, hidden) {
  const parentName = rig.definitions[name].parent;
  if (!parentName) return target;
  const parent = pose[parentName];
  const length = rig.definitions[name].restLengthCm;
  const depth = pose[name][hidden] - parent[hidden];
  if (Math.abs(depth) > length + 0.00001) return null;
  const radius = Math.sqrt(Math.max(0, length * length - depth * depth));
  let dx = target[horizontal] - parent[horizontal];
  let dy = target[vertical] - parent[vertical];
  let distance = Math.hypot(dx, dy);
  if (distance < 0.00001) {
    dx = pose[name][horizontal] - parent[horizontal];
    dy = pose[name][vertical] - parent[vertical];
    distance = Math.hypot(dx, dy) || 1;
  }
  return { ...target, [horizontal]: parent[horizontal] + dx / distance * radius, [vertical]: parent[vertical] + dy / distance * radius };
}


// makes a root at its head and pelvis and is some math i dont understand the comments below is explained by the machine that helped me develop it.
function solveChain(rig, pose, endName, target, horizontal, vertical, hidden) {
  const middleName = rig.definitions[endName].parent;
  const rootName = rig.definitions[middleName]?.parent;
  if (!rootName) return null;
  const root = pose[rootName];
  const middle = pose[middleName];
  const end = pose[endName];
  const firstLength = rig.definitions[middleName].restLengthCm;
  const secondLength = rig.definitions[endName].restLengthCm;
  const firstDepth = middle[hidden] - root[hidden];
  const secondDepth = end[hidden] - middle[hidden];
  if (Math.abs(firstDepth) > firstLength + 1e-8 || Math.abs(secondDepth) > secondLength + 1e-8) return null;
  const a = Math.sqrt(Math.max(0, firstLength ** 2 - firstDepth ** 2));
  const b = Math.sqrt(Math.max(0, secondLength ** 2 - secondDepth ** 2));
  if (a + b < 0.00001) return null;
  const dx = target[horizontal] - root[horizontal];
  const dy = target[vertical] - root[vertical];
  const distance = Math.hypot(dx, dy);
  // When the target lands on the root, keep its last direction of travel.
  const rayX = distance > 1e-8 ? dx : end[horizontal] - root[horizontal];
  const rayY = distance > 1e-8 ? dy : end[vertical] - root[vertical];
  const rayLength = Math.hypot(rayX, rayY);
  const ux = rayLength ? rayX / rayLength : 0;
  const uy = rayLength ? rayY / rayLength : -1;
  const reach = Math.max(Math.abs(a - b), Math.min(a + b, distance));
  if (reach < 1e-8) {
    // Equal links can fold onto their root without choosing a new middle joint.
    end[horizontal] = root[horizontal];
    end[vertical] = root[vertical];
    return [middleName, endName];
  }
  const along = (a * a - b * b + reach * reach) / (2 * reach);
  const offset = Math.sqrt(Math.max(0, a * a - along * along));
  const baseX = root[horizontal] + ux * along;
  const baseY = root[vertical] + uy * along;
  const normalX = -uy;
  const normalY = ux;
  const previousBend = (middle[horizontal] - baseX) * normalX + (middle[vertical] - baseY) * normalY;
  let sign = previousBend < 0 ? -1 : 1;
  if (endName.endsWith('_leg_3')) {
    // In the front-facing mannequin's Z/Y view, the knee bends toward the camera.
    sign = -1;
  } else if (endName.endsWith('_hand') && Math.abs(previousBend) < 1e-6) {
    // A straight arm has two equally close elbows. Prefer the one farther
    // from the camera when the hand is reaching forward.
    sign = normalX >= 0 ? 1 : -1;
  } else if (endName === 'head' && baseX + sign * normalX * offset > root.z) {
    // If one branch would send the chest behind the pelvis, use the
    // front-leaning solution for this approaching head target.
    sign = normalX > 0 ? -1 : 1;
  }
  // The chest carries both shoulders and their arms with it. Shifting all
  // descendants also works for an elbow or knee, whose only child is the tip.
  const moved = shiftBranch(rig, pose, middleName, {
    [horizontal]: baseX + sign * normalX * offset - middle[horizontal],
    [vertical]: baseY + sign * normalY * offset - middle[vertical]
  });
  end[horizontal] = root[horizontal] + ux * reach;
  end[vertical] = root[vertical] + uy * reach;
  return moved;
}

export function moveInPlane(rig, pose, name, horizontal, vertical, target, locked) {
  const hidden = ['x', 'y', 'z'].find(axis => axis !== horizontal && axis !== vertical);
  const approaching = horizontal === 'z' && target.z < pose[name].z - 1e-5;
  if (locked && approaching && (name === 'head' || /_(hand|leg_3)$/.test(name))) {
    return solveChain(rig, pose, name, target, horizontal, vertical, hidden);
  }
  const destination = locked ? constrainToParent(rig, pose, name, target, horizontal, vertical, hidden) : target;
  if (!destination) return null;
  const delta = { [horizontal]: destination[horizontal] - pose[name][horizontal], [vertical]: destination[vertical] - pose[name][vertical] };
  // Moving a joint carries its children, keeping their connections intact.
  return shiftBranch(rig, pose, name, delta);
}

export function moveCoordinates(rig, pose, name, requested, locked) {
  const parentName = rig.definitions[name].parent;
  const point = pose[name];
  let destination = { ...requested };
  if (locked && parentName) {
    const parent = pose[parentName];
    let dx = destination.x - parent.x;
    let dy = destination.y - parent.y;
    let dz = destination.z - parent.z;
    let distance = Math.hypot(dx, dy, dz);
    if (distance < 0.00001) {
      dx = point.x - parent.x; dy = point.y - parent.y; dz = point.z - parent.z;
      distance = Math.hypot(dx, dy, dz) || 1;
    }
    const scale = rig.definitions[name].restLengthCm / distance;
    destination = { x: parent.x + dx * scale, y: parent.y + dy * scale, z: parent.z + dz * scale };
  }
  return shiftBranch(rig, pose, name, { x: destination.x - point.x, y: destination.y - point.y, z: destination.z - point.z });
}