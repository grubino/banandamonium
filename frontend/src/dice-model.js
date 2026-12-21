/** Shared die size in world units. */
export const DIE_SIZE = 0.8;
export const ATLAS_COLUMNS = 3;
export const ATLAS_ROWS = 2;

/** Face normals and pip values, with opposite faces summing to 7. */
export const DIE_FACES = [
  { value: 1, normal: { x: 0, y: 1, z: 0 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 0, z: -1 } },
  { value: 6, normal: { x: 0, y: -1, z: 0 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 0, z: 1 } },
  { value: 2, normal: { x: 0, y: 0, z: 1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } },
  { value: 5, normal: { x: 0, y: 0, z: -1 }, right: { x: -1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } },
  { value: 3, normal: { x: 1, y: 0, z: 0 }, right: { x: 0, y: 0, z: -1 }, up: { x: 0, y: 1, z: 0 } },
  { value: 4, normal: { x: -1, y: 0, z: 0 }, right: { x: 0, y: 0, z: 1 }, up: { x: 0, y: 1, z: 0 } }
];

export const DIE_FACE_NORMALS = Object.fromEntries(
  DIE_FACES.map(face => [face.value, face.normal]));

/** Pip grid positions in a face's local [-1, 1] square (y points down). */
const PIP_GRID = {
  tl: [-0.52, -0.52],
  tr: [0.52, -0.52],
  c: [0, 0],
  bl: [-0.52, 0.52],
  br: [0.52, 0.52],
  ml: [-0.52, 0],
  mr: [0.52, 0]
};

export const DIE_PIPS = {
  1: [PIP_GRID.c],
  2: [PIP_GRID.tl, PIP_GRID.br],
  3: [PIP_GRID.tl, PIP_GRID.c, PIP_GRID.br],
  4: [PIP_GRID.tl, PIP_GRID.tr, PIP_GRID.bl, PIP_GRID.br],
  5: [PIP_GRID.tl, PIP_GRID.tr, PIP_GRID.c, PIP_GRID.bl, PIP_GRID.br],
  6: [PIP_GRID.tl, PIP_GRID.ml, PIP_GRID.bl, PIP_GRID.tr, PIP_GRID.mr, PIP_GRID.br]
};

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function quatMultiply(a, b) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
  };
}

export function quatNormalize(q) {
  const length = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length };
}

export function quatFromAxisAngle(axis, angle) {
  const length = Math.hypot(axis.x, axis.y, axis.z) || 1;
  const half = angle / 2;
  const sin = Math.sin(half) / length;
  return {
    x: axis.x * sin,
    y: axis.y * sin,
    z: axis.z * sin,
    w: Math.cos(half)
  };
}

export function quatRotateVector(q, v) {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x
  };
}

/** Shortest-arc rotation taking `from` onto `to` (both unit vectors). */
export function quatFromUnitVectors(from, to) {
  const d = dot(from, to) + 1;
  if (d < 1e-6) {
    if (Math.abs(from.x) > Math.abs(from.z)) {
      return quatNormalize({ x: -from.y, y: from.x, z: 0, w: 0 });
    }
    return quatNormalize({ x: 0, y: -from.z, z: from.y, w: 0 });
  }
  return quatNormalize({
    x: from.y * to.z - from.z * to.y,
    y: from.z * to.x - from.x * to.z,
    z: from.x * to.y - from.y * to.x,
    w: d
  });
}

/** Resting orientation where `value` faces straight up (+Y), then yaw about Y. */
export function quatForTopFace(value, yaw = 0) {
  const normal = DIE_FACE_NORMALS[value];
  if (!normal) throw new Error(`invalid die face ${value}`);
  const up = { x: 0, y: 1, z: 0 };
  const align = quatFromUnitVectors(normal, up);
  if (!yaw) return align;
  const turn = quatFromAxisAngle(up, yaw);
  return quatNormalize(quatMultiply(turn, align));
}

export function quatSlerp(a, b, t) {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let cosHalf = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cosHalf < 0) {
    cosHalf = -cosHalf;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (cosHalf > 0.9995) {
    return quatNormalize({
      x: a.x + (bx - a.x) * t,
      y: a.y + (by - a.y) * t,
      z: a.z + (bz - a.z) * t,
      w: a.w + (bw - a.w) * t
    });
  }
  const halfAngle = Math.acos(Math.min(1, cosHalf));
  const sinHalf = Math.sin(halfAngle);
  const weightA = Math.sin((1 - t) * halfAngle) / sinHalf;
  const weightB = Math.sin(t * halfAngle) / sinHalf;
  return {
    x: a.x * weightA + bx * weightB,
    y: a.y * weightA + by * weightB,
    z: a.z * weightA + bz * weightB,
    w: a.w * weightA + bw * weightB
  };
}

/**
 * Cube geometry with every face mapped to its pip-number cell in a 3x2
 * atlas (values 1..6). Face winding is outward with normals supplied.
 */
export function buildDieGeometryData(size = DIE_SIZE) {
  const half = size / 2;
  const positions = new Float32Array(DIE_FACES.length * 4 * 3);
  const normals = new Float32Array(DIE_FACES.length * 4 * 3);
  const uvs = new Float32Array(DIE_FACES.length * 4 * 2);
  const indices = new Uint16Array(DIE_FACES.length * 6);
  let offset = 0;

  DIE_FACES.forEach((face, faceIndex) => {
    const { normal, right, up, value } = face;
    const column = (value - 1) % ATLAS_COLUMNS;
    const row = Math.floor((value - 1) / ATLAS_COLUMNS);
    const u0 = column / ATLAS_COLUMNS;
    const u1 = (column + 1) / ATLAS_COLUMNS;
    const v0 = row / ATLAS_ROWS;
    const v1 = (row + 1) / ATLAS_ROWS;
    const corners = [
      { r: -half, u: -half, uu: u0, vv: v1 },
      { r: half, u: -half, uu: u1, vv: v1 },
      { r: half, u: half, uu: u1, vv: v0 },
      { r: -half, u: half, uu: u0, vv: v0 }
    ];
    corners.forEach((corner, cornerIndex) => {
      const vertex = faceIndex * 4 + cornerIndex;
      positions[vertex * 3] = normal.x * half + right.x * corner.r + up.x * corner.u;
      positions[vertex * 3 + 1] = normal.y * half + right.y * corner.r + up.y * corner.u;
      positions[vertex * 3 + 2] = normal.z * half + right.z * corner.r + up.z * corner.u;
      normals[vertex * 3] = normal.x;
      normals[vertex * 3 + 1] = normal.y;
      normals[vertex * 3 + 2] = normal.z;
      uvs[vertex * 2] = corner.uu;
      uvs[vertex * 2 + 1] = corner.vv;
    });
    const base = faceIndex * 4;
    indices[offset++] = base;
    indices[offset++] = base + 1;
    indices[offset++] = base + 2;
    indices[offset++] = base;
    indices[offset++] = base + 2;
    indices[offset++] = base + 3;
  });

  return { positions, normals, uvs, indices, vertexCount: DIE_FACES.length * 4 };
}
