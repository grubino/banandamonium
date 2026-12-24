import { CanvasSource, Texture } from 'pixi.js';
import {
  Container3D,
  CylinderGeometry,
  Material3D,
  Mesh3D,
  SphereGeometry
} from '@pixi/3d';

const TAU = Math.PI * 2;

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Mottled, hand-dabbed leaf texture that wraps around canopy clusters. */
function makeFoliageTexture(palette, seed) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  context.fillStyle = palette.base;
  context.fillRect(0, 0, size, size);
  const random = seededRandom(seed);
  const dab = (color, alpha, radiusX, radiusY) => {
    const x = random() * size;
    const y = random() * size;
    const angle = random() * Math.PI;
    for (const offset of [-size, 0, size]) {
      context.save();
      context.translate(x + offset, y);
      context.rotate(angle);
      context.globalAlpha = alpha;
      context.fillStyle = color;
      context.beginPath();
      context.ellipse(0, 0, radiusX, radiusY, 0, 0, TAU);
      context.fill();
      context.restore();
    }
  };
  for (let i = 0; i < 110; i++) {
    dab(
      palette.dabs[Math.floor(random() * palette.dabs.length)],
      0.22 + random() * 0.36,
      4 + random() * 8,
      2 + random() * 4.5
    );
  }
  for (let i = 0; i < 34; i++) {
    dab(palette.glint, 0.22 + random() * 0.25, 2 + random() * 3.5, 1 + random() * 2);
  }
  for (let i = 0; i < 24; i++) {
    dab(palette.hollow, 0.25 + random() * 0.3, 5 + random() * 7, 3 + random() * 4);
  }
  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      autoGenerateMipmaps: true,
      addressModeU: 'repeat',
      addressModeV: 'repeat'
    })
  });
}

/** Vertical, wavy fig-bark ridges for the trunk and limbs. */
function makeBarkTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  context.fillStyle = '#725438';
  context.fillRect(0, 0, size, size);
  const random = seededRandom(431);
  for (let i = 0; i < 58; i++) {
    const startX = random() * size;
    const light = random() > 0.52;
    context.strokeStyle = light
      ? 'rgba(170, 135, 92, 0.26)'
      : 'rgba(55, 37, 22, 0.3)';
    context.lineWidth = 1 + random() * 2.6;
    context.beginPath();
    let x = startX;
    for (let y = -12; y <= size + 12; y += 14) {
      x += (random() - 0.5) * 5.5;
      if (y === -12) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.stroke();
  }
  for (let i = 0; i < 6; i++) {
    const cx = random() * size;
    const cy = random() * size;
    context.strokeStyle = 'rgba(48, 32, 19, 0.38)';
    context.lineWidth = 2;
    context.beginPath();
    context.ellipse(cx, cy, 4 + random() * 4, 2 + random() * 2, random() * Math.PI, 0, TAU);
    context.stroke();
    context.fillStyle = 'rgba(145, 111, 72, 0.18)';
    context.beginPath();
    context.ellipse(cx, cy, 2 + random() * 2, 1 + random(), 0, 0, TAU);
    context.fill();
  }
  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      autoGenerateMipmaps: true,
      addressModeU: 'repeat',
      addressModeV: 'repeat'
    })
  });
}

/** Unit quaternion turning +Y onto the unit direction vector. */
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

/** Adds a tapered limb between two points in the parent's local space. */
function addLimb(parent, start, end, startRadius, endRadius, material, radialSegments = 7) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-5) return null;
  const direction = { x: dx / length, y: dy / length, z: dz / length };
  const geometry = new CylinderGeometry({
    radiusTop: endRadius,
    radiusBottom: startRadius,
    height: length,
    radialSegments,
    heightSegments: 1
  });
  return new Mesh3D({
    label: 'fig-limb',
    geometry,
    material,
    position: {
      x: (start.x + end.x) / 2,
      y: (start.y + end.y) / 2,
      z: (start.z + end.z) / 2
    },
    quaternion: quaternionFromDirection(direction),
    castShadow: true,
    receiveShadow: true,
    parent
  });
}

/**
 * Builds a stylised, painterly fig tree in local space: base at the origin,
 * roughly 2.2 units tall and 2.4 wide. The gnarled trunk, buttress roots,
 * dangling aerial roots and ripe figs make it read as a fig tree rather than
 * a generic conifer.
 */
export function createFigTree() {
  const tree = new Container3D({ label: 'summit-fig-tree' });

  const barkMaterial = new Material3D({
    label: 'fig-bark',
    baseColorTexture: makeBarkTexture(),
    roughness: 0.94,
    metallic: 0
  });
  const darkBarkMaterial = new Material3D({
    label: 'fig-bark-dark',
    baseColor: '#5f452f',
    roughness: 0.96,
    metallic: 0
  });
  const foliagePalettes = [
    {
      base: '#30582d',
      dabs: ['#274a27', '#386631', '#47763a', '#223f22'],
      glint: '#6d964b',
      hollow: '#1d381e'
    },
    {
      base: '#416d34',
      dabs: ['#355c2c', '#4f803d', '#609146', '#2d5028'],
      glint: '#81a959',
      hollow: '#263f22'
    },
    {
      base: '#51803b',
      dabs: ['#436f33', '#649449', '#78a452', '#395e2d'],
      glint: '#96ba64',
      hollow: '#315029'
    }
  ];
  const foliageMaterials = foliagePalettes.map((palette, index) =>
    new Material3D({
      label: `fig-foliage-${index}`,
      baseColorTexture: makeFoliageTexture(palette, 701 + index * 53),
      roughness: 0.86,
      metallic: 0
    })
  );
  const mossMaterial = new Material3D({
    label: 'fig-mound',
    baseColor: '#615b3d',
    roughness: 0.98,
    metallic: 0
  });
  const rockMaterial = new Material3D({
    label: 'fig-rock',
    baseColor: '#8d897f',
    roughness: 0.92,
    metallic: 0
  });
  const figMaterial = new Material3D({
    label: 'fig-fruit',
    baseColor: '#7a355c',
    roughness: 0.48,
    metallic: 0
  });
  const figLightMaterial = new Material3D({
    label: 'fig-fruit-ripe',
    baseColor: '#9a4a6a',
    roughness: 0.45,
    metallic: 0
  });
  const moundGeometry = new SphereGeometry({ radius: 1, widthSegments: 12, heightSegments: 6 });

  // Low mossy/earthy mound and two rocks ground the roots in the summit snow.
  new Mesh3D({
    label: 'fig-root-mound',
    geometry: moundGeometry,
    material: mossMaterial,
    position: { x: 0, y: 0.015, z: 0 },
    scale: { x: 0.46, y: 0.11, z: 0.42 },
    castShadow: false,
    receiveShadow: true,
    parent: tree
  });
  new Mesh3D({
    label: 'fig-rock',
    geometry: moundGeometry,
    material: rockMaterial,
    position: { x: -0.36, y: 0.02, z: 0.14 },
    scale: { x: 0.15, y: 0.075, z: 0.12 },
    rotation: { x: 0.1, y: 0.7, z: 0.12 },
    castShadow: true,
    receiveShadow: true,
    parent: tree
  });
  new Mesh3D({
    label: 'fig-rock',
    geometry: moundGeometry,
    material: rockMaterial,
    position: { x: 0.3, y: 0.01, z: -0.2 },
    scale: { x: 0.1, y: 0.055, z: 0.09 },
    rotation: { x: 0.2, y: 1.4, z: -0.08 },
    castShadow: true,
    receiveShadow: true,
    parent: tree
  });

  // Buttress roots flare out from the base into the mound.
  const rootAngles = [-2.65, -1.55, -0.45, 0.72, 1.65, 2.5];
  const rootLengths = [0.38, 0.34, 0.42, 0.35, 0.36, 0.31];
  rootAngles.forEach((angle, index) => {
    const length = rootLengths[index];
    addLimb(
      tree,
      { x: 0.02, y: 0.19, z: 0.01 },
      { x: Math.cos(angle) * length, y: -0.035, z: Math.sin(angle) * length },
      index % 2 === 0 ? 0.075 : 0.065,
      0.022,
      darkBarkMaterial,
      6
    );
  });

  // Slightly twisted, stacked trunk segments.
  addLimb(tree, { x: 0.0, y: -0.04, z: 0.0 }, { x: 0.065, y: 0.38, z: 0.025 }, 0.17, 0.13, barkMaterial, 10);
  addLimb(tree, { x: 0.065, y: 0.37, z: 0.025 }, { x: -0.03, y: 0.78, z: -0.015 }, 0.132, 0.102, barkMaterial, 9);
  addLimb(tree, { x: -0.03, y: 0.77, z: -0.015 }, { x: 0.02, y: 1.07, z: 0.01 }, 0.104, 0.083, barkMaterial, 8);
  // A rounded burl breaks up the lower trunk silhouette.
  new Mesh3D({
    label: 'fig-burl',
    geometry: moundGeometry,
    material: darkBarkMaterial,
    position: { x: 0.12, y: 0.43, z: 0.06 },
    scale: { x: 0.145, y: 0.16, z: 0.135 },
    castShadow: true,
    receiveShadow: true,
    parent: tree
  });

  // Spreading main limbs with forked secondary branches and small twigs.
  addLimb(tree, { x: -0.01, y: 0.93, z: 0.0 }, { x: -0.62, y: 1.39, z: 0.13 }, 0.072, 0.034, barkMaterial, 7);
  addLimb(tree, { x: -0.33, y: 1.17, z: 0.075 }, { x: -0.8, y: 1.34, z: -0.19 }, 0.044, 0.019, barkMaterial, 6);
  addLimb(tree, { x: -0.58, y: 1.37, z: 0.12 }, { x: -0.95, y: 1.48, z: 0.05 }, 0.03, 0.012, barkMaterial, 5);
  addLimb(tree, { x: -0.08, y: 1.36, z: 0.04 }, { x: -0.38, y: 1.54, z: 0.34 }, 0.034, 0.014, barkMaterial, 5);

  addLimb(tree, { x: 0.02, y: 0.95, z: 0.0 }, { x: 0.57, y: 1.43, z: -0.1 }, 0.072, 0.033, barkMaterial, 7);
  addLimb(tree, { x: 0.33, y: 1.21, z: -0.06 }, { x: 0.85, y: 1.36, z: 0.17 }, 0.042, 0.018, barkMaterial, 6);
  addLimb(tree, { x: 0.52, y: 1.4, z: -0.09 }, { x: 0.92, y: 1.5, z: -0.17 }, 0.028, 0.011, barkMaterial, 5);
  addLimb(tree, { x: 0.2, y: 1.3, z: 0.04 }, { x: 0.38, y: 1.57, z: 0.36 }, 0.03, 0.013, barkMaterial, 5);

  addLimb(tree, { x: -0.01, y: 0.91, z: 0.0 }, { x: -0.12, y: 1.57, z: -0.52 }, 0.06, 0.029, barkMaterial, 7);
  addLimb(tree, { x: -0.06, y: 1.28, z: -0.26 }, { x: -0.32, y: 1.46, z: -0.64 }, 0.034, 0.016, barkMaterial, 5);
  addLimb(tree, { x: 0.01, y: 1.03, z: 0.0 }, { x: 0.16, y: 1.41, z: 0.49 }, 0.055, 0.027, barkMaterial, 6);
  addLimb(tree, { x: 0.06, y: 1.24, z: 0.24 }, { x: 0.37, y: 1.35, z: 0.51 }, 0.034, 0.015, barkMaterial, 5);
  addLimb(tree, { x: 0.0, y: 1.05, z: 0.0 }, { x: 0.04, y: 1.66, z: -0.03 }, 0.066, 0.028, barkMaterial, 7);

  // Aerial roots dangling from the wide limbs: a recognisable fig-tree detail.
  addLimb(tree, { x: -0.62, y: 1.35, z: 0.13 }, { x: -0.67, y: 0.76, z: 0.17 }, 0.021, 0.01, darkBarkMaterial, 5);
  addLimb(tree, { x: 0.57, y: 1.39, z: -0.1 }, { x: 0.62, y: 0.71, z: -0.13 }, 0.02, 0.009, darkBarkMaterial, 5);
  addLimb(tree, { x: -0.12, y: 1.52, z: -0.49 }, { x: -0.17, y: 0.93, z: -0.53 }, 0.018, 0.009, darkBarkMaterial, 5);
  addLimb(tree, { x: 0.16, y: 1.37, z: 0.47 }, { x: 0.14, y: 0.88, z: 0.45 }, 0.017, 0.008, darkBarkMaterial, 5);

  // Broad, layered umbrella crown: overlapping flattened mottled clusters.
  const leafGeometry = new SphereGeometry({ radius: 1, widthSegments: 11, heightSegments: 7 });
  const crown = new Container3D({ label: 'fig-crown', parent: tree });
  const clusters = [
    { pos: [0.02, 1.84, -0.04], scale: [0.76, 0.4, 0.68], mat: 0, rot: [0.1, 0.2, -0.08] },
    { pos: [-0.6, 1.64, 0.06], scale: [0.59, 0.32, 0.54], mat: 1, rot: [-0.08, 0.6, 0.12] },
    { pos: [0.56, 1.69, -0.08], scale: [0.62, 0.34, 0.56], mat: 1, rot: [0.12, 1.1, 0.05] },
    { pos: [-0.18, 1.61, 0.43], scale: [0.53, 0.3, 0.48], mat: 2, rot: [0.16, 1.6, -0.1] },
    { pos: [0.18, 1.75, -0.45], scale: [0.56, 0.31, 0.49], mat: 0, rot: [-0.12, 2.0, 0.08] },
    { pos: [-0.89, 1.51, 0.02], scale: [0.35, 0.22, 0.32], mat: 2, rot: [0.05, 0.4, 0.1] },
    { pos: [0.9, 1.53, 0.06], scale: [0.36, 0.22, 0.32], mat: 2, rot: [0.08, 1.3, -0.06] },
    { pos: [0.02, 2.07, -0.06], scale: [0.46, 0.25, 0.42], mat: 2, rot: [-0.06, 0.7, 0.04] },
    { pos: [0.34, 1.47, 0.3], scale: [0.37, 0.22, 0.34], mat: 1, rot: [0.1, 2.2, 0.08] }
  ];
  for (const cluster of clusters) {
    new Mesh3D({
      label: 'fig-foliage',
      geometry: leafGeometry,
      material: foliageMaterials[cluster.mat],
      position: { x: cluster.pos[0], y: cluster.pos[1], z: cluster.pos[2] },
      scale: { x: cluster.scale[0], y: cluster.scale[1], z: cluster.scale[2] },
      rotation: { x: cluster.rot[0], y: cluster.rot[1], z: cluster.rot[2] },
      castShadow: true,
      receiveShadow: true,
      parent: crown
    });
  }

  // A handful of ripe figs hanging just under the canopy edge.
  const figGeometry = new SphereGeometry({ radius: 1, widthSegments: 8, heightSegments: 6 });
  const figs = [
    { pos: [-0.5, 1.24, 0.29], mat: figMaterial, scale: 1.15 },
    { pos: [0.42, 1.26, 0.3], mat: figLightMaterial, scale: 1.05 },
    { pos: [-0.86, 1.23, 0.06], mat: figLightMaterial, scale: 1.0 },
    { pos: [0.84, 1.24, -0.02], mat: figMaterial, scale: 1.15 },
    { pos: [-0.14, 1.22, 0.44], mat: figMaterial, scale: 1.05 },
    { pos: [0.24, 1.25, 0.4], mat: figLightMaterial, scale: 0.95 },
    { pos: [-0.34, 1.28, -0.34], mat: figMaterial, scale: 0.95 }
  ];
  for (const fig of figs) {
    const [x, y, z] = fig.pos;
    addLimb(
      tree,
      { x, y: y + 0.24, z },
      { x, y: y + 0.04, z },
      0.012,
      0.008,
      darkBarkMaterial,
      5
    );
    new Mesh3D({
      label: 'fig-fruit',
      geometry: figGeometry,
      material: fig.mat,
      position: { x, y, z },
      scale: { x: 0.078 * fig.scale, y: 0.104 * fig.scale, z: 0.078 * fig.scale },
      castShadow: true,
      receiveShadow: false,
      parent: tree
    });
  }

  return tree;
}

