/**
 * Per-model settings for the rigged character adapter. Add a new entry here
 * and a matching cache-busted URL in banandamonium.scala.html to swap models.
 */
export const SQUIRREL_MODEL = {
  urlKey: 'squirrel',
  scale: 0.23,
  yaw: 0,
  offset: { x: 0, y: 0, z: -0.12 },
  idleClip: 'Idle',
  walkClip: 'Walk',
  idleSpeed: 1,
  walkSpeed: 0.95,
  // Trot layer layered over the walk clip (world units / radians).
  trotBounce: 0.06,
  trotLean: 0.055,
  trotRock: 0.05,
  // Stomp hop height and tumble pivot height in world units.
  stompHeight: 0.36,
  knockPivot: 0.42,
  // The baked Walk clip only swings the squirrel's limbs a few degrees, so
  // amplify those bone rotations while walking. The same bones carry the
  // stomp (tuck/slam) and knock (flail) pose offsets.
  gaitBoost: {
    'Thigh.L': { gain: 2.1, stompTuck: 0.85, stompSlam: -0.5, knockFlail: 0.55 },
    'Thigh.R': { gain: 2.1, stompTuck: 0.85, stompSlam: -0.5, knockFlail: 0.55 },
    'Shin.L': { gain: 1.65, stompTuck: 1.0, stompSlam: 0.25, knockFlail: 0.5 },
    'Shin.R': { gain: 1.65, stompTuck: 1.0, stompSlam: 0.25, knockFlail: 0.5 },
    'Foot.L': { gain: 1.35 },
    'Foot.R': { gain: 1.35 },
    'UpperArm.L': { gain: 1.6, stompTuck: 0.9, stompSlam: -0.35, knockFlail: 0.7 },
    'UpperArm.R': { gain: 1.6, stompTuck: 0.9, stompSlam: -0.35, knockFlail: 0.7 },
    'Forearm.L': { gain: 1.35 },
    'Forearm.R': { gain: 1.35 }
  },
  tint: 'colorize',
  colorize: {
    whiteMix: 0.12,
    minShade: 0.32,
    shadeRange: 0.68,
    maxShade: 1.08,
    maxSize: 512
  },
  doubleSided: false,
  lit: true,
  roughness: 0.84,
  metallic: 0,
  hitSphere: { center: { x: 0, y: 0.42, z: -0.02 }, radius: 0.72 }
};

export const MACAQUE_MODEL = {
  urlKey: 'macaque',
  scale: 0.58,
  yaw: 0,
  offset: { x: 0, y: 0, z: 0 },
  idleClip: 'Sitting',
  walkClip: 'Walking',
  idleSpeed: 1,
  walkSpeed: 1.75,
  trotBounce: 0.05,
  trotLean: 0.045,
  trotRock: 0.04,
  stompHeight: 0.32,
  knockPivot: 0.45,
  tint: 'colorize',
  colorize: {
    whiteMix: 0.14,
    minShade: 0.5,
    shadeRange: 0.65,
    maxShade: 1.1,
    alphaKeyThreshold: 90,
    scaleMode: 'nearest'
  },
  alphaMask: true,
  alphaCutoff: 0.5,
  doubleSided: true,
  hitSphere: { center: { x: 0, y: 0.45, z: 0 }, radius: 0.76 }
};

export const FOX_MODEL = {
  urlKey: 'fox',
  scale: 0.0092,
  yaw: 0,
  offset: { x: 0, y: 0, z: 0.11 },
  idleClip: 'Survey',
  walkClip: 'Walk',
  idleSpeed: 1,
  walkSpeed: 1.1,
  trotBounce: 0.05,
  trotLean: 0.045,
  trotRock: 0.04,
  stompHeight: 0.28,
  knockPivot: 0.36,
  tint: 'colorize',
  colorize: { whiteMix: 0.28, minShade: 0.28, shadeRange: 0.95, maxShade: 1.12 },
  hitSphere: { center: { x: 0, y: 0.45, z: 0 }, radius: 0.85 }
};

/** Tried in order; models whose URL is missing or fails to load are skipped. */
export const RIGGED_MONKEY_MODELS = [SQUIRREL_MODEL, MACAQUE_MODEL, FOX_MODEL];
