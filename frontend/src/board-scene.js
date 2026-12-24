import { Application, CanvasSource, Texture } from 'pixi.js';
import {
  Container3D,
  CylinderGeometry,
  DirectionalLight,
  FlatMaterial,
  Geometry3D,
  Material3D,
  Mesh3D,
  Sphere,
  SphereGeometry,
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
  TRAIL_TEXTURE_TILE_LENGTH,
  TRAIL_WIDTH,
  WORLD_RADIUS,
  buildTerrainGeometryData,
  buildTrailGeometryData,
  buildTrailPebbleGeometryData,
  buildTrailSkirtGeometryData,
  terrainHeightAt,
  terrainLayerCoordinateAtV
} from './board-layout-3d.js';
import { createProceduralMonkeyAssets, MonkeyView } from './monkey-model.js';
import { createRiggedMonkeyAssets, RiggedMonkeyView } from './rigged-monkey-model.js';
import { RIGGED_MONKEY_MODELS } from './monkey-model-configs.js';
import { DiceTray } from './dice-scene.js';
import { createFigTree } from './fig-tree.js';

const TAU = Math.PI * 2;
const BACKGROUND = 0xd7e2ea;
/**
 * Procedural sky gradient for the view background. The orbit camera looks
 * down at the mountain, so the visible backdrop sits mostly below the horizon:
 * the warm ground colour melts into the fog near the horizon while the upper
 * part of the view picks up soft daylight blue.
 */
const SKY = {
  skyColor: 0x3b8fe0,
  groundColor: 0xdfe9f0,
  intensity: 1
};
const FOG_COLOR = 0xd7e2ea;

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

/**
 * Tiled dirt trail texture. The canvas covers one vertical repeat of
 * TRAIL_TEXTURE_TILE_LENGTH world units along the path (v repeats, u clamps
 * across the width): warm trodden earth with a worn, dusty centre line, damp
 * dark edges, mottled clods, grit and scattered pebbles. With arc-length UVs
 * the texels keep a consistent size from the base to the summit.
 */
function makeTrailTexture() {
  const width = 128;
  const height = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const image = context.createImageData(width, height);
  const data = image.data;
  const dark = parseColor('#594330');
  const soil = parseColor('#7d5f42');
  const base = parseColor('#9a7850');
  const dry = parseColor('#bd9968');
  const worn = parseColor('#c9aa7c');
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      // Noise periods are integers along v so each tile wraps seamlessly.
      const broad = fbm(u * 2, v * 10, 2, 10, 601, 3);
      const clods = fbm(u * 5, v * 40, 5, 40, 617, 2);
      const grit = periodicNoise(u * 16, v * 128, 16, 128, 631);
      const speck = hash2(x, y, 647) - 0.5;
      let color = mixRgb(
        [soil.r, soil.g, soil.b],
        [base.r, base.g, base.b],
        smoothstep(0.34, 0.62, broad)
      );
      color = mixRgb(
        color,
        [dry.r, dry.g, dry.b],
        smoothstep(0.55, 0.78, clods) * 0.55
      );
      color = mixRgb(
        color,
        [dark.r, dark.g, dark.b],
        smoothstep(0.42, 0.18, broad) * 0.45
      );
      // A lighter, compacted foot-worn strip meanders down the middle.
      const fromCentre = Math.abs(u - 0.5) * 2;
      const wearWidth = 0.5 + (broad - 0.5) * 0.35;
      const wornAmount =
        (1 - smoothstep(0.08, wearWidth + 0.25, fromCentre)) *
        (0.45 + clods * 0.5);
      color = mixRgb(
        color,
        [worn.r, worn.g, worn.b],
        Math.max(0, Math.min(0.55, wornAmount * 0.5))
      );
      // Damp, darker soil along the irregular shoulders.
      const edgeDist = Math.min(u, 1 - u);
      const edgeSpan = Math.max(0.055, 0.15 + (clods - 0.5) * 0.055);
      const edgeAmount =
        (1 - smoothstep(0.015, edgeSpan, edgeDist)) *
        (0.7 + (broad - 0.5) * 0.3);
      color = mixRgb(
        color,
        [dark.r, dark.g, dark.b],
        Math.max(0, Math.min(0.88, edgeAmount))
      );
      const shade =
        0.94 + (clods - 0.5) * 0.07 + (grit - 0.5) * 0.11 + speck * 0.05;
      const index = (y * width + x) * 4;
      data[index] = clampByte(color[0] * shade);
      data[index + 1] = clampByte(color[1] * shade);
      data[index + 2] = clampByte(color[2] * shade);
      data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);

  // Scattered pebbles and clods drawn in world-proportional ellipses (the
  // texture is denser across than along the path) and wrapped across the
  // vertical seam so the tiling never shows a break.
  const random = seededRandom(653);
  const pxPerUnitX = (width - 1) / TRAIL_WIDTH;
  const pxPerUnitY = (height - 1) / TRAIL_TEXTURE_TILE_LENGTH;
  const fillWrapped = (cx, cy, rx, ry, style, alpha) => {
    context.save();
    context.globalAlpha = alpha;
    context.fillStyle = style;
    for (const offset of [0, -height, height]) {
      const y = cy + offset;
      if (y + ry < 0 || y - ry > height) continue;
      context.beginPath();
      context.ellipse(cx, y, rx, ry, 0, 0, TAU);
      context.fill();
    }
    context.restore();
  };
  for (let i = 0; i < 54; i++) {
    const u = 0.07 + random() * 0.86;
    const cx = u * (width - 1);
    const cy = random() * height;
    const radius = 0.009 + Math.pow(random(), 1.6) * 0.04;
    const rx = radius * pxPerUnitX;
    const ry = radius * pxPerUnitY;
    const light = random() < 0.45;
    const stoneColor = light ? '#b7a488' : '#6b5741';
    const alpha = light ? 0.35 + random() * 0.35 : 0.3 + random() * 0.3;
    // Soft contact shadow, then the stone body and a small top highlight.
    fillWrapped(cx + rx * 0.3, cy + ry * 0.45, rx * 1.15, ry * 1.15, '#3f3022', 0.25);
    fillWrapped(cx, cy, rx, ry, stoneColor, alpha);
    if (radius > 0.03) {
      fillWrapped(
        cx - rx * 0.25,
        cy - ry * 0.3,
        rx * 0.5,
        ry * 0.5,
        '#d8c8ad',
        alpha * 0.45
      );
    }
  }

  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      autoGenerateMipmaps: true,
      addressModeU: 'clamp-to-edge',
      addressModeV: 'repeat'
    })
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

/**
 * Small tinted canvas texture for pads and camp platforms. The style adds
 * subtle stone speckles, wood rings, or snow shimmer while staying close to
 * the flat colour it replaces.
 */
function makePadTexture(color, { style = 'stone', seed = 811, size = 128 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  const data = image.data;
  const base = parseColor(color);
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const radial = Math.min(1, Math.hypot(u - 0.5, v - 0.5) * 2);
      const mottle = fbm(u * 4, v * 4, 4, 4, seed, 2);
      const grain = periodicNoise(u * 14, v * 14, 14, 14, seed + 17);
      const speck = hash2(x, y, seed + 31) - 0.5;
      let shade;
      if (style === 'wood') {
        const rings = Math.sin(radial * 24 + mottle * 5.5);
        shade = 0.90 + mottle * 0.13 + rings * 0.035 +
          (grain - 0.5) * 0.05 + speck * 0.02;
      } else if (style === 'banana') {
        const rings = Math.sin(radial * 18 + mottle * 4.5);
        shade = 0.93 + mottle * 0.10 + rings * 0.04 +
          (grain - 0.5) * 0.05 + speck * 0.03;
      } else if (style === 'snow') {
        shade = 0.94 + mottle * 0.08 + (grain - 0.5) * 0.03 +
          Math.max(0, speck) * 0.10;
      } else {
        shade = 0.88 + mottle * 0.16 + (grain - 0.5) * 0.07 + speck * 0.035;
      }
      // Darken the outer rim slightly: cylinder caps map their circular top
      // onto the inscribed circle, giving each pad a subtle worn edge.
      shade *= 1 - smoothstep(0.72, 1, radial) * 0.12;
      const index = (y * size + x) * 4;
      data[index] = clampByte(base.r * shade);
      data[index + 1] = clampByte(base.g * shade);
      data[index + 2] = clampByte(base.b * shade);
      data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true })
  });
}

/**
 * Ambient-occlusion map for the terrain: slightly darkens ambient light at
 * layer seams and around the mountain's foot so the bands read as relief.
 */
function makeTerrainOcclusionTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  const data = image.data;
  const ringV = SUMMIT_RING_RADIUS / MOUNTAIN_RADIUS;
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const band = terrainLayerCoordinateAtV(v);
      const frac = band - Math.floor(band);
      const seam = v < ringV
        ? 0
        : 1 - smoothstep(0, 0.10, Math.min(frac, 1 - frac));
      const foot = smoothstep(0.93, 1, v);
      const variation = periodicNoise(u * 6, v * 6, 6, 6, 881) - 0.5;
      const ao = Math.max(0.55, Math.min(1,
        1 - seam * 0.22 - foot * 0.16 + variation * 0.05 * (seam + foot)));
      const index = (y * size + x) * 4;
      const value = clampByte(ao * 255);
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
      data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true })
  });
}

/**
 * Soft radial glow with a brighter outer ring and a few painterly wisps. Kept
 * white so one texture can be tinted to the active player's seat colour.
 */
function makeTurnAuraTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const center = size / 2;
  const gradient = context.createRadialGradient(center, center, 0, center, center, center);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 0.58)');
  gradient.addColorStop(0.34, 'rgba(255, 255, 255, 0.3)');
  gradient.addColorStop(0.58, 'rgba(255, 255, 255, 0.2)');
  gradient.addColorStop(0.7, 'rgba(255, 255, 255, 0.5)');
  gradient.addColorStop(0.8, 'rgba(255, 255, 255, 0.46)');
  gradient.addColorStop(0.91, 'rgba(255, 255, 255, 0.18)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  context.save();
  context.globalCompositeOperation = 'lighter';
  context.lineCap = 'round';
  const swirls = [
    { radius: 0.56, start: -2.7, span: 1.3, width: 10, alpha: 0.2 },
    { radius: 0.62, start: -0.9, span: 1.2, width: 8, alpha: 0.16 },
    { radius: 0.52, start: 0.7, span: 1.5, width: 9, alpha: 0.15 },
    { radius: 0.66, start: 2.0, span: 1.1, width: 7, alpha: 0.17 }
  ];
  for (const swirl of swirls) {
    context.beginPath();
    context.arc(center, center, size * swirl.radius, swirl.start, swirl.start + swirl.span);
    context.strokeStyle = `rgba(255, 255, 255, ${swirl.alpha})`;
    context.lineWidth = swirl.width;
    context.stroke();
  }
  context.restore();
  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      autoGenerateMipmaps: true,
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge'
    })
  });
}

/** Unit square lying in the XZ plane with its normal pointing +Y. */
function buildTurnAuraQuadData() {
  const half = 0.5;
  return {
    positions: new Float32Array([
      -half, 0, -half,
      half, 0, -half,
      half, 0, half,
      -half, 0, half
    ]),
    normals: new Float32Array([
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0
    ]),
    uvs: new Float32Array([
      0, 0,
      1, 0,
      1, 1,
      0, 1
    ]),
    indices: new Uint32Array([0, 2, 1, 0, 3, 2])
  };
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
    this.impactEffects = [];
    this.selectionMaterials = new Map();
    this.padTextures = [];
    this.userOrbited = false;
    this.selectionView = null;
    this.selectionTime = 0;
    this.cardTargetEntries = [];
    this.cardTargetTime = 0;
    this.turnAuraEntries = [];
    this.turnAuraMaterial = null;
    this.turnAuraRingMaterial = null;
    this.turnAuraTexture = null;
    this.turnAuraGeometry = null;
    this.turnAuraRingGeometry = null;
    this.turnAuraKey = null;
    this.turnAuraTime = 0;
    this.turnAuraBaseAlpha = 0.9;
    this.prefersReducedMotion = false;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.prefersReducedMotion = motionQuery.matches;
      this._onMotionPreferenceChange = event => {
        this.prefersReducedMotion = event.matches;
      };
      if (typeof motionQuery.addEventListener === 'function') {
        motionQuery.addEventListener('change', this._onMotionPreferenceChange);
      }
    }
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
      background: SKY,
      shadowQuality: 'medium',
      shadowFilter: 'pcf',
      toneMapping: 'aces',
      exposure: 1.06,
      fog: { type: 'linear', color: FOG_COLOR, near: 34, far: 112 },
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
      this._updateImpactEffects(dtMs);
      this._updateSelection(dtMs);
      if (this.diceTray) this.diceTray.update(dtMs);
      if (this.onUpdate) this.onUpdate(dtMs);
      this._updateTurnAura(dtMs);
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
    this.terrainOcclusionTexture = makeTerrainOcclusionTexture();
    const terrainMaterial = new Material3D({
      baseColorTexture: this.terrainTexture,
      occlusionTexture: this.terrainOcclusionTexture,
      occlusionStrength: 0.7,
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
    const trailMaterial = new Material3D({
      baseColorTexture: this.trailTexture,
      roughness: 0.96,
      metallic: 0,
      doubleSided: true
    });
    new Mesh3D({
      label: 'trail',
      geometry: new Geometry3D(trailData),
      material: trailMaterial,
      castShadow: false,
      receiveShadow: true,
      parent: this.root
    });
    // Earthen banks hang from both shoulders into the terrain, and scattered
    // pebbles/clods sit on the ribbon itself to break up the dirt surface.
    new Mesh3D({
      label: 'trail-banks',
      geometry: new Geometry3D(buildTrailSkirtGeometryData()),
      material: trailMaterial,
      castShadow: false,
      receiveShadow: true,
      parent: this.root
    });
    const pebbleScatters = [
      {
        label: 'trail-pebbles',
        color: 0xb3a085,
        data: buildTrailPebbleGeometryData({
          count: 130,
          seed: 911,
          minRadius: 0.014,
          maxRadius: 0.05
        })
      },
      {
        label: 'trail-clods',
        color: 0x6c553d,
        data: buildTrailPebbleGeometryData({
          count: 70,
          seed: 977,
          minRadius: 0.018,
          maxRadius: 0.062
        })
      }
    ];
    for (const scatter of pebbleScatters) {
      new Mesh3D({
        label: scatter.label,
        geometry: new Geometry3D(scatter.data),
        material: new Material3D({
          baseColor: scatter.color,
          roughness: 0.97,
          metallic: 0
        }),
        castShadow: false,
        receiveShadow: true,
        parent: this.root
      });
    }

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
      const texture = makePadTexture(tint, { style: 'stone', seed: 811 + index * 37 });
      this.padTextures.push(texture);
      return new Material3D({
        baseColorTexture: texture,
        roughness: 0.85,
        metallic: 0
      });
    });
    // Banana-card spaces get a slightly larger, golden, softly glowing pad so
    // they read clearly from the overview camera and during target selection.
    const bananaPadHeight = 0.085;
    const bananaPadGeometry = new CylinderGeometry({
      radiusTop: 0.27,
      radiusBottom: 0.29,
      height: bananaPadHeight,
      radialSegments: 18
    });
    const bananaPadTexture = makePadTexture('#f2c64d', { style: 'banana', seed: 1297 });
    this.padTextures.push(bananaPadTexture);
    const bananaPadMaterial = new Material3D({
      baseColorTexture: bananaPadTexture,
      roughness: 0.68,
      metallic: 0,
      emissive: { color: 0xffdf7a, strength: 0.22 }
    });

    const summitPadHeight = 0.1;
    const summitPadGeometry = new CylinderGeometry({
      radiusTop: 0.42,
      radiusBottom: 0.46,
      height: summitPadHeight,
      radialSegments: 20
    });
    const summitPadTexture = makePadTexture('#f5f8fc', { style: 'snow', seed: 977 });
    this.padTextures.push(summitPadTexture);
    const summitPadMaterial = new Material3D({
      baseColorTexture: summitPadTexture,
      roughness: 0.7,
      metallic: 0,
      emissive: { color: 0xfff4dd, strength: 0.12 }
    });

    // Each pad is tilted to the trail's surface normal so its top face stays
    // parallel to the sloped ribbon instead of being cut by it. The pad's top
    // face passes through `info.position`, so its centre sits half a height
    // below that point along the normal.
    const layers = this.layout.layers;
    for (let layer = 0; layer < layers.length; layer++) {
      for (let index = 0; index < layers[layer].length; index++) {
        const info = this.layout.placeInfo(layer, index);
        const normal = info.surfaceNormal;
        const isBanana = layer < 5 && this.layout.isBananaCardSpace &&
          this.layout.isBananaCardSpace(layer, index);
        const height = layer >= 5 ? summitPadHeight : (isBanana ? bananaPadHeight : padHeight);
        new Mesh3D({
          geometry: layer >= 5 ? summitPadGeometry : (isBanana ? bananaPadGeometry : padGeometry),
          material: layer >= 5 ? summitPadMaterial : (isBanana ? bananaPadMaterial : layerPadMaterials[layer]),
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
    const campSlotTexture = makePadTexture('#46382b', { style: 'stone', seed: 953 });
    this.padTextures.push(campSlotTexture);
    const campSlotMaterial = new Material3D({
      baseColorTexture: campSlotTexture,
      roughness: 0.9,
      metallic: 0
    });
    for (let color = 0; color < this.layout.playerCount; color++) {
      const center = this.layout.campCenter(color);
      const playerColor = this.playerColors[color % this.playerColors.length];
      const campTexture = makePadTexture(
        mixColors(playerColor, '#4a3d2e', 0.35),
        { style: 'wood', seed: 907 + color * 41 }
      );
      this.padTextures.push(campTexture);
      new Mesh3D({
        geometry: campPadGeometry,
        material: new Material3D({
          baseColorTexture: campTexture,
          roughness: 0.86,
          metallic: 0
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

    this._addSummitFigTree();
    this._addLights();
    this._createSharedSceneObjects();
  }

  _addSummitFigTree() {
    // Sit on the snowy shoulder behind/right of the central summit pad so the
    // final playing space stays clear while the crown silhouettes at the top.
    const treeX = 0.74;
    const treeZ = -0.82;
    const tree = createFigTree();
    tree.position.set(
      treeX,
      terrainHeightAt(treeX, treeZ) - 0.045,
      treeZ
    );
    tree.rotation.y = 0.45;
    tree.scale.set(1.12);
    this.root.addChild(tree);
    this.figTree = tree;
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
    this.impactRoot = new Container3D({ label: 'impact-effects', parent: this.root });
    this.turnAuraRoot = new Container3D({ label: 'turn-auras', parent: this.root });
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
    if (this.selectionRing && this.selectionRing.visible && this.selectionView) {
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
    this._updateCardTargetRings(dtMs);
  }

  _updateCardTargetRings(dtMs) {
    if (!this.cardTargetEntries || this.cardTargetEntries.length === 0) return;
    this.cardTargetTime += dtMs / 1000;
    for (const entry of this.cardTargetEntries) {
      const view = entry.view;
      entry.ring.position.set(
        view.position.x,
        view.position.y + 0.1,
        view.position.z
      );
      const pulse = 1 + Math.sin(this.cardTargetTime * 5.5 + (entry.selected ? 1.4 : 0)) * 0.06;
      entry.ring.scale.set((entry.selected ? 0.95 : 0.82) * pulse);
    }
  }

  /**
   * Highlight valid card targets and enable clicking only those pieces
   * (including opponent pieces for swap/peel cards). Selected targets use a
   * green ring; other candidates use gold.
   */
  setCardTargets(views, selectedViews = []) {
    this.clearCardTargets();
    const candidates = (views || []).filter(Boolean);
    const selected = new Set(selectedViews || []);
    for (const view of this.monkeys) {
      const isCandidate = candidates.includes(view);
      view.root.eventMode = isCandidate ? 'static' : 'none';
      view.root.cursor = isCandidate ? 'pointer' : null;
      if (!isCandidate) continue;
      const isSelected = selected.has(view);
      const color = isSelected ? 0x59d67a : 0xf2c64d;
      const material = new Material3D({
        baseColor: color,
        roughness: 0.5,
        metallic: 0,
        emissive: { color, strength: 0.55 }
      });
      const ring = new Mesh3D({
        geometry: this.selectionGeometry,
        material,
        rotation: { x: Math.PI / 2, y: 0, z: 0 },
        castShadow: false,
        parent: this.root
      });
      this.cardTargetEntries.push({ view, ring, material, selected: isSelected });
    }
    this.cardTargetTime = 0;
    this._updateCardTargetRings(0);
  }

  clearCardTargets() {
    for (const entry of this.cardTargetEntries) {
      if (entry.ring.parent) entry.ring.parent.removeChild(entry.ring);
      entry.ring.destroy({ material: true });
    }
    this.cardTargetEntries = [];
    for (const view of this.monkeys) {
      const isOwn = view.bananaData.color === this.playerId;
      view.root.eventMode = isOwn ? 'static' : 'none';
      view.root.cursor = isOwn ? 'pointer' : null;
    }
  }

  /**
   * Show a soft, additive, player-coloured glow beneath all monkeys belonging
   * to `playerId`. Pass a null player to clear it. Calling repeatedly with the
   * same player is cheap because the aura group is only rebuilt on change.
   */
  setTurnAura(playerId, color) {
    const key = playerId === null || playerId === undefined ||
      color === null || color === undefined
      ? null
      : `${playerId}:${color}`;
    if (key === this.turnAuraKey) return;
    this.clearTurnAura();
    this.turnAuraKey = key;
    if (key === null) return;
    this._ensureTurnAuraResources();
    const glowColor = mixColors(color, '#fff8e0', 0.26);
    this.turnAuraMaterial = new FlatMaterial({
      label: 'turn-aura-material',
      baseColor: glowColor,
      baseColorTexture: this.turnAuraTexture,
      alphaMode: 'blend',
      alpha: this.turnAuraBaseAlpha,
      doubleSided: true
    });
    this.turnAuraMaterial.state.blendMode = 'add';
    const ringColor = mixColors(color, '#fff4d6', 0.14);
    this.turnAuraRingMaterial = new FlatMaterial({
      label: 'turn-aura-ring-material',
      baseColor: ringColor,
      doubleSided: true
    });
    for (const view of this.monkeys) {
      if (view.bananaData.color !== playerId) continue;
      const root = new Container3D({ label: 'turn-aura' });
      const mesh = new Mesh3D({
        label: 'turn-aura-quad',
        geometry: this.turnAuraGeometry,
        material: this.turnAuraMaterial,
        castShadow: false,
        receiveShadow: false,
        parent: root
      });
      const ring = new Mesh3D({
        label: 'turn-aura-ring',
        geometry: this.turnAuraRingGeometry,
        material: this.turnAuraRingMaterial,
        rotation: { x: Math.PI / 2, y: 0, z: 0 },
        position: { x: 0, y: 0.015, z: 0 },
        castShadow: false,
        receiveShadow: false,
        parent: root
      });
      this.turnAuraRoot.addChild(root);
      this.turnAuraEntries.push({
        view,
        root,
        mesh,
        ring,
        placeKey: null,
        normal: { x: 0, y: 1, z: 0 }
      });
    }
    this.turnAuraTime = 0;
    this._updateTurnAura(0);
  }

  clearTurnAura() {
    for (const entry of this.turnAuraEntries) {
      if (entry.root.parent) entry.root.parent.removeChild(entry.root);
      entry.root.destroy({ children: true });
    }
    this.turnAuraEntries = [];
    if (this.turnAuraMaterial) {
      this.turnAuraMaterial.destroy();
      this.turnAuraMaterial = null;
    }
    if (this.turnAuraRingMaterial) {
      this.turnAuraRingMaterial.destroy();
      this.turnAuraRingMaterial = null;
    }
    this.turnAuraKey = null;
  }

  _ensureTurnAuraResources() {
    if (!this.turnAuraGeometry) {
      this.turnAuraGeometry = new Geometry3D(buildTurnAuraQuadData());
    }
    if (!this.turnAuraTexture) {
      this.turnAuraTexture = makeTurnAuraTexture();
    }
    if (!this.turnAuraRingGeometry) {
      this.turnAuraRingGeometry = new TorusGeometry({
        radius: 0.5,
        tube: 0.035,
        radialSegments: 8,
        tubularSegments: 32
      });
    }
  }

  _updateTurnAura(dtMs) {
    if (!this.turnAuraEntries || this.turnAuraEntries.length === 0) return;
    const reduced = this.prefersReducedMotion;
    if (!reduced) this.turnAuraTime += dtMs / 1000;
    const wave = reduced ? 0 : Math.sin(this.turnAuraTime * 3.0);
    const pulse = 1 + wave * 0.055;
    const boardGlowDiameter = 1.95;
    const campGlowDiameter = 0.94;
    const boardRingDiameter = 1.56;
    const campRingDiameter = 0.9;
    for (const entry of this.turnAuraEntries) {
      const view = entry.view;
      const layer = view.bananaData.layer;
      const index = view.bananaData.index;
      const onMountain = layer !== undefined && index !== undefined && this.layout.placeInfo;
      const placeKey = onMountain ? `${layer}:${index}` : 'camp';
      if (placeKey !== entry.placeKey) {
        entry.placeKey = placeKey;
        if (onMountain) {
          const info = this.layout.placeInfo(layer, index);
          entry.normal = info.surfaceNormal;
          entry.root.quaternion = info.padQuaternion;
        } else {
          entry.normal = { x: 0, y: 1, z: 0 };
          entry.root.quaternion = { x: 0, y: 0, z: 0, w: 1 };
        }
      }
      const normal = entry.normal;
      const lift = onMountain ? 0.17 : 0.1;
      entry.root.position.set(
        view.position.x + normal.x * lift,
        view.position.y + normal.y * lift,
        view.position.z + normal.z * lift
      );
      const glowDiameter = onMountain ? boardGlowDiameter : campGlowDiameter;
      const ringDiameter = onMountain ? boardRingDiameter : campRingDiameter;
      entry.mesh.scale.set(glowDiameter * pulse);
      entry.ring.scale.set(ringDiameter * pulse);
      entry.mesh.rotation.y = reduced ? 0 : this.turnAuraTime * 0.28;
    }
    if (this.turnAuraMaterial) {
      this.turnAuraMaterial.alpha =
        this.turnAuraBaseAlpha * (reduced ? 1 : 0.78 + 0.22 * wave);
    }
  }

  /** Shockwave ring and dust puffs when a monkey stomps onto a pad. */
  playStompEffect(position, color) {
    if (!this.impactRoot) return;
    const ringMaterial = new Material3D({
      baseColor: color,
      roughness: 0.45,
      metallic: 0,
      emissive: { color, strength: 0.6 },
      alphaMode: 'blend',
      alpha: 0.95,
      doubleSided: true
    });
    const ring = new Mesh3D({
      geometry: new TorusGeometry({
        radius: 0.3,
        tube: 0.055,
        radialSegments: 6,
        tubularSegments: 26
      }),
      material: ringMaterial,
      rotation: { x: Math.PI / 2, y: 0, z: 0 },
      position: { x: position.x, y: position.y + 0.06, z: position.z },
      castShadow: false,
      parent: this.impactRoot
    });
    this.impactEffects.push({
      kind: 'ring',
      mesh: ring,
      material: ringMaterial,
      elapsed: 0,
      duration: 0.48
    });

    const puffCount = 7;
    for (let i = 0; i < puffCount; i++) {
      const angle = (i / puffCount) * TAU + 0.35;
      const material = new Material3D({
        baseColor: 0xb89f7d,
        roughness: 1,
        metallic: 0,
        alphaMode: 'blend',
        alpha: 0.8
      });
      const puff = new Mesh3D({
        geometry: new SphereGeometry({
          radius: 0.085,
          widthSegments: 6,
          heightSegments: 4
        }),
        material,
        position: { x: position.x, y: position.y + 0.05, z: position.z },
        castShadow: false,
        parent: this.impactRoot
      });
      this.impactEffects.push({
        kind: 'puff',
        mesh: puff,
        material,
        elapsed: 0,
        duration: 0.42 + (i % 3) * 0.05,
        origin: { x: position.x, y: position.y, z: position.z },
        direction: { x: Math.cos(angle), z: Math.sin(angle) },
        reach: 0.34 + (i % 2) * 0.16
      });
    }
  }

  _updateImpactEffects(dtMs) {
    if (this.impactEffects.length === 0) return;
    const dt = dtMs / 1000;
    for (const effect of [...this.impactEffects]) {
      effect.elapsed += dt;
      const p = Math.min(1, effect.elapsed / effect.duration);
      if (effect.kind === 'ring') {
        const scale = 0.55 + p * 2.5;
        effect.mesh.scale.set(scale);
        effect.material.alpha = Math.max(0, 1 - p) * 0.95;
      } else {
        const ease = 1 - (1 - p) * (1 - p);
        effect.mesh.position.set(
          effect.origin.x + effect.direction.x * effect.reach * ease,
          effect.origin.y + 0.05 + Math.sin(p * Math.PI) * 0.22,
          effect.origin.z + effect.direction.z * effect.reach * ease
        );
        effect.mesh.scale.set(Math.max(0.05, 1 - p * 0.85));
        effect.material.alpha = Math.max(0, 0.8 * (1 - p * p));
      }
      if (p >= 1) {
        const index = this.impactEffects.indexOf(effect);
        if (index !== -1) this.impactEffects.splice(index, 1);
        if (effect.mesh.parent) effect.mesh.parent.removeChild(effect.mesh);
        effect.mesh.destroy({ geometry: true, material: true });
      }
    }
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
    const hit = this.monkeyAssets.hitSphere || {
      center: { x: 0, y: 0.45, z: 0 },
      radius: 0.85
    };
    view.root.hitVolume = new Sphere(
      new Vector3(hit.center.x, hit.center.y, hit.center.z),
      hit.radius
    );
    view.root.eventMode = isOwn ? 'static' : 'none';
    view.root.cursor = isOwn ? 'pointer' : null;
    view.root.on('pointertap', event => {
      if (event.stopPropagation) event.stopPropagation();
      if (this.onPieceTap) this.onPieceTap(view);
    });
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

