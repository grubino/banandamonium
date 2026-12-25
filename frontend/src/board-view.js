import $ from './ui.js';
import Backbone from 'backbone';
import { createBoardCollection } from './model.js';
import { buildMoveWaypoints, directMotionWaypoints, entranceIndex } from './board-geometry.js';
import { createMountainLayout, terrainHeightAt } from './board-layout-3d.js';
import { BoardScene } from './board-scene.js';
import { authHeaders, authorizedFetch, clearToken, redirectToLogin } from './api.js';

const PLAYER_COLORS = [0xd1495b, 0x3a7ca5, 0x2e8b57, 0x7b61a8, 0xe07b39, 0x2a9d8f];
const BANANA_HAND_LIMIT = 7;
const STEP_TWEEN_MS = 340;
const HOME_TWEEN_MS = 420;
const KNOCK_TWEEN_MS = 520;
const KNOCK_ARC_HEIGHT = 1.2;
const DIRECT_SLIDE_TWEEN_MS = 420;
const SWAP_TWEEN_MS = 480;
const SWAP_ARC_HEIGHT = 0.75;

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
      this.playingCard = false;
      this.cardTargeting = null;
      this.turnNotice = '';
      this.claimingStuck = false;
      this.agentBusy = false;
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
      this._setupAgentControls();
      this._createInitialSprites();
      this._updateControls();
      this._updateHint();
      this._renderSelection();
      this._updateTurnIndicator();
      this.collection.on('add', this._onNewBoardState.bind(this));
      this._updateTurnUI();
      this._restoreRolls();
    },

    _updateTurnIndicator() {
      if (!this.scene || !this.model) return;
      const winner = this._winnerId();
      const activePlayer = winner !== null
        ? winner
        : this.model.get('currentPlayer');
      const color = this.playerColors[activePlayer % this.playerColors.length];
      this.scene.setCampIndicator(activePlayer, color);
    },

    _setupRollButton() {
      this.rollButton = $('#roll-dice-button');
      this.rollButton.text('Roll Dice');
      this.rollButton.off('click').on('click', event => this.rollDice(event));
      this.rollButton.hide();
    },

    _setupAgentControls() {
      this.agentPanel = $('#agent-panel');
      this.agentStatus = $('#agent-status');
      this.agentToggleButton = $('#agent-toggle-button');
      this.agentAssistButton = $('#agent-assist-button');
      this.agentToggleButton.off('click').on('click', () => this._toggleAgentSeat());
      this.agentAssistButton.off('click').on('click', () => this._assistTurn());
    },

    _agentSeats() {
      if (!this.model) return [];
      return (this.model.get('agentSeats') || []).map(Number);
    },

    _isAgentControlled(seat) {
      return this._agentSeats().includes(Number(seat));
    },

    _isMySeatAgent() {
      return this._isAgentControlled(playerId);
    },

    _updateAgentControls() {
      if (!this.agentPanel || !this.agentPanel.length || !this.model) return;
      if (this._winnerId() !== null) {
        this.agentPanel.prop('hidden', true);
        return;
      }
      const currentPlayer = Number(this.model.get('currentPlayer'));
      const myAgent = this._isMySeatAgent();
      const otherAgentTurn = !myAgent && this._isAgentControlled(currentPlayer);
      this.agentPanel.prop('hidden', false);
      let status = 'A* agent ready';
      if (myAgent) {
        status = currentPlayer === playerId
          ? 'Banana Bot is playing your turn…'
          : 'Banana Bot is playing your seat.';
      } else if (otherAgentTurn) {
        status = `Banana Bot is thinking for Player ${currentPlayer + 1}…`;
      }
      this.agentStatus.text(status);
      this.agentToggleButton.text(myAgent ? 'Take back control' : 'Let AI play my seat');
      this.agentToggleButton.prop('disabled', this.agentBusy);
      const canAssist = !myAgent && !otherAgentTurn && currentPlayer === playerId &&
        !this.moveInProgress && !this.rolling && !this.playingCard && !this._isGameOver();
      this.agentAssistButton.toggle(canAssist);
      this.agentAssistButton.prop('disabled', this.agentBusy || !canAssist);
    },

    async _toggleAgentSeat() {
      if (this.agentBusy || !this.model || this._isGameOver()) return;
      const enabled = !this._isMySeatAgent();
      this.agentBusy = true;
      this._updateAgentControls();
      try {
        const response = await authorizedFetch(
          `/boards/${encodeURIComponent(gameId)}/agents/${playerId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled })
          });
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        this.turnNotice = '';
        await this._fetchCollection();
      } catch (error) {
        alert('could not update AI seat: ' + error.message);
      } finally {
        this.agentBusy = false;
        this._updateControls();
      }
    },

    async _assistTurn() {
      if (this.agentBusy || !this.model || this._isGameOver() ||
        this.model.get('currentPlayer') !== playerId || this._isMySeatAgent()) return;
      this.agentBusy = true;
      this._updateControls();
      this._setHint('Banana Bot is playing your turn…');
      try {
        const response = await authorizedFetch(
          `/boards/${encodeURIComponent(gameId)}/agent/assist`, { method: 'POST' });
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        await this._fetchCollection();
      } catch (error) {
        alert('could not play your turn: ' + error.message);
      } finally {
        this.agentBusy = false;
        this._updateControls();
        this._updateHint();
      }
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

    _bananaCards() {
      return this.model.get('bananaCards') || { deck: [], active: [], discard: [] };
    },

    _hand() {
      const mine = this._bananaCards().active || [];
      return mine.filter(card =>
        card.owner !== null && card.owner !== undefined && Number(card.owner) === playerId);
    },

    _isAwaitingEndTurn() {
      return Boolean(this.model.get('awaitingEndTurn'));
    },

    _winnerId() {
      if (!this.model) return null;
      const stored = this.model.get('winnerId');
      if (stored !== null && stored !== undefined) return Number(stored);
      // Fallback for board states stored before winnerId existed: the summit
      // is full of one player's pieces, so no other player can land there.
      const layers = this.model.get('layers') || [];
      const summit = layers.length > 0 && layers[layers.length - 1].length > 0
        ? layers[layers.length - 1][0]
        : null;
      const maxStack = this.model.get('maxStack') || 2;
      if (!summit || !summit.monkeys || summit.monkeys.length < maxStack) return null;
      const owners = new Set(summit.monkeys.map(monkey => monkey.playerId));
      return owners.size === 1 ? summit.monkeys[0].playerId : null;
    },

    _isGameOver() {
      return this._winnerId() !== null;
    },

    _renderWinner() {
      const overlay = $('#winner-overlay');
      if (!overlay.length) return;
      const winner = this._winnerId();
      if (winner === null) {
        overlay.prop('hidden', true).hide();
        return;
      }
      const won = winner === playerId;
      $('#winner-title').text(won ? 'You win!' : `Player ${winner + 1} wins!`);
      $('#winner-subtitle').text(won
        ? 'You filled the summit and no other player can land there.'
        : `Player ${winner + 1} filled the summit and no other player can land there.`);
      overlay.prop('hidden', false).show();
    },

    _canPlayCards() {
      return Boolean(this.model) &&
        !this._isGameOver() &&
        !this._isMySeatAgent() &&
        this.model.get('currentPlayer') === playerId &&
        !this.moveInProgress &&
        !this.rolling &&
        !this.pending &&
        !this.playingCard;
    },

    _canSelect() {
      return Boolean(this.turnOptions) &&
        !this._isGameOver() &&
        !this._isMySeatAgent() &&
        !this.moveInProgress &&
        !this.rolling &&
        !this.cardTargeting &&
        !this._isAwaitingEndTurn() &&
        this.model.get('currentPlayer') === playerId &&
        !(this.pending && this.pending.readyToConfirm);
    },

    _cardTargetCandidates(card) {
      return this.sprites.filter(sprite => {
        const { layer, index, color } = sprite.bananaData;
        if (layer === undefined || index === undefined) return false;
        const own = color === playerId;
        switch (card.targetFilter || 'none') {
          case 'own':
          case 'twoOwn':
            return own;
          case 'any':
          case 'twoAny':
            return true;
          default:
            return false;
        }
      });
    },

    _renderHand() {
      const host = $('#banana-hand');
      if (!host.length || !this.model) return;
      const isTurn = this.model.get('currentPlayer') === playerId;
      const hand = this._hand();
      host.empty();
      if (!isTurn) {
        host.prop('hidden', true).hide();
        return;
      }
      host.prop('hidden', false).show();
      const summary = $('<div class="hand-summary"></div>')
        .text(`Your banana cards · ${hand.length} / ${BANANA_HAND_LIMIT}`);
      host.append(summary);
      if (hand.length === 0) {
        host.append($('<div class="hand-empty"></div>').text('No cards yet'));
        return;
      }
      const cardsEl = $('<div class="hand-cards"></div>');
      const canPlay = this._canPlayCards();
      const targetedId = this.cardTargeting ? this.cardTargeting.card.id : null;
      const count = hand.length;
      const middle = (count - 1) / 2;
      const angleStep = count > 1 ? Math.min(5, 32 / count) : 0;
      hand.forEach((card, index) => {
        const offset = index - middle;
        const angle = offset * angleStep;
        const lift = Math.abs(offset) * 3;
        const button = $('<button type="button" class="banana-card"></button>')
          .attr('data-card-id', card.id)
          .attr('aria-label', `${card.name || 'Banana card'}: ${card.text || ''}`)
          .css({
            '--fan-angle': `${angle}deg`,
            '--fan-lift': `${lift}px`,
            'z-index': String(10 + index)
          });
        if (targetedId !== null && targetedId === card.id) button.addClass('selected');
        if (!canPlay || (targetedId !== null && targetedId !== card.id)) {
          button.prop('disabled', true);
        }
        button.on('click', event => {
          event.preventDefault();
          if (targetedId !== null && targetedId !== card.id) return;
          this._onCardClick(card);
        });
        button.append('<span class="card-corner top">🍌</span>');
        button.append($('<span class="card-title"></span>').text(card.name || 'Banana Card'));
        button.append('<span class="card-suit">🍌</span>');
        button.append($('<span class="card-text"></span>').text(card.text || ''));
        button.append('<span class="card-corner bottom">🍌</span>');
        cardsEl.append(button);
      });
      host.append(cardsEl);
    },

    _renderOpponentHands() {
      const host = $('#banana-opponents');
      if (!host.length || !this.model) return;
      host.empty();
      const playerCount = this.model.get('playerCount') || 0;
      const active = this._bananaCards().active || [];
      for (let seat = 0; seat < playerCount; seat++) {
        if (seat === playerId) continue;
        const count = active.filter(card =>
          card.owner !== null && card.owner !== undefined && Number(card.owner) === seat).length;
        if (count <= 0) continue;
        const color = PLAYER_COLORS[seat % PLAYER_COLORS.length];
        const cssColor = `#${color.toString(16).padStart(6, '0')}`;
        const badge = $('<div class="opponent-hand"></div>')
          .attr('title', `Player ${seat + 1} has ${count} banana card${count === 1 ? '' : 's'}`);
        badge.append($('<span class="opponent-dot"></span>').css('background', cssColor));
        badge.append($('<span class="opponent-name"></span>').text(`P${seat + 1}`));
        badge.append('<span class="mini-card-back"></span>');
        badge.append($('<span class="opponent-count"></span>').text(`×${count}`));
        host.append(badge);
      }
    },

    _refreshCardTargetVisuals() {
      if (!this.scene || !this.cardTargeting) return;
      this.scene.setCardTargets(this.cardTargeting.candidates, this.cardTargeting.targets);
    },

    _cardTargetsReady() {
      return Boolean(this.cardTargeting) &&
        this.cardTargeting.targets.length === this.cardTargeting.card.targets;
    },

    _onCardClick(card) {
      if (!this._canPlayCards()) return;
      if (this.cardTargeting) {
        if (this.cardTargeting.card.id === card.id) this._cancelCardTargeting();
        return;
      }
      const candidates = this._cardTargetCandidates(card);
      if (card.targets > 0 && candidates.length < card.targets) {
        this._setHint(`Not enough valid pieces on the board for ${card.name}.`);
        return;
      }
      this.selectedSprite = null;
      this.pending = null;
      this.cardTargeting = { card, targets: [], candidates };
      if (this.scene) {
        this.scene.setSelection(null);
        this.scene.clearPreviewPaths();
        if (card.targets > 0) this._refreshCardTargetVisuals();
        else this.scene.clearCardTargets();
      }
      this._renderMarkers();
      this._updateControls();
      this._updateHint();
    },

    _cancelCardTargeting() {
      if (!this.cardTargeting) return;
      this.cardTargeting = null;
      if (this.scene) this.scene.clearCardTargets();
      this._updateControls();
      this._updateHint();
      this._renderMarkers();
    },

    _onCardTargetSelect(view) {
      if (!this.cardTargeting || !view) return;
      const targeting = this.cardTargeting;
      if (!targeting.candidates.includes(view)) return;
      const existing = targeting.targets.indexOf(view);
      if (existing !== -1) {
        targeting.targets.splice(existing, 1);
        this._refreshCardTargetVisuals();
        this._updateControls();
        this._updateHint();
        return;
      }
      if (targeting.targets.length >= targeting.card.targets) {
        this._setHint(`${targeting.card.name} already has all its targets — deselect one first.`);
        return;
      }
      const samePlace = targeting.targets.some(other =>
        other.bananaData.layer === view.bananaData.layer &&
        other.bananaData.index === view.bananaData.index);
      if (samePlace && !targeting.card.allowSamePlaceTargets) {
        this._setHint('Pick two different spaces.');
        return;
      }
      targeting.targets.push(view);
      this._refreshCardTargetVisuals();
      this._updateControls();
      this._updateHint();
    },

    _confirmCardPlay() {
      if (!this._canPlayCards() || !this._cardTargetsReady()) return;
      const { card, targets } = this.cardTargeting;
      this._playCard(card, targets.map(view => view.bananaData.monkeyId));
    },

    async _playCard(card, targetIds) {
      if (this.playingCard || this.moveInProgress || this._isGameOver()) return;
      this.playingCard = true;
      this.moveInProgress = true;
      this.turnNotice = '';
      const turnIndex = this.model.get('turnIndex');
      const hadRoll = Boolean(this.roll && this.roll.turnIndex === turnIndex);
      this.cardTargeting = null;
      if (this.scene) {
        this.scene.clearCardTargets();
        this.scene.setSelection(null);
      }
      if (hadRoll) this.turnOptions = null;
      this._updateControls();
      this._setHint(`Playing ${card.name}…`);
      try {
        const response = await authorizedFetch(`/card/${gameId}/${playerId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cardId: card.id, targets: targetIds })
        });
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        await this._fetchCollection();
      } catch (error) {
        alert('could not play card: ' + error.message);
        if (hadRoll && this.roll && this.roll.turnIndex === this.model.get('turnIndex')) {
          this._loadTurnOptions(this.roll);
        }
      } finally {
        this.playingCard = false;
        this.moveInProgress = false;
        this._flushDeferredBoard();
        this._renderMarkers();
        this._updateControls();
        this._updateHint();
      }
    },

    async _endTurn() {
      if (this.moveInProgress || this._isGameOver() || this._isMySeatAgent() || !this._isAwaitingEndTurn() ||
        this.model.get('currentPlayer') !== playerId) return;
      this.moveInProgress = true;
      this.turnNotice = '';
      this._updateControls();
      this._setHint('Ending turn…');
      try {
        const response = await authorizedFetch(`/endTurn/${gameId}/${playerId}`, { method: 'POST' });
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        await this._fetchCollection();
      } catch (error) {
        alert('could not end turn: ' + error.message);
      } finally {
        this.moveInProgress = false;
        this._flushDeferredBoard();
        this._renderMarkers();
        this._updateControls();
        this._updateHint();
      }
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
      if (!view || !view.bananaData) return;
      if (this.cardTargeting) {
        this._onCardTargetSelect(view);
        return;
      }
      if (view.bananaData.color !== playerId) return;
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
      if (!this.pending || !this.pending.readyToConfirm || this.moveInProgress ||
        this._isGameOver()) return;
      const pending = this.pending;
      const partialAward = Boolean(this.turnOptions && this.turnOptions.partial);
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
        const submitted = await this._submitMoves(payloadMoves);
        if (submitted && partialAward) {
          this.turnNotice = 'No way to use all dice — you earned a banana card. Play it or end your turn.';
          this._updateHint();
        }
      } finally {
        this.moveInProgress = false;
        this._flushDeferredBoard();
      }
    },

    _updateControls() {
      $('#dice-box .action-button').remove();
      this._updateTurnUI();
      this._renderHand();
      this._renderOpponentHands();
      this._updateAgentControls();
      if (this._isGameOver() || this.moveInProgress || this._isMySeatAgent()) return;
      if (this.cardTargeting) {
        const ready = this._cardTargetsReady();
        const confirm = $('<button id="confirm-card-button" class="action-button primary-button" type="button"></button>')
          .text(`Play ${this.cardTargeting.card.name}`)
          .prop('disabled', !ready)
          .click(() => this._confirmCardPlay());
        const cancel = $('<button id="cancel-card-button" class="action-button" type="button"></button>')
          .text('Cancel')
          .click(() => this._cancelCardTargeting());
        $('#dice-box').append(confirm, cancel);
        return;
      }
      if (this.model.get('currentPlayer') === playerId && this._isAwaitingEndTurn()) {
        const end = $('<button id="end-turn-button" class="action-button primary-button" type="button"></button>')
          .text('End Turn')
          .click(() => this._endTurn());
        $('#dice-box').append(end);
        return;
      }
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
        const advance = $('<button id="advance-all-button" class="action-button primary-button" type="button"></button>')
          .text('Advance All')
          .click(() => this._onAdvanceAll());
        $('#dice-box').append(advance);
      }
    },

    _updateTurnUI() {
      if (!this.rollButton) return;
      const winner = this._winnerId();
      const isTurn = this.model.get('currentPlayer') === playerId;
      const status = $('#turn-status');
      if (winner !== null) {
        this.rollButton.toggle(false);
        if (status.length) {
          const won = winner === playerId;
          status.text(won ? 'You win — summit claimed!' : `Player ${winner + 1} wins — summit claimed!`);
          status.toggleClass('your-turn', won);
          status.toggleClass('winner', true);
        }
        this._renderWinner();
        return;
      }
      if (status.length) status.removeClass('winner');
      const currentPlayer = Number(this.model.get('currentPlayer'));
      const myAgent = this._isMySeatAgent();
      const currentAgent = this._isAgentControlled(currentPlayer);
      const turnIndex = this.model.get('turnIndex');
      const hasRoll = Boolean(this.roll && this.roll.turnIndex === turnIndex);
      const awaiting = this._isAwaitingEndTurn();
      const visible = isTurn && !myAgent && !currentAgent && !hasRoll && !this.moveInProgress &&
        !this.pending && !this.cardTargeting && !awaiting && !this.playingCard && !this.agentBusy;
      this.rollButton
        .toggle(visible)
        .prop('disabled', this.rolling)
        .text(this.rolling ? 'Rolling…' : 'Roll Dice');
      if (status.length) {
        let statusText;
        if (myAgent && isTurn) statusText = 'Banana Bot is playing your turn…';
        else if (myAgent) statusText = 'Banana Bot is playing your seat';
        else if (currentAgent) statusText = `Banana Bot is thinking for Player ${currentPlayer + 1}…`;
        else if (isTurn) statusText = awaiting ? 'Your turn — finish up' : 'Your turn';
        else statusText = `Waiting for Player ${currentPlayer + 1}`;
        status.text(statusText);
        status.toggleClass('your-turn', isTurn && !myAgent && !currentAgent);
      }
      this._renderWinner();
    },

    _updateHint() {
      if (this._isGameOver()) {
        const winner = this._winnerId();
        this._setHint(winner === playerId
          ? 'You filled the summit — victory!'
          : `Player ${winner + 1} filled the summit and won.`);
        return;
      }
      if (this._isMySeatAgent()) {
        this._setHint(this.model.get('currentPlayer') === playerId
          ? 'Banana Bot is playing your turn…'
          : 'Banana Bot is playing your seat. Take back control to play manually.');
        return;
      }
      if (this._isAgentControlled(this.model.get('currentPlayer'))) {
        this._setHint(`Banana Bot is thinking for Player ${Number(this.model.get('currentPlayer')) + 1}…`);
        return;
      }
      if (this.cardTargeting) {
        const card = this.cardTargeting.card;
        const remaining = card.targets - this.cardTargeting.targets.length;
        if (card.targets === 0 || remaining <= 0) {
          this._setHint(`Confirm ${card.name}, or cancel.`);
        } else {
          this._setHint(`Choose ${remaining} piece${remaining === 1 ? '' : 's'} for ${card.name}.`);
        }
        return;
      }
      if (this._isAwaitingEndTurn()) {
        const isTurn = this.model.get('currentPlayer') === playerId;
        this._setHint(isTurn
          ? (this.turnNotice || 'Play a card or end your turn.')
          : `Waiting for Player ${this.model.get('currentPlayer') + 1} to finish their turn.`);
        return;
      }
      if (!this.roll) {
        const isTurn = this.model.get('currentPlayer') === playerId;
        const hasCards = this._hand().length > 0;
        this._setHint(isTurn && hasCards ? 'Play a card before rolling, or Roll Dice.' : '');
        return;
      }
      if (!this.turnOptions) {
        this._setHint('Loading moves…');
        return;
      }
      const dice = this.roll.diceRolls;
      if (this.pending) {
        if (this.pending.readyToConfirm) {
          if (this.pending.advanceAll) {
            this._setHint('Confirm Advance All, or cancel to choose again.');
          } else if (this.turnOptions && this.turnOptions.partial) {
            this._setHint('Confirm your move and claim a banana card, or cancel to change it.');
          } else {
            this._setHint('Confirm your move, or cancel to change it.');
          }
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
        if (this.turnOptions.stuck) {
          this._setHint('No legal moves — claiming a banana card…');
        } else {
          this._setHint(this.turnOptions.advanceAll ? 'Double 1s: use Advance All.' : 'No legal moves for this roll.');
        }
        return;
      }
      if (this.selectedSprite) {
        const entries = this._entriesForSelectedSource();
        if (entries.length > 0) {
          this._setHint(this.turnOptions.partial
            ? 'Click a highlighted space; you’ll earn a banana card.'
            : 'Click a highlighted space to move.');
        } else {
          this._setHint(this.turnOptions.partial
            ? 'No legal single-die moves from that piece — try another.'
            : 'No legal moves from that piece with these dice — try another piece.');
        }
        return;
      }
      if (this.turnOptions.partial) {
        this._setHint(`Rolled ${dice.join(' and ')}: you can't use both dice — click one of your pieces for a single-die move (you'll earn a banana card).`);
      } else if (this.turnOptions.kind === 'doubleOnes') {
        const base = 'Double 1s: click a piece (one piece 2, two pieces 1 each, or two pieces 2 together)';
        this._setHint(this.turnOptions.advanceAll
          ? `${base}, or use Advance All.`
          : `${base}.`);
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
        this.scene.clearCardTargets();
      }
      this.cardTargeting = null;
      this.roll = null;
      this.turnOptions = null;
      this.selectedSprite = null;
      this.pending = null;
      this._updateTurnUI();
      this._renderHand();
      this._renderOpponentHands();
      this._updateTurnIndicator();
      this._setHint('');
    },

    _applyRoll(roll) {
      // The board may already have moved on (e.g. another tab or a very slow
      // roll animation finishing after the server paused for End Turn).
      if (this._isGameOver() || this._isAwaitingEndTurn() ||
        roll.turnIndex !== this.model.get('turnIndex')) {
        this.rolling = false;
        this._updateControls();
        this._updateTurnIndicator();
        this._updateHint();
        return;
      }
      this._clearMoveUI();
      this.turnNotice = '';
      this.roll = roll;
      this._renderDice(roll.diceRolls);
      this._updateTurnUI();
      this._renderHand();
      this._renderOpponentHands();
      this._updateTurnIndicator();
      this._setHint('Loading moves…');
      this._loadTurnOptions(roll);
    },

    async _claimStuckBananaCard(roll) {
      if (this.claimingStuck || this._isGameOver() || !roll ||
        roll.turnIndex !== this.model.get('turnIndex') ||
        this.model.get('currentPlayer') !== playerId) return;
      this.claimingStuck = true;
      this._setHint('No legal moves — claiming a banana card…');
      try {
        const response = await authorizedFetch(`/stuck/${gameId}/${playerId}`, { method: 'POST' });
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        this.turnNotice = 'No legal moves — you earned a banana card. Play it or end your turn.';
        this._clearMoveUI();
        await this._fetchCollection();
        this._updateControls();
        this._updateHint();
      } catch (error) {
        this.turnOptions = null;
        this._updateControls();
        this._setHint('Could not claim banana card: ' + error.message);
      } finally {
        this.claimingStuck = false;
      }
    },

    async _loadTurnOptions(roll) {
      if (this._isGameOver()) return;
      try {
        const response = await authorizedFetch(`/moves/${gameId}/${playerId}`);
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        const options = await response.json();
        if (this._isGameOver() || !this.roll || this.roll.turnIndex !== roll.turnIndex) return;
        this.turnOptions = options;
        this._renderSelection();
        this._renderMarkers();
        if (options.stuck && !options.partial && options.options.length === 0) {
          await this._claimStuckBananaCard(roll);
          return;
        }
        this._updateControls();
        this._updateHint();
      } catch (error) {
        this.turnOptions = null;
        this._updateControls();
        this._setHint(this._isAwaitingEndTurn()
          ? (this.turnNotice || 'Play a card or end your turn.')
          : 'Could not load moves: ' + error.message);
      }
    },

    async _restoreRolls() {
      if (this.restoringRolls || this._isGameOver() || this._isMySeatAgent() || this.roll || this.moveInProgress ||
        this.pending || this._isAwaitingEndTurn() ||
        this.model.get('currentPlayer') !== playerId) return;
      this.restoringRolls = true;
      try {
        const response = await authorizedFetch(`/rolls/${gameId}`);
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
      if (this.rolling || this._isGameOver() || this._isMySeatAgent() || this.moveInProgress || this.pending ||
        this.cardTargeting || this._isAwaitingEndTurn()) return;
      if (this.model.get('currentPlayer') !== playerId) return;
      if (this.roll && this.roll.turnIndex === this.model.get('turnIndex')) return;
      this.rolling = true;
      this._updateTurnUI();
      this._setHint('Rolling…');
      const diceCount = this.model.get('diceCount') || 2;
      if (this.scene) this.scene.beginDiceRoll(diceCount);
      try {
        const response = await authorizedFetch(`/roll/${gameId}/${playerId}`);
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

    _isStompTarget(target, movingCount) {
      const layers = this.model.get('layers');
      const place = layers && layers[target.layer] && layers[target.layer][target.place];
      if (!place) return false;
      const occupants = place.monkeys || [];
      if (occupants.length + movingCount <= this.maxStack) return false;
      return occupants.some(monkey => monkey.playerId !== playerId);
    },

    _animateSprites(sprites, target) {
      // Stack slots follow the whole monkey list on the destination, not just
      // this player's pieces, matching how the server appends moved monkeys.
      const localOccupants = this.sprites.filter(sprite =>
        sprite.bananaData.layer === target.layer &&
        sprite.bananaData.index === target.place).length;
      const stomp = this._isStompTarget(target, sprites.length);
      const arrivals = Promise.all(sprites.map((sprite, offset) => new Promise(resolve => {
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
      if (!stomp) return arrivals;
      // Landing on an opponent overflows the stack: hop and slam down on the
      // pad before the server bumps the stomped monkey on the next state.
      return arrivals.then(async () => {
        const position = this.layout.placeInfo(target.layer, target.place).position;
        const color = this._playerColor();
        let impacted = false;
        const onImpact = () => {
          if (impacted) return;
          impacted = true;
          if (this.scene) this.scene.playStompEffect(position, color);
        };
        await Promise.all(sprites.map(sprite => sprite.playStomp({ onImpact })));
      });
    },

    async _submitMoves(moves) {
      const turn = { playerIndex: playerId, gameId, moves, bananaCards: [] };
      try {
        const response = await authorizedFetch(`/move/${gameId}/${playerId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(turn)
        });
        if (!response.ok) {
          throw new Error(`${response.status} ${await response.text()}`);
        }
        this._clearMoveUI();
        this._fetchCollection();
        return true;
      } catch (error) {
        alert('could not move: ' + error);
        this._clearMoveUI();
        this._resetSpritesToModel();
        return false;
      }
    },

    _fetchCollection() {
      return this.collection.fetch({
        headers: authHeaders(),
        error: (collection, xhr) => {
          if (xhr && xhr.status === 401) {
            clearToken();
            redirectToLogin(window.location.pathname + window.location.search);
          }
        }
      });
    },

    _onNewBoardState(newBoard) {
      const incomingIndex = Number(newBoard.get('stateIndex'));
      const currentIndex = this.model ? Number(this.model.get('stateIndex')) : -1;
      // A single poll can return several new states (for example while an
      // agent resolves multiple actions). Never let an older state overwrite
      // a newer one that was applied earlier in the same batch.
      if (!Number.isNaN(incomingIndex) && incomingIndex <= currentIndex) return;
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
        const center = this.layout.campCenter(color);
        const homeYaw = Math.atan2(center.x - home.x, center.z - home.z);
        sprite.bananaData.layer = undefined;
        sprite.bananaData.index = undefined;
        return tweenedSprite
          .call(() => {
            sprite.faceDirection(home.x - sprite.x, home.z - sprite.z);
            sprite.gotoAndPlay('walk');
          })
          .to({ x: home.x, y: home.y, z: home.z }, HOME_TWEEN_MS)
          .call(() => {
            sprite.setYaw(homeYaw);
            sprite.gotoAndStop('faceForward');
          });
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

    _moveMonkeyDirect(sprite, layerIndex, placeIndex, stackIndex, style) {
      const target = this._placeMonkeyPosition(layerIndex, placeIndex, stackIndex);
      const info = this.layout.placeInfo(layerIndex, placeIndex);
      const from = { x: sprite.x, y: sprite.y, z: sprite.z };
      const isSwap = style === 'swap';
      const duration = isSwap ? SWAP_TWEEN_MS : DIRECT_SLIDE_TWEEN_MS;
      sprite.bananaData.layer = layerIndex;
      sprite.bananaData.index = placeIndex;
      sprite.bananaData.stackSize = 1;
      this.scaleSprite(sprite);
      const tweened = this.prepareSpriteToMove(sprite);
      tweened.call(() => {
        sprite.faceDirection(target.x - from.x, target.z - from.z);
        sprite.gotoAndStop('faceForward');
      });
      const midX = (from.x + target.x) / 2;
      const midZ = (from.z + target.z) / 2;
      const clearance = terrainHeightAt(midX, midZ);
      const points = directMotionWaypoints(
        from, target, style, clearance, SWAP_ARC_HEIGHT);
      if (isSwap) {
        tweened
          .to(points[1], duration * 0.45)
          .to(points[2], duration * 0.55);
      } else {
        // Slides (Updraft / Banana Peel) travel straight up or down the cone
        // instead of following the spiral trail around the mountain.
        tweened.to(points[1], duration);
      }
      tweened.call(() => {
        sprite.setYaw(info.yaw);
        sprite.gotoAndStop('faceForward');
      });
      return tweened;
    },

    _moveMonkeyToProperPlace(sprite, board, i, j) {
      const monkeyIndex = board.get('layers')[i][j].monkeys.findIndex(
        monkey => monkey.monkeyId === sprite.bananaData.monkeyId);
      const target = this._placeMonkeyPosition(i, j, monkeyIndex);
      const info = this.layout.placeInfo(i, j);
      const from = { x: sprite.x, y: sprite.y, z: sprite.z };
      const peak = {
        x: (from.x + target.x) / 2,
        y: Math.max(from.y, target.y) + KNOCK_ARC_HEIGHT,
        z: (from.z + target.z) / 2
      };
      const tweened = this.prepareSpriteToMove(sprite);
      sprite.bananaData.index = j;
      sprite.bananaData.layer = i;
      sprite.bananaData.stackSize = 1;
      this.scaleSprite(sprite);
      // A stomped monkey tumbles off its pad in a high arc and lands on the
      // lower place with a squash.
      tweened
        .call(() => {
          sprite.faceDirection(target.x - sprite.x, target.z - sprite.z);
          sprite.playKnock(KNOCK_TWEEN_MS);
        })
        .to(peak, KNOCK_TWEEN_MS * 0.45)
        .to({ x: target.x, y: target.y, z: target.z }, KNOCK_TWEEN_MS * 0.55)
        .call(() => {
          sprite.setYaw(info.yaw);
          sprite.gotoAndStop('faceForward');
        });
      return tweened;
    },

    _knockMonkeyToCamp(sprite) {
      const color = sprite.bananaData.color;
      const home = this.startPosition(color, sprite.bananaData.monkeyId);
      const center = this.layout.campCenter(color);
      const homeYaw = Math.atan2(center.x - home.x, center.z - home.z);
      const from = { x: sprite.x, y: sprite.y, z: sprite.z };
      const peak = {
        x: (from.x + home.x) / 2,
        y: Math.max(from.y, home.y) + KNOCK_ARC_HEIGHT + 0.4,
        z: (from.z + home.z) / 2
      };
      const duration = KNOCK_TWEEN_MS * 1.2;
      sprite.bananaData.layer = undefined;
      sprite.bananaData.index = undefined;
      sprite.bananaData.stackSize = 1;
      this.scaleSprite(sprite);
      const tweened = this.prepareSpriteToMove(sprite);
      tweened
        .call(() => {
          sprite.faceDirection(home.x - sprite.x, home.z - sprite.z);
          sprite.playKnock(duration);
        })
        .to(peak, duration * 0.45)
        .to({ x: home.x, y: home.y, z: home.z }, duration * 0.55)
        .call(() => {
          sprite.setYaw(homeYaw);
          sprite.gotoAndStop('faceForward');
        });
      return tweened;
    },

    _forwardReachable(fromLayer, fromIndex, toLayer, toIndex, layers) {
      if (fromLayer === undefined || fromIndex === undefined) return true;
      let layer = fromLayer;
      let index = fromIndex;
      for (let steps = 0; steps < 300; steps++) {
        if (layer === toLayer && index === toIndex) return true;
        if (layer >= layers.length - 1) return false;
        if (index + 1 < layers[layer].length) {
          index += 1;
        } else {
          layer += 1;
          index = 0;
        }
      }
      return false;
    },

    _applyBoardState(newBoard) {
      if (this.cardTargeting) {
        this.cardTargeting = null;
        if (this.scene) this.scene.clearCardTargets();
      }
      for (const sprite of this.sprites) {
        sprite.gotoAndStop('faceForward');
      }
      const previousTurnIndex = this.model ? this.model.get('turnIndex') : undefined;
      const layers = newBoard.get('layers');
      const monkeyStarts = newBoard.get('monkeyStarts');
      const motionByMonkey = new Map(
        (newBoard.get('pieceMotions') || []).map(motion =>
          [`${motion.playerId}:${motion.monkeyId}`, motion]));
      for (const sprite of this.sprites) {
        const { color, monkeyId } = sprite.bananaData;
        const inCamp = monkeyStarts[color].some(monkey => monkey.monkeyId === monkeyId);
        if (inCamp) {
          if (sprite.bananaData.layer !== undefined || sprite.bananaData.index !== undefined) {
            this._knockMonkeyToCamp(sprite);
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
            this._knockMonkeyToCamp(sprite);
          }
          continue;
        }
        const samePlace = sprite.bananaData.layer === targetLayer &&
          sprite.bananaData.index === targetPlace;
        const motion = motionByMonkey.get(`${color}:${monkeyId}`);
        const canWalk = this._forwardReachable(
          sprite.bananaData.layer, sprite.bananaData.index, targetLayer, targetPlace, layers);
        if (samePlace) {
          this._settleSprite(sprite, newBoard, targetLayer, targetPlace, targetStackIndex);
        } else if (motion) {
          this._moveMonkeyDirect(
            sprite, targetLayer, targetPlace, targetStackIndex, motion.style);
        } else if (!canWalk) {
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
      const gameOver = this._isGameOver();
      if (gameOver) {
        this._clearMoveUI();
      }
      const turnIndex = newBoard.get('turnIndex');
      const turnChanged = previousTurnIndex !== undefined && previousTurnIndex !== turnIndex;
      const awaiting = this._isAwaitingEndTurn();
      if (turnChanged) {
        this.turnNotice = '';
        this.claimingStuck = false;
      }
      if (!awaiting) this.turnNotice = '';
      if (turnChanged || (this.roll && this.roll.turnIndex !== turnIndex)) {
        this._clearMoveUI();
      }
      const myAgent = this._isMySeatAgent();
      if (!gameOver && !myAgent && newBoard.get('currentPlayer') === playerId && !awaiting &&
        (!this.roll || this.roll.turnIndex !== turnIndex)) {
        this._restoreRolls();
      }
      if (!gameOver && !myAgent && this.roll && this.roll.turnIndex === turnIndex &&
        newBoard.get('currentPlayer') === playerId && !awaiting) {
        // A card played after rolling may have moved pieces; recompute legal
        // destinations for the still-valid roll.
        this.turnOptions = null;
        this._loadTurnOptions(this.roll);
      }
      this._updateControls();
      this._renderSelection();
      this._renderMarkers();
      this._updateTurnIndicator();
      this._updateHint();
    },

    _settleSprite(sprite, board, layerIndex, placeIndex, stackIndex) {
      if (sprite.cancelAction) sprite.cancelAction();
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
        if (sprite.cancelAction) sprite.cancelAction();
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
  const fetchBoards = options => boards.fetch({
    headers: authHeaders(),
    error: (collection, xhr) => {
      if (xhr && xhr.status === 401) {
        clearToken();
        redirectToLogin(window.location.pathname + window.location.search);
      }
    },
    ...options
  });
  fetchBoards({
    success: collection => {
      const boardView = new BoardView({
        el: document.querySelector('#game-canvas'),
        collection,
        model: collection.at(0)
      });
      boardView.render().catch(error => console.error(error));
    }
  });
  setInterval(() => fetchBoards(), 1000);
}
