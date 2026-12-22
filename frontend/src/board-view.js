import $ from './ui.js';
import Backbone from 'backbone';
import { createBoardCollection } from './model.js';
import { buildMoveWaypoints, entranceIndex } from './board-geometry.js';
import { createMountainLayout } from './board-layout-3d.js';
import { BoardScene } from './board-scene.js';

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

/** Minimal chained tween: `to(props, duration)` and `call(fn)` steps. */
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

export function createBoardView({ gameId, playerId, settings, modelUrls }) {
  const BoardView = Backbone.View.extend({
    el: '#game-canvas',

    events: {},

    initialize() {
      this.playerColors = PLAYER_COLORS;
      this.maxStack = this.model.get('maxStack');
      this.layout = createMountainLayout({
        layers: this.model.get('layers'),
        playerCount: this.model.get('playerCount')
      });
      this.tweens = new TweenManager();
      this.sprites = [];
      this.roll = null;
      this.turnOptions = null;
      this.selectedSprite = null;
      this.pending = null;
      this.moveInProgress = false;
      this.deferredBoard = null;
      this.restoringRolls = false;
      this.rolling = false;
    },

    async render() {
      this.scene = new BoardScene({
        settings,
        layout: this.layout,
        playerColors: this.playerColors,
        playerId,
        maxStack: this.maxStack,
        modelUrls
      });
      await this.scene.init({
        canvas: this.el,
        width: settings.width,
        height: settings.height
      });
      this.scene.onPieceTap = view => this._onMonkeyPointerDown(view);
      this.scene.onUpdate = dtMs => this.tweens.update(dtMs);
      this._setupRollButton();
      this._createInitialSprites();
      this._updateControls();
      this._updateHint();
      this._renderSelection();
      this.collection.on('add', this._onNewBoardState.bind(this));
      this._updateTurnUI();
      this._restoreRolls();
    },

    _setupRollButton() {
      this.rollButton = $('#roll-dice-button');
      this.rollButton.text('Roll Dice');
      this.rollButton.off('click').on('click', event => this.rollDice(event));
      this.rollButton.hide();
    },

    _createInitialSprites() {
      const monkeyStarts = this.model.get('monkeyStarts');
      for (let i = 0; i < monkeyStarts.length; i++) {
        for (const monkey of monkeyStarts[i]) {
          const view = this.scene.createMonkey(i, monkey.monkeyId);
          view.setPosition(this.startPosition(i, monkey.monkeyId));
          const center = this.layout.campCenter(i);
          view.setYaw(Math.atan2(center.x - view.x, center.z - view.z));
          view.bananaData.stackSize = 1;
          this.scaleSprite(view);
          view.gotoAndStop('faceForward');
          this.sprites.push(view);
        }
      }

      const layers = this.model.get('layers');
      for (let i = 0; i < layers.length; i++) {
        for (let j = 0; j < layers[i].length; j++) {
          layers[i][j].monkeys.forEach((monkey, k) => {
            const view = this.scene.createMonkey(monkey.playerId, monkey.monkeyId);
            view.setPosition(this._placeMonkeyPosition(i, j, k));
            view.setYaw(this.layout.placeInfo(i, j).yaw);
            view.bananaData.layer = i;
            view.bananaData.index = j;
            view.bananaData.stackSize = 1;
            this.scaleSprite(view);
            view.gotoAndStop('faceForward');
            this.sprites.push(view);
          });
        }
      }
    },

    placePosition(layerIndex, index) {
      return this.layout.placeInfo(layerIndex, index).position;
    },

    startPosition(color, monkeyId) {
      return this.layout.campPosition(color, monkeyId);
    },

    _placeMonkeyPosition(layerIndex, index, subindex) {
      return this.layout.placePosition(layerIndex, index, subindex, this.maxStack);
    },

    scaleSprite(view) {
      const scale = 1 + (view.bananaData.stackSize - 1) * 0.12;
      view.setStackScale(scale);
    },

    _playerColor() {
      return this.playerColors[playerId % this.playerColors.length];
    },

    _sourceKey(source) {
      return source ? `${source.layer}:${source.place}` : 'camp';
    },

    _setHint(text) {
      $('#move-hint').text(text);
    },

    _canSelect() {
      return Boolean(this.turnOptions) &&
        !this.moveInProgress &&
        !this.rolling &&
        this.model.get('currentPlayer') === playerId &&
        !(this.pending && this.pending.readyToConfirm);
    },

    _reservedSprites() {
      if (!this.pending || this.pending.readyToConfirm || !this.pending.steps) {
        return new Set();
      }
      return new Set(this.pending.steps.flatMap(staged => staged.sprites));
    },

    _renderSelection() {
      if (!this.scene) return;
      this.scene.setSelection(this.selectedSprite);
    },

    _renderMarkers() {
      if (!this.scene) return;
      this.scene.clearMarkers();
      if (!this._canSelect() || !this.selectedSprite) return;
      const entries = this._entriesForSelectedSource();
      if (entries.length === 0) return;
      const markers = [];
      const groups = new Map();
      entries.forEach(entry => {
        const key = `${entry.step.target.layer}:${entry.step.target.place}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(entry);
      });
      groups.forEach(group => {
        const target = group[0].step.target;
        const info = this.layout.placeInfo(target.layer, target.place);
        const base = info.position;
        const spread = group.length === 1 ? [0] :
          group.map((_, index) => (index - (group.length - 1) / 2) * 0.65);
        group.forEach((entry, index) => {
          const label = `${entry.step.monkeyCount > 1 ? `×${entry.step.monkeyCount} ` : ''}${entry.step.distance}`;
          markers.push({
            position: {
              x: base.x + info.right.x * spread[index],
              y: base.y,
              z: base.z + info.right.z * spread[index]
            },
            label,
            color: this._playerColor(),
            onClick: () => this._onDestinationClick(entry)
          });
        });
      });
      this.scene.setMarkers(markers);
    },

    _onMonkeyPointerDown(view) {
      if (!view || !view.bananaData || view.bananaData.color !== playerId) return;
      if (!this._canSelect()) return;
      if (this._reservedSprites().has(view)) {
        this._setHint('That piece is already part of your move — choose another.');
        return;
      }
      this._toggleSelection(view);
    },

    _toggleSelection(view) {
      this.selectedSprite = this.selectedSprite === view ? null : view;
      this._renderSelection();
      this._renderMarkers();
      this._updateHint();
    },

    _candidateEntries() {
      if (!this.turnOptions) return [];
      let options = this.turnOptions.options;
      let stepIndex = 0;
      if (this.pending && !this.pending.readyToConfirm && this.pending.firstMoveKey) {
        options = options.filter(option =>
          JSON.stringify(option.moves[0]) === this.pending.firstMoveKey);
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

    _spriteSourceKey(sprite) {
      const { layer, index } = sprite.bananaData;
      return layer === undefined ? 'camp' : `${layer}:${index}`;
    },

    _spritesForStep(step, exclude = new Set()) {
      const source = step.source;
      const candidates = this.sprites.filter(sprite => {
        if (sprite.bananaData.color !== playerId) return false;
        if (exclude.has(sprite)) return false;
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

    _previewPathForStep(staged) {
      const { step, sprites } = staged;
      if (!step.source) {
        const sprite = sprites[0];
        const start = {
          x: sprite.position.x,
          y: sprite.position.y,
          z: sprite.position.z
        };
        const color = sprite.bananaData.color;
        const entranceT = this.layout.entranceT(color);
        const targetT = this.layout.placeT(step.target.layer, step.target.place);
        const entrance = this.layout.pathPointAt(entranceT);
        const points = [start];
        if (Math.hypot(entrance.x - start.x, entrance.z - start.z) > 0.05) {
          points.push(entrance);
        }
        if (targetT > entranceT + 1e-6) {
          const samples = 28;
          for (let i = 1; i <= samples; i++) {
            points.push(this.layout.pathPointAt(
              entranceT + (targetT - entranceT) * (i / samples)));
          }
        }
        return points;
      }
      return this.layout.transitionSamples3D(
        step.source.layer,
        step.source.place,
        step.target.layer,
        step.target.place,
        32
      ).points;
    },

    _refreshStagedVisuals() {
      this._renderSelection();
      this._renderMarkers();
      if (!this.scene) return;
      if (this.pending && this.pending.steps && this.pending.steps.length > 0) {
        this.scene.setPreviewPaths(
          this.pending.steps.map(staged => this._previewPathForStep(staged)),
          this._playerColor());
      } else {
        this.scene.clearPreviewPaths();
      }
    },

    _onDestinationClick(entry) {
      if (this.moveInProgress) return;
      if (this.pending && this.pending.readyToConfirm) return;
      const { option, step, stepIndex } = entry;
      const existingStages =
        this.pending && !this.pending.readyToConfirm && this.pending.firstMoveKey
          ? this.pending.steps
          : [];
      const reserved = new Set(existingStages.flatMap(staged => staged.sprites));
      const sprites = this._spritesForStep(step, reserved);
      if (sprites.length < step.monkeyCount) {
        this._setHint('Could not find those pieces — try again.');
        return;
      }
      const stagedStep = { step, sprites };
      if (existingStages.length > 0) {
        this.pending = {
          moves: option.moves,
          steps: [...existingStages, stagedStep],
          readyToConfirm: true
        };
      } else if (stepIndex === 0 && option.steps.length === 2) {
        this.pending = {
          firstMoveKey: JSON.stringify(option.moves[0]),
          firstMove: option.moves[0],
          remainingDice: this._remainingDice(option.moves[0].distance[0]),
          steps: [stagedStep],
          readyToConfirm: false,
          moves: []
        };
      } else {
        this.pending = {
          moves: option.moves,
          steps: [stagedStep],
          readyToConfirm: true
        };
      }
      this.selectedSprite = null;
      this._updateControls();
      this._updateHint();
      this._refreshStagedVisuals();
    },

    _onAdvanceAll() {
      if (this.moveInProgress || this.pending) return;
      this.selectedSprite = null;
      this.pending = {
        moves: [],
        steps: [],
        advanceAll: true,
        readyToConfirm: true
      };
      this._updateControls();
      this._updateHint();
      this._refreshStagedVisuals();
    },

    _cancelPending() {
      if (!this.pending || this.moveInProgress) return;
      const firstSprite = this.pending.steps && this.pending.steps.length > 0
        ? this.pending.steps[0].sprites[0]
        : null;
      this.pending = null;
      this.selectedSprite = firstSprite || null;
      this._updateControls();
      this._updateHint();
      this._refreshStagedVisuals();
      if (this.selectedSprite) {
        this._renderMarkers();
      }
    },

    async _confirmStagedMove() {
      if (!this.pending || !this.pending.readyToConfirm || this.moveInProgress) return;
      const pending = this.pending;
      this.moveInProgress = true;
      this.selectedSprite = null;
      this._updateControls();
      this._renderSelection();
      this._setHint('Moving…');
      try {
        const payloadMoves = pending.advanceAll
          ? []
          : pending.steps.map((staged, index) => ({
              ...(pending.moves[index] || {}),
              monkeyIds: staged.sprites.map(sprite => sprite.bananaData.monkeyId)
            }));
        if (!pending.advanceAll) {
          for (const staged of pending.steps) {
            await this._animateSprites(staged.sprites, staged.step.target);
          }
        }
        await this._submitMoves(payloadMoves);
      } finally {
        this.moveInProgress = false;
        this._flushDeferredBoard();
      }
    },

    _updateControls() {
      $('#dice-box .action-button').remove();
      this._updateTurnUI();
      if (this.moveInProgress) return;
      if (this.pending) {
        if (this.pending.readyToConfirm) {
          const confirm = $('<button id="confirm-move-button" class="action-button primary-button" type="button"></button>')
            .text(this.pending.advanceAll ? 'Confirm Advance All' : 'Confirm Move')
            .click(() => this._confirmStagedMove());
          $('#dice-box').append(confirm);
        }
        const cancel = $('<button id="cancel-move-button" class="action-button" type="button"></button>')
          .text('Cancel Move')
          .click(() => this._cancelPending());
        $('#dice-box').append(cancel);
      } else if (this.turnOptions && this.turnOptions.advanceAll) {
        const advance = $('<button id="advance-all-button" class="action-button" type="button"></button>')
          .text('Advance All')
          .click(() => this._onAdvanceAll());
        $('#dice-box').append(advance);
      }
    },

    _updateTurnUI() {
      if (!this.rollButton) return;
      const isTurn = this.model.get('currentPlayer') === playerId;
      const turnIndex = this.model.get('turnIndex');
      const hasRoll = Boolean(this.roll && this.roll.turnIndex === turnIndex);
      const visible = isTurn && !hasRoll && !this.moveInProgress && !this.pending;
      this.rollButton
        .toggle(visible)
        .prop('disabled', this.rolling)
        .text(this.rolling ? 'Rolling…' : 'Roll Dice');
      const status = $('#turn-status');
      if (status.length) {
        status.text(isTurn ? 'Your turn' : `Waiting for Player ${this.model.get('currentPlayer') + 1}`);
        status.toggleClass('your-turn', isTurn);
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
        if (this.pending.readyToConfirm) {
          this._setHint(this.pending.advanceAll
            ? 'Confirm Advance All, or cancel to choose again.'
            : 'Confirm your move, or cancel to change it.');
          return;
        }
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

    _renderDice(values) {
      $('#dice-box .die-chip').remove();
      if (!values) return;
      if (this.scene) this.scene.showSettledDice(values);
      values.forEach(value => {
        $('#dice-box').append($('<span class="die-chip"></span>').text(value));
      });
    },

    _clearMoveUI() {
      $('#dice-box .die-chip, #dice-box .action-button').remove();
      if (this.scene) {
        this.scene.hideDice();
        this.scene.clearMarkers();
        this.scene.clearPreviewPaths();
        this.scene.setSelection(null);
      }
      this.roll = null;
      this.turnOptions = null;
      this.selectedSprite = null;
      this.pending = null;
      this._updateTurnUI();
      this._setHint('');
    },

    _applyRoll(roll) {
      this._clearMoveUI();
      this.roll = roll;
      this._renderDice(roll.diceRolls);
      this._updateTurnUI();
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

    async rollDice(event) {
      event.preventDefault();
      if (this.rolling || this.moveInProgress || this.pending) return;
      if (this.model.get('currentPlayer') !== playerId) return;
      if (this.roll && this.roll.turnIndex === this.model.get('turnIndex')) return;
      this.rolling = true;
      this._updateTurnUI();
      this._setHint('Rolling…');
      const diceCount = this.model.get('diceCount') || 2;
      if (this.scene) this.scene.beginDiceRoll(diceCount);
      try {
        const response = await fetch(`/roll/${gameId}/${playerId}`);
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        const roll = await response.json();
        if (this.scene) {
          if (response.status === 201) {
            await this.scene.finishDiceRoll(roll.diceRolls, { animate: true });
          } else {
            this.scene.showSettledDice(roll.diceRolls);
          }
        }
        this.rolling = false;
        this._applyRoll(roll);
      } catch (error) {
        if (this.scene) this.scene.cancelDiceRoll();
        this.rolling = false;
        this._updateTurnUI();
        this._setHint('');
        alert('could not roll: ' + error);
      }
    },

    _animateSprites(sprites, target) {
      // Stack slots follow the whole monkey list on the destination, not just
      // this player's pieces, matching how the server appends moved monkeys.
      const localOccupants = this.sprites.filter(sprite =>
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

    advance(sprite, toLayer, toIndex, finalSubindex) {
      const nextMove = {};
      const layers = this.model.get('layers');
      const index = sprite.bananaData.index;
      const layer = sprite.bananaData.layer;
      const color = sprite.bananaData.color;
      const subindexFor = move => {
        const isFinal = move.layer === toLayer && move.index === toIndex;
        if (!isFinal) return undefined;
        return finalSubindex !== undefined
          ? finalSubindex
          : layers[move.layer][move.index].monkeys.length;
      };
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
      const transition = this.layout.transitionSamples3D(
        layer, index, nextMove.layer, nextMove.index);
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

    moveMonkeyTo(sprite, layer, index, subindex, pathPoints) {
      const tweenedSprite = this.prepareSpriteToMove(sprite);
      const color = sprite.bananaData.color;
      if (layer === undefined && index === undefined) {
        const home = this.startPosition(color, sprite.bananaData.monkeyId);
        sprite.bananaData.layer = undefined;
        sprite.bananaData.index = undefined;
        return tweenedSprite
          .call(() => sprite.gotoAndPlay('walk'))
          .to({ x: home.x, y: home.y, z: home.z }, 300)
          .call(() => sprite.gotoAndStop('faceForward'));
      }
      const currentLayer = sprite.bananaData.layer;
      const currentIndex = sprite.bananaData.index;
      const target = this._placeMonkeyPosition(layer, index, subindex);
      const source = (currentLayer === undefined && currentIndex === undefined)
        ? this.startPosition(color, sprite.bananaData.monkeyId)
        : this.placePosition(currentLayer, currentIndex);

      if (pathPoints && pathPoints.length > 2) {
        // Follow the drawn 3D spiral using absolute waypoints (so queued
        // multi-space moves don't derive from stale live positions). Only the
        // final landing blends into a stack slot; intermediate platforms stay
        // on the trail centreline so passing pieces don't swerve toward pads.
        const centerTarget = this.placePosition(layer, index);
        const waypoints = buildMoveWaypoints(
          pathPoints.slice(1), target, centerTarget);
        const duration = STEP_TWEEN_MS / waypoints.length;
        waypoints.forEach(point => {
          tweenedSprite
            .call(() => {
              sprite.faceDirection(point.x - sprite.x, point.z - sprite.z);
              sprite.gotoAndPlay('walk');
            })
            .to({ x: point.x, y: point.y, z: point.z }, duration);
        });
        sprite.bananaData.index = index;
        sprite.bananaData.layer = layer;
        return tweenedSprite;
      }

      const deltaX = target.x - source.x;
      const deltaZ = target.z - source.z;
      tweenedSprite
        .call(() => {
          sprite.faceDirection(deltaX, deltaZ);
          sprite.gotoAndPlay('walk');
        })
        .to({ x: target.x, y: target.y, z: target.z }, STEP_TWEEN_MS);

      sprite.bananaData.index = index;
      sprite.bananaData.layer = layer;
      return tweenedSprite;
    },

    _moveMonkeyToProperPlace(sprite, board, i, j) {
      const monkeyIndex = board.get('layers')[i][j].monkeys.findIndex(
        monkey => monkey.monkeyId === sprite.bananaData.monkeyId);
      sprite.setYaw(this.layout.placeInfo(i, j).yaw);
      this.moveMonkeyTo(sprite, i, j, monkeyIndex)
        .call(() => { sprite.gotoAndStop('faceForward'); });
      sprite.bananaData.stackSize = 1;
      this.scaleSprite(sprite);
    },

    _applyBoardState(newBoard) {
      for (const sprite of this.sprites) {
        sprite.gotoAndStop('faceForward');
      }
      const previousTurnIndex = this.model ? this.model.get('turnIndex') : undefined;
      const layers = newBoard.get('layers');
      const monkeyStarts = newBoard.get('monkeyStarts');
      for (const sprite of this.sprites) {
        const { color, monkeyId } = sprite.bananaData;
        const inCamp = monkeyStarts[color].some(monkey => monkey.monkeyId === monkeyId);
        if (inCamp) {
          if (sprite.bananaData.layer !== undefined || sprite.bananaData.index !== undefined) {
            this.moveMonkeyTo(sprite, undefined, undefined, undefined);
            sprite.bananaData.stackSize = 1;
            this.scaleSprite(sprite);
          }
          continue;
        }
        let targetLayer;
        let targetPlace;
        let targetStackIndex = -1;
        for (let i = 0; i < layers.length && targetStackIndex === -1; i++) {
          for (let j = 0; j < layers[i].length; j++) {
            const k = layers[i][j].monkeys.findIndex(
              monkey => monkey.monkeyId === monkeyId && monkey.playerId === color);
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
          continue;
        }
        const samePlace = sprite.bananaData.layer === targetLayer &&
          sprite.bananaData.index === targetPlace;
        if (samePlace) {
          this._settleSprite(sprite, newBoard, targetLayer, targetPlace, targetStackIndex);
        } else if (sprite.bananaData.layer > targetLayer) {
          this._moveMonkeyToProperPlace(sprite, newBoard, targetLayer, targetPlace);
        } else {
          const tweened = this.moveMonkey(sprite, targetLayer, targetPlace, targetStackIndex);
          if (tweened && typeof tweened.call === 'function') {
            tweened.call(() => sprite.gotoAndStop('faceForward'));
          }
          sprite.bananaData.stackSize = 1;
          this.scaleSprite(sprite);
          sprite.setYaw(this.layout.placeInfo(targetLayer, targetPlace).yaw);
        }
      }
      this.model = newBoard;
      const turnIndex = newBoard.get('turnIndex');
      const turnChanged = previousTurnIndex !== undefined && previousTurnIndex !== turnIndex;
      if (turnChanged || (this.roll && this.roll.turnIndex !== turnIndex)) {
        this._clearMoveUI();
      }
      if (newBoard.get('currentPlayer') === playerId &&
        (!this.roll || this.roll.turnIndex !== turnIndex)) {
        this._restoreRolls();
      }
      this._updateTurnUI();
      this._renderSelection();
      this._renderMarkers();
    },

    _settleSprite(sprite, board, layerIndex, placeIndex, stackIndex) {
      sprite.bananaData.layer = layerIndex;
      sprite.bananaData.index = placeIndex;
      sprite.bananaData.stackSize = 1;
      this.scaleSprite(sprite);
      const pos = this._placeMonkeyPosition(layerIndex, placeIndex, stackIndex);
      const info = this.layout.placeInfo(layerIndex, placeIndex);
      // Snap remaining stack-slot corrections instead of replaying a walk
      // animation after the move was already animated locally.
      sprite.setPosition(pos);
      sprite.setYaw(info.yaw);
    },

    _resetSpritesToModel() {
      const layers = this.model.get('layers');
      for (const sprite of this.sprites) {
        const { color, monkeyId } = sprite.bananaData;
        let placed = false;
        for (let i = 0; i < layers.length && !placed; i++) {
          for (let j = 0; j < layers[i].length && !placed; j++) {
            const k = layers[i][j].monkeys.findIndex(
              monkey => monkey.monkeyId === monkeyId && monkey.playerId === color);
            if (k !== -1) {
              sprite.bananaData.layer = i;
              sprite.bananaData.index = j;
              sprite.setPosition(this._placeMonkeyPosition(i, j, k));
              sprite.setYaw(this.layout.placeInfo(i, j).yaw);
              placed = true;
            }
          }
        }
        if (!placed) {
          sprite.bananaData.layer = undefined;
          sprite.bananaData.index = undefined;
          sprite.setPosition(this.startPosition(color, monkeyId));
          const center = this.layout.campCenter(color);
          sprite.setYaw(Math.atan2(center.x - sprite.x, center.z - sprite.z));
        }
        sprite.bananaData.stackSize = 1;
        this.scaleSprite(sprite);
        sprite.gotoAndStop('faceForward');
      }
      this._renderSelection();
    },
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
