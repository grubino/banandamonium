import {
  CapsuleGeometry,
  Container3D,
  Material3D,
  Mesh3D,
  SphereGeometry
} from '@pixi/3d';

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

  update(dtMs) {
    const dt = Math.min(dtMs, 100) / 1000;
    this.time += dt;
    const targetBlend = this.state === 'walk' ? 1 : 0;
    this.walkBlend += (targetBlend - this.walkBlend) * Math.min(1, dt * 14);
    const walk = this.walkBlend;
    const idlePhase = this.time * 2.2;
    const stride = this.time * 11.5;
    const swing = Math.sin(stride) * (0.12 + walk * 0.72);
    const idleSwing = Math.sin(idlePhase) * 0.04;

    this.armLeft.rotation.x = swing + idleSwing;
    this.armRight.rotation.x = -swing - idleSwing;
    this.legLeft.rotation.x = -swing * 0.9;
    this.legRight.rotation.x = swing * 0.9;
    this.body.position.y =
      Math.sin(idlePhase * 2) * 0.012 * (1 - walk) +
      Math.abs(Math.sin(stride)) * 0.085 * walk;
    this.head.rotation.y = Math.sin(idlePhase * 0.6) * 0.12 * (1 - walk);
    this.tail.rotation.y = Math.sin(this.time * 3.2) * (0.22 + walk * 0.18);
    this.tail.rotation.x = Math.sin(this.time * 2.1) * 0.08;
  }

  destroy() {
    this.root.destroy({ children: true });
  }
}
