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
  walkSpeed: 1,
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
  walkSpeed: 2,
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
  walkSpeed: 1.25,
  tint: 'colorize',
  colorize: { whiteMix: 0.28, minShade: 0.28, shadeRange: 0.95, maxShade: 1.12 },
  hitSphere: { center: { x: 0, y: 0.45, z: 0 }, radius: 0.85 }
};

/** Tried in order; models whose URL is missing or fails to load are skipped. */
export const RIGGED_MONKEY_MODELS = [SQUIRREL_MODEL, MACAQUE_MODEL, FOX_MODEL];
