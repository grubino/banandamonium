import { Application, CanvasSource, Texture } from 'pixi.js';
import {
  Container3D,
  CylinderGeometry,
  DirectionalLight,
  Geometry3D,
  Material3D,
  Mesh3D,
  Sphere,
  Sprite3D,
  TorusGeometry,
  Vector3,
  View3D
} from '@pixi/3d';
import { OrbitCamera } from '@pixi/3d/extras';
import {
  BASE_GROUND_RADIUS,
  CAMP_GROUND_Y,
  WORLD_RADIUS,
  buildTerrainGeometryData,
  buildTrailGeometryData
} from './board-layout-3d.js';
import { createMonkeyAssets, MonkeyView } from './monkey-model.js';
import { DiceTray } from './dice-scene.js';

const TAU = Math.PI * 2;
const BACKGROUND = 0xdce9f1;

function colorToCss(color) {
  return `#${Number(color).toString(16).padStart(6, '0')}`;
}

function parseColor(color) {
  if (typeof color === 'number') {
    return { r: (color >> 16) & 255, g: (color >> 8) & 255, b: color & 255 };
  }
  const hex = String(color).replace('#', '');
  const value = parseInt(hex, 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function mixColors(a, b, amount) {
  const ca = parseColor(a);
  const cb = parseColor(b);
  const r = Math.round(ca.r + (cb.r - ca.r) * amount);
  const g = Math.round(ca.g + (cb.g - ca.g) * amount);
  const bl = Math.round(ca.b + (cb.b - ca.b) * amount);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeTerrainTexture(layerColors) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const palette = layerColors && layerColors.length >= 5
    ? layerColors
    : ['#aa6655', '#afafaf', '#abbf44', '#23421f', '#ab8942'];
  const rock = '#8b7d69';

  // UV v runs from summit (0) to base (1), so the canvas top holds layer 4.
  const band = size / 5;
  for (let row = 0; row < 5; row++) {
    const layer = 4 - row;
    const tint = mixColors(palette[layer % palette.length], rock, 0.52);
    context.fillStyle = tint;
    context.fillRect(0, row * band, size, band + 1);
  }
  // Snow cap at the summit.
  const snow = context.createLinearGradient(0, 0, 0, size * 0.13);
  snow.addColorStop(0, 'rgba(250, 252, 255, 0.98)');
  snow.addColorStop(0.55, 'rgba(245, 249, 255, 0.9)');
  snow.addColorStop(1, 'rgba(245, 249, 255, 0)');
  context.fillStyle = snow;
  context.fillRect(0, 0, size, size * 0.13);

  // Deterministic rock speckles and strata for a hand-modelled clay feel.
  const random = seededRandom(20261221);
  for (let i = 0; i < 2600; i++) {
    const x = random() * size;
    const y = random() * size;
    const radius = 1 + random() * 4.5;
    const light = random() > 0.52;
    context.fillStyle = light
      ? `rgba(255, 250, 235, ${0.025 + random() * 0.055})`
      : `rgba(32, 25, 18, ${0.03 + random() * 0.07})`;
    context.beginPath();
    context.arc(x, y, radius, 0, TAU);
    context.fill();
  }
  for (let i = 0; i < 90; i++) {
    const y = random() * size;
    context.strokeStyle = `rgba(35, 27, 19, ${0.035 + random() * 0.05})`;
    context.lineWidth = 1 + random() * 2;
    context.beginPath();
    context.moveTo(0, y);
    for (let x = 0; x <= size; x += 32) {
      context.lineTo(x, y + Math.sin(x * 0.03 + i) * (2 + random() * 4));
    }
    context.stroke();
  }
  for (let layer = 1; layer < 5; layer++) {
    const y = layer * band;
    context.strokeStyle = 'rgba(28, 23, 18, 0.22)';
    context.lineWidth = 3;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(size, y);
    context.stroke();
  }

  return new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true })
  });
}

function makeMarkerTexture(label, color) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, size, size);
  context.beginPath();
  context.arc(size / 2, size / 2, size * 0.43, 0, TAU);
  context.fillStyle = colorToCss(color);
  context.fill();
  context.lineWidth = 8;
  context.strokeStyle = '#ffffff';
  context.stroke();
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const text = String(label);
  const compact = text.length > 2;
  context.font = `bold ${compact ? 36 : 54}px sans-serif`;
  context.fillText(text, size / 2, size / 2 + 2);
  return new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true })
  });
}

function buildPreviewRibbonData(points, width = 0.2) {
  const halfWidth = width / 2;
  const lift = 0.09;
  const positions = new Float32Array(points.length * 2 * 3);
  const normals = new Float32Array(points.length * 2 * 3);
  const uvs = new Float32Array(points.length * 2 * 2);
  const indices = new Uint32Array((points.length - 1) * 6);
  for (let i = 0; i < points.length; i++) {
    const previous = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    let dx = next.x - previous.x;
    let dz = next.z - previous.z;
    const length = Math.hypot(dx, dz) || 1;
    dx /= length;
    dz /= length;
    const rightX = -dz;
    const rightZ = dx;
    const point = points[i];
    const left = i * 2;
    const right = left + 1;
    positions[left * 3] = point.x - rightX * halfWidth;
    positions[left * 3 + 1] = point.y + lift;
    positions[left * 3 + 2] = point.z - rightZ * halfWidth;
    positions[right * 3] = point.x + rightX * halfWidth;
    positions[right * 3 + 1] = point.y + lift;
    positions[right * 3 + 2] = point.z + rightZ * halfWidth;
    normals[left * 3 + 1] = 1;
    normals[right * 3 + 1] = 1;
    uvs[left * 2] = 0;
    uvs[left * 2 + 1] = i / Math.max(1, points.length - 1);
    uvs[right * 2] = 1;
    uvs[right * 2 + 1] = i / Math.max(1, points.length - 1);
  }
  let offset = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const l0 = i * 2;
    const r0 = l0 + 1;
    const l1 = l0 + 2;
    const r1 = l0 + 3;
    indices[offset++] = l0;
    indices[offset++] = r0;
    indices[offset++] = l1;
    indices[offset++] = r0;
    indices[offset++] = r1;
    indices[offset++] = l1;
  }
  return {
    positions,
    normals,
    uvs,
    indices
  };
}

export class BoardScene {
  constructor({ settings, layout, playerColors, playerId, maxStack }) {
    this.settings = settings;
    this.layout = layout;
    this.playerColors = playerColors;
    this.playerId = playerId;
    this.maxStack = maxStack;
    this.onPieceTap = null;
    this.onUpdate = null;
    this.monkeys = [];
    this.markerObjects = [];
    this.previewObjects = [];
    this.selectionMaterials = new Map();
    this.userOrbited = false;
    this.selectionView = null;
    this.selectionTime = 0;
  }

  async init({ canvas, width, height }) {
    this.app = new Application();
    await this.app.init({
      canvas,
      width,
      height,
      background: BACKGROUND,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
      preference: 'webgl'
    });
    this.view3d = new View3D({
      width,
      height,
      autoResize: true,
      background: BACKGROUND,
      environment: {
        skyColor: 0xf2f8ff,
        groundColor: 0x6d604c,
        intensity: 0.95
      }
    });
    this.view3d.camera.fov = 38;
    this.view3d.camera.near = 0.1;
    this.view3d.camera.far = 180;
    this.app.stage.addChild(this.view3d);
    this.root = this.view3d.root;
    this.diceTray = new DiceTray({
      app: this.app,
      screenWidth: width,
      screenHeight: height
    });
    this.monkeyAssets = createMonkeyAssets(this.playerColors);
    this._buildBoard();
    this._setupCamera();
    this._setupInputGuards();

    this.app.ticker.add(ticker => {
      const dtMs = ticker.deltaMS;
      if (this.orbit) this.orbit.update(ticker);
      for (const monkey of this.monkeys) monkey.update(dtMs);
      this._updateSelection(dtMs);
      if (this.diceTray) this.diceTray.update(dtMs);
      if (this.onUpdate) this.onUpdate(dtMs);
    });

    this._onWindowResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w > 0 && h > 0) {
        this.app.renderer.resize(w, h);
        this.diceTray.resize(w, h);
        this._fitCamera(!this.userOrbited);
      }
    };
    window.addEventListener('resize', this._onWindowResize);
    return this;
  }

  _buildBoard() {
    const terrainData = buildTerrainGeometryData();
    this.terrainTexture = makeTerrainTexture(this.settings.layerColors);
    const terrainMaterial = new Material3D({
      baseColorTexture: this.terrainTexture,
      roughness: 0.95,
      metallic: 0
    });
    new Mesh3D({
      label: 'mountain',
      geometry: new Geometry3D(terrainData),
      material: terrainMaterial,
      castShadow: false,
      receiveShadow: true,
      parent: this.root
    });

    const groundGeometry = new CylinderGeometry({
      radiusTop: BASE_GROUND_RADIUS,
      radiusBottom: BASE_GROUND_RADIUS + 0.4,
      height: 0.6,
      radialSegments: 64
    });
    new Mesh3D({
      label: 'ground',
      geometry: groundGeometry,
      material: new Material3D({ baseColor: 0x82916a, roughness: 1 }),
      position: { x: 0, y: -0.3, z: 0 },
      castShadow: false,
      receiveShadow: true,
      parent: this.root
    });

    const trailData = buildTrailGeometryData();
    new Mesh3D({
      label: 'trail',
      geometry: new Geometry3D(trailData),
      material: new Material3D({ baseColor: 0xf0e4c6, roughness: 0.9, doubleSided: true }),
      castShadow: false,
      receiveShadow: true,
      parent: this.root
    });

    const padGeometry = new CylinderGeometry({
      radiusTop: 0.21,
      radiusBottom: 0.23,
      height: 0.07,
      radialSegments: 12
    });
    const palette = this.settings.layerColors || [];
    const layerPadMaterials = [0, 1, 2, 3, 4].map(index => {
      const tint = palette[index] !== undefined
        ? mixColors(palette[index], '#2d251d', 0.62)
        : '#493b2e';
      return new Material3D({
        baseColor: tint,
        roughness: 0.85
      });
    });
    const summitPadGeometry = new CylinderGeometry({
      radiusTop: 0.42,
      radiusBottom: 0.46,
      height: 0.1,
      radialSegments: 20
    });
    const summitPadMaterial = new Material3D({ baseColor: 0xf5f8fc, roughness: 0.7 });

    const layers = this.layout.layers;
    for (let layer = 0; layer < layers.length; layer++) {
      for (let index = 0; index < layers[layer].length; index++) {
        const info = this.layout.placeInfo(layer, index);
        if (layer >= 5) {
          new Mesh3D({
            geometry: summitPadGeometry,
            material: summitPadMaterial,
            position: {
              x: info.position.x,
              y: info.position.y - 0.05,
              z: info.position.z
            },
            castShadow: false,
            parent: this.root
          });
        } else {
          new Mesh3D({
            geometry: padGeometry,
            material: layerPadMaterials[layer],
            position: {
              x: info.position.x,
              y: info.position.y - 0.035,
              z: info.position.z
            },
            castShadow: false,
            parent: this.root
          });
        }
      }
    }

    const campPadGeometry = new CylinderGeometry({
      radiusTop: 1.52,
      radiusBottom: 1.64,
      height: 0.08,
      radialSegments: 32
    });
    const campSlotGeometry = new CylinderGeometry({
      radiusTop: 0.19,
      radiusBottom: 0.21,
      height: 0.05,
      radialSegments: 10
    });
    const campSlotMaterial = new Material3D({ baseColor: 0x46382b, roughness: 0.9 });
    for (let color = 0; color < this.layout.playerCount; color++) {
      const center = this.layout.campCenter(color);
      const playerColor = this.playerColors[color % this.playerColors.length];
      new Mesh3D({
        geometry: campPadGeometry,
        material: new Material3D({
          baseColor: mixColors(playerColor, '#4a3d2e', 0.35),
          roughness: 0.86
        }),
        position: { x: center.x, y: CAMP_GROUND_Y - 0.04, z: center.z },
        castShadow: false,
        receiveShadow: true,
        parent: this.root
      });
      for (let slot = 0; slot < 7; slot++) {
        const position = this.layout.campPosition(color, 7 + slot);
        new Mesh3D({
          geometry: campSlotGeometry,
          material: campSlotMaterial,
          position: {
            x: position.x,
            y: CAMP_GROUND_Y - 0.025,
            z: position.z
          },
          castShadow: false,
          parent: this.root
        });
      }
    }

    this._addLights();
    this._createSharedSceneObjects();
  }

  _addLights() {
    const sun = new DirectionalLight({
      color: 0xfff3dd,
      intensity: 2.4
    });
    sun.position.set(-7, 16, 9);
    sun.lookAt({ x: 0, y: 1.8, z: 0 });
    this.root.addChild(sun);

    const fill = new DirectionalLight({
      color: 0xb9d4ff,
      intensity: 0.55
    });
    fill.position.set(8, 7, -11);
    fill.lookAt({ x: 0, y: 1.5, z: 0 });
    this.root.addChild(fill);
  }

  _createSharedSceneObjects() {
    this.markerRoot = new Container3D({ label: 'markers', parent: this.root });
    this.previewRoot = new Container3D({ label: 'previews', parent: this.root });
    this.selectionGeometry = new TorusGeometry({
      radius: 0.62,
      tube: 0.055,
      radialSegments: 8,
      tubularSegments: 28
    });
    this.selectionRing = new Mesh3D({
      label: 'selection-ring',
      geometry: this.selectionGeometry,
      material: this._selectionMaterial(this.playerColors[0]),
      rotation: { x: Math.PI / 2, y: 0, z: 0 },
      castShadow: false,
      visible: false,
      parent: this.root
    });
  }

  _setupCamera() {
    this.cameraTarget = { x: 0, y: 0.3, z: 0 };
    this.cameraPolar = 0.95;
    this._fitCamera(true);
  }

  _fitCamera(resetPosition) {
    const width = this.app.screen.width || this.settings.width;
    const height = this.app.screen.height || this.settings.height;
    const aspect = Math.max(0.35, width / height);
    const fov = (this.view3d.camera.fov * Math.PI) / 180;
    const tanHalf = Math.tan(fov / 2);
    const horizontalDistance =
      (WORLD_RADIUS * 1.08) / (tanHalf * aspect);
    const verticalDistance =
      (WORLD_RADIUS * Math.cos(this.cameraPolar) * 1.13 + 2.8) / tanHalf;
    const distance = Math.max(20, horizontalDistance, verticalDistance);
    const radius = distance * Math.sin(this.cameraPolar);
    if (resetPosition) {
      this.view3d.camera.position.set(
        this.cameraTarget.x,
        this.cameraTarget.y + distance * Math.cos(this.cameraPolar),
        this.cameraTarget.z + radius
      );
      this.view3d.camera.lookAt(this.cameraTarget);
    }
    if (this.orbit) this.orbit.destroy();
    this.orbit = new OrbitCamera({
      view: this.view3d,
      target: this.cameraTarget,
      enableDamping: true,
      enablePan: false,
      enableZoom: true,
      autoUpdate: false,
      minDistance: Math.max(15, distance * 0.55),
      maxDistance: Math.max(54, distance * 1.6),
      minPolarAngle: 0.32,
      maxPolarAngle: 1.12
    });
    this.orbit.update();
  }

  _setupInputGuards() {
    const markOrbited = event => {
      if (event.buttons) this.userOrbited = true;
    };
    this.app.canvas.addEventListener('pointermove', markOrbited);
    this.app.canvas.addEventListener('wheel', () => { this.userOrbited = true; }, { passive: true });
  }

  _selectionMaterial(color) {
    if (!this.selectionMaterials.has(color)) {
      this.selectionMaterials.set(color, new Material3D({
        baseColor: color,
        roughness: 0.45,
        metallic: 0,
        emissive: { color, strength: 0.55 }
      }));
    }
    return this.selectionMaterials.get(color);
  }

  setSelection(view) {
    this.selectionView = view;
    if (!view) {
      this.selectionRing.visible = false;
      return;
    }
    const color = this.playerColors[view.bananaData.color % this.playerColors.length];
    this.selectionRing.material = this._selectionMaterial(color);
    this.selectionRing.visible = true;
    this._updateSelection(0);
  }

  _updateSelection(dtMs) {
    if (!this.selectionRing || !this.selectionRing.visible || !this.selectionView) return;
    this.selectionTime += dtMs / 1000;
    const view = this.selectionView;
    this.selectionRing.position.set(
      view.position.x,
      view.position.y + 0.1,
      view.position.z
    );
    const pulse = 1 + Math.sin(this.selectionTime * 5.5) * 0.06;
    this.selectionRing.scale.set(pulse);
  }

  setMarkers(markers) {
    this.clearMarkers();
    for (const marker of markers) {
      const position = marker.position;
      const root = new Container3D({
        position: { x: position.x, y: position.y, z: position.z }
      });
      const ringGeometry = new TorusGeometry({
        radius: 0.34,
        tube: 0.055,
        radialSegments: 6,
        tubularSegments: 20
      });
      const ringMaterial = new Material3D({
        baseColor: marker.color,
        roughness: 0.5,
        metallic: 0,
        emissive: { color: marker.color, strength: 0.45 }
      });
      const ring = new Mesh3D({
        geometry: ringGeometry,
        material: ringMaterial,
        rotation: { x: Math.PI / 2, y: 0, z: 0 },
        position: { x: 0, y: 0.08, z: 0 },
        castShadow: false
      });
      root.addChild(ring);

      // Keep the clickable label above piece height (including stacked
      // pieces) and connect it to the pad with a thin colored post.
      const stemGeometry = new CylinderGeometry({
        radiusTop: 0.022,
        radiusBottom: 0.022,
        height: 1.77,
        radialSegments: 6
      });
      const stemMaterial = new Material3D({
        baseColor: marker.color,
        roughness: 0.55,
        metallic: 0,
        emissive: { color: marker.color, strength: 0.35 }
      });
      const stem = new Mesh3D({
        geometry: stemGeometry,
        material: stemMaterial,
        position: { x: 0, y: 0.965, z: 0 },
        castShadow: false
      });
      root.addChild(stem);

      const texture = makeMarkerTexture(marker.label, marker.color);
      const sprite = new Sprite3D({
        texture,
        width: 1.08,
        height: 1.08,
        anchor: 0.5,
        billboardMode: 'spherical',
        alphaMode: 'mask',
        position: { x: 0, y: 2.35, z: 0 },
        eventMode: 'static',
        cursor: 'pointer'
      });
      sprite.on('pointertap', event => {
        if (event.stopPropagation) event.stopPropagation();
        marker.onClick();
      });
      root.addChild(sprite);
      this.markerRoot.addChild(root);
      this.markerObjects.push({ root, texture });
    }
  }

  clearMarkers() {
    for (const object of this.markerObjects) {
      this.markerRoot.removeChild(object.root);
      object.root.destroy({ children: true });
      object.texture.destroy(true);
    }
    this.markerObjects = [];
  }

  setPreviewPaths(pathArrays, color) {
    this.clearPreviewPaths();
    for (const points of pathArrays) {
      if (!points || points.length < 2) continue;
      const geometry = new Geometry3D(buildPreviewRibbonData(points));
      const material = new Material3D({
        baseColor: color,
        roughness: 0.55,
        metallic: 0,
        emissive: { color, strength: 0.45 },
        doubleSided: true
      });
      const mesh = new Mesh3D({
        label: 'move-preview',
        geometry,
        material,
        castShadow: false
      });
      this.previewRoot.addChild(mesh);
      this.previewObjects.push(mesh);
    }
  }

  clearPreviewPaths() {
    for (const mesh of this.previewObjects) {
      this.previewRoot.removeChild(mesh);
      mesh.destroy();
    }
    this.previewObjects = [];
  }

  createMonkey(color, monkeyId) {
    const view = new MonkeyView({
      color,
      monkeyId,
      assets: this.monkeyAssets
    });
    return this.addMonkey(view);
  }

  addMonkey(view) {
    const isOwn = view.bananaData.color === this.playerId;
    view.root.interactiveChildren = false;
    if (isOwn) {
      view.root.eventMode = 'static';
      view.root.hitVolume = new Sphere(new Vector3(0, 0.62, 0), 0.68);
      view.root.cursor = 'pointer';
      view.root.on('pointertap', event => {
        if (event.stopPropagation) event.stopPropagation();
        if (this.onPieceTap) this.onPieceTap(view);
      });
    } else {
      // Opponents' pieces are not selectable and must not intercept clicks
      // aimed at markers, own pieces, or the terrain behind them.
      view.root.eventMode = 'none';
      view.root.hitVolume = null;
      view.root.cursor = null;
    }
    this.root.addChild(view.root);
    this.monkeys.push(view);
    return view;
  }

  removeMonkey(view) {
    const index = this.monkeys.indexOf(view);
    if (index !== -1) this.monkeys.splice(index, 1);
    if (view.root.parent) view.root.parent.removeChild(view.root);
    view.destroy();
  }

  beginDiceRoll(count) {
    this.diceTray.beginRoll(count);
  }

  finishDiceRoll(values, options = {}) {
    return this.diceTray.finishRoll(values, options);
  }

  showSettledDice(values) {
    this.diceTray.show(values);
  }

  cancelDiceRoll() {
    this.diceTray.cancelRoll();
  }

  hideDice() {
    this.diceTray.hide();
  }
}

