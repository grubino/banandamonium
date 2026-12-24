import test from 'node:test';
import assert from 'node:assert/strict';
import {
  campFireEmberState,
  campFireFlamePose,
  campFireFlicker
} from '../src/camp-fire-model.js';

test('campfire flicker stays in a safe brightness range', () => {
  for (let i = 0; i < 300; i++) {
    const value = campFireFlicker(i * 0.037, i * 0.71);
    assert.ok(value >= 0 && value <= 1, `flicker out of range: ${value}`);
  }
});

test('campfire flame poses vary over time but stay bounded', () => {
  const a = campFireFlamePose(0, 0.4);
  const b = campFireFlamePose(0.37, 0.4);
  assert.notDeepEqual(a, b);
  for (let i = 0; i < 200; i++) {
    const pose = campFireFlamePose(i * 0.07, 1.2, 1.1);
    assert.ok(pose.heightFactor >= 0.81 && pose.heightFactor <= 1.15);
    assert.ok(pose.widthFactor >= 0.82 && pose.widthFactor <= 1.02);
    assert.ok(Math.abs(pose.sway) <= 1);
    assert.ok(Math.abs(pose.drift) <= 1);
  }
});

test('campfire embers loop upward, shrink and fade out', () => {
  const start = campFireEmberState(0, 0.1, 0.3);
  const later = campFireEmberState(1.2, 0.1, 0.3);
  assert.ok(later.progress > start.progress);
  assert.ok(later.y > start.y);
  assert.ok(later.size < start.size);
  assert.equal(campFireEmberState(0, 0.96, 0.3).visible, false);

  for (let i = 0; i < 200; i++) {
    const state = campFireEmberState(i * 0.09, i * 0.17, 0.35);
    assert.ok(state.progress >= 0 && state.progress < 1);
    assert.ok(state.y >= 0.26 && state.y <= 1.12);
    assert.ok(state.size > 0 && state.size <= 0.032);
  }
});
