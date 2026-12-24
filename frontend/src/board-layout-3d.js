import {
  SPIRAL_END,
  SPIRAL_TURNS,
  bananaCardSpaces,
  bananaSpaceKey,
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
/**
 * World length covered by one vertical repeat of the tiled trail texture.
 * `buildTrailGeometryData` maps ribbon UV v to arc length in these units so
 * dirt detail stays evenly scaled from the wide base to the narrow summit.
 */
export const TRAIL_TEXTURE_TILE_LENGTH = 6.4;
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

const TRAIL_EDGE_WIDTH_BASE = 1.08;

/**
 * Smooth, deterministic widening and narrowing of the trail's shoulders. The
 * centreline never moves (places and pieces are computed from it); only the
 * two edges wander so the dirt path reads as an uneven trodden track rather
 * than a straight ribbon.
 */
function trailEdgeWobble(t) {
  const wave = (frequency, phase) => Math.sin(t * TAU * frequency + phase);
  return {
    left: TRAIL_EDGE_WIDTH_BASE +
      0.065 * wave(4.3, 0.7) + 0.04 * wave(7.1, 2.1) + 0.018 * wave(9.7, 1.3),
    right: TRAIL_EDGE_WIDTH_BASE +
      0.065 * wave(3.7, 2.9) + 0.04 * wave(7.9, 0.4) + 0.018 * wave(9.1, 4.2)
  };
}

/** Left and right edge points of the trail ribbon at parameter t. */
function trailEdgesAtT(t, width = TRAIL_WIDTH) {
  const surface = surfacePointAtT(t);
  const frame = frameAtT(t);
  const wobble = trailEdgeWobble(t);
  const leftHalfWidth = (width / 2) * wobble.left;
  const rightHalfWidth = (width / 2) * wobble.right;
  const leftX = surface.x - frame.right.x * leftHalfWidth;
  const leftZ = surface.z - frame.right.z * leftHalfWidth;
  const rightX = surface.x + frame.right.x * rightHalfWidth;
  const rightZ = surface.z + frame.right.z * rightHalfWidth;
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
function trailPointAtT(t, width = TRAIL_WIDTH) {
  const surface = surfacePointAtT(t);
  const edges = trailEdgesAtT(t, width);
  return {
    x: surface.x,
    y: (edges.left.y + edges.right.y) / 2,
    z: surface.z
  };
}

/** Cumulative world-space length of the trail centreline at each sample. */
function trailArcLengths(samples, width = TRAIL_WIDTH) {
  const arc = new Float64Array(samples + 1);
  let previous = trailPointAtT(0, width);
  for (let i = 1; i <= samples; i++) {
    const current = trailPointAtT((i / samples) * SPIRAL_END, width);
    arc[i] = arc[i - 1] + Math.hypot(
      current.x - previous.x,
      current.y - previous.y,
      current.z - previous.z
    );
    previous = current;
  }
  return arc;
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
  const bananaSpaceList = bananaCardSpaces(layers, playerCount);
  const bananaSpaceSet = new Set(bananaSpaceList.map(p => bananaSpaceKey(p.layer, p.index)));

  function isBananaCardSpace(layer, index) {
    return bananaSpaceSet.has(bananaSpaceKey(layer, index));
  }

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
    bananaSpaces: bananaSpaceList,
    isBananaCardSpace,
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
  const arcLengths = trailArcLengths(samples, width);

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

    // UV v follows world arc length in tile-length units; the trail texture
    // repeats vertically so dirt detail keeps its scale up the whole climb.
    const v = arcLengths[i] / TRAIL_TEXTURE_TILE_LENGTH;
    uvs[leftVertex * 2] = 0;
    uvs[leftVertex * 2 + 1] = v;
    uvs[rightVertex * 2] = 1;
    uvs[rightVertex * 2 + 1] = v;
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

/**
 * Earth banks along both trail shoulders. Each wall hangs from a ribbon edge
 * down into the terrain so the dirt path reads as a raised trodden bed cut
 * into the mountain instead of a floating strip.
 */
export function buildTrailSkirtGeometryData({
  samples = 480,
  width = TRAIL_WIDTH,
  sink = 0.015
} = {}) {
  const vertexCount = (samples + 1) * 4;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(samples * 12);
  const arcLengths = trailArcLengths(samples, width);

  // Slightly lifted normals keep the banks catching warm sunlight instead of
  // rendering as dark vertical slits.
  const tilt = 0.45 / Math.hypot(1, 0.45);
  const flat = 1 / Math.hypot(1, 0.45);

  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * SPIRAL_END;
    const edges = trailEdgesAtT(t, width);
    const frame = frameAtT(t);
    const v = arcLengths[i] / TRAIL_TEXTURE_TILE_LENGTH;
    const base = i * 4;
    const leftNx = -frame.right.x * flat;
    const leftNz = -frame.right.z * flat;
    const rightNx = frame.right.x * flat;
    const rightNz = frame.right.z * flat;

    positions[base * 3] = edges.left.x;
    positions[base * 3 + 1] = edges.left.y;
    positions[base * 3 + 2] = edges.left.z;
    positions[(base + 1) * 3] = edges.left.x;
    positions[(base + 1) * 3 + 1] = terrainHeightAt(edges.left.x, edges.left.z) - sink;
    positions[(base + 1) * 3 + 2] = edges.left.z;
    normals[base * 3] = leftNx;
    normals[base * 3 + 1] = tilt;
    normals[base * 3 + 2] = leftNz;
    normals[(base + 1) * 3] = leftNx;
    normals[(base + 1) * 3 + 1] = tilt;
    normals[(base + 1) * 3 + 2] = leftNz;
    // The banks sample the dark outer band of the trail texture so they carry
    // the same earthy rim as the path's edge.
    uvs[base * 2] = 0.015;
    uvs[base * 2 + 1] = v;
    uvs[(base + 1) * 2] = 0.14;
    uvs[(base + 1) * 2 + 1] = v;

    positions[(base + 2) * 3] = edges.right.x;
    positions[(base + 2) * 3 + 1] = edges.right.y;
    positions[(base + 2) * 3 + 2] = edges.right.z;
    positions[(base + 3) * 3] = edges.right.x;
    positions[(base + 3) * 3 + 1] = terrainHeightAt(edges.right.x, edges.right.z) - sink;
    positions[(base + 3) * 3 + 2] = edges.right.z;
    normals[(base + 2) * 3] = rightNx;
    normals[(base + 2) * 3 + 1] = tilt;
    normals[(base + 2) * 3 + 2] = rightNz;
    normals[(base + 3) * 3] = rightNx;
    normals[(base + 3) * 3 + 1] = tilt;
    normals[(base + 3) * 3 + 2] = rightNz;
    uvs[(base + 2) * 2] = 0.985;
    uvs[(base + 2) * 2 + 1] = v;
    uvs[(base + 3) * 2] = 0.86;
    uvs[(base + 3) * 2 + 1] = v;
  }

  let offset = 0;
  for (let i = 0; i < samples; i++) {
    const lT0 = i * 4;
    const lB0 = lT0 + 1;
    const rT0 = lT0 + 2;
    const rB0 = lT0 + 3;
    const lT1 = lT0 + 4;
    const lB1 = lT0 + 5;
    const rT1 = lT0 + 6;
    const rB1 = lT0 + 7;
    indices[offset++] = lT0;
    indices[offset++] = lT1;
    indices[offset++] = lB0;
    indices[offset++] = lB1;
    indices[offset++] = lB0;
    indices[offset++] = lT1;
    indices[offset++] = rT0;
    indices[offset++] = rB0;
    indices[offset++] = rT1;
    indices[offset++] = rB1;
    indices[offset++] = rT1;
    indices[offset++] = rB0;
  }

  return { positions, normals, uvs, indices, vertexCount };
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Scattered low-poly pebbles and clods resting on the dirt ribbon, mostly
 * near the shoulders. Returned as one merged geometry so the whole scatter
 * costs a single draw call. Each pebble is a squashed, jittered octahedron
 * with flat face normals.
 */
export function buildTrailPebbleGeometryData({
  count = 120,
  seed = 907,
  minRadius = 0.016,
  maxRadius = 0.05,
  embed = 0.35
} = {}) {
  const random = seededRandom(seed);
  const vertexCount = count * 24;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(count * 24);
  const faceUvs = [[0, 0], [1, 0], [0.5, 1]];

  let vertex = 0;
  let index = 0;
  for (let p = 0; p < count; p++) {
    const t = 0.004 + (SPIRAL_END - 0.008) * random();
    const edges = trailEdgesAtT(t);
    const center = trailPointAtT(t);
    const edge = random() < 0.5 ? edges.left : edges.right;
    // Most stones gather along the shoulders; a few sit mid-path.
    const spread = random() < 0.78
      ? 0.55 + 0.42 * random()
      : 0.12 + 0.43 * random();
    const x = center.x + (edge.x - center.x) * spread;
    const z = center.z + (edge.z - center.z) * spread;
    const surfaceY = center.y + (edge.y - center.y) * spread;

    const radius = minRadius + (maxRadius - minRadius) * Math.pow(random(), 1.7);
    const rx = radius * (0.85 + 0.3 * random());
    const rz = radius * (0.85 + 0.3 * random());
    const ry = radius * (0.5 + 0.28 * random());
    const yaw = random() * TAU;
    const cosYaw = Math.cos(yaw);
    const sinYaw = Math.sin(yaw);
    const centerY = surfaceY + ry * embed;

    const ring = [];
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * TAU + (random() - 0.5) * 0.55;
      const reach = 0.82 + 0.36 * random();
      ring.push({
        x: Math.cos(angle) * reach,
        y: (random() - 0.5) * 0.22,
        z: Math.sin(angle) * reach
      });
    }
    const top = { x: (random() - 0.5) * 0.45, y: 1, z: (random() - 0.5) * 0.45 };
    const bottom = { x: (random() - 0.5) * 0.45, y: -0.7, z: (random() - 0.5) * 0.45 };
    const faces = [];
    for (let i = 0; i < 4; i++) {
      faces.push([top, ring[(i + 1) % 4], ring[i]]);
      faces.push([bottom, ring[i], ring[(i + 1) % 4]]);
    }
    const place = point => {
      const sx = point.x * rx;
      const sy = point.y * ry;
      const sz = point.z * rz;
      return {
        x: x + sx * cosYaw - sz * sinYaw,
        y: centerY + sy,
        z: z + sx * sinYaw + sz * cosYaw
      };
    };
    for (const face of faces) {
      const a = place(face[0]);
      const b = place(face[1]);
      const c = place(face[2]);
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const abz = b.z - a.z;
      const acx = c.x - a.x;
      const acy = c.y - a.y;
      const acz = c.z - a.z;
      let nx = aby * acz - abz * acy;
      let ny = abz * acx - abx * acz;
      let nz = abx * acy - aby * acx;
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
      [a, b, c].forEach((point, corner) => {
        positions[vertex * 3] = point.x;
        positions[vertex * 3 + 1] = point.y;
        positions[vertex * 3 + 2] = point.z;
        normals[vertex * 3] = nx;
        normals[vertex * 3 + 1] = ny;
        normals[vertex * 3 + 2] = nz;
        uvs[vertex * 2] = faceUvs[corner][0];
        uvs[vertex * 2 + 1] = faceUvs[corner][1];
        vertex++;
      });
      indices[index++] = vertex - 3;
      indices[index++] = vertex - 2;
      indices[index++] = vertex - 1;
    }
  }

  return { positions, normals, uvs, indices, vertexCount };
}

