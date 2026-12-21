import { CanvasSource, Texture } from 'pixi.js';
import {
  CubeGeometry,
  DirectionalLight,
  Geometry3D,
  Material3D,
  Mesh3D,
  View3D
} from '@pixi/3d';
import {
  ATLAS_COLUMNS,
  ATLAS_ROWS,
  DIE_PIPS,
  DIE_SIZE,
  buildDieGeometryData,
  quatForTopFace,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  quatSlerp
} from './dice-model.js';

const TAU = Math.PI * 2;
const MIN_ROLL_MS = 950;
const SETTLE_MS = 480;
const DIE_HALF = DIE_SIZE / 2;
const CELL = 128;

function makePipAtlasTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = CELL * ATLAS_COLUMNS;
  canvas.height = CELL * ATLAS_ROWS;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);

  for (let value = 1; value <= 6; value++) {
    const column = (value - 1) % ATLAS_COLUMNS;
    const row = Math.floor((value - 1) / ATLAS_COLUMNS);
    const x = column * CELL;
    const y = row * CELL;
    const gradient = context.createLinearGradient(x, y, x + CELL, y + CELL);
    gradient.addColorStop(0, '#fffaf0');
    gradient.addColorStop(1, '#e5dccb');
    context.fillStyle = gradient;
    context.fillRect(x, y, CELL, CELL);
    context.strokeStyle = 'rgba(70, 58, 44, 0.35)';
    context.lineWidth = 4;
    context.strokeRect(x + 2, y + 2, CELL - 4, CELL - 4);

    context.fillStyle = '#2c2730';
    const spread = CELL * 0.3;
    for (const [px, py] of DIE_PIPS[value]) {
      context.beginPath();
      context.arc(x + CELL / 2 + px * spread, y + CELL / 2 + py * spread, CELL * 0.073, 0, TAU);
      context.fill();
    }
  }
  return new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true })
  });
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutQuad(t) {
  return 1 - (1 - t) * (1 - t);
}

function lanePositions(count) {
  const columns = Math.min(Math.max(1, count), 3);
  const rows = Math.ceil(count / columns);
  const positions = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / columns);
    const column = i % columns;
    positions.push({
      x: (column - (columns - 1) / 2) * 1.02,
      z: (row - (rows - 1) / 2) * 0.92
    });
  }
  return positions;
}

export class DiceTray {
  constructor({ app, screenWidth, screenHeight }) {
    this.app = app;
    this.visible = false;
    this.mode = 'idle';
    this.actors = [];
    this.rollElapsedMs = 0;
    this.settleElapsedMs = 0;
    this.settleResolve = null;
    this.yaws = [];
    this.width = 300;
    this.height = 190;

    this.view = new View3D({
      width: this.width,
      height: this.height,
      autoResize: false,
      background: 0x22313b,
      environment: {
        skyColor: 0xfff2dd,
        groundColor: 0x16232b,
        intensity: 0.85
      }
    });
    this.view.camera.fov = 34;
    this.view.camera.position.set(0, 3.45, 4.35);
    this.view.camera.lookAt({ x: 0, y: 0.28, z: 0 });
    this.app.stage.addChild(this.view);
    this.view.visible = false;
    this.resize(screenWidth, screenHeight);
    this._buildTray();
  }

  resize(screenWidth, screenHeight) {
    const width = Math.max(190, Math.min(300, Math.round(screenWidth * 0.34)));
    const height = Math.round(width * 0.63);
    this.width = width;
    this.height = height;
    this.view.setSize(width, height);
    this.view.x = Math.max(8, screenWidth - width - 14);
    this.view.y = 14;
  }

  _buildTray() {
    const root = this.view.root;
    const sun = new DirectionalLight({ color: 0xfff4e0, intensity: 2.9 });
    sun.position.set(2.6, 6, 4);
    sun.lookAt({ x: 0, y: 0.3, z: 0 });
    root.addChild(sun);
    const fill = new DirectionalLight({ color: 0x9fc4ff, intensity: 0.55 });
    fill.position.set(-3, 2.5, 2);
    fill.lookAt({ x: 0, y: 0.3, z: 0 });
    root.addChild(fill);

    const feltMaterial = new Material3D({ baseColor: 0x1d5b46, roughness: 0.96 });
    new Mesh3D({
      geometry: new CubeGeometry({ width: 3.3, height: 0.12, depth: 2.25 }),
      material: feltMaterial,
      position: { x: 0, y: -0.06, z: 0 },
      castShadow: false,
      receiveShadow: true,
      parent: root
    });
    const woodMaterial = new Material3D({ baseColor: 0x4a3323, roughness: 0.82 });
    new Mesh3D({
      geometry: new CubeGeometry({ width: 3.55, height: 0.22, depth: 0.12 }),
      material: woodMaterial,
      position: { x: 0, y: 0.02, z: 1.16 },
      castShadow: false,
      receiveShadow: true,
      parent: root
    });
    new Mesh3D({
      geometry: new CubeGeometry({ width: 3.55, height: 0.22, depth: 0.12 }),
      material: woodMaterial,
      position: { x: 0, y: 0.02, z: -1.16 },
      castShadow: false,
      receiveShadow: true,
      parent: root
    });
    const sideGeometry = new CubeGeometry({ width: 0.12, height: 0.22, depth: 2.42 });
    new Mesh3D({
      geometry: sideGeometry,
      material: woodMaterial,
      position: { x: 1.72, y: 0.02, z: 0 },
      castShadow: false,
      receiveShadow: true,
      parent: root
    });
    new Mesh3D({
      geometry: sideGeometry,
      material: woodMaterial,
      position: { x: -1.72, y: 0.02, z: 0 },
      castShadow: false,
      receiveShadow: true,
      parent: root
    });

    this.dieGeometry = new Geometry3D(buildDieGeometryData(DIE_SIZE));
    this.atlasTexture = makePipAtlasTexture();
    this.dieMaterial = new Material3D({
      baseColorTexture: this.atlasTexture,
      baseColor: 0xffffff,
      roughness: 0.32,
      metallic: 0
    });
  }

  _ensureActors(count) {
    while (this.actors.length < count) {
      const mesh = new Mesh3D({
        label: `die-${this.actors.length}`,
        geometry: this.dieGeometry,
        material: this.dieMaterial,
        castShadow: false,
        receiveShadow: true,
        parent: this.view.root
      });
      this.actors.push({
        mesh,
        lane: { x: 0, z: 0 },
        axisA: { x: 1, y: 0, z: 0 },
        axisB: { x: 0, y: 0, z: 1 },
        spinSpeedA: 7,
        spinSpeedB: 5,
        spinPhaseA: 0,
        spinPhaseB: 0,
        bouncePhase: 0,
        driftPhase: 0,
        baseQuat: { x: 0, y: 0, z: 0, w: 1 },
        finalQuat: { x: 0, y: 0, z: 0, w: 1 },
        fromPos: { x: 0, y: DIE_HALF, z: 0 },
        fromQuat: { x: 0, y: 0, z: 0, w: 1 }
      });
    }
    this.actors.forEach((actor, index) => {
      actor.mesh.visible = index < count;
    });
  }

  _applyPose(actor, x, y, z, quat) {
    actor.mesh.position.set(x, y, z);
    actor.mesh.quaternion.set(quat.x, quat.y, quat.z, quat.w);
  }

  _restingPose(actor, index, value) {
    const yaw = this.yaws[index] !== undefined ? this.yaws[index] : index * 1.17 + 0.4;
    return {
      x: actor.lane.x,
      y: DIE_HALF,
      z: actor.lane.z,
      quat: quatForTopFace(value, yaw)
    };
  }

  _show() {
    this.visible = true;
    this.view.visible = true;
  }

  _resolveSettling() {
    if (this.settleResolve) {
      const resolve = this.settleResolve;
      this.settleResolve = null;
      resolve();
    }
  }

  show(values) {
    this._resolveSettling();
    if (this.mode === 'resting' &&
      this.targetValues &&
      this.targetValues.length === values.length &&
      this.targetValues.every((value, index) => value === values[index])) {
      this._show();
      return;
    }
    const count = values.length;
    this._ensureActors(count);
    const lanes = lanePositions(count);
    this.yaws = values.map((_, index) => (index * 1.17 + 0.42) % TAU);
    this.actors.forEach((actor, index) => {
      if (index >= count) return;
      actor.lane = lanes[index];
      const pose = this._restingPose(actor, index, values[index]);
      this._applyPose(actor, pose.x, pose.y, pose.z, pose.quat);
    });
    this.targetValues = values.slice();
    this.mode = 'resting';
    this._show();
  }

  beginRoll(count) {
    this._resolveSettling();
    this._ensureActors(count);
    const lanes = lanePositions(count);
    this.rollElapsedMs = 0;
    this.settleElapsedMs = 0;
    this.targetValues = null;
    this.yaws = [];
    for (let i = 0; i < count; i++) {
      const actor = this.actors[i];
      actor.lane = lanes[i];
      actor.spinSpeedA = 5.5 + Math.random() * 4.5;
      actor.spinSpeedB = 4 + Math.random() * 5;
      actor.spinPhaseA = Math.random() * TAU;
      actor.spinPhaseB = Math.random() * TAU;
      actor.bouncePhase = Math.random() * TAU;
      actor.driftPhase = Math.random() * TAU;
      const axisA = { x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random() * 2 - 1 };
      const axisB = { x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random() * 2 - 1 };
      const lenA = Math.hypot(axisA.x, axisA.y, axisA.z) || 1;
      const lenB = Math.hypot(axisB.x, axisB.y, axisB.z) || 1;
      actor.axisA = { x: axisA.x / lenA, y: axisA.y / lenA, z: axisA.z / lenA };
      actor.axisB = { x: axisB.x / lenB, y: axisB.y / lenB, z: axisB.z / lenB };
      actor.baseQuat = quatForTopFace(
        1 + Math.floor(Math.random() * 6),
        Math.random() * TAU);
    }
    this.mode = 'rolling';
    this._show();
    this._applyTumble();
  }

  finishRoll(values, { animate = true } = {}) {
    if (!values || values.length === 0) return Promise.resolve();
    const count = values.length;
    if (!animate || this.mode !== 'rolling') {
      this.show(values);
      return Promise.resolve();
    }
    this._ensureActors(count);
    const lanes = lanePositions(count);
    this.actors.forEach((actor, index) => {
      if (index < count) actor.lane = lanes[index];
    });
    this.targetValues = values.slice();
    this.yaws = values.map((_, index) => (index * 1.17 + 0.42) % TAU);
    this.mode = 'waiting';
    return new Promise(resolve => {
      this.settleResolve = resolve;
    });
  }

  _applyTumble() {
    const t = this.rollElapsedMs / 1000;
    const count = this.targetValues ? this.targetValues.length : this.actors.length;
    this.actors.forEach((actor, index) => {
      if (index >= count || !actor.mesh.visible) return;
      const bounce = Math.abs(Math.sin(t * 4.4 + actor.bouncePhase));
      const x = actor.lane.x + Math.sin(t * 2.3 + actor.driftPhase) * 0.24;
      const z = actor.lane.z + Math.cos(t * 1.9 + actor.driftPhase * 1.3) * 0.13;
      const y = 0.58 + bounce * 0.62;
      const spinA = quatFromAxisAngle(
        actor.axisA,
        t * actor.spinSpeedA + actor.spinPhaseA);
      const spinB = quatFromAxisAngle(
        actor.axisB,
        t * actor.spinSpeedB + actor.spinPhaseB);
      const quat = quatNormalize(
        quatMultiply(spinA, quatMultiply(spinB, actor.baseQuat)));
      this._applyPose(actor, x, y, z, quat);
    });
  }

  _beginSettling() {
    const values = this.targetValues;
    if (!values) return;
    values.forEach((value, index) => {
      const actor = this.actors[index];
      if (!actor) return;
      actor.fromPos = {
        x: actor.mesh.position.x,
        y: actor.mesh.position.y,
        z: actor.mesh.position.z
      };
      actor.fromQuat = {
        x: actor.mesh.quaternion.x,
        y: actor.mesh.quaternion.y,
        z: actor.mesh.quaternion.z,
        w: actor.mesh.quaternion.w
      };
      actor.finalQuat = this._restingPose(actor, index, value).quat;
    });
    this.settleElapsedMs = 0;
    this.mode = 'settling';
  }

  update(dtMs) {
    if (!this.visible || this.mode === 'idle' || this.mode === 'resting') return;
    this.rollElapsedMs += dtMs;
    if (this.mode === 'rolling' || this.mode === 'waiting') {
      this._applyTumble();
      if (this.mode === 'waiting' && this.rollElapsedMs >= MIN_ROLL_MS) {
        this._beginSettling();
      }
      return;
    }
    if (this.mode !== 'settling' || !this.targetValues) return;
    this.settleElapsedMs += dtMs;
    const p = Math.min(1, this.settleElapsedMs / SETTLE_MS);
    const positionEase = easeOutQuad(p);
    const rotationEase = easeInOutCubic(p);
    this.targetValues.forEach((value, index) => {
      const actor = this.actors[index];
      if (!actor) return;
      if (p >= 1) {
        const pose = this._restingPose(actor, index, value);
        this._applyPose(actor, pose.x, pose.y, pose.z, pose.quat);
        return;
      }
      const x = actor.fromPos.x + (actor.lane.x - actor.fromPos.x) * positionEase;
      const z = actor.fromPos.z + (actor.lane.z - actor.fromPos.z) * positionEase;
      const y = actor.fromPos.y +
        (DIE_HALF - actor.fromPos.y) * positionEase +
        Math.sin(p * Math.PI) * 0.16 * (1 - p);
      const quat = quatSlerp(actor.fromQuat, actor.finalQuat, rotationEase);
      this._applyPose(actor, x, y, z, quat);
    });
    if (p >= 1) {
      this.mode = 'resting';
      this._resolveSettling();
    }
  }

  cancelRoll() {
    this._resolveSettling();
    this.mode = 'idle';
    this.visible = false;
    this.view.visible = false;
  }

  hide() {
    this._resolveSettling();
    this.mode = 'idle';
    this.visible = false;
    this.view.visible = false;
  }
}
