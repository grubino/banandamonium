import { Application, CanvasSource, Texture } from 'pixi.js';
import {
  Container3D,
  CylinderGeometry,
  DirectionalLight,
  Geometry3D,
  Material3D,
  Mesh3D,
  Sphere,
  Sprite3D,
  TorusGeometry,
  Vector3,
  View3D
} from '@pixi/3d';
import { OrbitCamera } from '@pixi/3d/extras';
import {
  BASE_GROUND_RADIUS,
  CAMP_GROUND_Y,
  CAMP_SLOT_LIFT,
  MOUNTAIN_RADIUS,
  SUMMIT_RING_RADIUS,
  WORLD_RADIUS,
  buildTerrainGeometryData,
  buildTrailGeometryData,
  terrainLayerCoordinateAtV
} from './board-layout-3d.js';
import { createProceduralMonkeyAssets, MonkeyView } from './monkey-model.js';
import { createRiggedMonkeyAssets, RiggedMonkeyView } from './rigged-monkey-model.js';
import { RIGGED_MONKEY_MODELS } from './monkey-model-configs.js';
import { DiceTray } from './dice-scene.js';

const TAU = Math.PI * 2;
const BACKGROUND = 0xcfe7fa;

function colorToCss(color) {
  return `#${Number(color).toString(16).padStart(6, '0')}`;
}

function parseColor(color) {
  if (typeof color === 'number') {
    return { r: (color >> 16) & 255, g: (color >> 8) & 255, b: color & 255 };
  }
  const hex = String(color).replace('#', '');
  const value = parseInt(hex, 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function mixColors(a, b, amount) {
  const ca = parseColor(a);
  const cb = parseColor(b);
  const r = Math.round(ca.r + (cb.r - ca.r) * amount);
  const g = Math.round(ca.g + (cb.g - ca.g) * amount);
  const bl = Math.round(ca.b + (cb.b - ca.b) * amount);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function clampByte(value) {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

function smoothstep(edge0, edge1, value) {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function hash2(ix, iy, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Value noise that wraps cleanly in X and Y so textures stay seamless. */
function periodicNoise(x, y, periodX, periodY, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const px0 = ((x0 % periodX) + periodX) % periodX;
  const px1 = (px0 + 1) % periodX;
  const py0 = ((y0 % periodY) + periodY) % periodY;
  const py1 = (py0 + 1) % periodY;
  const a = hash2(px0, py0, seed);
  const b = hash2(px1, py0, seed);
  const c = hash2(px0, py1, seed);
  const d = hash2(px1, py1, seed);
  const top = a + (b - a) * sx;
  const bottom = c + (d - c) * sx;
  return top + (bottom - top) * sy;
}

function fbm(x, y, periodX, periodY, seed, octaves = 2) {
  let value = 0;
  let amplitude = 0.5;
  let norm = 0;
  let fx = x;
  let fy = y;
  let px = periodX;
  let py = periodY;
  for (let o = 0; o < octaves; o++) {
    value += amplitude * periodicNoise(fx, fy, px, py, seed + o * 31);
    norm += amplitude;
    amplitude *= 0.5;
    fx *= 2;
    fy *= 2;
    px *= 2;
    py *= 2;
  }
  return value / norm;
}

function mixRgb(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];
}

function makeTerrainTexture(layerColors) {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const palette = layerColors && layerColors.length >= 5
    ? layerColors
    : ['#aa6655', '#afafaf', '#abbf44', '#23421f', '#ab8942'];
  const rock = parseColor('#8b7d69');
  const layerRgb = [];
  for (let layer = 0; layer < 5; layer++) {
    const base = parseColor(palette[layer % palette.length]);
    const mixed = mixRgb(
      [base.r, base.g, base.b],
      [rock.r, rock.g, rock.b],
      0.42
    );
    // Warm storybook grade: gently lift and warm each band.
    layerRgb.push([
      Math.min(255, mixed[0] * 1.06 + 6),
      Math.min(255, mixed[1] * 1.03 + 4),
      Math.min(255, mixed[2] * 0.96 + 2)
    ]);
  }
  const snow = [247, 250, 255];
  const snowShade = [205, 221, 240];
  const image = context.createImageData(size, size);
  const data = image.data;
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      // UV v runs from summit (0) to base (1). Wobble keeps band borders
      // organic while staying seamless around the mountain (periodic in u).
      const wobble =
        (periodicNoise(u * 6, 0.37, 6, 1, 101) - 0.5) * 0.10 +
        (periodicNoise(u * 14, 0.61, 14, 1, 131) - 0.5) * 0.028;
      const maxBand = terrainLayerCoordinateAtV(0) - 1e-4;
      const band = Math.max(0, Math.min(maxBand, terrainLayerCoordinateAtV(v) + wobble));
      const bandIndex = Math.floor(band);
      const frac = band - bandIndex;
      const layer = Math.min(4, bandIndex);
      let color = layerRgb[layer];
      if (frac < 0.11 && layer > 0) {
        color = mixRgb(color, layerRgb[layer - 1], 1 - smoothstep(0, 0.11, frac));
      } else if (frac > 0.89 && layer < 4) {
        color = mixRgb(color, layerRgb[layer + 1], smoothstep(0.89, 1, frac));
      }
      const mottle = fbm(u * 7, v * 7, 7, 7, 211, 2);
      const brush = periodicNoise(u * 26, v * 34, 26, 34, 307);
      const grain = hash2(x, y, 409) - 0.5;
      const strata = Math.sin(band * 58 + mottle * 6.5);
      const light = 0.90 + mottle * 0.20 + (brush - 0.5) * 0.11 +
        grain * 0.055 + strata * 0.02;
      let r = color[0] * light;
      let g = color[1] * light;
      let b = color[2] * light;
      // Soft darker crease where two layer bands meet.
      const seam = 1 - smoothstep(0, 0.032, Math.min(frac, 1 - frac));
      if (seam > 0) {
        const dark = 1 - seam * 0.16;
        r *= dark;
        g *= dark;
        b *= dark;
      }
      // Organic snow cap near the summit.
      const snowEdge = (SUMMIT_RING_RADIUS / MOUNTAIN_RADIUS) * 0.86 +
        (periodicNoise(u * 4, 0.23, 4, 1, 503) - 0.5) * 0.065;
      const snowAmount = 1 - smoothstep(snowEdge - 0.025, snowEdge + 0.045, v);
      if (snowAmount > 0) {
        const shade = Math.max(0, Math.min(1, (0.55 - mottle) * 0.7));
        const snowColor = mixRgb(snow, snowShade, shade);
        const snowLight = 0.97 + brush * 0.06;
        r = r * (1 - snowAmount) + snowColor[0] * snowLight * snowAmount;
        g = g * (1 - snowAmount) + snowColor[1] * snowLight * snowAmount;
        b = b * (1 - snowAmount) + snowColor[2] * snowLight * snowAmount;
      }
      const index = (y * size + x) * 4;
      data[index] = clampByte(r);
      data[index + 1] = clampByte(g);
      data[index + 2] = clampByte(b);
      data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true })
  });
}

function makeTrailTexture() {
  const width = 256;
  const height = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const image = context.createImageData(width, height);
  const data = image.data;
  const base = parseColor('#f0e4c6');
  const warm = parseColor('#d8c199');
  const edge = parseColor('#b69b73');
  const light = parseColor('#fff8e6');
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const mottle = fbm(u * 5, v * 18, 5, 18, 601, 2);
      const grain = periodicNoise(u * 32, v * 96, 32, 96, 617);
      let color = mixRgb(
        [base.r, base.g, base.b],
        [warm.r, warm.g, warm.b],
        Math.max(0, (mottle - 0.32) * 0.85)
      );
      const ridge = Math.sin(v * Math.PI * 2 * 26 + mottle * 4) * 0.5 + 0.5;
      color = mixRgb(
        color,
        [light.r, light.g, light.b],
        ridge * 0.055 + Math.max(0, grain - 0.5) * 0.10
      );
      const edgeDist = Math.min(u, 1 - u);
      const edgeAmount = 1 - smoothstep(0, 0.18, edgeDist);
      color = mixRgb(
        color,
        [edge.r, edge.g, edge.b],
        edgeAmount * (0.36 + (mottle - 0.5) * 0.18)
      );
      const shade = 0.97 + (grain - 0.5) * 0.06;
      const index = (y * width + x) * 4;
      data[index] = clampByte(color[0] * shade);
      data[index + 1] = clampByte(color[1] * shade);
      data[index + 2] = clampByte(color[2] * shade);
      data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true })
  });
}

function makeGroundTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  const data = image.data;
  const base = parseColor('#84966c');
  const sunny = parseColor('#9ca97a');
  const shaded = parseColor('#6e8160');
  const dirt = parseColor('#96886c');
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const broad = fbm(u * 4, v * 4, 4, 4, 701, 2);
      const fine = periodicNoise(u * 18, v * 18, 18, 18, 733);
      const speck = hash2(x, y, 751);
      let color = mixRgb(
        [base.r, base.g, base.b],
        [sunny.r, sunny.g, sunny.b],
        Math.max(0, (broad - 0.44) * 1.35)
      );
      color = mixRgb(
        color,
        [shaded.r, shaded.g, shaded.b],
        Math.max(0, (0.48 - broad) * 1.25)
      );
      const dirtNoise = fbm(u * 3 + 11, v * 3 + 7, 3, 3, 769, 2);
      color = mixRgb(
        color,
        [dirt.r, dirt.g, dirt.b],
        Math.max(0, (dirtNoise - 0.57) * 1.2) * 0.55
      );
      const shade = 0.94 + (fine - 0.5) * 0.13 + (speck - 0.5) * 0.06;
      const index = (y * size + x) * 4;
      data[index] = clampByte(color[0] * shade);
      data[index + 1] = clampByte(color[1] * shade);
      data[index + 2] = clampByte(color[2] * shade);
      data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true })
  });
}

function makeMarkerTexture(label, color) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, size, size);
  context.beginPath();
  context.arc(size / 2, size / 2, size * 0.43, 0, TAU);
  context.fillStyle = colorToCss(color);
  context.fill();
  context.lineWidth = 8;
  context.strokeStyle = '#ffffff';
  context.stroke();
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const text = String(label);
  const compact = text.length > 2;
  context.font = `bold ${compact ? 36 : 54}px sans-serif`;
  context.fillText(text, size / 2, size / 2 + 2);
  return new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true })
  });
}

function buildPreviewRibbonData(points, width = 0.2) {
  const halfWidth = width / 2;
  const lift = 0.09;
  const positions = new Float32Array(points.length * 2 * 3);
  const normals = new Float32Array(points.length * 2 * 3);
  const uvs = new Float32Array(points.length * 2 * 2);
  const indices = new Uint32Array((points.length - 1) * 6);
  for (let i = 0; i < points.length; i++) {
    const previous = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    let dx = next.x - previous.x;
    let dz = next.z - previous.z;
    const length = Math.hypot(dx, dz) || 1;
    dx /= length;
    dz /= length;
    const rightX = -dz;
    const rightZ = dx;
    const point = points[i];
    const left = i * 2;
    const right = left + 1;
    positions[left * 3] = point.x - rightX * halfWidth;
    positions[left * 3 + 1] = point.y + lift;
    positions[left * 3 + 2] = point.z - rightZ * halfWidth;
    positions[right * 3] = point.x + rightX * halfWidth;
    positions[right * 3 + 1] = point.y + lift;
    positions[right * 3 + 2] = point.z + rightZ * halfWidth;
    normals[left * 3 + 1] = 1;
    normals[right * 3 + 1] = 1;
    uvs[left * 2] = 0;
    uvs[left * 2 + 1] = i / Math.max(1, points.length - 1);
    uvs[right * 2] = 1;
    uvs[right * 2 + 1] = i / Math.max(1, points.length - 1);
  }
  let offset = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const l0 = i * 2;
    const r0 = l0 + 1;
    const l1 = l0 + 2;
    const r1 = l0 + 3;
    indices[offset++] = l0;
    indices[offset++] = r0;
    indices[offset++] = l1;
    indices[offset++] = r0;
    indices[offset++] = r1;
    indices[offset++] = l1;
  }
  return {
    positions,
    normals,
    uvs,
    indices
  };
}

export class BoardScene {
  constructor({ settings, layout, playerColors, playerId, maxStack, modelUrls }) {
    this.settings = settings;
    this.layout = layout;
    this.playerColors = playerColors;
    this.playerId = playerId;
    this.maxStack = maxStack;
    this.modelUrls = modelUrls || {};
    this.onPieceTap = null;
    this.onUpdate = null;
    this.monkeys = [];
    this.markerObjects = [];
    this.previewObjects = [];
    this.selectionMaterials = new Map();
    this.userOrbited = false;
    this.selectionView = null;
    this.selectionTime = 0;
  }

  async init({ canvas, width, height }) {
    this.app = new Application();
    await this.app.init({
      canvas,
      width,
      height,
      background: BACKGROUND,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
      preference: 'webgl'
    });
    this.view3d = new View3D({
      width,
      height,
      autoResize: true,
      background: BACKGROUND,
      shadowQuality: 'medium',
      shadowFilter: 'pcf',
      toneMapping: 'aces',
      exposure: 1.06,
      fog: { type: 'linear', color: BACKGROUND, near: 34, far: 112 },
      environment: {
        skyColor: 0xf8fbff,
        groundColor: 0x8a7457,
        intensity: 1.0
      }
    });
    this.view3d.camera.fov = 38;
    // Keep the near plane as far out as the orbit limits allow: a tiny near
    // plane ruins depth precision and makes close surfaces flicker through
    // each other.
    this.view3d.camera.near = 1;
    this.view3d.camera.far = 180;
    this.app.stage.addChild(this.view3d);
    this.root = this.view3d.root;
    this.diceTray = new DiceTray({
      app: this.app,
      screenWidth: width,
      screenHeight: height
    });
    this.monkeyAssets = null;
    for (const config of RIGGED_MONKEY_MODELS) {
      const url = this.modelUrls[config.urlKey];
      if (!url) continue;
      try {
        this.monkeyAssets = await createRiggedMonkeyAssets(this.playerColors, url, config);
        break;
      } catch (error) {
        console.warn(`Could not load ${config.urlKey} model, trying next fallback`, error);
      }
    }
    if (!this.monkeyAssets) {
      this.monkeyAssets = createProceduralMonkeyAssets(this.playerColors);
    }
    this._buildBoard();
    this._setupCamera();
    this._setupInputGuards();

    this.app.ticker.add(ticker => {
      const dtMs = ticker.deltaMS;
      if (this.orbit) this.orbit.update(ticker);
      for (const monkey of this.monkeys) monkey.update(dtMs);
      this._updateSelection(dtMs);
      if (this.diceTray) this.diceTray.update(dtMs);
      if (this.onUpdate) this.onUpdate(dtMs);
    });

    this._onWindowResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w > 0 && h > 0) {
        this.app.renderer.resize(w, h);
        this.diceTray.resize(w, h);
        this._fitCamera(!this.userOrbited);
      }
    };
    window.addEventListener('resize', this._onWindowResize);
    return this;
  }

  _buildBoard() {
    const terrainData = buildTerrainGeometryData();
    this.terrainTexture = makeTerrainTexture(this.settings.layerColors);
    const terrainMaterial = new Material3D({
      baseColorTexture: this.terrainTexture,
      roughness: 0.92,
      metallic: 0
    });
    new Mesh3D({
      label: 'mountain',
      geometry: new Geometry3D(terrainData),
      material: terrainMaterial,
      castShadow: true,
      receiveShadow: true,
      parent: this.root
    });

    const groundGeometry = new CylinderGeometry({
      radiusTop: BASE_GROUND_RADIUS,
      radiusBottom: BASE_GROUND_RADIUS + 0.4,
      height: 0.6,
      radialSegments: 64
    });
    this.groundTexture = makeGroundTexture();
    new Mesh3D({
      label: 'ground',
      geometry: groundGeometry,
      material: new Material3D({
        baseColorTexture: this.groundTexture,
        roughness: 0.98,
        metallic: 0
      }),
      position: { x: 0, y: -0.3, z: 0 },
      castShadow: false,
      receiveShadow: true,
      parent: this.root
    });

    const trailData = buildTrailGeometryData();
    this.trailTexture = makeTrailTexture();
    new Mesh3D({
      label: 'trail',
      geometry: new Geometry3D(trailData),
      material: new Material3D({
        baseColorTexture: this.trailTexture,
        roughness: 0.88,
        metallic: 0,
        doubleSided: true
      }),
      castShadow: false,
      receiveShadow: true,
      parent: this.root
    });

    const padHeight = 0.07;
    const padGeometry = new CylinderGeometry({
      radiusTop: 0.21,
      radiusBottom: 0.23,
      height: padHeight,
      radialSegments: 12
    });
    const palette = this.settings.layerColors || [];
    const layerPadMaterials = [0, 1, 2, 3, 4].map(index => {
      const tint = palette[index] !== undefined
        ? mixColors(palette[index], '#2d251d', 0.62)
        : '#493b2e';
      return new Material3D({
        baseColor: tint,
        roughness: 0.85
      });
    });
    const summitPadHeight = 0.1;
    const summitPadGeometry = new CylinderGeometry({
      radiusTop: 0.42,
      radiusBottom: 0.46,
      height: summitPadHeight,
      radialSegments: 20
    });
    const summitPadMaterial = new Material3D({ baseColor: 0xf5f8fc, roughness: 0.7 });

    // Each pad is tilted to the trail's surface normal so its top face stays
    // parallel to the sloped ribbon instead of being cut by it. The pad's top
    // face passes through `info.position`, so its centre sits half a height
    // below that point along the normal.
    const layers = this.layout.layers;
    for (let layer = 0; layer < layers.length; layer++) {
      for (let index = 0; index < layers[layer].length; index++) {
        const info = this.layout.placeInfo(layer, index);
        const normal = info.surfaceNormal;
        const height = layer >= 5 ? summitPadHeight : padHeight;
        new Mesh3D({
          geometry: layer >= 5 ? summitPadGeometry : padGeometry,
          material: layer >= 5 ? summitPadMaterial : layerPadMaterials[layer],
          position: {
            x: info.position.x - normal.x * (height / 2),
            y: info.position.y - normal.y * (height / 2),
            z: info.position.z - normal.z * (height / 2)
          },
          quaternion: info.padQuaternion,
          castShadow: false,
          receiveShadow: true,
          parent: this.root
        });
      }
    }

    const campPadGeometry = new CylinderGeometry({
      radiusTop: 1.52,
      radiusBottom: 1.64,
      height: 0.08,
      radialSegments: 32
    });
    const campSlotHeight = 0.05;
    const campSlotGeometry = new CylinderGeometry({
      radiusTop: 0.19,
      radiusBottom: 0.21,
      height: campSlotHeight,
      radialSegments: 10
    });
    const campSlotMaterial = new Material3D({ baseColor: 0x46382b, roughness: 0.9 });
    for (let color = 0; color < this.layout.playerCount; color++) {
      const center = this.layout.campCenter(color);
      const playerColor = this.playerColors[color % this.playerColors.length];
      new Mesh3D({
        geometry: campPadGeometry,
        material: new Material3D({
          baseColor: mixColors(playerColor, '#4a3d2e', 0.35),
          roughness: 0.86
        }),
        position: { x: center.x, y: CAMP_GROUND_Y - 0.04, z: center.z },
        castShadow: false,
        receiveShadow: true,
        parent: this.root
      });
      for (let slot = 0; slot < 7; slot++) {
        const position = this.layout.campPosition(color, 7 + slot);
        new Mesh3D({
          geometry: campSlotGeometry,
          material: campSlotMaterial,
          position: {
            x: position.x,
            // The slot tops sit just proud of the camp pad top instead of
            // coplanar with it, avoiding z-fighting with the platform.
            y: CAMP_GROUND_Y + CAMP_SLOT_LIFT - campSlotHeight / 2,
            z: position.z
          },
          castShadow: false,
          receiveShadow: true,
          parent: this.root
        });
      }
    }

    this._addLights();
    this._createSharedSceneObjects();
  }

  _addLights() {
    const sun = new DirectionalLight({
      color: 0xfff0d2,
      intensity: 2.8,
      castShadow: true,
      shadow: { bias: 0.0015, normalBias: 0.05 }
    });
    sun.position.set(-8, 16, 10);
    sun.lookAt({ x: 0, y: 1.8, z: 0 });
    this.root.addChild(sun);

    const fill = new DirectionalLight({
      color: 0xa9c9f2,
      intensity: 0.65
    });
    fill.position.set(9, 6, -10);
    fill.lookAt({ x: 0, y: 1.5, z: 0 });
    this.root.addChild(fill);
  }

  _createSharedSceneObjects() {
    this.markerRoot = new Container3D({ label: 'markers', parent: this.root });
    this.previewRoot = new Container3D({ label: 'previews', parent: this.root });
    this.selectionGeometry = new TorusGeometry({
      radius: 0.62,
      tube: 0.055,
      radialSegments: 8,
      tubularSegments: 28
    });
    this.selectionRing = new Mesh3D({
      label: 'selection-ring',
      geometry: this.selectionGeometry,
      material: this._selectionMaterial(this.playerColors[0]),
      rotation: { x: Math.PI / 2, y: 0, z: 0 },
      castShadow: false,
      visible: false,
      parent: this.root
    });
  }

  _setupCamera() {
    this.cameraTarget = { x: 0, y: 0.3, z: 0 };
    this.cameraPolar = 0.95;
    this._fitCamera(true);
  }

  _fitCamera(resetPosition) {
    const width = this.app.screen.width || this.settings.width;
    const height = this.app.screen.height || this.settings.height;
    const aspect = Math.max(0.35, width / height);
    const fov = (this.view3d.camera.fov * Math.PI) / 180;
    const tanHalf = Math.tan(fov / 2);
    const horizontalDistance =
      (WORLD_RADIUS * 1.08) / (tanHalf * aspect);
    const verticalDistance =
      (WORLD_RADIUS * Math.cos(this.cameraPolar) * 1.13 + 2.8) / tanHalf;
    const distance = Math.max(20, horizontalDistance, verticalDistance);
    const radius = distance * Math.sin(this.cameraPolar);
    if (resetPosition) {
      this.view3d.camera.position.set(
        this.cameraTarget.x,
        this.cameraTarget.y + distance * Math.cos(this.cameraPolar),
        this.cameraTarget.z + radius
      );
      this.view3d.camera.lookAt(this.cameraTarget);
    }
    if (this.orbit) this.orbit.destroy();
    this.orbit = new OrbitCamera({
      view: this.view3d,
      target: this.cameraTarget,
      enableDamping: true,
      enablePan: false,
      enableZoom: true,
      autoUpdate: false,
      minDistance: Math.max(15, distance * 0.55),
      maxDistance: Math.max(54, distance * 1.6),
      minPolarAngle: 0.32,
      maxPolarAngle: 1.12
    });
    this.orbit.update();
  }

  _setupInputGuards() {
    const markOrbited = event => {
      if (event.buttons) this.userOrbited = true;
    };
    this.app.canvas.addEventListener('pointermove', markOrbited);
    this.app.canvas.addEventListener('wheel', () => { this.userOrbited = true; }, { passive: true });
  }

  _selectionMaterial(color) {
    if (!this.selectionMaterials.has(color)) {
      this.selectionMaterials.set(color, new Material3D({
        baseColor: color,
        roughness: 0.45,
        metallic: 0,
        emissive: { color, strength: 0.55 }
      }));
    }
    return this.selectionMaterials.get(color);
  }

  setSelection(view) {
    this.selectionView = view;
    if (!view) {
      this.selectionRing.visible = false;
      return;
    }
    const color = this.playerColors[view.bananaData.color % this.playerColors.length];
    this.selectionRing.material = this._selectionMaterial(color);
    this.selectionRing.visible = true;
    this._updateSelection(0);
  }

  _updateSelection(dtMs) {
    if (!this.selectionRing || !this.selectionRing.visible || !this.selectionView) return;
    this.selectionTime += dtMs / 1000;
    const view = this.selectionView;
    this.selectionRing.position.set(
      view.position.x,
      view.position.y + 0.1,
      view.position.z
    );
    const pulse = 1 + Math.sin(this.selectionTime * 5.5) * 0.06;
    this.selectionRing.scale.set(pulse);
  }

  setMarkers(markers) {
    this.clearMarkers();
    for (const marker of markers) {
      const position = marker.position;
      const root = new Container3D({
        position: { x: position.x, y: position.y, z: position.z }
      });
      const ringGeometry = new TorusGeometry({
        radius: 0.34,
        tube: 0.055,
        radialSegments: 6,
        tubularSegments: 20
      });
      const ringMaterial = new Material3D({
        baseColor: marker.color,
        roughness: 0.5,
        metallic: 0,
        emissive: { color: marker.color, strength: 0.45 }
      });
      const ring = new Mesh3D({
        geometry: ringGeometry,
        material: ringMaterial,
        rotation: { x: Math.PI / 2, y: 0, z: 0 },
        position: { x: 0, y: 0.08, z: 0 },
        castShadow: false
      });
      root.addChild(ring);

      // Keep the clickable label above piece height (including stacked
      // pieces) and connect it to the pad with a thin colored post.
      const stemGeometry = new CylinderGeometry({
        radiusTop: 0.022,
        radiusBottom: 0.022,
        height: 1.77,
        radialSegments: 6
      });
      const stemMaterial = new Material3D({
        baseColor: marker.color,
        roughness: 0.55,
        metallic: 0,
        emissive: { color: marker.color, strength: 0.35 }
      });
      const stem = new Mesh3D({
        geometry: stemGeometry,
        material: stemMaterial,
        position: { x: 0, y: 0.965, z: 0 },
        castShadow: false
      });
      root.addChild(stem);

      const texture = makeMarkerTexture(marker.label, marker.color);
      const sprite = new Sprite3D({
        texture,
        width: 1.08,
        height: 1.08,
        anchor: 0.5,
        billboardMode: 'spherical',
        alphaMode: 'mask',
        position: { x: 0, y: 2.35, z: 0 },
        eventMode: 'static',
        cursor: 'pointer'
      });
      sprite.on('pointertap', event => {
        if (event.stopPropagation) event.stopPropagation();
        marker.onClick();
      });
      root.addChild(sprite);
      this.markerRoot.addChild(root);
      this.markerObjects.push({ root, texture });
    }
  }

  clearMarkers() {
    for (const object of this.markerObjects) {
      this.markerRoot.removeChild(object.root);
      object.root.destroy({ children: true });
      object.texture.destroy(true);
    }
    this.markerObjects = [];
  }

  setPreviewPaths(pathArrays, color) {
    this.clearPreviewPaths();
    for (const points of pathArrays) {
      if (!points || points.length < 2) continue;
      const geometry = new Geometry3D(buildPreviewRibbonData(points));
      const material = new Material3D({
        baseColor: color,
        roughness: 0.55,
        metallic: 0,
        emissive: { color, strength: 0.45 },
        doubleSided: true
      });
      const mesh = new Mesh3D({
        label: 'move-preview',
        geometry,
        material,
        castShadow: false
      });
      this.previewRoot.addChild(mesh);
      this.previewObjects.push(mesh);
    }
  }

  clearPreviewPaths() {
    for (const mesh of this.previewObjects) {
      this.previewRoot.removeChild(mesh);
      mesh.destroy();
    }
    this.previewObjects = [];
  }

  createMonkey(color, monkeyId) {
    const view = this.monkeyAssets.source
      ? new RiggedMonkeyView({ color, monkeyId, assets: this.monkeyAssets })
      : new MonkeyView({ color, monkeyId, assets: this.monkeyAssets });
    return this.addMonkey(view);
  }

  addMonkey(view) {
    const isOwn = view.bananaData.color === this.playerId;
    view.root.interactiveChildren = false;
    if (isOwn) {
      view.root.eventMode = 'static';
      const hit = this.monkeyAssets.hitSphere || {
        center: { x: 0, y: 0.45, z: 0 },
        radius: 0.85
      };
      view.root.hitVolume = new Sphere(
        new Vector3(hit.center.x, hit.center.y, hit.center.z),
        hit.radius
      );
      view.root.cursor = 'pointer';
      view.root.on('pointertap', event => {
        if (event.stopPropagation) event.stopPropagation();
        if (this.onPieceTap) this.onPieceTap(view);
      });
    } else {
      // Opponents' pieces are not selectable and must not intercept clicks
      // aimed at markers, own pieces, or the terrain behind them.
      view.root.eventMode = 'none';
      view.root.hitVolume = null;
      view.root.cursor = null;
    }
    this.root.addChild(view.root);
    this.monkeys.push(view);
    return view;
  }

  removeMonkey(view) {
    const index = this.monkeys.indexOf(view);
    if (index !== -1) this.monkeys.splice(index, 1);
    if (view.root.parent) view.root.parent.removeChild(view.root);
    view.destroy();
  }

  beginDiceRoll(count) {
    this.diceTray.beginRoll(count);
  }

  finishDiceRoll(values, options = {}) {
    return this.diceTray.finishRoll(values, options);
  }

  showSettledDice(values) {
    this.diceTray.show(values);
  }

  cancelDiceRoll() {
    this.diceTray.cancelRoll();
  }

  hideDice() {
    this.diceTray.hide();
  }
}

