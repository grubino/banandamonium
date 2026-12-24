import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KNOCK_DURATION_MS,
  STOMP_DURATION_MS,
  STOMP_IMPACT_FRACTION,
  amplifyQuaternion,
  knockPose,
  quatConjugate,
  quatFromX,
  quatMultiply,
  quatSlerp,
  stompPose
} from '../src/monkey-animation.js';
import { RIGGED_MONKEY_MODELS } from '../src/monkey-model-configs.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('stomp pose crouches, leaps, squashes on impact and recovers', () => {
  assert.ok(STOMP_DURATION_MS > 0);
  assert.ok(STOMP_IMPACT_FRACTION > 0.4 && STOMP_IMPACT_FRACTION < 0.9);
  const start = stompPose(0);
  assert.ok(near(start.lift, 0));
  assert.ok(near(start.squashY, 1));
  assert.ok(near(start.squashXZ, 1));
  assert.ok(near(start.tuck, 0));
  assert.ok(near(start.slam, 0));

  let maxLift = 0;
  for (let step = 0; step <= 100; step++) {
    maxLift = Math.max(maxLift, stompPose(step / 100).lift);
  }
  assert.ok(maxLift > 0.99, `expected full leap, got ${maxLift}`);

  const impact = stompPose(STOMP_IMPACT_FRACTION);
  assert.ok(near(impact.lift, 0, 1e-3));
  assert.ok(impact.squashY < 0.62, `expected impact squash, got ${impact.squashY}`);
  assert.ok(impact.squashXZ > 1.18, `expected impact squash, got ${impact.squashXZ}`);
  assert.ok(near(impact.tuck, 0, 0.05));
  assert.ok(impact.slam > 0.95);

  const end = stompPose(1);
  assert.ok(near(end.lift, 0));
  assert.ok(near(end.squashY, 1));
  assert.ok(near(end.squashXZ, 1));
  assert.ok(near(end.slam, 0));
});

test('stomp tuck peaks during the leap and lift rises monotonically', () => {
  const mid = stompPose(0.45);
  assert.ok(mid.tuck > 0.98, `tuck should be full mid-leap, got ${mid.tuck}`);
  assert.ok(mid.lift > 0.8, `should be airborne mid-leap, got ${mid.lift}`);
  let previous = -1;
  for (let step = 0; step <= 27; step++) {
    const pose = stompPose(0.2 + (step / 100));
    assert.ok(pose.lift >= previous - 1e-9, 'lift should not drop while rising');
    previous = pose.lift;
  }
});

test('knock pose completes a backward flip with a landing squash', () => {
  assert.ok(KNOCK_DURATION_MS > 0);
  const start = knockPose(0);
  assert.ok(near(start.flip, 0));
  assert.ok(near(start.flail, 0));
  assert.ok(near(start.squashY, 1));
  const mid = knockPose(0.44);
  assert.ok(mid.flip < -Math.PI * 0.9, 'mid-knock is upside down');
  assert.ok(mid.flail > 0.95, 'limbs flail mid-air');
  const landing = knockPose(0.9);
  assert.ok(landing.squashY < 0.8, 'landing squash');
  const end = knockPose(1);
  assert.ok(near(end.flip, -Math.PI * 2, 1e-4));
  assert.ok(near(end.squashY, 1, 1e-4));
  assert.ok(near(end.flail, 0, 1e-4));
});

test('quaternion helpers amplify a bone swing around its rest pose', () => {
  const rest = { x: 0, y: 0, z: 0, w: 1 };
  const current = quatFromX(0.3);
  const doubled = amplifyQuaternion(rest, current, 2);
  const expected = quatFromX(0.6);
  assert.ok(near(doubled.x, expected.x, 1e-6));
  assert.ok(near(doubled.w, expected.w, 1e-6));
  assert.ok(near(amplifyQuaternion(rest, current, 1).x, current.x, 1e-9));

  // Also works when the rest pose is rotated and the swing is composed on top.
  const restTilted = quatFromX(1.1);
  const swung = quatMultiply(restTilted, quatFromX(0.2));
  const amplified = amplifyQuaternion(restTilted, swung, 1.5);
  const expectedTilted = quatMultiply(restTilted, quatFromX(0.3));
  assert.ok(near(amplified.x, expectedTilted.x, 1e-6));
  assert.ok(near(amplified.w, expectedTilted.w, 1e-6));
  const relative = quatMultiply(quatConjugate(restTilted), amplified);
  assert.ok(near(relative.w, Math.cos(0.15), 1e-6));
});

test('quatSlerp interpolates halfway between two rotations', () => {
  const halfway = quatSlerp({ x: 0, y: 0, z: 0, w: 1 }, quatFromX(1), 0.5);
  const expected = quatFromX(0.5);
  assert.ok(near(halfway.x, expected.x, 1e-6));
  assert.ok(near(halfway.w, expected.w, 1e-6));
});

test('rigged model walk clips run at a visible cadence', () => {
  for (const model of RIGGED_MONKEY_MODELS) {
    assert.ok(model.walkSpeed >= 0.5 && model.walkSpeed <= 2.5,
      `${model.urlKey} walkSpeed ${model.walkSpeed} should keep the loop visibly moving`);
    assert.ok(model.idleSpeed > 0, `${model.urlKey} idleSpeed should be positive`);
    for (const [bone, settings] of Object.entries(model.gaitBoost || {})) {
      assert.ok(settings.gain > 1, `${model.urlKey} ${bone} boost should amplify the clip`);
    }
  }
});
