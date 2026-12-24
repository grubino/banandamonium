import { CanvasSource, Texture } from 'pixi.js';
import {
  ConeGeometry,
  Container3D,
  CylinderGeometry,
  FlatMaterial,
  Geometry3D,
  IcosahedronGeometry,
  Material3D,
  Mesh3D,
  PointLight
} from '@pixi/3d';
import {
  campFireEmberState,
  campFireFlamePose,
  campFireFlicker
} from './camp-fire-model.js';

const TAU = Math.PI * 2;

let sharedResources = null;

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeGlowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const center = size / 2;
  const gradient = context.createRadialGradient(center, center, 0, center, center, center);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  gradient.addColorStop(0.24, 'rgba(255, 255, 255, 0.58)');
  gradient.addColorStop(0.5, 'rgba(255, 255, 255, 0.28)');
  gradient.addColorStop(0.78, 'rgba(255, 255, 255, 0.08)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      autoGenerateMipmaps: true,
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge'
    })
  });
}

/** Unit square lying on the camp pad with its normal pointing +Y. */
function buildGlowQuadData() {
  const half = 0.5;
  return {
    positions: new Float32Array([
      -half, 0, -half,
      half, 0, -half,
      half, 0, half,
      -half, 0, half
    ]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 2, 1, 0, 3, 2])
  };
}

function quaternionFromDirection(direction) {
  const dot = Math.max(-1, Math.min(1, direction.y));
  if (dot >= 1 - 1e-8) return { x: 0, y: 0, z: 0, w: 1 };
  if (dot <= -1 + 1e-8) return { x: 1, y: 0, z: 0, w: 0 };
  const half = Math.acos(dot) / 2;
  const axisX = direction.z;
  const axisZ = -direction.x;
  const axisLength = Math.hypot(axisX, axisZ) || 1;
  const scale = Math.sin(half) / axisLength;
  return { x: axisX * scale, y: 0, z: axisZ * scale, w: Math.cos(half) };
}

function makeFlameMaterial(baseColor, emissiveColor, strength) {
  return new Material3D({
    baseColor,
    roughness: 0.45,
    metallic: 0,
    emissive: { color: emissiveColor, strength }
  });
}

function getSharedResources() {
  if (sharedResources) return sharedResources;
  const logGeometry = new CylinderGeometry({
    radiusTop: 0.045,
    radiusBottom: 0.07,
    height: 0.46,
    radialSegments: 6,
    heightSegments: 1
  });
  const stoneGeometry = new IcosahedronGeometry({ radius: 1, detail: 0 });
  const pitGeometry = new CylinderGeometry({
    radiusTop: 0.27,
    radiusBottom: 0.31,
    height: 0.035,
    radialSegments: 18
  });
  const flameGeometry = new ConeGeometry({
    radius: 1,
    height: 1,
    radialSegments: 7,
    heightSegments: 1
  });
  const emberGeometry = new IcosahedronGeometry({ radius: 1, detail: 0 });
  const glowGeometry = new Geometry3D(buildGlowQuadData());
  const glowTexture = makeGlowTexture();

  sharedResources = {
    logGeometry,
    stoneGeometry,
    pitGeometry,
    flameGeometry,
    emberGeometry,
    glowGeometry,
    glowTexture,
    barkMaterial: new Material3D({ baseColor: '#5a3720', roughness: 0.95, metallic: 0 }),
    stoneMaterial: new Material3D({ baseColor: '#8b8176', roughness: 0.98, metallic: 0 }),
    pitMaterial: new Material3D({ baseColor: '#2b2119', roughness: 1, metallic: 0 }),
    emberMaterial: makeFlameMaterial('#ffc44d', '#ff7a1a', 2.2),
    flameMaterials: {
      orange: makeFlameMaterial('#ff7a16', '#ff5a00', 1.7),
      amber: makeFlameMaterial('#ffa51f', '#ff8a00', 1.85),
      gold: makeFlameMaterial('#ffc53a', '#ffa21a', 1.95),
      core: makeFlameMaterial('#ffe883', '#ffd65a', 2.1)
    }
  };
  return sharedResources;
}

const FLAME_DEFS = [
  { x: 0.0, z: 0.0, height: 0.62, radius: 0.17, lean: 0.02, speed: 1.0, phase: 0.0, material: 'orange' },
  { x: -0.085, z: 0.045, height: 0.47, radius: 0.13, lean: 0.13, speed: 1.08, phase: 1.7, material: 'amber' },
  { x: 0.085, z: -0.04, height: 0.52, radius: 0.135, lean: -0.12, speed: 0.93, phase: 3.1, material: 'gold' },
  { x: 0.02, z: 0.075, height: 0.33, radius: 0.085, lean: -0.03, speed: 1.16, phase: 4.35, material: 'core' }
];

export function createCampFire({ center, seed = 1, parent }) {
  const resources = getSharedResources();
  const random = seededRandom(seed);
  const root = new Container3D({
    label: `campfire-${seed}`,
    position: { x: center.x, y: center.y, z: center.z },
    parent
  });

  // Warm additive pool on the camp pad so the fire reads from the high
  // overview camera in addition to the real point light.
  const glowMaterial = new FlatMaterial({
    label: 'camp-fire-glow',
    baseColor: '#ff9a3c',
    baseColorTexture: resources.glowTexture,
    alphaMode: 'blend',
    alpha: 0.46,
    doubleSided: true
  });
  glowMaterial.state.blendMode = 'add';
  const baseGlowScale = 3.05;
  const glow = new Mesh3D({
    label: 'camp-fire-glow',
    geometry: resources.glowGeometry,
    material: glowMaterial,
    position: { x: 0, y: 0.007, z: 0 },
    scale: { x: baseGlowScale, y: 1, z: baseGlowScale },
    castShadow: false,
    receiveShadow: false,
    parent: root
  });

  new Mesh3D({
    label: 'camp-fire-pit',
    geometry: resources.pitGeometry,
    material: resources.pitMaterial,
    position: { x: 0, y: 0.012, z: 0 },
    castShadow: false,
    receiveShadow: true,
    parent: root
  });

  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * TAU + random() * 0.35;
    const radius = 0.31 + random() * 0.05;
    new Mesh3D({
      label: 'camp-fire-stone',
      geometry: resources.stoneGeometry,
      material: resources.stoneMaterial,
      position: {
        x: Math.cos(angle) * radius,
        y: 0.045 + random() * 0.025,
        z: Math.sin(angle) * radius
      },
      scale: {
        x: 0.095 + random() * 0.035,
        y: 0.065 + random() * 0.025,
        z: 0.085 + random() * 0.035
      },
      rotation: { x: random() * 0.8, y: random() * TAU, z: random() * 0.6 },
      castShadow: true,
      receiveShadow: true,
      parent: root
    });
  }

  // Three logs leaning into a small teepee over the glowing embers.
  [0.3, 2.35, 4.4].forEach(baseAngle => {
    const angle = baseAngle + (random() - 0.5) * 0.22;
    const start = { x: Math.cos(angle) * 0.29, y: 0.045, z: Math.sin(angle) * 0.29 };
    const end = {
      x: Math.cos(angle + 0.42) * 0.07,
      y: 0.35 + random() * 0.025,
      z: Math.sin(angle + 0.42) * 0.07
    };
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dz = end.z - start.z;
    const length = Math.hypot(dx, dy, dz) || 1;
    new Mesh3D({
      label: 'camp-fire-log',
      geometry: resources.logGeometry,
      material: resources.barkMaterial,
      position: {
        x: (start.x + end.x) / 2,
        y: (start.y + end.y) / 2,
        z: (start.z + end.z) / 2
      },
      quaternion: quaternionFromDirection({ x: dx / length, y: dy / length, z: dz / length }),
      scale: { x: 1, y: length / 0.46, z: 1 },
      castShadow: true,
      receiveShadow: true,
      parent: root
    });
  });

  const flames = FLAME_DEFS.map((def, index) => {
    const baseY = 0.11;
    const mesh = new Mesh3D({
      label: `camp-fire-flame-${index}`,
      geometry: resources.flameGeometry,
      material: resources.flameMaterials[def.material],
      position: { x: def.x, y: baseY + def.height / 2, z: def.z },
      scale: { x: def.radius, y: def.height, z: def.radius },
      rotation: { x: 0, y: index * 1.37, z: def.lean },
      castShadow: false,
      receiveShadow: false,
      parent: root
    });
    return {
      mesh,
      x: def.x,
      z: def.z,
      baseY,
      height: def.height,
      radius: def.radius,
      lean: def.lean,
      speed: def.speed,
      phase: def.phase + seed * 0.37
    };
  });

  const embers = [];
  for (let i = 0; i < 4; i++) {
    const mesh = new Mesh3D({
      label: 'camp-fire-ember',
      geometry: resources.emberGeometry,
      material: resources.emberMaterial,
      position: { x: 0, y: 0.4, z: 0 },
      scale: 0.03,
      castShadow: false,
      receiveShadow: false,
      parent: root
    });
    embers.push({
      mesh,
      phase: random() + i * 0.23,
      speed: 0.28 + random() * 0.2
    });
  }

  const baseLightIntensity = 4.4;
  const light = new PointLight({
    color: 0xff8a3a,
    intensity: baseLightIntensity,
    range: 5.4,
    radius: 0.55
  });
  light.position.set(0, 0.5, 0);
  root.addChild(light);

  return {
    root,
    glow,
    glowMaterial,
    baseGlowScale,
    light,
    baseLightIntensity,
    flames,
    embers,
    phase: seed * 1.13
  };
}

/** Advances one campfire; with reduced motion, time is pinned by the caller. */
export function updateCampFire(fire, time, reducedMotion = false) {
  const t = reducedMotion ? 0 : Math.max(0, time);
  const flicker = campFireFlicker(t, fire.phase);
  fire.light.intensity = fire.baseLightIntensity * (0.78 + 0.28 * flicker);
  fire.light.position.x = reducedMotion ? 0 : Math.sin(t * 11 + fire.phase) * 0.035;
  fire.light.position.z = reducedMotion ? 0 : Math.cos(t * 9.3 + fire.phase) * 0.03;
  fire.glowMaterial.alpha = 0.38 + 0.18 * flicker;
  const glowScale = fire.baseGlowScale * (0.97 + 0.06 * flicker);
  fire.glow.scale.set(glowScale, 1, glowScale);

  for (const flame of fire.flames) {
    const pose = campFireFlamePose(t, flame.phase, flame.speed);
    const height = flame.height * pose.heightFactor;
    flame.mesh.scale.set(
      flame.radius * pose.widthFactor,
      height,
      flame.radius * pose.widthFactor
    );
    flame.mesh.position.set(
      flame.x + pose.sway * (reducedMotion ? 0 : 0.022),
      flame.baseY + height / 2,
      flame.z + pose.drift * (reducedMotion ? 0 : 0.018)
    );
    flame.mesh.rotation.z = flame.lean + (reducedMotion ? 0 : pose.sway * 0.12);
    flame.mesh.rotation.x = reducedMotion ? 0 : pose.sway * 0.08;
  }

  for (const ember of fire.embers) {
    const state = campFireEmberState(t, ember.phase, ember.speed);
    const x = Math.cos(ember.phase * TAU + t * 1.7) * state.spread;
    const z = Math.sin(ember.phase * TAU * 1.3 + t * 1.3) * state.spread;
    ember.mesh.position.set(x, state.y, z);
    ember.mesh.scale.set(Math.max(0.004, state.size));
    ember.mesh.visible = state.visible;
  }
}

