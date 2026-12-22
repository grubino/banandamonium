import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSpiralGeometry,
  entranceIndex,
  nextSpace,
  placeParameter,
  transitionPath
} from '../src/board-geometry.js';

const SIDE_LENGTHS = [4, 4, 3, 2, 1];

/** Mirrors model.LayerGenerator: plain places, one linear spiral path. */
function generateLayers(playerCount) {
  const layers = [];
  for (let layer = 0; layer < 5; layer++) {
    const places = Array.from(
      { length: SIDE_LENGTHS[layer] * playerCount },
      () => ({ monkeys: [] }));
    layers.push(places);
  }
  layers.push([{ monkeys: [] }]);
  return layers;
}

function makeGeometry(playerCount) {
  const layers = generateLayers(playerCount);
  const geometry = createSpiralGeometry({
    layers,
    width: 1280,
    height: 720,
    spriteHeight: 27 * 1.5
  });
  return { layers, geometry };
}

function pointSegmentDistance(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(0, Math.min(1,
    ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function distanceToSpiralPolyline(point, geometry) {
  let minimum = Infinity;
  const spiral = geometry.spiralPoints;
  for (let i = 0; i < spiral.length - 1; i++) {
    minimum = Math.min(minimum, pointSegmentDistance(point, spiral[i], spiral[i + 1]));
  }
  return minimum;
}

function samePoint(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;
}

test('all place dots lie on the drawn spiral', () => {
  for (let playerCount = 2; playerCount <= 6; playerCount++) {
    const { geometry } = makeGeometry(playerCount);
    geometry.placePositions.forEach((places, layer) => {
      places.forEach((point, index) => {
        const distance = distanceToSpiralPolyline(point, geometry);
        assert.ok(distance < 0.5,
          `dot layer ${layer} index ${index} (${playerCount}p) is ${distance.toFixed(2)}px off the spiral`);
      });
    });
  }
});

test('every one-space move stays on the drawn spiral', () => {
  const tolerance = 0.75;
  for (let playerCount = 2; playerCount <= 6; playerCount++) {
    const { layers, geometry } = makeGeometry(playerCount);
    for (let layer = 0; layer < 6; layer++) {
      for (let index = 0; index < layers[layer].length; index++) {
        const destination = nextSpace(layer, index, layers);
        if (layer === 5) {
          assert.equal(destination, null);
          continue;
        }
        assert.ok(destination);
        const { points } = transitionPath(
          layer, index, destination.layer, destination.index, layers, geometry);

        // Curve-following move: every straight tween segment must stay
        // within tolerance of the smooth spiral curve that is drawn.
        const tFrom = placeParameter(layer, index, layers);
        const tTo = placeParameter(destination.layer, destination.index, layers);
        assert.ok(tTo > tFrom);
        const segmentCount = points.length - 1;
        const step = (tTo - tFrom) / segmentCount;
        let worst = 0;
        for (let segment = 0; segment < segmentCount; segment++) {
          const tA = tFrom + step * segment;
          const tB = tA + step;
          assert.ok(samePoint(points[segment], geometry.pointAt(tA)));
          assert.ok(samePoint(points[segment + 1], geometry.pointAt(tB)));
          const chordMid = {
            x: (points[segment].x + points[segment + 1].x) / 2,
            y: (points[segment].y + points[segment + 1].y) / 2
          };
          const curveMid = geometry.pointAt((tA + tB) / 2);
          worst = Math.max(worst, Math.hypot(chordMid.x - curveMid.x, chordMid.y - curveMid.y));
        }
        assert.ok(worst <= tolerance,
          `one-space move L${layer}P${index} -> ` +
          `L${destination.layer}P${destination.index} (${playerCount}p) ` +
          `leaves the spiral by ${worst.toFixed(2)}px`);
      }
    }
  }
});

test('the spiral is a line with outer-layer entrances and shared climb seams', () => {
  for (let playerCount = 2; playerCount <= 6; playerCount++) {
    const { layers } = makeGeometry(playerCount);
    const side = layers[0].length / playerCount;
    const entrances = Array.from({ length: playerCount },
      (_, color) => entranceIndex(color, layers, playerCount));

    // Each player enters at a different place on the outermost layer.
    entrances.forEach((index, color) => {
      assert.equal(index, side * color);
      assert.ok(index >= 0 && index < layers[0].length);
    });
    assert.equal(new Set(entrances).size, playerCount);

    // Later entrances are closer to the summit (shorter remaining path).
    const totalPlaces = layers.slice(0, 5).reduce((sum, places) => sum + places.length, 1);
    const remainingSteps = entrances.map(entrance => totalPlaces - 1 - entrance);
    for (let color = 1; color < playerCount; color++) {
      assert.ok(remainingSteps[color] < remainingSteps[color - 1],
        'later entrances should be closer to the summit');
    }

    // Every player climbs at the same seam: end of a layer -> first of next.
    for (let layer = 0; layer < 5; layer++) {
      const lastPlace = layers[layer].length - 1;
      assert.deepEqual(nextSpace(layer, lastPlace, layers), { layer: layer + 1, index: 0 });
      assert.notDeepEqual(nextSpace(layer, lastPlace, layers), { layer, index: 0 });
    }
  }
});
