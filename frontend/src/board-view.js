import $ from './ui.js';
import Backbone from 'backbone';
import { Application, Circle, Container, Graphics, ImageSource, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import { createBoardCollection } from './model.js';
import {
  createSpiralGeometry,
  entranceIndex,
  transitionPath
} from './board-geometry.js';

const FRAME_WIDTH = 17;
const FRAME_HEIGHT = 27;
const FRAME_RATE = 20; // the sprite animations were authored for 20 ticks/second

const ANIMATIONS = {
  faceForward: { frames: [6] },
  faceLeft: { frames: [15] },
  faceRight: { frames: [0] },
  faceAway: { frames: [3] },
  walkLeft: { frames: [14, 15, 16], speed: 0.3 },
  walkRight: { frames: [0, 1, 2], speed: 0.3 },
  walkToward: { frames: [8, 9, 10], speed: 0.3 },
  walkAway: { frames: [3, 4, 5], speed: 0.3 },
  wave: { frames: [29, 30, 31], speed: 0.3 }
};

const PATH_COLOR = 0x9a9a9a;
const DOT_COLOR = 0x333333;
const BOARD_BACKGROUND = 0xffffff;
const PLAYER_COLORS = [0xd1495b, 0x3a7ca5, 0x2e8b57, 0x7b61a8, 0xe07b39, 0x2a9d8f];
const STEP_TWEEN_MS = 200;

class TweenManager {
  constructor() {
    this.tweens = [];
  }

  add(tween) {
    if (!this.tweens.includes(tween)) this.tweens.push(tween);
  }

  remove(tween) {
    const index = this.tweens.indexOf(tween);
    if (index !== -1) this.tweens.splice(index, 1);
  }

  update(dtMs) {
    for (const tween of [...this.tweens]) {
      tween.update(dtMs);
    }
  }
}

/** Minimal chained tween: `to(props, duration)` and `call(fn)` steps, like the subset of TweenJS the board used. */
class SpriteTween {
  constructor(target, manager) {
    this.target = target;
    this.manager = manager;
    this.steps = [];
    this.current = null;
    this.running = false;
  }

  static get(target, manager) {
    return new SpriteTween(target, manager);
  }

  to(props, duration = 0) {
    this.steps.push({ type: 'to', props, duration });
    this._ensureRunning();
    return this;
  }

  call(fn) {
    this.steps.push({ type: 'call', fn });
    this._ensureRunning();
    return this;
  }

  _ensureRunning() {
    if (!this.running) {
      this.running = true;
      this.manager.add(this);
    }
  }

  update(dtMs) {
    let remaining = dtMs;
    while (this.running) {
      if (!this.current) {
        const step = this.steps.shift();
        if (!step) {
          this.running = false;
          this.manager.remove(this);
          return;
        }
        if (step.type === 'call') {
          step.fn();
          continue;
        }
        const from = {};
        for (const key of Object.keys(step.props)) from[key] = this.target[key];
        this.current = { step, from, elapsed: 0 };
      }
      const { step, from } = this.current;
      this.current.elapsed += remaining;
      const progress = step.duration <= 0 ? 1 : Math.min(1, this.current.elapsed / step.duration);
      for (const key of Object.keys(step.props)) {
        this.target[key] = from[key] + (step.props[key] - from[key]) * progress;
      }
      if (progress < 1) return;
      const overshoot = this.current.elapsed - step.duration;
      this.current = null;
      remaining = Math.max(0, overshoot);
    }
  }
}

/** A Pixi sprite with the named frame animations that the spritesheets define. */
class MonkeySprite extends Sprite {
  constructor(sheetFrames, animationName = 'faceForward') {
    super(sheetFrames[ANIMATIONS[animationName].frames[0]]);
    this.sheetFrames = sheetFrames;
    this.animationName = animationName;
    this.frameIndex = 0;
    this.frameElapsed = 0;
    this.frameDurationMs = 0;
    this.playing = false;
    this._applyAnimation(animationName);
  }

  _applyAnimation(name) {
    const animation = ANIMATIONS[name] || ANIMATIONS.faceForward;
    this.animationName = name;
    this.frameIndex = 0;
    this.frameElapsed = 0;
    this.frameDurationMs = 1000 / (FRAME_RATE * (animation.speed || 1));
    this.texture = this.sheetFrames[animation.frames[0]];
  }

  gotoAndPlay(name) {
    this._applyAnimation(name);
    this.playing = true;
  }

  gotoAndStop(name) {
    this._applyAnimation(name);
    this.playing = false;
  }

  play() {
    this.playing = true;
  }

  update(dtMs) {
    if (!this.playing) return;
    const animation = ANIMATIONS[this.animationName];
    if (!animation || animation.frames.length <= 1) return;
    this.frameElapsed += dtMs;
    while (this.frameElapsed >= this.frameDurationMs) {
      this.frameElapsed -= this.frameDurationMs;
      this.frameIndex = (this.frameIndex + 1) % animation.frames.length;
      this.texture = this.sheetFrames[animation.frames[this.frameIndex]];
    }
  }
}

export function createBoardView({ gameId, playerId, settings, spriteSheetImages }) {

  const BoardView = Backbone.View.extend({

    el: '#game-canvas',

    events: {},

    initialize() {
      this.origin = {
        x: settings.width / 2,
        y: settings.height / 2
      };
      this.tweens = new TweenManager();
      this.spriteSheetFrames = spriteSheetImages.map(image => this._sliceSpriteSheet(image));
      this.starts = [];
      this.startCenters = [];
      this.spriteSize = {
        width: FRAME_WIDTH * settings.spriteScale,
        height: FRAME_HEIGHT * settings.spriteScale
      };
      this.placePositions = this._buildSpiralLayout();
      this._buildStartPositions();
      this.roll = null;
      this.turnOptions = null;
      this.selectedSprite = null;
      this.pending = null;
      this.moveInProgress = false;
      this.deferredBoard = null;
      this.restoringRolls = false;
    },

    _sliceSpriteSheet(image) {
      const source = new ImageSource({ resource: image });
      const columns = Math.floor(image.width / FRAME_WIDTH);
      const rows = Math.floor(image.height / FRAME_HEIGHT);
      const frames = [];
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          frames.push(new Texture({
            source,
            frame: new Rectangle(column * FRAME_WIDTH, row * FRAME_HEIGHT, FRAME_WIDTH, FRAME_HEIGHT)
          }));
        }
      }
      return frames;
    },

    _buildSpiralLayout() {
      const layers = this.model.get('layers');
      this.geometry = createSpiralGeometry({
        layers,
        width: settings.width,
        height: settings.height,
        spriteHeight: this.spriteSize.height
      });
      return this.geometry.placePositions;
    },

    _buildStartPositions() {
      const layers = this.model.get('layers');
      const playerCount = this.model.get('playerCount');
      const campOffset = Math.max(26, this.spriteSize.height * 0.65);
      const campRadius = this.geometry.outerRadius + campOffset;
      for (let color = 0; color < playerCount; color++) {
        // Every player enters the spiral at a different place on the outermost
        // layer, which puts their camp at a different point around the outside.
        const entryIndex = entranceIndex(color, layers, playerCount);
        const entry = this.placePositions[0][entryIndex] || this.geometry.pointAt(0);
        const dx = entry.x - this.origin.x;
        const dy = entry.y - this.origin.y;
        const distance = Math.hypot(dx, dy) || 1;
        const dirX = dx / distance;
        const dirY = dy / distance;
        const center = {
          x: this.origin.x + dirX * campRadius,
          y: this.origin.y + dirY * campRadius
        };
        this.startCenters[color] = center;
        this.starts[color] = center;
      }
    },

    placePosition(layerIndex, index) {
      if (layerIndex === 5) return { x: this.origin.x, y: this.origin.y };
      return this.placePositions[layerIndex][index];
    },

    startPosition(color, monkeyId) {
      const center = this.startCenters[color] || this.origin;
      const slot = (((Math.abs(monkeyId) % 7) + 7) % 7);
      const angle = -Math.PI / 2 + (2 * Math.PI * slot) / 7;
      const radius = Math.max(18, this.spriteSize.height * 0.72);
      return {
        x: center.x + radius * Math.cos(angle),
        y: center.y + radius * Math.sin(angle)
      };
    },

    _placeMonkeyPosition(layerIndex, index, subindex) {
      const place = this.placePosition(layerIndex, index);
      const offsets = this.getSubindexOffsets(subindex);
      return { x: place.x + offsets[0], y: place.y + offsets[1] };
    },

    getSubindexOffsets(subindex) {
      const maxStack = this.model.get('maxStack');
      const subIndexOffsetX = this.spriteSize.width / 3 *
        Math.cos(subindex * 2 * Math.PI / maxStack - Math.PI / 4);
      const subIndexOffsetY = this.spriteSize.height / 3 *
        Math.sin(subindex * 2 * Math.PI / maxStack - Math.PI / 4);
      return [subIndexOffsetX, subIndexOffsetY];
    },

    _drawBoard() {
      const board = new Container();

      const path = new Graphics();
      const points = this.geometry.spiralPoints;
      path.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) path.lineTo(points[i].x, points[i].y);
      path.stroke({ width: 2, color: PATH_COLOR, cap: 'round', join: 'round' });
      board.addChild(path);

      const dots = new Graphics();
      this.placePositions.forEach((places, layerIndex) => {
        if (layerIndex === 5) return;
        places.forEach((_, index) => {
          const pos = this.placePositions[layerIndex][index];
          dots.circle(pos.x, pos.y, 5).fill(DOT_COLOR);
        });
      });
      // Summit place (layer 5) at the centre.
      dots.circle(this.origin.x, this.origin.y, 5).fill(DOT_COLOR);
      board.addChild(dots);

      return board;
    },

    _createMonkeySprite(color, monkeyId, layer, index, animation) {
      const frames = this.spriteSheetFrames[color % this.spriteSheetFrames.length];
      const sprite = new MonkeySprite(frames, animation);
      sprite.anchor.set(0.5, 0.5);
      sprite.scale.set(settings.spriteScale, settings.spriteScale);
      sprite.bananaData = { color, stackSize: 1, monkeyId, layer, index };
      sprite.eventMode = 'static';
      sprite.cursor = color === playerId ? 'pointer' : 'default';
      sprite.on('pointerdown', this._onMonkeyPointerDown.bind(this));
      return sprite;
    },

    _initialRender() {
      this.rollButton = $('#roll-dice-button').button({ label: 'Roll Dice' });
      this.rollButton.click(this.rollDice.bind(this));

      const board = this._drawBoard();
      this.app.stage.addChild(board);

      this.underlayLayer = new Container();
      this.markerLayer = new Container();
      this.app.stage.addChild(this.underlayLayer);

      this.spriteContainer = new Container();
      this.sprites = [];

      const monkeyStarts = this.model.get('monkeyStarts');
      for (let i = 0; i < monkeyStarts.length; i++) {
        for (let j = 0; j < monkeyStarts[i].length; j++) {
          const monkey = monkeyStarts[i][j];
          const sprite = this._createMonkeySprite(i, monkey.monkeyId, undefined, undefined, 'walkToward');
          const pos = this.startPosition(i, monkey.monkeyId);
          sprite.x = pos.x;
          sprite.y = pos.y;
          sprite.zIndex = sprite.y;
          sprite.play();
          this.spriteContainer.addChild(sprite);
          this.sprites.push(sprite);
        }
      }

      const layers = this.model.get('layers');
      for (let i = 0; i < layers.length; i++) {
        for (let j = 0; j < layers[i].length; j++) {
          layers[i][j].monkeys.forEach((monkey, k) => {
            const sprite = this._createMonkeySprite(monkey.playerId, monkey.monkeyId, i, j, 'faceForward');
            const pos = this._placeMonkeyPosition(i, j, k);
            sprite.x = pos.x;
            sprite.y = pos.y;
            sprite.zIndex = sprite.y;
            sprite.play();
            this.spriteContainer.addChild(sprite);
            this.sprites.push(sprite);
          });
        }
      }

      this.app.stage.addChild(this.spriteContainer);
      this.app.stage.addChild(this.markerLayer);

      this.app.ticker.add(ticker => {
        const dtMs = ticker.deltaMS;
        this.tweens.update(dtMs);
        for (const sprite of this.sprites) {
          sprite.update(dtMs);
          sprite.zIndex = sprite.y;
        }
        if (this.selectionRing && this.selectedSprite) {
          this.selectionRing.x = this.selectedSprite.x;
          this.selectionRing.y = this.selectedSprite.y + this.spriteSize.height * 0.32;
        }
      });
    },

    async render() {
      this.app = new Application();
      await this.app.init({
        canvas: this.el,
        width: settings.width,
        height: settings.height,
        background: BOARD_BACKGROUND,
        antialias: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
        preference: 'webgl'
      });
      this._initialRender();
      this.collection.on('add', this._onNewBoardState.bind(this));
      this._restoreRolls();
    },

    _playerColor() {
      return PLAYER_COLORS[playerId % PLAYER_COLORS.length];
    },

    _sourceKey(source) {
      return source ? `${source.layer}:${source.place}` : 'camp';
    },

    _spriteSourceKey(sprite) {
      const { layer, index } = sprite.bananaData;
      return layer === undefined ? 'camp' : `${layer}:${index}`;
    },

    _setHint(text) {
      $('#move-hint').text(text);
    },

    _canSelect() {
      return Boolean(this.turnOptions) &&
        !this.moveInProgress &&
        this.model.get('currentPlayer') === playerId;
    },

    _clearMarkers() {
      if (this.markerLayer) {
        const children = this.markerLayer.removeChildren();
        children.forEach(child => child.destroy({ children: true }));
      }
    },

    _clearMoveUI() {
      $('#dice-box .die-chip, #dice-box .action-button').remove();
      this._clearMarkers();
      this.roll = null;
      this.turnOptions = null;
      this.selectedSprite = null;
      this.pending = null;
      this._renderSelection();
      this._setHint('');
    },

    _renderDice(values) {
      $('#dice-box .die-chip, #dice-box .action-button').remove();
      values.forEach(value => {
        $('#dice-box').append($('<span class="die-chip"></span>').text(value));
      });
    },

    _updateControls() {
      $('#dice-box .action-button').remove();
      if (!this.turnOptions) return;
      if (this.pending) {
        $('#dice-box').append(
          $('<button id="cancel-move-button" class="action-button" type="button"></button>')
            .text('Cancel move')
            .click(() => this._cancelPending()));
      } else if (this.turnOptions.advanceAll) {
        $('#dice-box').append(
          $('<button id="advance-all-button" class="action-button" type="button"></button>')
            .text('Advance All')
            .click(() => this._onAdvanceAll()));
      }
    },

    _updateHint() {
      if (!this.roll) {
        this._setHint('');
        return;
      }
      if (!this.turnOptions) {
        this._setHint('Loading moves…');
        return;
      }
      const dice = this.roll.diceRolls;
      if (this.pending) {
        const remaining = this.pending.remainingDice.join(' or ');
        if (this.selectedSprite) {
          const entries = this._entriesForSelectedSource();
          this._setHint(entries.length > 0
            ? 'Click a highlighted space to move.'
            : 'No legal moves from that piece — try another.');
        } else {
          this._setHint(`Remaining die ${remaining}: click another of your pieces.`);
        }
        return;
      }
      if (this.turnOptions.options.length === 0) {
        this._setHint(this.turnOptions.advanceAll ? 'Double 1s: use Advance All.' : 'No legal moves for this roll.');
        return;
      }
      if (this.selectedSprite) {
        const entries = this._entriesForSelectedSource();
        this._setHint(entries.length > 0
          ? 'Click a highlighted space to move.'
          : 'No legal moves from that piece with these dice — try another piece.');
        return;
      }
      if (this.turnOptions.kind === 'doubleOnes') {
        this._setHint('Double 1s: click a piece (one piece 2, two pieces 1 each, or two pieces 2 together), or use Advance All.');
      } else if (this.turnOptions.kind === 'double') {
        this._setHint(`Double ${dice[0]}s: click a piece to move two pieces ${dice[0] * 2} together or two pieces ${dice[0]} each.`);
      } else {
        this._setHint(`Rolled ${dice.join(' and ')}: click one of your pieces to see its moves.`);
      }
    },

    _applyRoll(roll) {
      this._clearMoveUI();
      this.roll = roll;
      this._renderDice(roll.diceRolls);
      this._setHint('Loading moves…');
      this._loadTurnOptions(roll);
    },

    async _loadTurnOptions(roll) {
      try {
        const response = await fetch(`/moves/${gameId}/${playerId}`);
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        const options = await response.json();
        if (!this.roll || this.roll.turnIndex !== roll.turnIndex) return;
        this.turnOptions = options;
        this._updateControls();
        this._updateHint();
        this._renderSelection();
        this._renderMarkers();
      } catch (error) {
        this._setHint('Could not load moves: ' + error.message);
      }
    },

    async _restoreRolls() {
      if (this.restoringRolls || this.roll || this.moveInProgress || this.pending) return;
      this.restoringRolls = true;
      try {
        const response = await fetch(`/rolls/${gameId}`);
        if (!response.ok) return;
        const rolls = await response.json();
        if (rolls &&
          rolls.turnIndex === this.model.get('turnIndex') &&
          this.model.get('currentPlayer') === playerId) {
          this._applyRoll(rolls);
        }
      } catch (error) {
        console.error(error);
      } finally {
        this.restoringRolls = false;
      }
    },

    _onMonkeyPointerDown(event) {
      const sprite = event.currentTarget;
      if (!sprite || !sprite.bananaData || sprite.bananaData.color !== playerId) return;
      if (!this._canSelect()) return;
      this._toggleSelection(sprite);
    },

    _toggleSelection(sprite) {
      this.selectedSprite = this.selectedSprite === sprite ? null : sprite;
      this._renderSelection();
      this._renderMarkers();
      this._updateHint();
    },

    _renderSelection() {
      if (!this.underlayLayer) return;
      const children = this.underlayLayer.removeChildren();
      children.forEach(child => child.destroy({ children: true }));
      this.selectionRing = null;
      if (this.selectedSprite) {
        const ring = new Graphics();
        const rx = this.spriteSize.width * 0.55;
        const ry = this.spriteSize.height * 0.28;
        ring.ellipse(0, 0, rx, ry)
          .fill({ color: this._playerColor(), alpha: 0.18 })
          .stroke({ width: 3, color: this._playerColor(), alpha: 0.95 });
        const container = new Container();
        container.x = this.selectedSprite.x;
        container.y = this.selectedSprite.y + this.spriteSize.height * 0.32;
        container.addChild(ring);
        this.underlayLayer.addChild(container);
        this.selectionRing = container;
      }
    },

    _candidateEntries() {
      if (!this.turnOptions) return [];
      let options = this.turnOptions.options;
      let stepIndex = 0;
      if (this.pending) {
        options = options.filter(option => JSON.stringify(option.moves[0]) === this.pending.firstMoveKey);
        stepIndex = 1;
      }
      const entries = [];
      options.forEach(option => {
        const step = option.steps[stepIndex];
        if (step) entries.push({ option, step, stepIndex });
      });
      return entries;
    },

    _entriesForSelectedSource() {
      if (!this.selectedSprite) return [];
      const key = this._spriteSourceKey(this.selectedSprite);
      const seen = new Set();
      return this._candidateEntries().filter(entry => {
        const sourceKey = this._sourceKey(entry.step.source);
        if (sourceKey !== key) return false;
        const stepKey = [
          sourceKey,
          entry.step.target.layer,
          entry.step.target.place,
          entry.step.monkeyCount,
          entry.step.distance,
          entry.step.die
        ].join(':');
        if (seen.has(stepKey)) return false;
        seen.add(stepKey);
        return true;
      });
    },

    _renderMarkers() {
      this._clearMarkers();
      if (!this._canSelect() || !this.selectedSprite) return;
      const entries = this._entriesForSelectedSource();
      if (entries.length === 0) return;
      const groups = new Map();
      entries.forEach(entry => {
        const key = `${entry.step.target.layer}:${entry.step.target.place}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(entry);
      });
      groups.forEach(group => {
        const target = group[0].step.target;
        const base = this.placePosition(target.layer, target.place);
        const spread = group.length === 1 ? [0] :
          group.map((_, index) => (index - (group.length - 1) / 2) * 22);
        group.forEach((entry, index) => {
          const label = `${entry.step.monkeyCount > 1 ? `×${entry.step.monkeyCount} ` : ''}${entry.step.distance}`;
          this._createMarker(base.x + spread[index], base.y, label, () => this._onDestinationClick(entry));
        });
      });
    },

    _createMarker(x, y, label, onClick) {
      const marker = new Container();
      marker.x = x;
      marker.y = y;
      const circle = new Graphics();
      circle.circle(0, 0, 11)
        .fill({ color: this._playerColor(), alpha: 0.9 })
        .stroke({ width: 2, color: 0xffffff });
      marker.addChild(circle);
      const text = new Text({
        text: label,
        style: { fontSize: 10, fill: 0xffffff, fontWeight: 'bold', fontFamily: 'sans-serif' }
      });
      text.anchor.set(0.5, 0.5);
      marker.addChild(text);
      marker.eventMode = 'static';
      marker.cursor = 'pointer';
      marker.hitArea = new Circle(0, 0, 13);
      marker.on('pointerdown', event => {
        if (event.stopPropagation) event.stopPropagation();
        onClick();
      });
      this.markerLayer.addChild(marker);
      return marker;
    },

    _spritesForStep(step) {
      const source = step.source;
      const candidates = this.sprites.filter(sprite => {
        if (sprite.bananaData.color !== playerId) return false;
        if (!source) {
          return sprite.bananaData.layer === undefined && sprite.bananaData.index === undefined;
        }
        return sprite.bananaData.layer === source.layer && sprite.bananaData.index === source.place;
      });
      const ordered = [];
      if (this.selectedSprite && candidates.includes(this.selectedSprite)) {
        ordered.push(this.selectedSprite);
      }
      candidates.forEach(sprite => {
        if (!ordered.includes(sprite)) ordered.push(sprite);
      });
      return ordered.slice(0, step.monkeyCount);
    },

    _remainingDice(firstValue) {
      const dice = [...(this.roll ? this.roll.diceRolls : [])];
      const index = dice.indexOf(firstValue);
      if (index !== -1) dice.splice(index, 1);
      return dice.length > 0 ? dice : [firstValue];
    },

    _captureOrigins(sprites) {
      return sprites.map(sprite => {
        const { layer, index, monkeyId } = sprite.bananaData;
        if (layer === undefined) {
          return { sprite, layer: undefined, index: undefined, subindex: undefined };
        }
        const monkeys = this.model.get('layers')[layer][index].monkeys;
        const subindex = monkeys.findIndex(monkey => monkey.monkeyId === monkeyId);
        return { sprite, layer, index, subindex: subindex === -1 ? 0 : subindex };
      });
    },

    _animateSprites(sprites, target) {
      // Pieces moving together (a two-piece stack, or a second individual
      // move joining a space) get distinct destination slots computed from
      // the pieces already standing there, so they never overlap locally.
      const localOccupants = this.sprites.filter(sprite =>
        sprite.bananaData.color === playerId &&
        sprite.bananaData.layer === target.layer &&
        sprite.bananaData.index === target.place).length;
      return Promise.all(sprites.map((sprite, offset) => new Promise(resolve => {
        const tweened = this.moveMonkey(sprite, target.layer, target.place, localOccupants + offset);
        if (tweened && typeof tweened.call === 'function') {
          tweened.call(() => {
            sprite.gotoAndStop('faceForward');
            resolve();
          });
        } else {
          sprite.gotoAndStop('faceForward');
          resolve();
        }
      })));
    },

    async _onDestinationClick(entry) {
      if (this.moveInProgress) return;
      const { option, step, stepIndex } = entry;
      const sprites = this._spritesForStep(step);
      if (sprites.length < step.monkeyCount) {
        this._setHint('Could not find those pieces — try again.');
        return;
      }
      const origins = this._captureOrigins(sprites);
      this.selectedSprite = null;
      this.moveInProgress = true;
      this._renderSelection();
      this._clearMarkers();
      this._updateHint();
      try {
        await this._animateSprites(sprites, step.target);
        if (stepIndex === 0 && option.steps.length === 2) {
          this.pending = {
            firstMoveKey: JSON.stringify(option.moves[0]),
            firstMove: option.moves[0],
            origins,
            remainingDice: this._remainingDice(option.moves[0].distance[0])
          };
          this._updateControls();
          this._updateHint();
          this._renderSelection();
          this._renderMarkers();
        } else {
          this.pending = null;
          this._updateControls();
          await this._submitMoves(option.moves);
        }
      } finally {
        this.moveInProgress = false;
        this._flushDeferredBoard();
      }
    },

    async _onAdvanceAll() {
      if (this.moveInProgress || this.pending) return;
      this.moveInProgress = true;
      this.selectedSprite = null;
      this._renderSelection();
      this._clearMarkers();
      try {
        await this._submitMoves([]);
      } finally {
        this.moveInProgress = false;
        this._flushDeferredBoard();
      }
    },

    _cancelPending() {
      if (!this.pending || this.moveInProgress) return;
      const pending = this.pending;
      this.pending = null;
      pending.origins.forEach(origin => {
        const sprite = origin.sprite;
        if (origin.layer === undefined) {
          this.moveMonkeyTo(sprite, undefined, undefined, undefined);
        } else {
          this.moveMonkeyTo(sprite, origin.layer, origin.index, origin.subindex);
        }
        sprite.gotoAndStop('faceForward');
      });
      this.selectedSprite = pending.origins.length > 0 ? pending.origins[0].sprite : null;
      this._updateControls();
      this._renderSelection();
      this._renderMarkers();
      this._updateHint();
    },

    async _submitMoves(moves) {
      const turn = { playerIndex: playerId, gameId, moves, bananaCards: [] };
      try {
        const response = await fetch(`/move/${gameId}/${playerId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(turn)
        });
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        this._clearMoveUI();
        this.collection.fetch();
      } catch (error) {
        alert('could not move: ' + error);
        this._clearMoveUI();
        this._resetSpritesToModel();
      }
    },

    _resetSpritesToModel() {
      const layers = this.model.get('layers');
      for (const sprite of this.sprites) {
        const { color, monkeyId } = sprite.bananaData;
        let placed = false;
        for (let i = 0; i < layers.length && !placed; i++) {
          for (let j = 0; j < layers[i].length && !placed; j++) {
            const k = layers[i][j].monkeys.findIndex(monkey => monkey.monkeyId === monkeyId);
            if (k !== -1) {
              sprite.bananaData.layer = i;
              sprite.bananaData.index = j;
              const pos = this._placeMonkeyPosition(i, j, k);
              sprite.x = pos.x;
              sprite.y = pos.y;
              placed = true;
            }
          }
        }
        if (!placed) {
          sprite.bananaData.layer = undefined;
          sprite.bananaData.index = undefined;
          const pos = this.startPosition(color, monkeyId);
          sprite.x = pos.x;
          sprite.y = pos.y;
        }
        sprite.bananaData.stackSize = 1;
        this.scaleSprite(sprite);
        sprite.gotoAndStop('faceForward');
      }
      this._renderSelection();
    },

    async rollDice(event) {
      event.preventDefault();
      if (this.model.get('currentPlayer') !== playerId) return;
      if (this.moveInProgress || this.pending) return;
      try {
        const response = await fetch(`/roll/${gameId}/${playerId}`);
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        this._applyRoll(await response.json());
      } catch (error) {
        alert('could not roll: ' + error);
      }
    },

    scaleSprite(sprite) {
      const scale = settings.spriteScale + sprite.bananaData.stackSize - 1;
      sprite.scale.set(scale, scale);
    },

    determineDirection(deltaX, deltaY) {
      if (Math.abs(deltaX) > Math.abs(deltaY)) {
        return deltaX > 0 ? 'walkRight' : 'walkLeft';
      }
      return deltaY > 0 ? 'walkToward' : 'walkAway';
    },

    advance(sprite, toLayer, toIndex, finalSubindex) {
      const nextMove = {};
      const layers = this.model.get('layers');
      const index = sprite.bananaData.index;
      const layer = sprite.bananaData.layer;
      const color = sprite.bananaData.color;
      const subindexFor = move => (
        finalSubindex !== undefined && move.layer === toLayer && move.index === toIndex
          ? finalSubindex
          : layers[move.layer][move.index].monkeys.length
      );
      if (sprite.bananaData.tweenedSprite === undefined) {
        sprite.bananaData.tweenedSprite = SpriteTween.get(sprite, this.tweens);
      }
      if (index === undefined && layer === undefined) {
        nextMove.layer = 0;
        nextMove.index = entranceIndex(color, layers, this.model.get('playerCount'));
        nextMove.subindex = subindexFor(nextMove);
        return this.moveMonkeyTo(sprite, nextMove.layer, nextMove.index, nextMove.subindex);
      }
      if (layer === toLayer && index === toIndex) {
        return false;
      }
      if (layer >= 5) {
        return false;
      }
      if (index + 1 < layers[layer].length) {
        nextMove.layer = layer;
        nextMove.index = index + 1;
      } else {
        nextMove.layer = layer + 1;
        nextMove.index = 0;
      }
      nextMove.subindex = subindexFor(nextMove);
      const transition = transitionPath(
        layer, index, nextMove.layer, nextMove.index, layers, this.geometry);
      return this.moveMonkeyTo(
        sprite, nextMove.layer, nextMove.index, nextMove.subindex, transition.points);
    },

    moveMonkey(sprite, layer, index, finalSubindex) {
      let tweenedSprite;
      for (let result = true; result; result = this.advance(sprite, layer, index, finalSubindex)) {
        tweenedSprite = result;
      }
      return tweenedSprite;
    },

    prepareSpriteToMove(sprite) {
      if (sprite.bananaData.tweenedSprite === undefined) {
        sprite.bananaData.tweenedSprite = SpriteTween.get(sprite, this.tweens);
      }
      return sprite.bananaData.tweenedSprite;
    },

    moveMonkeyToPosition(sprite, x, y) {
      return this.prepareSpriteToMove(sprite).to({ x, y });
    },

    moveMonkeyTo(sprite, layer, index, subindex, pathPoints) {
      const tweenedSprite = this.prepareSpriteToMove(sprite);
      const color = sprite.bananaData.color;
      if (layer === undefined && index === undefined) {
        const home = this.startPosition(color, sprite.bananaData.monkeyId);
        sprite.bananaData.layer = undefined;
        sprite.bananaData.index = undefined;
        return tweenedSprite.to({ x: home.x, y: home.y }, 300);
      }
      const currentLayer = sprite.bananaData.layer;
      const currentIndex = sprite.bananaData.index;
      const target = this._placeMonkeyPosition(layer, index, subindex);
      const source = (currentLayer === undefined && currentIndex === undefined)
        ? this.startPosition(color, sprite.bananaData.monkeyId)
        : this.placePosition(currentLayer, currentIndex);

      if (pathPoints && pathPoints.length > 2) {
        // Follow the drawn spiral curve using absolute place-centre waypoints.
        // (Do not derive them from sprite.x/y: multi-space moves queue several
        // steps synchronously before any tween runs.)
        const waypoints = pathPoints.slice(1, -1);
        waypoints.push(target);
        const duration = STEP_TWEEN_MS / waypoints.length;
        let previous = source;
        waypoints.forEach(point => {
          const dx = point.x - previous.x;
          const dy = point.y - previous.y;
          tweenedSprite
            .call(() => {
              sprite.gotoAndPlay(this.determineDirection(dx, dy));
            })
            .to({ x: point.x, y: point.y }, duration);
          previous = point;
        });
        sprite.bananaData.index = index;
        sprite.bananaData.layer = layer;
        return tweenedSprite;
      }

      const deltaX = target.x - source.x;
      const deltaY = target.y - source.y;
      tweenedSprite
        .call(() => {
          sprite.gotoAndPlay(this.determineDirection(deltaX, deltaY));
        })
        .to({ x: target.x, y: target.y }, STEP_TWEEN_MS);

      sprite.bananaData.index = index;
      sprite.bananaData.layer = layer;

      return tweenedSprite;
    },

    _moveMonkeyToProperPlace(sprite, board, i, j) {
      const monkeyIndex = board.get('layers')[i][j].monkeys.findIndex(
        monkey => monkey.monkeyId === sprite.bananaData.monkeyId);
      this.moveMonkeyTo(sprite, i, j, monkeyIndex)
        .call(() => { sprite.gotoAndStop('faceForward'); });
      sprite.bananaData.stackSize = 1;
      this.scaleSprite(sprite);
    },

    _onNewBoardState(newBoard) {
      if (this.moveInProgress) {
        this.deferredBoard = newBoard;
        return;
      }
      this._applyBoardState(newBoard);
    },

    _flushDeferredBoard() {
      if (this.deferredBoard) {
        const board = this.deferredBoard;
        this.deferredBoard = null;
        this._applyBoardState(board);
      }
    },

    _applyBoardState(newBoard) {
      this.sprites.forEach(sprite => { sprite.gotoAndStop('faceForward'); });
      const layers = newBoard.get('layers');
      const monkeyStarts = newBoard.get('monkeyStarts');
      this.sprites.forEach(sprite => {
        const { color, monkeyId } = sprite.bananaData;
        const inCamp = monkeyStarts[color].some(monkey => monkey.monkeyId === monkeyId);
        if (inCamp) {
          if (sprite.bananaData.layer !== undefined || sprite.bananaData.index !== undefined) {
            this.moveMonkeyTo(sprite, undefined, undefined, undefined);
            sprite.bananaData.stackSize = 1;
            this.scaleSprite(sprite);
          }
          return;
        }
        let targetLayer;
        let targetPlace;
        let targetStackIndex = -1;
        for (let i = 0; i < layers.length && targetStackIndex === -1; i++) {
          for (let j = 0; j < layers[i].length; j++) {
            const k = layers[i][j].monkeys.findIndex(monkey => monkey.monkeyId === monkeyId);
            if (k !== -1) {
              targetLayer = i;
              targetPlace = j;
              targetStackIndex = k;
              break;
            }
          }
        }
        if (targetStackIndex === -1) {
          if (sprite.bananaData.layer !== undefined || sprite.bananaData.index !== undefined) {
            this.moveMonkeyTo(sprite, undefined, undefined, undefined);
          }
          return;
        }
        const samePlace = sprite.bananaData.layer === targetLayer && sprite.bananaData.index === targetPlace;
        if (samePlace) {
          // The sprite may already be here from a local move animation, with
          // its stack slot computed from the old board. Settle it into the
          // slot the new board assigns so stacked pieces don't overlap.
          this._settleSprite(sprite, newBoard, targetLayer, targetPlace, targetStackIndex);
        } else if (sprite.bananaData.layer > targetLayer) {
          this._moveMonkeyToProperPlace(sprite, newBoard, targetLayer, targetPlace);
        } else {
          this.moveMonkey(sprite, targetLayer, targetPlace);
          this._moveMonkeyToProperPlace(sprite, newBoard, targetLayer, targetPlace);
        }
      });
      this.model = newBoard;
      const turnIndex = newBoard.get('turnIndex');
      if (this.roll && this.roll.turnIndex !== turnIndex) {
        this._clearMoveUI();
      }
      if (newBoard.get('currentPlayer') === playerId &&
        (!this.roll || this.roll.turnIndex !== turnIndex)) {
        this._restoreRolls();
      }
      this._renderSelection();
    },

    _settleSprite(sprite, board, layerIndex, placeIndex, stackIndex) {
      sprite.bananaData.layer = layerIndex;
      sprite.bananaData.index = placeIndex;
      sprite.bananaData.stackSize = 1;
      this.scaleSprite(sprite);
      const pos = this._placeMonkeyPosition(layerIndex, placeIndex, stackIndex);
      if (Math.hypot(sprite.x - pos.x, sprite.y - pos.y) > 0.5) {
        this._moveMonkeyToProperPlace(sprite, board, layerIndex, placeIndex);
      }
    }
  });

  const boards = createBoardCollection(gameId);
  boards.fetch({
    success: collection => {
      const boardView = new BoardView({
        el: document.querySelector('#game-canvas'),
        collection,
        model: collection.at(0)
      });
      boardView.render().catch(error => console.error(error));
    }
  });
  setInterval(() => boards.fetch(), 1000);
}
