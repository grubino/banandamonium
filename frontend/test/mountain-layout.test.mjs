import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMP_GROUND_Y,
  CAMP_ORBIT_RADIUS,
  CAMP_SLOT_LIFT,
  MOUNTAIN_HEIGHT,
  MOUNTAIN_RADIUS,
  SUMMIT_RING_RADIUS,
  TRAIL_TEXTURE_TILE_LENGTH,
  TRAIL_WIDTH,
  WORLD_RADIUS,
  buildTerrainGeometryData,
  buildTrailGeometryData,
  buildTrailPebbleGeometryData,
  buildTrailSkirtGeometryData,
  createMountainLayout,
  terrainHeightAt,
  terrainLayerCoordinateAtV,
  terrainNormalAt
} from '../src/board-layout-3d.js';
import { SPIRAL_END, entranceIndex, nextSpace, placeParameter } from '../src/board-geometry.js';

const SIDE_LENGTHS = [4, 4, 3, 2, 1];

function generateLayers(playerCount) {
  const layers = [];
  for (let layer = 0; layer < 5; layer++) {
    layers.push(Array.from(
      { length: SIDE_LENGTHS[layer] * playerCount },
      () => ({ monkeys: [] })));
  }
  layers.push([{ monkeys: [] }]);
  return layers;
}

function makeLayout(playerCount) {
  const layers = generateLayers(playerCount);
  return { layers, layout: createMountainLayout({ layers, playerCount }) };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function pointSegmentDistance3D(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  if (lengthSquared === 0) return distance(point, a);
  const t = Math.max(0, Math.min(1,
    ((point.x - a.x) * dx + (point.y - a.y) * dy + (point.z - a.z) * dz) /
    lengthSquared));
  return Math.hypot(
    point.x - (a.x + t * dx),
    point.y - (a.y + t * dy),
    point.z - (a.z + t * dz));
}

function distanceToTrail(point, layout) {
  let minimum = Infinity;
  const samples = 600;
  let previous = layout.pathPointAt(0);
  for (let i = 1; i <= samples; i++) {
    const current = layout.pathPointAt((i / samples) * SPIRAL_END);
    minimum = Math.min(minimum, pointSegmentDistance3D(point, previous, current));
    previous = current;
  }
  return minimum;
}

function rotateQuaternion(q, v) {
  const c1 = {
    x: q.y * v.z - q.z * v.y,
    y: q.z * v.x - q.x * v.z,
    z: q.x * v.y - q.y * v.x
  };
  const c2 = {
    x: q.y * c1.z - q.z * c1.y,
    y: q.z * c1.x - q.x * c1.z,
    z: q.x * c1.y - q.y * c1.x
  };
  return {
    x: v.x + 2 * (q.w * c1.x + c2.x),
    y: v.y + 2 * (q.w * c1.y + c2.y),
    z: v.z + 2 * (q.w * c1.z + c2.z)
  };
}

/** Rendered ribbon mesh height at (x, z), or null outside the ribbon. */
function ribbonHeightAt(trail, x, z) {
  let best = null;
  const samples = trail.vertexCount / 2 - 1;
  const vertex = index => ({
    x: trail.positions[index * 3],
    y: trail.positions[index * 3 + 1],
    z: trail.positions[index * 3 + 2]
  });
  for (let i = 0; i < samples; i++) {
    const a = vertex(i * 2);
    const b = vertex(i * 2 + 1);
    const c = vertex(i * 2 + 2);
    const d = vertex(i * 2 + 3);
    const e1 = { x: b.x - a.x, z: b.z - a.z };
    const e2 = { x: c.x - a.x, z: c.z - a.z };
    const det = e1.x * e2.z - e1.z * e2.x;
    if (Math.abs(det) < 1e-12) continue;
    const px = x - a.x;
    const pz = z - a.z;
    const s = (px * e2.z - pz * e2.x) / det;
    const u = (e1.x * pz - e1.z * px) / det;
    if (s < -0.05 || s > 1.05 || u < -0.02 || u > 1.02) continue;
    const y = (1 - u) * ((1 - s) * a.y + s * b.y) + u * ((1 - s) * c.y + s * d.y);
    const rank = Math.abs(s - 0.5) + Math.abs(u - 0.5);
    if (!best || rank < best.rank) best = { y, rank };
  }
  return best ? best.y : null;
}

test('all 3D places lie on the spiral trail and climb the mountain', () => {
  for (let playerCount = 2; playerCount <= 6; playerCount++) {
    const { layers, layout } = makeLayout(playerCount);
    let previousHeight = -Infinity;
    let previousT = -Infinity;
    for (let layer = 0; layer < layers.length; layer++) {
      for (let index = 0; index < layers[layer].length; index++) {
        if (layer === 5) continue;
        const info = layout.placeInfo(layer, index);
        const offTrail = distanceToTrail(info.position, layout);
        assert.ok(offTrail < 0.01,
          `L${layer}P${index} (${playerCount}p) is ${offTrail} off the trail`);
        const t = placeParameter(layer, index, layers);
        assert.ok(t > previousT, 'places progress along the spiral');
        assert.ok(info.position.y >= previousHeight - 1e-6, 'places do not descend');
        previousT = t;
        previousHeight = info.position.y;
      }
    }
    const summit = layout.placeInfo(5, 0);
    assert.ok(Math.abs(summit.position.x) < 1e-6);
    assert.ok(Math.abs(summit.position.z) < 1e-6);
    assert.ok(summit.position.y > MOUNTAIN_HEIGHT);
  }
});

test('every 3D one-space move follows the trail curve', () => {
  for (let playerCount = 2; playerCount <= 6; playerCount++) {
    const { layers, layout } = makeLayout(playerCount);
    for (let layer = 0; layer < 5; layer++) {
      for (let index = 0; index < layers[layer].length; index++) {
        const destination = nextSpace(layer, index, layers);
        assert.ok(destination);
        const { points, tFrom, tTo } =
          layout.transitionSamples3D(layer, index, destination.layer, destination.index);
        assert.ok(tTo > tFrom);
        assert.ok(distance(points[0], layout.pathPointAt(tFrom)) < 1e-6);
        assert.ok(distance(points[points.length - 1], layout.pathPointAt(tTo)) < 1e-6);
        for (let i = 0; i < points.length - 1; i++) {
          const mid = {
            x: (points[i].x + points[i + 1].x) / 2,
            y: (points[i].y + points[i + 1].y) / 2,
            z: (points[i].z + points[i + 1].z) / 2
          };
          const tMid = tFrom + (tTo - tFrom) * ((i + 0.5) / (points.length - 1));
          assert.ok(distance(mid, layout.pathPointAt(tMid)) < 0.05,
            'chord stays close to the 3D spiral');
        }
      }
    }
  }
});

test('upper layers have room for pads and pieces at every player count', () => {
  for (let playerCount = 2; playerCount <= 6; playerCount++) {
    const { layers, layout } = makeLayout(playerCount);
    for (let layer = 0; layer < 5; layer++) {
      const count = layers[layer].length;
      for (let index = 0; index < count; index++) {
        const a = layout.placeInfo(layer, index).position;
        const b = layout.placeInfo(layer, (index + 1) % count).position;
        assert.ok(distance(a, b) > 1.4,
          `L${layer}P${index} (${playerCount}p) is too close to its neighbour`);
      }
    }
    const lastLayer4 = layout.placeInfo(4, layers[4].length - 1).position;
    const summit = layout.placeInfo(5, 0).position;
    assert.ok(distance(lastLayer4, summit) > 1.2,
      `last layer-4 place is too close to the summit (${playerCount}p)`);
    assert.ok(Math.hypot(lastLayer4.x, lastLayer4.z) > SUMMIT_RING_RADIUS,
      'the top layer sits outside the summit ring');
  }
});

test('terrain band mapping follows the climbing layers', () => {
  assert.ok(Math.abs(terrainLayerCoordinateAtV(1)) < 1e-9);
  assert.ok(Math.abs(
    terrainLayerCoordinateAtV(SUMMIT_RING_RADIUS / MOUNTAIN_RADIUS) - 5) < 1e-9);
  assert.ok(Math.abs(terrainLayerCoordinateAtV(0) - 5) < 1e-9);
  let previous = -Infinity;
  for (let step = 0; step <= 20; step++) {
    const band = terrainLayerCoordinateAtV(1 - step / 20);
    assert.ok(band >= previous - 1e-9, 'band coordinate increases toward the summit');
    previous = band;
  }
});

test('3D camps sit outside their layer-0 entrances', () => {
  for (let playerCount = 2; playerCount <= 6; playerCount++) {
    const { layers, layout } = makeLayout(playerCount);
    const centers = [];
    for (let color = 0; color < playerCount; color++) {
      const entry = layout.entrancePosition(color);
      const center = layout.campCenter(color);
      const centerRadius = Math.hypot(center.x, center.z);
      assert.ok(Math.abs(centerRadius - CAMP_ORBIT_RADIUS) < 1e-6);
      assert.ok(centerRadius > MOUNTAIN_RADIUS);
      assert.ok(Math.hypot(entry.x, entry.z) <= MOUNTAIN_RADIUS + 1e-6);
      centers.push(center);
      const slot = layout.campPosition(color, 101);
      assert.ok(Math.hypot(slot.x - center.x, slot.z - center.z) < 1.26);
    }
    const indices = Array.from({ length: playerCount },
      (_, color) => entranceIndex(color, layers, playerCount));
    assert.equal(new Set(indices).size, playerCount);
    for (let a = 0; a < centers.length; a++) {
      for (let b = a + 1; b < centers.length; b++) {
        assert.ok(distance(centers[a], centers[b]) > 2);
      }
    }
    assert.ok(WORLD_RADIUS > CAMP_ORBIT_RADIUS);
  }
});

test('place pads tilt to sit flush on the sloped trail', () => {
  const trail = buildTrailGeometryData();
  const padHeight = 0.07;
  const padRadius = 0.23;
  for (let playerCount = 2; playerCount <= 6; playerCount++) {
    const { layers, layout } = makeLayout(playerCount);
    for (let layer = 0; layer < 5; layer++) {
      for (let index = 0; index < layers[layer].length; index++) {
        const info = layout.placeInfo(layer, index);
        const normal = info.surfaceNormal;
        const q = info.padQuaternion;
        assert.ok(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 1e-9,
          'pad quaternion is a unit quaternion');
        assert.ok(distance(rotateQuaternion(q, { x: 0, y: 1, z: 0 }), normal) < 1e-6,
          'pad quaternion turns +Y onto the trail normal');
        assert.ok(Math.abs(Math.hypot(normal.x, normal.y, normal.z) - 1) < 1e-9);
        assert.ok(normal.y > 0.8, 'trail normals face upward');

        const onPlane = vector => {
          const alongNormal = vector.x * normal.x + vector.z * normal.z;
          const x = vector.x - normal.x * alongNormal;
          const y = -normal.y * alongNormal;
          const z = vector.z - normal.z * alongNormal;
          const length = Math.hypot(x, y, z) || 1;
          return { x: x / length, y: y / length, z: z / length };
        };
        const right = onPlane(info.right);
        const tangent = onPlane(info.tangent);
        let overRibbon = 0;
        for (let step = 0; step < 8; step++) {
          const angle = (step / 8) * Math.PI * 2;
          const rim = {
            x: right.x * Math.cos(angle) + tangent.x * Math.sin(angle),
            y: right.y * Math.cos(angle) + tangent.y * Math.sin(angle),
            z: right.z * Math.cos(angle) + tangent.z * Math.sin(angle)
          };
          // `info.position` is the pad's top centre and the pad lies in the
          // plane normal to `surfaceNormal`, so the top rim stays parallel to
          // the ribbon and clears it all the way around. (The first place
          // straddles the start of the ribbon, so its rim there is partly off
          // the mesh.)
          const top = {
            x: info.position.x + rim.x * padRadius,
            y: info.position.y + rim.y * padRadius,
            z: info.position.z + rim.z * padRadius
          };
          const ribbonY = ribbonHeightAt(trail, top.x, top.z);
          if (ribbonY !== null) {
            overRibbon++;
            const clearance = (top.y - ribbonY) * normal.y;
            assert.ok(clearance > 0.02 && clearance < 0.09,
              `L${layer}P${index} (${playerCount}p) pad top clearance ${clearance}`);
          }
          const bottom = {
            x: top.x - normal.x * padHeight,
            y: top.y - normal.y * padHeight,
            z: top.z - normal.z * padHeight
          };
          assert.ok(bottom.y > terrainHeightAt(bottom.x, bottom.z),
            `L${layer}P${index} (${playerCount}p) pad underside clears the terrain`);
        }
        assert.ok(overRibbon >= 4,
          `L${layer}P${index} (${playerCount}p) pad top sits over the trail`);
        for (const maxStack of [2, 3]) {
          for (let sub = 0; sub < maxStack; sub++) {
            const position = layout.placePosition(layer, index, sub, maxStack);
            const ribbonY = ribbonHeightAt(trail, position.x, position.z);
            const surface = Math.max(
              terrainHeightAt(position.x, position.z),
              ribbonY === null ? -Infinity : ribbonY);
            assert.ok(position.y - surface > 0.02,
              `L${layer}P${index} (${playerCount}p) stacked piece sits on the trail`);
          }
        }
      }
    }
  }
});

test('camp slots stand slightly proud of the camp platform', () => {
  for (let playerCount = 2; playerCount <= 6; playerCount++) {
    const { layout } = makeLayout(playerCount);
    for (let color = 0; color < playerCount; color++) {
      const slot = layout.campPosition(color, 7);
      assert.equal(slot.y, CAMP_GROUND_Y + CAMP_SLOT_LIFT);
      assert.ok(CAMP_SLOT_LIFT > 0);
    }
  }
});

test('terrain heightfield and trail geometry arrays are valid', () => {
  for (let x = -MOUNTAIN_RADIUS; x <= MOUNTAIN_RADIUS; x += 1.5) {
    for (let z = -MOUNTAIN_RADIUS; z <= MOUNTAIN_RADIUS; z += 1.5) {
      const height = terrainHeightAt(x, z);
      assert.ok(Number.isFinite(height));
      const normal = terrainNormalAt(x, z);
      assert.ok(normal.y > 0, 'terrain normals face upward');
      const length = Math.hypot(normal.x, normal.y, normal.z);
      assert.ok(Math.abs(length - 1) < 1e-6);
    }
  }
  const terrain = buildTerrainGeometryData({ radialSegments: 16, angularSegments: 32 });
  assert.equal(terrain.positions.length, terrain.vertexCount * 3);
  assert.equal(terrain.normals.length, terrain.vertexCount * 3);
  assert.equal(terrain.uvs.length, terrain.vertexCount * 2);
  assert.equal(terrain.indices.length, 16 * 32 * 6);
  assert.ok(terrain.normals.every(Number.isFinite));
  assert.ok(Math.max(...terrain.indices) < terrain.vertexCount);

  const trail = buildTrailGeometryData({ samples: 24 });
  assert.equal(trail.vertexCount, 50);
  assert.equal(trail.indices.length, 24 * 6);
  assert.ok(Math.max(...trail.indices) < trail.vertexCount);
  assert.ok(trail.positions.every(Number.isFinite));
});

test('trail ribbon has ragged dirt shoulders and arc-length tiling', () => {
  const trail = buildTrailGeometryData({ samples: 160 });
  const count = trail.vertexCount / 2;
  const widths = [];
  const centres = [];
  for (let i = 0; i < count; i++) {
    const left = {
      x: trail.positions[i * 6],
      y: trail.positions[i * 6 + 1],
      z: trail.positions[i * 6 + 2]
    };
    const right = {
      x: trail.positions[i * 6 + 3],
      y: trail.positions[i * 6 + 4],
      z: trail.positions[i * 6 + 5]
    };
    widths.push(Math.hypot(left.x - right.x, left.z - right.z));
    centres.push({
      x: (left.x + right.x) / 2,
      y: (left.y + right.y) / 2,
      z: (left.z + right.z) / 2
    });
  }
  const minWidth = Math.min(...widths);
  const maxWidth = Math.max(...widths);
  // Shoulders wander enough to look trodden without pinching below the pads.
  assert.ok(maxWidth - minWidth > 0.06,
    `trail width varies by ${(maxWidth - minWidth).toFixed(3)}`);
  assert.ok(minWidth > 0.45,
    `trail stays wide enough for pads (${minWidth.toFixed(3)})`);
  assert.ok(maxWidth < TRAIL_WIDTH * 1.35,
    'trail stays a path, not a plaza');

  // UV v advances with world arc length in tile-length units so the dirt
  // texture tiles uniformly along the whole climb.
  let arc = 0;
  assert.equal(trail.uvs[1], 0);
  for (let i = 1; i < count; i++) {
    arc += distance(centres[i - 1], centres[i]);
    const v = trail.uvs[i * 4 + 1];
    assert.equal(trail.uvs[i * 4 + 3], v);
    assert.ok(v > trail.uvs[(i - 1) * 4 + 1], 'UV v increases along the trail');
    const expected = arc / TRAIL_TEXTURE_TILE_LENGTH;
    assert.ok(Math.abs(v - expected) < 0.05 + expected * 0.015,
      `UV v at sample ${i} (${v.toFixed(3)}) tracks arc length (${expected.toFixed(3)})`);
  }
  assert.ok(trail.uvs[(count - 1) * 4 + 1] > 10,
    'texture repeats many times along the trail');
});

test('trail banks hang from both shoulders down into the terrain', () => {
  const samples = 64;
  const skirt = buildTrailSkirtGeometryData({ samples });
  assert.equal(skirt.vertexCount, (samples + 1) * 4);
  assert.equal(skirt.indices.length, samples * 12);
  assert.ok(Math.max(...skirt.indices) < skirt.vertexCount);
  assert.ok(skirt.positions.every(Number.isFinite));
  assert.ok(skirt.normals.every(Number.isFinite));
  for (let i = 0; i <= samples; i++) {
    const base = i * 4;
    for (const side of [0, 2]) {
      const top = (base + side) * 3;
      const bottom = (base + side + 1) * 3;
      const height = skirt.positions[top + 1] - skirt.positions[bottom + 1];
      assert.ok(height > 0.05,
        `bank at sample ${i} reaches the terrain (${height.toFixed(3)})`);
      assert.ok(
        Math.hypot(
          skirt.positions[top] - skirt.positions[bottom],
          skirt.positions[top + 2] - skirt.positions[bottom + 2]
        ) < 1e-6,
        'bank hangs vertically from the trail edge'
      );
    }
  }
});

test('trail pebbles are valid unit-normal geometry inside the world', () => {
  const count = 40;
  const pebbles = buildTrailPebbleGeometryData({ count, seed: 123 });
  assert.equal(pebbles.vertexCount, count * 24);
  assert.equal(pebbles.indices.length, count * 24);
  assert.ok(Math.max(...pebbles.indices) < pebbles.vertexCount);
  assert.ok(pebbles.positions.every(Number.isFinite));
  for (let i = 0; i < pebbles.vertexCount; i++) {
    const nx = pebbles.normals[i * 3];
    const ny = pebbles.normals[i * 3 + 1];
    const nz = pebbles.normals[i * 3 + 2];
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-5,
      `pebble normal ${i} is unit length`);
    const x = pebbles.positions[i * 3];
    const y = pebbles.positions[i * 3 + 1];
    const z = pebbles.positions[i * 3 + 2];
    assert.ok(Math.hypot(x, z) <= WORLD_RADIUS);
    assert.ok(y > -0.1 && y < MOUNTAIN_HEIGHT + 1, 'pebbles stay on the trail');
  }
});
