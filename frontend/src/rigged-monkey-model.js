import { Assets, CanvasSource, Texture } from 'pixi.js';
import { Container3D, FlatMaterial, Material3D, Model3D } from '@pixi/3d';
import { MONKEY_BASE_SCALE } from './monkey-model.js';
import {
  KNOCK_DURATION_MS,
  STOMP_DURATION_MS,
  STOMP_IMPACT_FRACTION,
  amplifyQuaternion,
  knockPose,
  quatFromX,
  quatMultiply,
  quatSlerp,
  stompPose
} from './monkey-animation.js';

function parseColor(color) {
  if (typeof color === 'number') {
    return { r: (color >> 16) & 255, g: (color >> 8) & 255, b: color & 255 };
  }
  const value = parseInt(String(color).replace('#', ''), 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

/**
 * Recolour a painted texture with a player colour while keeping shading/eyes.
 * With `alphaKeyThreshold`, near-black background texels (which some low-poly
 * assets use as a transparency key around rectangular UV islands) become
 * transparent instead of rendering as dark/filled squares around the model.
 */
function tintTexture(texture, color, options = {}) {
  try {
    const whiteMix = options.whiteMix ?? 0.28;
    const minShade = options.minShade ?? 0.28;
    const shadeRange = options.shadeRange ?? 0.95;
    const maxShade = options.maxShade ?? 1.12;
    const alphaKeyThreshold = options.alphaKeyThreshold ?? 0;
    const maxSize = options.maxSize ?? 0;
    const image = texture.source.resource;
    let width = image.width || texture.width;
    let height = image.height || texture.height;
    if (maxSize > 0 && (width > maxSize || height > maxSize)) {
      const scale = Math.min(maxSize / width, maxSize / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, width, height);
    const imageData = context.getImageData(0, 0, width, height);
    const data = imageData.data;
    const base = parseColor(color);
    const tint = {
      r: base.r + (255 - base.r) * whiteMix,
      g: base.g + (255 - base.g) * whiteMix,
      b: base.b + (255 - base.b) * whiteMix
    };
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (alphaKeyThreshold > 0 && r + g + b < alphaKeyThreshold) {
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 0;
        continue;
      }
      if (data[i + 3] === 0) continue;
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const shade = Math.min(maxShade, minShade + luminance * shadeRange);
      data[i] = Math.min(255, tint.r * shade);
      data[i + 1] = Math.min(255, tint.g * shade);
      data[i + 2] = Math.min(255, tint.b * shade);
    }
    context.putImageData(imageData, 0, 0);
    const sourceOptions = {
      resource: canvas,
      autoGenerateMipmaps: true
    };
    if (options.scaleMode) sourceOptions.scaleMode = options.scaleMode;
    return new Texture({ source: new CanvasSource(sourceOptions) });
  } catch (error) {
    console.warn('Could not colourise model texture', error);
    return texture;
  }
}

function createPlayerMaterial(material, color, config) {
  const baseTexture = material.textures && material.textures.baseColor;
  const materialOptions = { doubleSided: Boolean(config.doubleSided) };
  if (config.alphaMask) {
    materialOptions.alphaMode = 'mask';
    materialOptions.alphaCutoff = config.alphaCutoff ?? 0.5;
  }
  // Unlit materials keep painted textures bright and readable and avoid dark
  // PBR shading on assets without vertex normals; models with normals can opt
  // into lit PBR shading so they pick up sun/fill light and shadows.
  const makeMaterial = options => {
    if (!config.lit) return new FlatMaterial(options);
    return new Material3D({
      ...options,
      roughness: config.roughness ?? 0.85,
      metallic: config.metallic ?? 0
    });
  };
  if (baseTexture) {
    if (config.tint === 'multiply') {
      return makeMaterial({
        ...materialOptions,
        baseColorTexture: baseTexture,
        baseColor: color
      });
    }
    return makeMaterial({
      ...materialOptions,
      baseColorTexture: tintTexture(baseTexture, color, config.colorize)
    });
  }
  return makeMaterial({ ...materialOptions, baseColor: color });
}

export async function createRiggedMonkeyAssets(playerColors, url, config = {}) {
  const source = await Assets.load(url);
  const materialsByColor = playerColors.map(color =>
    source.materials.map(material => createPlayerMaterial(material, color, config)));
  return {
    source,
    materialsByColor,
    config,
    hitSphere: config.hitSphere
  };
}

/**
 * Shared adapter that turns any rigged glTF character with idle/walk clips
 * into the game's MonkeyView interface. Behaviour that varies by asset lives
 * in the config object (see monkey-model-configs.js).
 */
export class RiggedMonkeyView {
  constructor({ color, monkeyId, assets, stackSize = 1 }) {
    this.assets = assets;
    this.config = assets.config || {};
    this.bananaData = {
      color,
      monkeyId,
      stackSize,
      layer: undefined,
      index: undefined
    };
    this.walking = false;
    this.walkBlend = 0;
    this.action = null;
    this.gaitBones = [];
    this.root = new Container3D({ label: `monkey-${color}-${monkeyId}` });
    this.root.scale.set(MONKEY_BASE_SCALE);
    // The model hangs under a motion container so the trot bounce, lean and
    // roll can animate the whole character without touching the root yaw.
    this.trotRoot = new Container3D({ parent: this.root });
    const materials = assets.materialsByColor[color % assets.materialsByColor.length];
    const config = this.config;
    const offset = config.offset || {};
    this.model = new Model3D({
      source: assets.source,
      autoUpdate: false,
      autoPlay: false,
      materials,
      scale: config.scale ?? 1,
      rotation: { x: 0, y: config.yaw ?? 0, z: 0 },
      position: { x: offset.x ?? 0, y: offset.y ?? 0, z: offset.z ?? 0 },
      castShadow: true,
      receiveShadow: true,
      parent: this.trotRoot
    });
    this.player = this.model.player;
    this._setupGaitBones();
    this._setupClips();
  }

  _resolveClip(preferred, patterns, excludeLabel) {
    const labels = this._labels;
    if (preferred && labels.includes(preferred)) return preferred;
    for (const pattern of patterns) {
      const match = labels.find(label => pattern.test(label) && label !== excludeLabel);
      if (match) return match;
    }
    return null;
  }

  _setupClips() {
    if (!this.player) return;
    this._labels = [...this.player.animationLabels];
    const labels = this._labels;
    if (labels.length === 0) return;
    const config = this.config;
    const walkLabel = this._resolveClip(config.walkClip, [/walk/i, /run/i]);
    const idleLabel = this._resolveClip(
      config.idleClip,
      [/idle/i, /survey/i, /sitt?ing/i],
      walkLabel
    ) || labels.find(label => label !== walkLabel) || labels[0];
    if (idleLabel) {
      this.idleState = this.player.getState(idleLabel);
      this.idleState.loop = true;
      this.idleState.weight = 1;
      this.idleState.animationSpeed = config.idleSpeed ?? 1;
      this.idleState.play();
    }
    if (walkLabel) {
      this.walkState = this.player.getState(walkLabel);
      this.walkState.loop = true;
      this.walkState.weight = 0;
      this.walkState.animationSpeed = config.walkSpeed ?? 1;
      this.walkState.play();
    }
  }

  _setupGaitBones() {
    const boostConfig = this.config.gaitBoost;
    this.gaitBones = [];
    if (!boostConfig) return;
    const skeletons = this.model.skeletons || [];
    for (const [label, settings] of Object.entries(boostConfig)) {
      let found = null;
      for (const skeleton of skeletons) {
        try {
          const index = skeleton.indexOf(label);
          found = { skeleton, offset: index * 4 };
          break;
        } catch (error) {
          // Not part of this skeleton; try the next one.
        }
      }
      if (!found) continue;
      const rotation = found.skeleton.localRotation;
      const offset = found.offset;
      this.gaitBones.push({
        skeleton: found.skeleton,
        offset,
        rest: {
          x: rotation[offset],
          y: rotation[offset + 1],
          z: rotation[offset + 2],
          w: rotation[offset + 3]
        },
        gain: settings.gain ?? 1,
        stompTuck: settings.stompTuck ?? 0,
        stompSlam: settings.stompSlam ?? 0,
        knockFlail: settings.knockFlail ?? 0
      });
    }
  }

  _resetGaitBones() {
    for (const bone of this.gaitBones) {
      const rotation = bone.skeleton.localRotation;
      rotation[bone.offset] = bone.rest.x;
      rotation[bone.offset + 1] = bone.rest.y;
      rotation[bone.offset + 2] = bone.rest.z;
      rotation[bone.offset + 3] = bone.rest.w;
      bone.skeleton.dirty = true;
    }
  }

  _applyBoneAnimation(actionState, pose) {
    if (this.gaitBones.length === 0) return;
    let touched = false;
    for (const bone of this.gaitBones) {
      const rotation = bone.skeleton.localRotation;
      const offset = bone.offset;
      const current = {
        x: rotation[offset],
        y: rotation[offset + 1],
        z: rotation[offset + 2],
        w: rotation[offset + 3]
      };
      let target = null;
      if (actionState && (actionState.type === 'stomp' || actionState.type === 'knock')) {
        const angle = actionState.type === 'stomp'
          ? bone.stompTuck * pose.tuck + bone.stompSlam * pose.slam
          : bone.knockFlail * pose.flail;
        const actionTarget = quatMultiply(bone.rest, quatFromX(angle));
        // Ease the limbs from the current clip pose into the action pose so
        // a stomp that starts right after walking doesn't snap.
        const ramp = Math.min(1, actionState.progress / 0.1);
        const weight = ramp * ramp * (3 - 2 * ramp);
        target = weight >= 1
          ? actionTarget
          : quatSlerp(current, actionTarget, weight);
      } else if (this.walkBlend > 0.001 && bone.gain > 1) {
        target = amplifyQuaternion(
          bone.rest,
          current,
          1 + (bone.gain - 1) * this.walkBlend
        );
      }
      if (target) {
        rotation[offset] = target.x;
        rotation[offset + 1] = target.y;
        rotation[offset + 2] = target.z;
        rotation[offset + 3] = target.w;
        touched = true;
      }
    }
    if (touched) {
      for (const bone of this.gaitBones) bone.skeleton.dirty = true;
    }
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

  gotoAndPlay(name) {
    this.walking = Boolean(name && /walk/i.test(name));
  }

  gotoAndStop(name) {
    this.gotoAndPlay('idle');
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

  _walkCyclePhase() {
    const state = this.walkState;
    if (state && state.animation && state.animation.duration > 0) {
      return (state.time / state.animation.duration) * Math.PI * 2;
    }
    return 0;
  }

  _updateTrot(actionState, pose) {
    if (!this.trotRoot) return;
    const walk = this.walkBlend;
    let y = 0;
    let z = 0;
    let rotX = 0;
    let rotZ = 0;
    let scaleXZ = 1;
    let scaleY = 1;
    if (walk > 0.001 && this.walkState) {
      const config = this.config;
      const bounceHeight = config.trotBounce ?? 0.045;
      const lean = config.trotLean ?? 0.05;
      const rock = config.trotRock ?? 0.035;
      // Two beats per walk cycle: a light-footed trot bounce that rolls from
      // side to side with the alternating steps of the clip.
      const phase = this._walkCyclePhase();
      const beat = Math.abs(Math.sin(phase));
      y = beat * bounceHeight * walk;
      rotX = (lean + beat * 0.014) * walk;
      rotZ = Math.sin(phase) * rock * walk;
    }
    if (actionState && pose) {
      if (actionState.type === 'stomp') {
        y += pose.lift * (this.config.stompHeight ?? 0.3);
        rotX = pose.tuck * 0.1 + pose.slam * 0.1;
        rotZ = 0;
        scaleXZ = pose.squashXZ;
        scaleY = pose.squashY;
      } else if (actionState.type === 'knock') {
        const pivot = this.config.knockPivot ?? 0.4;
        y = pivot - pivot * Math.cos(pose.flip);
        z = -pivot * Math.sin(pose.flip);
        rotX = pose.flip;
        rotZ = 0;
        scaleXZ = pose.squashXZ;
        scaleY = pose.squashY;
      }
    }
    this.trotRoot.position.set(0, y, z);
    this.trotRoot.rotation.x = rotX;
    this.trotRoot.rotation.y = 0;
    this.trotRoot.rotation.z = rotZ;
    this.trotRoot.scale.set(scaleXZ, scaleY, scaleXZ);
  }

  update(dtMs) {
    const clampedMs = Math.min(dtMs, 100);
    const dt = clampedMs / 1000;
    const actionState = this._stepAction(dt);
    let pose = null;
    if (actionState) {
      pose = actionState.type === 'stomp'
        ? stompPose(actionState.progress)
        : knockPose(actionState.progress);
    }
    // Cross-fade between idle and walk so gait changes ease in and out.
    const target = this.walking ? 1 : 0;
    this.walkBlend += (target - this.walkBlend) * Math.min(1, dt * 10);
    if (Math.abs(target - this.walkBlend) < 0.002) this.walkBlend = target;
    if (this.walkState && this.idleState) {
      this.walkState.weight = this.walkBlend;
      this.idleState.weight = 1 - this.walkBlend;
    }
    this._resetGaitBones();
    if (this.player) {
      this.player.update({ deltaMS: clampedMs });
    }
    this._applyBoneAnimation(actionState, pose);
    this._updateTrot(actionState, pose);
  }

  destroy() {
    if (this.root.parent) this.root.parent.removeChild(this.root);
    this.root.destroy({ children: true });
  }
}

