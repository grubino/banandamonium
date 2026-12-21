import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATLAS_COLUMNS,
  ATLAS_ROWS,
  DIE_FACES,
  DIE_FACE_NORMALS,
  buildDieGeometryData,
  quatForTopFace,
  quatRotateVector,
  quatSlerp
} from '../src/dice-model.js';

test('opposite die faces sum to seven and top-face quaternions put that face up', () => {
  const seen = new Set();
  for (const face of DIE_FACES) {
    seen.add(face.value);
    const opposite = DIE_FACE_NORMALS[7 - face.value];
    assert.ok(opposite);
    assert.ok(face.normal.x === -opposite.x && face.normal.y === -opposite.y && face.normal.z === -opposite.z);
  }
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5, 6]);

  for (let value = 1; value <= 6; value++) {
    for (const yaw of [0, 0.7, Math.PI, -1.9]) {
      const q = quatForTopFace(value, yaw);
      const rotated = quatRotateVector(q, DIE_FACE_NORMALS[value]);
      assert.ok(Math.abs(rotated.x) < 1e-6);
      assert.ok(Math.abs(rotated.y - 1) < 1e-6);
      assert.ok(Math.abs(rotated.z) < 1e-6);
      assert.ok(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 1e-6);
    }
  }
});

test('quaternion slerp reaches the target orientation', () => {
  const a = quatForTopFace(1, 0);
  const b = quatForTopFace(6, 1.2);
  const mid = quatSlerp(a, b, 0.5);
  assert.ok(Math.abs(Math.hypot(mid.x, mid.y, mid.z, mid.w) - 1) < 1e-6);
  const end = quatSlerp(a, b, 1);
  const rotated = quatRotateVector(end, DIE_FACE_NORMALS[6]);
  assert.ok(Math.abs(rotated.y - 1) < 1e-5);
});

test('die geometry has 6 outward faces mapped to atlas cells', () => {
  const data = buildDieGeometryData(1);
  assert.equal(data.vertexCount, 24);
  assert.equal(data.indices.length, 36);
  assert.equal(data.positions.length, 24 * 3);
  assert.equal(data.uvs.length, 24 * 2);
  for (let faceIndex = 0; faceIndex < 6; faceIndex++) {
    const face = DIE_FACES[faceIndex];
    const base = faceIndex * 4;
    // Every corner lies on the face's plane and has the face normal.
    for (let corner = 0; corner < 4; corner++) {
      const vertex = base + corner;
      const x = data.positions[vertex * 3];
      const y = data.positions[vertex * 3 + 1];
      const z = data.positions[vertex * 3 + 2];
      const plane = x * face.normal.x + y * face.normal.y + z * face.normal.z;
      assert.ok(Math.abs(plane - 0.5) < 1e-5);
      assert.equal(data.normals[vertex * 3], face.normal.x);
      assert.equal(data.normals[vertex * 3 + 1], face.normal.y);
      assert.equal(data.normals[vertex * 3 + 2], face.normal.z);
    }
    // Triangle winding produces the same outward normal.
    const [i0, i1, i2] = data.indices.slice(faceIndex * 6, faceIndex * 6 + 3);
    const a = data.positions.slice(i0 * 3, i0 * 3 + 3);
    const b = data.positions.slice(i1 * 3, i1 * 3 + 3);
    const c = data.positions.slice(i2 * 3, i2 * 3 + 3);
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cross = [
      ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2],
      ab[0] * ac[1] - ab[1] * ac[0]
    ];
    assert.ok(cross[0] * face.normal.x + cross[1] * face.normal.y + cross[2] * face.normal.z > 0);

    // UV cell matches value layout (3 columns x 2 rows).
    const column = (face.value - 1) % ATLAS_COLUMNS;
    const row = Math.floor((face.value - 1) / ATLAS_COLUMNS);
    for (let corner = 0; corner < 4; corner++) {
      const u = data.uvs[(base + corner) * 2];
      const v = data.uvs[(base + corner) * 2 + 1];
      assert.ok(u >= column / ATLAS_COLUMNS - 1e-6 && u <= (column + 1) / ATLAS_COLUMNS + 1e-6);
      assert.ok(v >= row / ATLAS_ROWS - 1e-6 && v <= (row + 1) / ATLAS_ROWS + 1e-6);
    }
  }
});
