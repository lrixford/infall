import { clamp01, focal, type Params } from './params';
import { mulberry32 } from './rng';

/** Bone sizes in figure heights. Order fixes the bone index. */
export const BONES = [
  { name: 'torso', length: 0.3, radius: 0.085 },
  { name: 'head', length: 0.06, radius: 0.065 },
  { name: 'upperArmL', length: 0.16, radius: 0.032 },
  { name: 'forearmL', length: 0.15, radius: 0.026 },
  { name: 'upperArmR', length: 0.16, radius: 0.032 },
  { name: 'forearmR', length: 0.15, radius: 0.026 },
  { name: 'thighL', length: 0.24, radius: 0.048 },
  { name: 'shinL', length: 0.23, radius: 0.036 },
  { name: 'thighR', length: 0.24, radius: 0.048 },
  { name: 'shinR', length: 0.23, radius: 0.036 },
] as const;

const SHOULDER = 0.1, SHOULDER_DROP = 0.03, HIP = 0.055;
const DEG = Math.PI / 180;

/** World units per figure height. */
export const figureScale = (p: Params) => (p.figHeightFrac * 2 * p.zFig) / focal(p);

/**
 * Joint angles in degrees: rest, and how far the flail may take it either way.
 * Limbs are measured from the head end of the body, outward on their own side;
 * elbows and knees as a bend from the limb above. One arm is up and one down, inspired
 * by the falling figure in the X-Files titles.
 */
export const JOINTS = {
  body: { rest: 14, amp: 15 }, // the whole body's turn
  torso: { rest: 0, amp: 8 }, // the spine's lean
  head: { rest: -6, amp: 7 }, // against the spine
  shoulderL: { rest: 42, amp: 32 },
  elbowL: { rest: 24, amp: 28 },
  shoulderR: { rest: 132, amp: 28 },
  elbowR: { rest: 18, amp: 28 },
  hipL: { rest: 148, amp: 19 },
  kneeL: { rest: 24, amp: 26 },
  hipR: { rest: 152, amp: 19 },
  kneeR: { rest: 6, amp: 24 },

  // Out of the image plane, toward the camera. The figure faces the camera, so elbows
  // bend toward it and knees away from it.
  roll: { rest: 16, amp: 16 }, // about the spine
  pitch: { rest: -10, amp: 14 }, // head end toward or away
  shoulderLiftL: { rest: 14, amp: 16 },
  elbowLiftL: { rest: 18, amp: 16 },
  shoulderLiftR: { rest: -12, amp: 16 },
  elbowLiftR: { rest: 22, amp: 16 },
  hipLiftL: { rest: 28, amp: 16 },
  kneeLiftL: { rest: -46, amp: 20 },
  hipLiftR: { rest: -6, amp: 14 },
  kneeLiftR: { rest: -22, amp: 16 },
};
type Joint = keyof typeof JOINTS;
const JOINT_NAMES = Object.keys(JOINTS) as Joint[];

const DRIFT = 0.03; // figure heights
const PIVOT = 0.08; // the body turns about a point this far above the pelvis

/**
 * Slow wander in [-1, 1]. Two unrelated sines rather than value noise: at these
 * speeds value noise visibly stops at each lattice point, and a floating body never stops.
 */
function wander(t: number, hz: number, channel: number, seed: number): number {
  const rnd = mulberry32(seed * 1000 + channel);
  const f = hz * (0.75 + 0.5 * rnd()) * 2 * Math.PI;
  return 0.65 * Math.sin(t * f + rnd() * 2 * Math.PI) + 0.35 * Math.sin(t * f * 1.618 + rnd() * 2 * Math.PI);
}

/** Joint angles in degrees at time t. */
export function anglesAt(t: number, p: Params): Record<Joint, number> {
  return Object.fromEntries(JOINT_NAMES.map((name, i) => {
    const { rest, amp } = JOINTS[name];
    return [name, rest + amp * p.flailAmp * wander(t, p.flailHz, i, p.seed)];
  })) as Record<Joint, number>;
}

type Vec3 = [number, number, number];

/**
 * Bone endpoints [ax, ay, az, bx, by, bz] per bone, in figure heights: head toward +y,
 * camera toward +z. The skeleton is solid; `depth` scales how far it leaves the image
 * plane, and 0 lays it flat.
 */
function pose(angles: Record<Joint, number>, depth: number, x0 = 0, y0 = 0): Float32Array {
  const out = new Float32Array(BONES.length * 6);
  // The body is built upright and facing the camera, then turned as a whole.
  const roll = angles.roll * DEG * depth, pitch = angles.pitch * DEG * depth, yaw = angles.body * DEG;
  const place = ([x, y, z]: Vec3): Vec3 => {
    const x1 = x * Math.cos(roll) + z * Math.sin(roll);
    const z1 = z * Math.cos(roll) - x * Math.sin(roll);
    const y2 = (y - PIVOT) * Math.cos(pitch) - z1 * Math.sin(pitch);
    const z2 = (y - PIVOT) * Math.sin(pitch) + z1 * Math.cos(pitch);
    return [x0 + x1 * Math.cos(yaw) + y2 * Math.sin(yaw), y0 + y2 * Math.cos(yaw) - x1 * Math.sin(yaw), z2];
  };
  // Angles run from +y toward +x; lift tips the direction toward the camera.
  const step = ([x, y, z]: Vec3, along: number, across: number, angle: number, lift = 0): Vec3 => [
    x + Math.sin(angle) * Math.cos(lift) * along + Math.cos(angle) * across,
    y + Math.cos(angle) * Math.cos(lift) * along - Math.sin(angle) * across,
    z + Math.sin(lift) * along,
  ];
  const bone = (i: number, from: Vec3, angle: number, lift = 0): Vec3 => {
    const to = step(from, BONES[i].length, 0, angle, lift);
    out.set([...place(from), ...place(to)], i * 6);
    return to;
  };

  const pelvis: Vec3 = [0, 0, 0];
  const spine = angles.torso * DEG;
  const top = bone(0, pelvis, spine);
  const head = spine + angles.head * DEG;
  bone(1, step(step(top, BONES[0].radius, 0, spine), BONES[1].radius, 0, head), head);

  for (const [side, arm, leg, s] of [[-1, 2, 6, 'L'], [1, 4, 8, 'R']] as const) {
    const upper = angles[`shoulder${s}`], hip = angles[`hip${s}`];
    const armLift = angles[`shoulderLift${s}`], legLift = angles[`hipLift${s}`];
    const lift = (degrees: number) => degrees * DEG * depth;
    const elbow = bone(arm, step(pelvis, BONES[0].length - SHOULDER_DROP, side * SHOULDER, spine),
      spine + side * upper * DEG, lift(armLift));
    bone(arm + 1, elbow, spine + side * (upper - angles[`elbow${s}`]) * DEG,
      lift(armLift + angles[`elbowLift${s}`]));
    const knee = bone(leg, step(pelvis, 0, side * HIP, 0), side * hip * DEG, lift(legLift));
    bone(leg + 1, knee, side * (hip + angles[`knee${s}`]) * DEG, lift(legLift + angles[`kneeLift${s}`]));
  }
  return out;
}

/** The pose lines are bound in, at rest and flat: [ax, ay, bx, by] per bone. */
export function flatPose(): Float32Array {
  const rest = Object.fromEntries(JOINT_NAMES.map((n) => [n, JOINTS[n].rest])) as Record<Joint, number>;
  return pose(rest, 0).filter((_, i) => i % 3 !== 2);
}

/** Progress of the reach toward the camera, 0 to reachAmt. It never draws back. */
function reachAt(t: number, p: Params): number {
  const s = t < p.reachEnd ? clamp01((t - p.reachStart) / (p.reachEnd - p.reachStart)) : 1;
  return p.reachAmt * s * s * s * (s * (6 * s - 15) + 10);
}

/** The raised arm, stretched out toward the camera, with the chest following it. */
const REACH: Partial<Record<Joint, number>> = {
  elbowL: 10, shoulderLiftL: 40, elbowLiftL: 8, roll: 20, pitch: 6, head: -10,
};
const REACH_AIM = 62; // on screen, degrees left of straight up, however the body has turned
const REACH_WANDER = 0.15; // how much of its float a reaching joint keeps

/** Bone endpoints at time t. */
export function poseAt(t: number, p: Params): Float32Array {
  const drift = (channel: number) =>
    DRIFT * p.flailAmp * wander(t, p.flailHz * 0.7, 100 + channel, p.seed);
  const angles = anglesAt(t, p), reach = reachAt(t, p);
  const goals = { ...REACH, shoulderL: REACH_AIM + angles.body + angles.torso };
  for (const [name, target] of Object.entries(goals) as [Joint, number][]) {
    const goal = target + REACH_WANDER * (angles[name] - JOINTS[name].rest);
    angles[name] += (goal - angles[name]) * reach;
  }
  return pose(angles, p.figDepth, drift(0), drift(1));
}

/** Where the bones appear on screen at time t: [ax, ay, bx, by] in figure heights at zFig. */
export function projectAt(t: number, p: Params): Float32Array {
  const b = poseAt(t, p), out = new Float32Array(BONES.length * 4), size = figureScale(p);
  for (let i = 0; i < BONES.length * 2; i++) {
    const scale = p.zFig / (p.zFig - b[i * 3 + 2] * size);
    out.set([b[i * 3] * scale, b[i * 3 + 1] * scale], i * 2);
  }
  return out;
}
