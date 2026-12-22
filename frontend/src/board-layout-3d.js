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
/**
 * Radius of the ring reached at the end of the fifth climbing turn. The spiral
 * stops short of the centre so the top layer's pads wrap around the snow cap
 * instead of collapsing onto the summit pad, then sweeps inward to the peak.
 */
export const SUMMIT_RING_RADIUS = 1.4;
/** Flat ground apron around the mountain, holding the player camps. */
export const BASE_GROUND_RADIUS = MOUNTAIN_RADIUS + 4.15;
/** Distance of a camp centre beyond the mountain base. */
export const CAMP_OFFSET = 2.45;
export const CAMP_ORBIT_RADIUS = MOUNTAIN_RADIUS + CAMP_OFFSET;
export const CAMP_SLOT_RADIUS = 1.25;
export const CAMP_GROUND_Y = 0.08;
/** How far the camp slot pads stand proud of the camp platform. */
export const CAMP_SLOT_LIFT = 0.01;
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
  if (t <= SPIRAL_TURNS) {
    return MOUNTAIN_RADIUS -
      (MOUNTAIN_RADIUS - SUMMIT_RING_RADIUS) * (t / SPIRAL_TURNS);
  }
  const overshoot = Math.min(1, (t - SPIRAL_TURNS) / (SPIRAL_END - SPIRAL_TURNS));
  return SUMMIT_RING_RADIUS * (1 - overshoot);
}

/**
 * Continuous layer coordinate for a terrain radial UV coordinate: 0 at the
 * outer base (UV v = 1), 1 at the first seam, ... 5 at the summit ring.
 * The central cap inside SUMMIT_RING_RADIUS clamps to 5.
 */
export function terrainLayerCoordinateAtV(v) {
  const ringV = SUMMIT_RING_RADIUS / MOUNTAIN_RADIUS;
  if (v >= ringV) {
    return ((1 - v) / (1 - ringV)) * SPIRAL_TURNS;
  }
  return SPIRAL_TURNS;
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

/** Left and right edge points of the trail ribbon at parameter t. */
function trailEdgesAtT(t, width = TRAIL_WIDTH) {
  const surface = surfacePointAtT(t);
  const frame = frameAtT(t);
  const halfWidth = width / 2;
  const leftX = surface.x - frame.right.x * halfWidth;
  const leftZ = surface.z - frame.right.z * halfWidth;
  const rightX = surface.x + frame.right.x * halfWidth;
  const rightZ = surface.z + frame.right.z * halfWidth;
  return {
    left: { x: leftX, y: coneHeightAtRadius(Math.hypot(leftX, leftZ)) + TRAIL_LIFT, z: leftZ },
    right: { x: rightX, y: coneHeightAtRadius(Math.hypot(rightX, rightZ)) + TRAIL_LIFT, z: rightZ }
  };
}

/**
 * Centre line of the rendered trail ribbon. The height averages the two
 * ribbon edges so it follows the mesh even where the ribbon spans a rim
 * (the outer base and the summit cap).
 */
function trailPointAtT(t) {
  const surface = surfacePointAtT(t);
  const edges = trailEdgesAtT(t);
  return {
    x: surface.x,
    y: (edges.left.y + edges.right.y) / 2,
    z: surface.z
  };
}

/** Upward unit normal of the trail ribbon surface at parameter t. */
function trailNormalAtT(t) {
  const dt = 0.002;
  const before = trailPointAtT(Math.max(0, t - dt));
  const after = trailPointAtT(t + dt);
  const along = { x: after.x - before.x, y: after.y - before.y, z: after.z - before.z };
  const edges = trailEdgesAtT(t);
  const across = {
    x: edges.right.x - edges.left.x,
    y: edges.right.y - edges.left.y,
    z: edges.right.z - edges.left.z
  };
  const nx = across.y * along.z - across.z * along.y;
  const ny = across.z * along.x - across.x * along.z;
  const nz = across.x * along.y - across.y * along.x;
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-9) return { x: 0, y: 1, z: 0 };
  return { x: nx / length, y: ny / length, z: nz / length };
}

/** Unit quaternion turning +Y onto the unit `normal` by the shortest arc. */
function quaternionFromUp(normal) {
  const dot = Math.max(-1, Math.min(1, normal.y));
  if (dot >= 1 - 1e-9) return { x: 0, y: 0, z: 0, w: 1 };
  const half = Math.acos(dot) / 2;
  const axisX = normal.z;
  const axisZ = -normal.x;
  const axisLength = Math.hypot(axisX, axisZ) || 1;
  const scale = Math.sin(half) / axisLength;
  return { x: axisX * scale, y: 0, z: axisZ * scale, w: Math.cos(half) };
}

/** Projects a horizontal frame vector onto the plane normal to `normal`. */
function ontoPlane(vector, normal) {
  const alongNormal = vector.x * normal.x + vector.z * normal.z;
  const x = vector.x - normal.x * alongNormal;
  const y = -normal.y * alongNormal;
  const z = vector.z - normal.z * alongNormal;
  const length = Math.hypot(x, y, z) || 1;
  return { x: x / length, y: y / length, z: z / length };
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
 * helix, stopping at SUMMIT_RING_RADIUS, and layer 5 is the summit at the
 * centre.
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
    const surfaceNormal = trailNormalAtT(t);
    return {
      layer,
      index,
      t,
      position,
      tangent: frame.tangent,
      right: frame.right,
      yaw: frame.yaw,
      normal: terrainNormalAt(position.x, position.z),
      surfaceNormal,
      padQuaternion: quaternionFromUp(surfaceNormal)
    };
  }

  function placePosition(layer, index, subindex, maxStack = 2) {
    const info = placeInfo(layer, index);
    if (subindex === undefined || subindex === null) return info.position;
    const theta = (subindex * TAU) / Math.max(1, maxStack) - Math.PI / 4;
    const cos = Math.cos(theta) * STACK_RADIUS;
    const sin = Math.sin(theta) * STACK_RADIUS;
    const normal = info.surfaceNormal;
    // Lay the stack circle in the tilted trail plane instead of a level plane
    // so pieces on sloped places stand on the trail rather than sinking into
    // the uphill side or floating over the downhill side.
    const tangent = ontoPlane(info.tangent, normal);
    const right = ontoPlane(info.right, normal);
    return {
      x: info.position.x + normal.x * 0.01 + right.x * cos + tangent.x * sin,
      y: info.position.y + normal.y * 0.01 + right.y * cos + tangent.y * sin,
      z: info.position.z + normal.z * 0.01 + right.z * cos + tangent.z * sin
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
      y: CAMP_GROUND_Y + CAMP_SLOT_LIFT,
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

  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * SPIRAL_END;
    const edges = trailEdgesAtT(t, width);
    const left = edges.left;
    const right = edges.right;
    const normalLeft = terrainNormalAt(left.x, left.z);
    const normalRight = terrainNormalAt(right.x, right.z);

    const leftVertex = i * 2;
    const rightVertex = leftVertex + 1;
    positions[leftVertex * 3] = left.x;
    positions[leftVertex * 3 + 1] = left.y;
    positions[leftVertex * 3 + 2] = left.z;
    positions[rightVertex * 3] = right.x;
    positions[rightVertex * 3 + 1] = right.y;
    positions[rightVertex * 3 + 2] = right.z;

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

