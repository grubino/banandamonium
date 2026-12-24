import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMoveWaypoints, directMotionWaypoints } from '../src/board-geometry.js';

function centerPoints(count = 15) {
  return Array.from({ length: count }, (_, i) => ({
    x: i * 0.1,
    y: 0.1,
    z: -i * 0.1
  }));
}

test('intermediate waypoints stay on the trail centreline', () => {
  const points = centerPoints();
  const centerTarget = points[points.length - 1];
  const waypoints = buildMoveWaypoints(points, { ...centerTarget }, centerTarget);
  assert.equal(waypoints.length, points.length);
  waypoints.forEach((point, i) => {
    assert.deepEqual(point, points[i]);
  });
});

test('final stack-slot offset ramps in smoothly over the last waypoints', () => {
  const points = centerPoints();
  const centerTarget = points[points.length - 1];
  const target = {
    x: centerTarget.x + 0.36,
    y: centerTarget.y + 0.02,
    z: centerTarget.z - 0.36
  };
  const waypoints = buildMoveWaypoints(points, target, centerTarget, 5);
  assert.deepEqual(waypoints[waypoints.length - 1], target);
  // Early waypoints remain untouched on the centreline.
  for (let i = 0; i < waypoints.length - 5; i++) {
    assert.deepEqual(waypoints[i], points[i]);
  }
  // Lateral offset increases monotonically over the blend window with no jump
  // larger than one fifth of the total offset.
  const offsets = waypoints.map((point, i) =>
    Math.hypot(point.x - points[i].x, point.z - points[i].z));
  const totalOffset = Math.hypot(0.36, 0.36);
  for (let i = waypoints.length - 5; i < waypoints.length; i++) {
    if (i > waypoints.length - 5) {
      assert.ok(offsets[i] >= offsets[i - 1] - 1e-9);
      assert.ok(offsets[i] - offsets[i - 1] <= totalOffset / 5 + 1e-9);
    }
  }
  assert.ok(Math.abs(offsets[offsets.length - 1] - totalOffset) < 1e-9);
});

test('slide transitions go straight between their spaces', () => {
  const from = { x: 3, y: 1.2, z: 4 };
  const target = { x: 1.5, y: 2.4, z: 2 };
  const points = directMotionWaypoints(from, target, 'slideUp', 5);
  assert.equal(points.length, 2);
  assert.deepEqual(points[0], from);
  assert.deepEqual(points[1], target);
});

test('swap transitions arc directly over the terrain clearance', () => {
  const from = { x: 3, y: 1.2, z: 4 };
  const target = { x: -3, y: 1.5, z: -2 };
  const points = directMotionWaypoints(from, target, 'swap', 5, 0.75);
  assert.equal(points.length, 3);
  assert.deepEqual(points[0], from);
  assert.deepEqual(points[2], target);
  assert.equal(points[1].x, 0);
  assert.equal(points[1].z, 1);
  assert.ok(points[1].y >= 5.75 - 1e-9);
});
