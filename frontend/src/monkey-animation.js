/**
 * Shared timing curves for the monkey stomp/knock overlays, plus small
 * quaternion helpers used by the rigged-character adapter to amplify baked
 * clip rotations.
 */

export const STOMP_DURATION_MS = 640;
/** Fraction of the stomp action at which the monkey hits the ground. */
export const STOMP_IMPACT_FRACTION = 0.6875; // 0.44s of 0.64s
export const KNOCK_DURATION_MS = 520;

const STOMP_CROUCH_END = 0.12 / 0.64;
const STOMP_PEAK = 0.36 / 0.64;
const STOMP_IMPACT = STOMP_IMPACT_FRACTION;

function clamp01(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep(edge0, edge1, value) {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Pose curve for the stomp action, `progress` from 0 to 1. The monkey
 * crouches, leaps with knees and arms tucked up (`tuck`), slams down with a
 * squash (`slam` is the stomping pose at impact), then recovers. `lift` is a
 * 0..1 fraction of the model's stomp height.
 */
export function stompPose(progress) {
  const p = clamp01(progress);
  let lift = 0;
  if (p >= STOMP_CROUCH_END && p < STOMP_PEAK) {
    const q = (p - STOMP_CROUCH_END) / (STOMP_PEAK - STOMP_CROUCH_END);
    lift = Math.sin((q * Math.PI) / 2);
  } else if (p >= STOMP_PEAK && p < STOMP_IMPACT) {
    const q = (p - STOMP_PEAK) / (STOMP_IMPACT - STOMP_PEAK);
    lift = 1 - q * q;
  }

  let squashY = 1;
  let squashXZ = 1;
  if (p < STOMP_CROUCH_END) {
    const q = smoothstep(0, STOMP_CROUCH_END, p);
    squashY = 1 - 0.16 * q;
    squashXZ = 1 + 0.1 * q;
  } else if (p < STOMP_PEAK) {
    const q = (p - STOMP_CROUCH_END) / (STOMP_PEAK - STOMP_CROUCH_END);
    const stretch = smoothstep(0, 0.4, q);
    squashY = 0.84 + 0.22 * stretch;
    squashXZ = 1.1 - 0.13 * stretch;
  } else if (p < STOMP_IMPACT) {
    const q = (p - STOMP_PEAK) / (STOMP_IMPACT - STOMP_PEAK);
    const contact = smoothstep(0.6, 1, q);
    squashY = 1.06 - 0.48 * contact;
    squashXZ = 0.97 + 0.25 * contact;
  } else {
    const q = (p - STOMP_IMPACT) / (1 - STOMP_IMPACT);
    const settle = (1 - q) * (1 - q);
    squashY = 1 - 0.42 * settle;
    squashXZ = 1 + 0.22 * settle;
  }

  let tuck = 0;
  if (p >= 0.08 && p < 0.3) {
    tuck = smoothstep(0.08, 0.3, p);
  } else if (p >= 0.3 && p < 0.58) {
    tuck = 1;
  } else if (p >= 0.58 && p < STOMP_IMPACT) {
    tuck = 1 - smoothstep(0.58, STOMP_IMPACT, p);
  }

  let slam = 0;
  if (p >= 0.62 && p < STOMP_IMPACT) {
    slam = smoothstep(0.62, STOMP_IMPACT, p);
  } else if (p >= STOMP_IMPACT) {
    slam = 1 - smoothstep(STOMP_IMPACT, 1, p);
  }

  return { lift, squashY, squashXZ, tuck, slam };
}

/**
 * Pose curve for a knocked monkey: one backward somersault that lands as the
 * hop ends, limbs flailing mid-air and a small landing squash.
 */
export function knockPose(progress) {
  const p = clamp01(progress);
  const flip = -Math.PI * 2 * smoothstep(0.04, 0.82, p);
  const flail = Math.sin(Math.min(1, p / 0.88) * Math.PI);
  let land = 0;
  if (p > 0.8) land = Math.sin(((p - 0.8) / 0.2) * Math.PI);
  return {
    flip,
    flail,
    squashY: 1 - 0.24 * land,
    squashXZ: 1 + 0.12 * land
  };
}

/** Rotation quaternion about the local X axis. */
export function quatFromX(angle) {
  return { x: Math.sin(angle / 2), y: 0, z: 0, w: Math.cos(angle / 2) };
}

export function quatMultiply(a, b) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
  };
}

export function quatConjugate(q) {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

/** Shortest-arc spherical interpolation between two unit quaternions. */
export function quatSlerp(a, b, t) {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (dot < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
    dot = -dot;
  }
  if (dot > 0.9995) {
    const x = a.x + (bx - a.x) * t;
    const y = a.y + (by - a.y) * t;
    const z = a.z + (bz - a.z) * t;
    const w = a.w + (bw - a.w) * t;
    const length = Math.hypot(x, y, z, w) || 1;
    return { x: x / length, y: y / length, z: z / length, w: w / length };
  }
  const theta0 = Math.acos(Math.min(1, dot));
  const theta = theta0 * t;
  const sinTheta0 = Math.sin(theta0);
  const s0 = Math.sin(theta0 - theta) / sinTheta0;
  const s1 = Math.sin(theta) / sinTheta0;
  return {
    x: a.x * s0 + bx * s1,
    y: a.y * s0 + by * s1,
    z: a.z * s0 + bz * s1,
    w: a.w * s0 + bw * s1
  };
}

/**
 * Scales how far `current` rotates away from `rest` by `gain`, keeping the
 * same axis and direction. Used to exaggerate a rigged clip's limb swing.
 */
export function amplifyQuaternion(rest, current, gain) {
  if (gain === 1) return { ...current };
  const delta = quatMultiply(quatConjugate(rest), current);
  let { x, y, z, w } = delta;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  const half = Math.acos(Math.max(-1, Math.min(1, w)));
  if (half < 1e-5) return { ...current };
  const sinHalf = Math.sin(half);
  const axis = { x: x / sinHalf, y: y / sinHalf, z: z / sinHalf };
  const newHalf = half * gain;
  const sinNew = Math.sin(newHalf);
  const scaled = {
    x: axis.x * sinNew,
    y: axis.y * sinNew,
    z: axis.z * sinNew,
    w: Math.cos(newHalf)
  };
  return quatMultiply(rest, scaled);
}
