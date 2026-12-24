import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BANANA_SPACE_SPACING,
  bananaCardSpaces,
  pathIndex,
  pathLength,
  placeAtPathIndex
} from '../src/board-geometry.js';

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

function indicesFor(playerCount) {
  const layers = generateLayers(playerCount);
  return bananaCardSpaces(layers, playerCount).map(
    place => pathIndex(place.layer, place.index, layers));
}

test('first banana space is immediately after the furthest starting entrance', () => {
  const layers4 = generateLayers(4);
  const spaces4 = bananaCardSpaces(layers4, 4);
  const first = placeAtPathIndex(4 * (4 - 1) + 1, layers4);
  assert.deepEqual(first, { layer: 0, index: 13 });
  assert.ok(spaces4.some(p => p.layer === 0 && p.index === 13));
  assert.deepEqual(indicesFor(4), [13, 19, 25, 31, 37, 43, 49, 55]);
  assert.equal(pathLength(layers4), 57);
});

test('banana spaces follow the fixed path cadence for 2 and 6 players', () => {
  assert.deepEqual(indicesFor(2), [5, 11, 17, 23]);
  assert.deepEqual(indicesFor(6), [21, 27, 33, 39, 45, 51, 57, 63, 69, 75, 81]);
  assert.equal(BANANA_SPACE_SPACING, 6);
});

test('banana spaces never include the summit and round-trip through path indices', () => {
  for (const playerCount of [2, 3, 4, 5, 6]) {
    const layers = generateLayers(playerCount);
    const spaces = bananaCardSpaces(layers, playerCount);
    const total = pathLength(layers);
    assert.ok(spaces.length > 0);
    for (const space of spaces) {
      assert.ok(space.layer < 5, `summit should not be a banana space (${playerCount}p)`);
      const index = pathIndex(space.layer, space.index, layers);
      assert.deepEqual(placeAtPathIndex(index, layers), space);
    }
    const indices = spaces.map(s => pathIndex(s.layer, s.index, layers));
    for (let i = 1; i < indices.length; i++) {
      assert.equal(indices[i] - indices[i - 1], BANANA_SPACE_SPACING);
    }
    assert.ok(indices[0] === 4 * (playerCount - 1) + 1);
    assert.ok(indices.every(i => i < total - 1));
  }
});

test('player count can be inferred from the outer layer length', () => {
  const layers = generateLayers(4);
  assert.deepEqual(bananaCardSpaces(layers), bananaCardSpaces(layers, 4));
});
