import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMP_ORBIT_RADIUS,
  MOUNTAIN_HEIGHT,
  MOUNTAIN_RADIUS,
  WORLD_RADIUS,
  buildTerrainGeometryData,
  buildTrailGeometryData,
  createMountainLayout,
  terrainHeightAt,
  terrainNormalAt
} from '../src/board-layout-3d.js';
import { entranceIndex, nextSpace, placeParameter } from '../src/board-geometry.js';

const SIDE_LENGTHS = [4, 4, 3, 3, 2];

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
    const current = layout.pathPointAt((i / samples) * 5.35);
    minimum = Math.min(minimum, pointSegmentDistance3D(point, previous, current));
    previous = current;
  }
  return minimum;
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
