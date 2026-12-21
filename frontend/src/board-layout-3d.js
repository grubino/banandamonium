import {
  SPIRAL_END,
  SPIRAL_TURNS,
  entranceIndex,
  placeParameter
} from './board-geometry.js';

/** Radius of the mountain's base, where layer 0 sits. */
export const MOUNTAIN_RADIUS = 10;
/** Height of the summit plateau. */
export const MOUNTAIN_HEIGHT = 5.2;
/** Flat cap radius at the top of the mountain. */
export const SUMMIT_RADIUS = 0.55;
/** Flat ground apron around the mountain, holding the player camps. */
export const BASE_GROUND_RADIUS = MOUNTAIN_RADIUS + 4.15;
/** Distance of a camp centre beyond the mountain base. */
export const CAMP_OFFSET = 2.45;
export const CAMP_ORBIT_RADIUS = MOUNTAIN_RADIUS + CAMP_OFFSET;
export const CAMP_SLOT_RADIUS = 1.25;
export const CAMP_GROUND_Y = 0.08;
export const GROUND_TOP_Y = 0;
/** Height of the trail ribbon above the cone surface. */
export const TRAIL_LIFT = 0.14;
export const TRAIL_WIDTH = 0.5;
/** Height of the place pads above the trail ribbon. */
export const STATION_TOP_OFFSET = 0.035;
export const STACK_RADIUS = 0.36;
export const WORLD_RADIUS = CAMP_ORBIT_RADIUS + CAMP_SLOT_RADIUS + 0.75;

const TAU = Math.PI * 2;

export function coneHeightAtRadius(radius) {
  if (radius >= MOUNTAIN_RADIUS) return 0;
  if (radius <= SUMMIT_RADIUS) return MOUNTAIN_HEIGHT;
  const u = (radius - SUMMIT_RADIUS) / (MOUNTAIN_RADIUS - SUMMIT_RADIUS);
  return MOUNTAIN_HEIGHT * (1 - u);
}

/** Deterministic rocky relief, small enough that the trail stays above it. */
function rockNoise(radius, angle) {
  const amplitude =
    0.04 * Math.sin(5 * angle + 2.3 * radius) +
    0.025 * Math.cos(9 * angle - 1.6 * radius) +
    0.015 * Math.sin(13 * angle + 3.4 * radius);
  const edgeFade =
    Math.min(1, radius / 1.4) *
    Math.min(1, (MOUNTAIN_RADIUS - radius) / 0.9);
  return amplitude * Math.max(0, edgeFade);
}

export function terrainHeightAt(x, z) {
  const radius = Math.hypot(x, z);
  if (radius >= MOUNTAIN_RADIUS) return 0;
  return coneHeightAtRadius(radius) + rockNoise(radius, Math.atan2(z, x));
}

export function terrainNormalAt(x, z, eps = 0.06) {
  const dx = terrainHeightAt(x + eps, z) - terrainHeightAt(x - eps, z);
  const dz = terrainHeightAt(x, z + eps) - terrainHeightAt(x, z - eps);
  const nx = -dx / (2 * eps);
  const nz = -dz / (2 * eps);
  const length = Math.hypot(nx, 1, nz) || 1;
  return { x: nx / length, y: 1 / length, z: nz / length };
}

function radiusAtT(t) {
  const climb = Math.min(t, SPIRAL_TURNS);
  return MOUNTAIN_RADIUS * (1 - climb / SPIRAL_TURNS);
}

function angleAtT(t) {
  return Math.PI / 2 + TAU * t;
}

function surfacePointAtT(t) {
  const radius = radiusAtT(t);
  const angle = angleAtT(t);
  return {
    x: radius * Math.cos(angle),
    y: coneHeightAtRadius(radius),
    z: radius * Math.sin(angle)
  };
}

function trailPointAtT(t) {
  const surface = surfacePointAtT(t);
  return { x: surface.x, y: surface.y + TRAIL_LIFT, z: surface.z };
}

function pathPointAtT(t) {
  const trail = trailPointAtT(t);
  return { x: trail.x, y: trail.y + STATION_TOP_OFFSET, z: trail.z };
}

function frameAtT(t) {
  const dt = 0.002;
  const before = surfacePointAtT(Math.max(0, t - dt));
  const after = surfacePointAtT(t + dt);
  let dx = after.x - before.x;
  let dz = after.z - before.z;
  if (Math.hypot(dx, dz) < 1e-4) {
    const angle = angleAtT(t);
    dx = Math.cos(angle);
    dz = Math.sin(angle);
  }
  const length = Math.hypot(dx, dz) || 1;
  dx /= length;
  dz /= length;
  const tangent = { x: dx, z: dz };
  // Horizontal right-hand direction, perpendicular to the trail's tangent.
  const right = { x: -dz, z: dx };
  return { tangent, right, yaw: Math.atan2(dx, dz) };
}

/**
 * Builds the 3D spiral mountain layout. Logical places keep the same `t`
 * parameter as the 2D board: layers 0-4 each climb one turn of a conical
 * helix, and layer 5 is the summit at the centre.
 */
export function createMountainLayout({ layers, playerCount }) {
  const placeCount = layers[0].length;
  const side = placeCount / playerCount;

  function placeT(layer, index) {
    return layer >= SPIRAL_TURNS ? SPIRAL_END : placeParameter(layer, index, layers);
  }

  function placeInfo(layer, index) {
    const t = placeT(layer, index);
    const position = pathPointAtT(t);
    const frame = frameAtT(t);
    return {
      layer,
      index,
      t,
      position,
      tangent: frame.tangent,
      right: frame.right,
      yaw: frame.yaw,
      normal: terrainNormalAt(position.x, position.z)
    };
  }

  function placePosition(layer, index, subindex, maxStack = 2) {
    const info = placeInfo(layer, index);
    if (subindex === undefined || subindex === null) return info.position;
    const theta = (subindex * TAU) / Math.max(1, maxStack) - Math.PI / 4;
    const cos = Math.cos(theta) * STACK_RADIUS;
    const sin = Math.sin(theta) * STACK_RADIUS;
    return {
      x: info.position.x + info.right.x * cos + info.tangent.x * sin,
      y: info.position.y + 0.01,
      z: info.position.z + info.right.z * cos + info.tangent.z * sin
    };
  }

  function campCenter(color) {
    const entry = entranceIndex(color, layers, playerCount);
    const angle = angleAtT(entry / placeCount);
    return {
      x: CAMP_ORBIT_RADIUS * Math.cos(angle),
      y: CAMP_GROUND_Y,
      z: CAMP_ORBIT_RADIUS * Math.sin(angle),
      angle
    };
  }

  function campPosition(color, monkeyId) {
    const center = campCenter(color);
    const slot = ((Math.abs(monkeyId) % 7) + 7) % 7;
    const angle = -Math.PI / 2 + (TAU * slot) / 7;
    return {
      x: center.x + CAMP_SLOT_RADIUS * Math.cos(angle),
      y: CAMP_GROUND_Y,
      z: center.z + CAMP_SLOT_RADIUS * Math.sin(angle)
    };
  }

  function entranceT(color) {
    return entranceIndex(color, layers, playerCount) / placeCount;
  }

  function entrancePosition(color) {
    return pathPointAtT(entranceT(color));
  }

  function transitionSamples3D(fromLayer, fromIndex, toLayer, toIndex, samples = 16) {
    const tFrom = placeT(fromLayer, fromIndex);
    const tTo = placeT(toLayer, toIndex);
    const points = [];
    for (let i = 0; i <= samples; i++) {
      points.push(pathPointAtT(tFrom + (tTo - tFrom) * (i / samples)));
    }
    return { points, tFrom, tTo };
  }

  return {
    layers,
    playerCount,
    side,
    radiusAt: radiusAtT,
    angleAt: angleAtT,
    surfacePointAt: surfacePointAtT,
    trailPointAt: trailPointAtT,
    pathPointAt: pathPointAtT,
    frameAt: frameAtT,
    placeT,
    placeInfo,
    placePosition,
    campCenter,
    campPosition,
    entranceT,
    entrancePosition,
    transitionSamples3D
  };
}

/**
 * Typed arrays for a polar heightfield of the mountain, mirroring the
 * geometry_custom approach (positions, normals, uvs, indices).
 */
export function buildTerrainGeometryData({
  radialSegments = 44,
  angularSegments = 96
} = {}) {
  const columns = angularSegments + 1;
  const rows = radialSegments + 1;
  const vertexCount = rows * columns;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);

  for (let row = 0; row < rows; row++) {
    const radius = MOUNTAIN_RADIUS * (row / radialSegments);
    for (let column = 0; column < columns; column++) {
      const theta = (column / angularSegments) * TAU;
      const x = radius * Math.cos(theta);
      const z = radius * Math.sin(theta);
      const y = terrainHeightAt(x, z);
      const normal = terrainNormalAt(x, z);
      const vertex = row * columns + column;
      positions[vertex * 3] = x;
      positions[vertex * 3 + 1] = y;
      positions[vertex * 3 + 2] = z;
      normals[vertex * 3] = normal.x;
      normals[vertex * 3 + 1] = normal.y;
      normals[vertex * 3 + 2] = normal.z;
      uvs[vertex * 2] = column / angularSegments;
      uvs[vertex * 2 + 1] = row / radialSegments;
    }
  }

  const indices = new Uint16Array(radialSegments * angularSegments * 6);
  let offset = 0;
  for (let row = 0; row < radialSegments; row++) {
    for (let column = 0; column < angularSegments; column++) {
      const a = row * columns + column;
      const b = a + 1;
      const c = a + columns;
      const d = c + 1;
      indices[offset++] = a;
      indices[offset++] = b;
      indices[offset++] = c;
      indices[offset++] = b;
      indices[offset++] = d;
      indices[offset++] = c;
    }
  }

  return { positions, normals, uvs, indices, vertexCount };
}

/**
 * A ribbon mesh following the spiral centre line, wide enough for slightly
 * erratic pieces and pads. Returned as raw geometry arrays.
 */
export function buildTrailGeometryData({
  samples = 480,
  width = TRAIL_WIDTH
} = {}) {
  const vertexCount = (samples + 1) * 2;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(samples * 6);
  const halfWidth = width / 2;

  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * SPIRAL_END;
    const center = trailPointAtT(t);
    const frame = frameAtT(t);
    const leftX = center.x - frame.right.x * halfWidth;
    const leftZ = center.z - frame.right.z * halfWidth;
    const rightX = center.x + frame.right.x * halfWidth;
    const rightZ = center.z + frame.right.z * halfWidth;
    const leftY = coneHeightAtRadius(Math.hypot(leftX, leftZ)) + TRAIL_LIFT;
    const rightY = coneHeightAtRadius(Math.hypot(rightX, rightZ)) + TRAIL_LIFT;
    const normalLeft = terrainNormalAt(leftX, leftZ);
    const normalRight = terrainNormalAt(rightX, rightZ);

    const leftVertex = i * 2;
    const rightVertex = leftVertex + 1;
    positions[leftVertex * 3] = leftX;
    positions[leftVertex * 3 + 1] = leftY;
    positions[leftVertex * 3 + 2] = leftZ;
    positions[rightVertex * 3] = rightX;
    positions[rightVertex * 3 + 1] = rightY;
    positions[rightVertex * 3 + 2] = rightZ;

    normals[leftVertex * 3] = normalLeft.x;
    normals[leftVertex * 3 + 1] = normalLeft.y;
    normals[leftVertex * 3 + 2] = normalLeft.z;
    normals[rightVertex * 3] = normalRight.x;
    normals[rightVertex * 3 + 1] = normalRight.y;
    normals[rightVertex * 3 + 2] = normalRight.z;

    uvs[leftVertex * 2] = 0;
    uvs[leftVertex * 2 + 1] = t / SPIRAL_END;
    uvs[rightVertex * 2] = 1;
    uvs[rightVertex * 2 + 1] = t / SPIRAL_END;
  }

  let offset = 0;
  for (let i = 0; i < samples; i++) {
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

  return { positions, normals, uvs, indices, vertexCount };
}

