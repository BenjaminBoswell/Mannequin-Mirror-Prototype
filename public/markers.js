// This array matches the 15 positions sent by unity, parent links connect the painted dots.

export const chains = [
  ['pelvis', 'upper_spine', 'head'],
  ['upper_spine', 'right_shoulder', 'right_elbow', 'right_hand'],
  ['upper_spine', 'left_shoulder', 'left_elbow', 'left_hand'],
  ['pelvis', 'right_leg_1', 'right_leg_2', 'right_leg_3'],
  ['pelvis', 'left_leg_1', 'left_leg_2', 'left_leg_3']
];

export const names = ['head', 'upper_spine', 'pelvis', ...chains.slice(1).flatMap(chain => chain.slice(1))];
export const parents = Object.fromEntries(chains.flatMap(chain => chain.slice(1).map((name, index) => [name, chain[index]])));

//each name bends between the first and second of the bone of the limb.
export const limbJoints = {
    right_elbow: chains[1].slice(1), left_elbow: chains[2].slice(1),
    right_knee: chains[3].slice(1), left_knee: chains[4].slice(1)
};

export function poseHints(pose) {
    if(pose?.limbHints) return pose.limbHints;
    //previous phone builds could only record a certain limb frames
    const knee = pose?.kneeHint;
    if (knee) return { [knee.side + '_knee']: knee.degrees };
}

export function label(name){
    return name.replace('upper_spine', 'chest').replace('_leg_1', ' upper leg')
    .replace('_leg_2', ' lower leg').replace('_leg_3', ' foot').replaceAll('_', ' ');
}
