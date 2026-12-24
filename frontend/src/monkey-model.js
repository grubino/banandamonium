import {
  CapsuleGeometry,
  Container3D,
  Material3D,
  Mesh3D,
  SphereGeometry
} from '@pixi/3d';
import {
  KNOCK_DURATION_MS,
  STOMP_DURATION_MS,
  STOMP_IMPACT_FRACTION,
  knockPose,
  stompPose
} from './monkey-animation.js';

const STOMP_HOP_HEIGHT = 0.4;
const KNOCK_PIVOT_HEIGHT = 0.62;

/** Shared geometries and materials for the procedural fallback monkeys. */
export function createProceduralMonkeyAssets(playerColors) {
  const geometries = {
    torso: new CapsuleGeometry({ radius: 0.25, height: 0.66, radialSegments: 8, heightSegments: 2 }),
    head: new SphereGeometry({ radius: 0.24, widthSegments: 10, heightSegments: 8 }),
    muzzle: new SphereGeometry({ radius: 0.13, widthSegments: 8, heightSegments: 6 }),
    ear: new SphereGeometry({ radius: 0.085, widthSegments: 8, heightSegments: 6 }),
    eye: new SphereGeometry({ radius: 0.034, widthSegments: 6, heightSegments: 4 }),
    arm: new CapsuleGeometry({ radius: 0.068, height: 0.34, radialSegments: 6, heightSegments: 1 }),
    leg: new CapsuleGeometry({ radius: 0.075, height: 0.34, radialSegments: 6, heightSegments: 1 }),
    hand: new SphereGeometry({ radius: 0.08, widthSegments: 6, heightSegments: 5 }),
    foot: new SphereGeometry({ radius: 0.085, widthSegments: 6, heightSegments: 5 }),
    tail: new CapsuleGeometry({ radius: 0.045, height: 0.24, radialSegments: 6, heightSegments: 1 })
  };
  const bodyMaterials = playerColors.map(
    baseColor => new Material3D({ baseColor, roughness: 0.78, metallic: 0 }));
  const muzzleMaterial = new Material3D({ baseColor: 0xe4b98b, roughness: 0.85 });
  const darkMaterial = new Material3D({ baseColor: 0x3a2a22, roughness: 0.9 });
  const limbMaterial = new Material3D({ baseColor: 0x6b4a35, roughness: 0.85 });
  return { geometries, bodyMaterials, muzzleMaterial, darkMaterial, limbMaterial };
}

function addMesh(parent, geometry, material, position = {}) {
  const mesh = new Mesh3D({
    geometry,
    material,
    position,
    castShadow: true,
    receiveShadow: true,
    eventMode: 'passive'
  });
  parent.addChild(mesh);
  return mesh;
}

/**
 * A simple articulated monkey assembled from built-in 3D shapes. The root
 * faces +Z, stands with its feet at y = 0, and exposes enough of the old
 * sprite interface (position, bananaData, gotoAndPlay/gotoAndStop, update)
 * to drive it through the existing turn/animation controller.
 */
export const MONKEY_BASE_SCALE = 1.0;

export class MonkeyView {
  constructor({ color, monkeyId, assets, stackSize = 1 }) {
    this.assets = assets;
    this.bananaData = {
      color,
      monkeyId,
      stackSize,
      layer: undefined,
      index: undefined
    };
    this.state = 'idle';
    this.time = Math.random() * 10;
    this.walkBlend = 0;
    this.action = null;
    this.root = new Container3D({ label: `monkey-${color}-${monkeyId}` });
    this.root.scale.set(MONKEY_BASE_SCALE);
    this.body = new Container3D({ parent: this.root });
    this._buildBody(color);
  }

  get position() {
    return this.root.position;
  }

  get x() { return this.root.position.x; }
  set x(value) { this.root.position.x = value; }
  get y() { return this.root.position.y; }
  set y(value) { this.root.position.y = value; }
  get z() { return this.root.position.z; }
  set z(value) { this.root.position.z = value; }

  setPosition(position) {
    this.root.position.set(position.x, position.y, position.z);
    return this;
  }

  setYaw(yaw) {
    this.root.rotation.y = yaw;
  }

  faceDirection(dx, dz) {
    if (Math.abs(dx) + Math.abs(dz) < 1e-6) return;
    this.root.rotation.y = Math.atan2(dx, dz);
  }

  setStackScale(scale) {
    this.root.scale.set(MONKEY_BASE_SCALE * scale);
  }

  _buildBody(color) {
    const { geometries: g, bodyMaterials, muzzleMaterial, darkMaterial, limbMaterial } = this.assets;
    const bodyMaterial = bodyMaterials[color % bodyMaterials.length];

    addMesh(this.body, g.torso, bodyMaterial, { x: 0, y: 0.52, z: 0 });
    // Belly patch gives the body a bit of character from the front.
    const belly = addMesh(this.body, g.muzzle, muzzleMaterial, { x: 0, y: 0.5, z: 0.17 });
    belly.scale.set(1.1, 1.25, 0.55);

    this.head = new Container3D({ parent: this.body, position: { x: 0, y: 1.0, z: 0 } });
    addMesh(this.head, g.head, bodyMaterial);
    const muzzle = addMesh(this.head, g.muzzle, muzzleMaterial, { x: 0, y: -0.045, z: 0.185 });
    muzzle.scale.set(1.15, 0.82, 1.0);
    addMesh(this.head, g.eye, darkMaterial, { x: -0.085, y: 0.06, z: 0.205 });
    addMesh(this.head, g.eye, darkMaterial, { x: 0.085, y: 0.06, z: 0.205 });
    addMesh(this.head, g.eye, darkMaterial, { x: 0, y: -0.02, z: 0.305 });
    addMesh(this.head, g.ear, bodyMaterial, { x: -0.225, y: 0.015, z: 0 });
    addMesh(this.head, g.ear, bodyMaterial, { x: 0.225, y: 0.015, z: 0 });

    this.armLeft = new Container3D({ parent: this.body, position: { x: -0.29, y: 0.72, z: 0 } });
    this.armRight = new Container3D({ parent: this.body, position: { x: 0.29, y: 0.72, z: 0 } });
    for (const [pivot, side] of [[this.armLeft, -1], [this.armRight, 1]]) {
      pivot.rotation.z = side * -0.18;
      addMesh(pivot, g.arm, bodyMaterial, { x: 0, y: -0.16, z: 0 });
      addMesh(pivot, g.hand, limbMaterial, { x: 0, y: -0.34, z: 0.01 });
    }

    this.legLeft = new Container3D({ parent: this.body, position: { x: -0.13, y: 0.3, z: 0 } });
    this.legRight = new Container3D({ parent: this.body, position: { x: 0.13, y: 0.3, z: 0 } });
    for (const pivot of [this.legLeft, this.legRight]) {
      addMesh(pivot, g.leg, limbMaterial, { x: 0, y: -0.15, z: 0 });
      const foot = addMesh(pivot, g.foot, darkMaterial, { x: 0, y: -0.3, z: 0.06 });
      foot.scale.set(1.0, 0.55, 1.35);
    }

    this.tail = new Container3D({ parent: this.body, position: { x: 0, y: 0.38, z: -0.2 } });
    const tail1 = addMesh(this.tail, g.tail, bodyMaterial, { x: 0, y: 0.02, z: -0.12 });
    tail1.rotation.x = 0.85;
    const tail2 = addMesh(this.tail, g.tail, bodyMaterial, { x: 0, y: 0.16, z: -0.24 });
    tail2.rotation.x = 0.35;
    const tail3 = addMesh(this.tail, g.tail, bodyMaterial, { x: 0, y: 0.32, z: -0.29 });
    tail3.rotation.x = -0.2;
  }

  gotoAndPlay(name) {
    this.state = name && /walk/i.test(name) ? 'walk' : 'idle';
  }

  gotoAndStop(name) {
    this.state = 'idle';
  }

  play() {}

  playStomp(options = {}) {
    const { durationMs = STOMP_DURATION_MS, onImpact = null } = options;
    return this._startAction('stomp', durationMs, onImpact);
  }

  playKnock(durationMs = KNOCK_DURATION_MS) {
    return this._startAction('knock', durationMs);
  }

  cancelAction() {
    if (!this.action) return;
    const action = this.action;
    this.action = null;
    if (action.resolve) action.resolve();
  }

  _startAction(type, durationMs, onImpact = null) {
    this.cancelAction();
    return new Promise(resolve => {
      this.action = {
        type,
        elapsed: 0,
        duration: Math.max(0.1, durationMs / 1000),
        onImpact,
        impacted: false,
        resolve
      };
    });
  }

  _stepAction(dt) {
    const action = this.action;
    if (!action) return null;
    action.elapsed += dt;
    if (action.type === 'stomp' && action.onImpact && !action.impacted &&
      action.elapsed >= action.duration * STOMP_IMPACT_FRACTION) {
      action.impacted = true;
      action.onImpact();
    }
    if (action.elapsed >= action.duration) {
      this.action = null;
      if (action.resolve) action.resolve();
      return null;
    }
    return { type: action.type, progress: action.elapsed / action.duration };
  }

  update(dtMs) {
    const dt = Math.min(dtMs, 100) / 1000;
    this.time += dt;
    const actionState = this._stepAction(dt);
    const targetBlend = this.state === 'walk' ? 1 : 0;
    this.walkBlend += (targetBlend - this.walkBlend) * Math.min(1, dt * 12);
    const walk = this.walkBlend;
    const idlePhase = this.time * 2.2;
    // A slower, bouncier two-beat trot: the stride cycle takes ~0.85s and the
    // body bounces once per diagonal step.
    const stride = this.time * 7.4;
    const swing = Math.sin(stride) * (0.1 + walk * 0.62);
    const idleSwing = Math.sin(idlePhase) * 0.035;
    const beat = Math.abs(Math.sin(stride));
    const idleBob = Math.sin(idlePhase * 2) * 0.012 * (1 - walk);

    let armLeftX = swing + idleSwing;
    let armRightX = -swing - idleSwing;
    // Open the arms slightly while trotting and pump them with the stride.
    let armFlare = 0.18 - 0.07 * walk;
    let legLeftX = -swing * 0.95;
    let legRightX = swing * 0.95;
    let bodyPosY = idleBob + beat * 0.09 * walk;
    let bodyPosZ = 0;
    let bodyRotX = walk * (0.085 + beat * 0.02);
    let bodyRotZ = Math.sin(stride) * 0.05 * walk;
    let scaleXZ = 1;
    let scaleY = 1;
    let headX = beat * 0.05 * walk;

    if (actionState) {
      if (actionState.type === 'stomp') {
        const pose = stompPose(actionState.progress);
        bodyPosY += pose.lift * STOMP_HOP_HEIGHT;
        bodyRotX = pose.tuck * 0.14 + pose.slam * 0.1;
        bodyRotZ = 0;
        scaleXZ = pose.squashXZ;
        scaleY = pose.squashY;
        // Tuck knees and arms up for the leap, then stomp the legs down.
        legLeftX = -pose.tuck * 1.1 + pose.slam * 0.5;
        legRightX = -pose.tuck * 1.1 + pose.slam * 0.5;
        armLeftX = pose.tuck * 1.25 - pose.slam * 0.7;
        armRightX = pose.tuck * 1.25 - pose.slam * 0.7;
        armFlare = 0.18 - pose.tuck * 0.3;
        headX = pose.tuck * 0.16 - pose.slam * 0.1;
      } else {
        const pose = knockPose(actionState.progress);
        bodyPosY = KNOCK_PIVOT_HEIGHT - KNOCK_PIVOT_HEIGHT * Math.cos(pose.flip);
        bodyPosZ = -KNOCK_PIVOT_HEIGHT * Math.sin(pose.flip);
        bodyRotX = pose.flip;
        bodyRotZ = 0;
        scaleXZ = pose.squashXZ;
        scaleY = pose.squashY;
        armLeftX = pose.flail * 1.3;
        armRightX = pose.flail * 1.3;
        armFlare = 0.18 - pose.flail * 0.15;
        legLeftX = -pose.flail * 0.9;
        legRightX = -pose.flail * 0.9;
        headX = -pose.flail * 0.2;
      }
    }

    this.armLeft.rotation.x = armLeftX;
    this.armRight.rotation.x = armRightX;
    this.armLeft.rotation.z = armFlare;
    this.armRight.rotation.z = -armFlare;
    this.legLeft.rotation.x = legLeftX;
    this.legRight.rotation.x = legRightX;
    this.body.position.y = bodyPosY;
    this.body.position.z = bodyPosZ;
    this.body.rotation.x = bodyRotX;
    this.body.rotation.z = bodyRotZ;
    this.body.scale.set(scaleXZ, scaleY, scaleXZ);
    this.head.rotation.x = headX;
    this.head.rotation.y = Math.sin(idlePhase * 0.6) * 0.12 * (1 - walk);
    this.tail.rotation.y =
      Math.sin(this.time * (3.2 - walk * 0.6)) * (0.22 + walk * 0.22);
    this.tail.rotation.x = Math.sin(this.time * 2.1) * 0.08 + walk * 0.06;
  }

  destroy() {
    this.root.destroy({ children: true });
  }
}
