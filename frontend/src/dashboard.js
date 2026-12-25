import { apiFetch, clearToken, getToken, redirectToLogin } from './api.js';
import {
  formatTimestamp,
  friendlyJoinError,
  gameStatus,
  newGamePath,
  validateGameId
} from './account-helpers.js';

const ICONS = {
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4h8v4a4 4 0 0 1-8 0V4Z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 12v4M9 20h6M10 16h4v4h-4z"/></svg>',
  map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2V6Z"/><path d="M9 4v14M15 6v14"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
};

const playerNameEl = document.getElementById('player-name');
const activeList = document.getElementById('active-list');
const historyList = document.getElementById('history-list');
const searchResults = document.getElementById('search-results');
const searchForm = document.getElementById('search-form');
const searchInput = document.getElementById('game-search');
const searchClear = document.getElementById('search-clear');
const searchSubmit = document.getElementById('search-submit');
const joinIdForm = document.getElementById('join-id-form');
const joinIdInput = document.getElementById('join-id-input');
const joinIdSubmit = document.getElementById('join-id-submit');
const joinIdError = document.getElementById('join-id-error');
const newGameButton = document.getElementById('new-game-button');
const newGameDialog = document.getElementById('new-game-dialog');
const newGameForm = document.getElementById('new-game-form');
const newGameIdInput = document.getElementById('new-game-id');
const newGameIdError = document.getElementById('new-game-id-error');
const newGameError = document.getElementById('new-game-error');
const createGameSubmit = document.getElementById('create-game-submit');
const closeNewGame = document.getElementById('close-new-game');
const cancelNewGame = document.getElementById('cancel-new-game');
const logoutButton = document.getElementById('logout-button');
const refreshButton = document.getElementById('refresh-dashboard');
const dashboardError = document.getElementById('dashboard-error');
const dashboardToast = document.getElementById('dashboard-toast');
const statActive = document.getElementById('stat-active');
const statTurn = document.getElementById('stat-turn');
const statWins = document.getElementById('stat-wins');

let activeGames = [];
let historyGames = [];
let currentSearch = '';
let searchTimer = null;
let searchSequence = 0;
let highlightGameId = null;
let redirecting = false;
let toastTimer = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function staticIcon(name, className = '') {
  const span = el('span', className);
  span.innerHTML = ICONS[name] || '';
  return span;
}

function showError(message) {
  if (!dashboardError) return;
  if (!message) {
    dashboardError.textContent = '';
    dashboardError.hidden = true;
    return;
  }
  dashboardError.textContent = message;
  dashboardError.hidden = false;
}

function showToast(message, isError = false) {
  if (!dashboardToast) return;
  if (toastTimer) clearTimeout(toastTimer);
  dashboardToast.textContent = message;
  dashboardToast.classList.toggle('toast-error', isError);
  dashboardToast.hidden = false;
  toastTimer = setTimeout(() => { dashboardToast.hidden = true; }, 4200);
}

function handleAuthFailure(error) {
  if (error && error.status === 401) {
    clearToken();
    if (!redirecting) {
      redirecting = true;
      redirectToLogin('/dashboard');
    }
    return true;
  }
  return false;
}

function setButtonLoading(button, loading, label) {
  if (!button) return;
  button.disabled = loading;
  button.classList.toggle('is-loading', loading);
  if (label) {
    const target = button.querySelector('.button-label') || button;
    target.textContent = label;
  }
}

function setListBusy(list, busy) {
  if (list) list.setAttribute('aria-busy', String(busy));
}

function emptyState(iconName, title, text, actionLabel, onAction) {
  const wrapper = el('div', 'empty-state');
  wrapper.append(staticIcon(iconName, 'empty-icon'));
  wrapper.append(el('h3', '', title));
  wrapper.append(el('p', '', text));
  if (actionLabel && onAction) {
    const button = el('button', 'button button-secondary button-small', actionLabel);
    button.type = 'button';
    button.addEventListener('click', onAction);
    wrapper.append(button);
  }
  return wrapper;
}

function playerChips(players, winnerId) {
  const list = el('ul', 'player-list');
  (players || []).forEach(player => {
    const classes = ['player-chip'];
    if (player.isYou) classes.push('is-you');
    if (player.isAgent) classes.push('is-agent');
    if (winnerId !== null && winnerId !== undefined && player.seat === winnerId) {
      classes.push('is-winner');
    }
    const chip = el('li', classes.join(' '));
    chip.append(el('span', 'player-seat', player.seat + 1));
    const label = el('span', '', player.name);
    const tags = [];
    if (player.isAgent) tags.push('AI');
    if (player.isYou) tags.push('you');
    if (tags.length) label.textContent = `${player.name} (${tags.join(', ')})`;
    chip.append(label);
    list.append(chip);
  });
  return list;
}

async function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = el('textarea');
  area.value = text;
  area.setAttribute('readonly', 'true');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const ok = document.execCommand && document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('Clipboard is not available.');
}

function copyButton(gameId) {
  const button = el('button', 'copy-button', 'Copy ID');
  button.type = 'button';
  button.addEventListener('click', async () => {
    try {
      await copyText(gameId);
      button.textContent = 'Copied';
      showToast(`Copied game ID ${gameId}.`);
      setTimeout(() => { button.textContent = 'Copy ID'; }, 1600);
    } catch {
      showToast(`Game ID: ${gameId}`, true);
    }
  });
  return button;
}

function gameCard(game, { history = false } = {}) {
  const status = gameStatus(game);
  const card = el('article', `game-card${history ? ' game-card-history' : ''}`);
  if (game.gameId === highlightGameId) card.classList.add('is-highlighted');

  const head = el('div', 'game-card-head');
  const titleWrap = el('div');
  titleWrap.append(el('h3', 'game-id', game.gameId));
  const seat = game.yourSeat !== null && game.yourSeat !== undefined ? `Seat ${game.yourSeat + 1}` : 'Participant';
  titleWrap.append(el('p', 'game-meta', `${game.joinedPlayers}/${game.playerCount} players · ${seat}`));
  head.append(titleWrap, el('span', `status-pill status-${status.tone}`, status.label));
  card.append(head);

  if (history) {
    const winner = el('div', 'winner-banner');
    winner.append(staticIcon('trophy'));
    const winnerText = game.winnerName || (game.winnerId !== null && game.winnerId !== undefined
      ? `Player ${game.winnerId + 1}`
      : 'Unknown player');
    winner.append(el('span', '', `Winner: ${winnerText}`));
    card.append(winner);
  }

  card.append(playerChips(game.players, history ? game.winnerId : null));

  const footer = el('div', 'game-footer');
  const when = game.updatedAt || game.createdAt;
  const timeLabel = when
    ? `${history ? 'Finished' : 'Updated'} ${formatTimestamp(when)}`
    : (history ? 'Finished earlier' : 'Activity unknown');
  footer.append(el('span', 'game-time', timeLabel));

  const actions = el('div', 'game-actions');
  actions.append(copyButton(game.gameId));
  if (!history && game.yourSeat === 0 && game.status !== 'finished' && game.openSeats > 0) {
    const addAi = el('button', 'button button-secondary button-small', 'Add AI');
    addAi.type = 'button';
    addAi.addEventListener('click', () => addAgent(game.gameId, addAi));
    actions.append(addAi);
  }
  if (game.yourSeat !== null && game.yourSeat !== undefined) {
    const link = el('a', `button button-small ${history ? 'button-ghost' : 'button-primary'}`,
      history ? 'View final board' : (game.status === 'open' ? 'Open game' : 'Resume game'));
    link.href = `/play/${encodeURIComponent(game.gameId)}/${game.yourSeat}`;
    actions.append(link);
  }
  footer.append(actions);
  card.append(footer);
  return card;
}


function renderActive() {
  if (!activeList) return;
  activeList.textContent = '';
  if (!activeGames.length) {
    activeList.append(emptyState(
      'map',
      'No active climbs yet',
      'Create a new game or join an open one from Find games.',
      'Create a game',
      openNewGameDialog
    ));
    return;
  }
  activeGames.forEach(game => activeList.append(gameCard(game)));
}

function renderHistory() {
  if (!historyList) return;
  historyList.textContent = '';
  if (!historyGames.length) {
    historyList.append(emptyState(
      'trophy',
      'No finished games yet',
      'Once a game is won, it lands here with the winner and final player list.'
    ));
    return;
  }
  historyGames.forEach(game => historyList.append(gameCard(game, { history: true })));
}

function updateStats() {
  if (statActive) statActive.textContent = String(activeGames.length);
  if (statTurn) statTurn.textContent = String(activeGames.filter(game => game.yourTurn).length);
  if (statWins) {
    const wins = historyGames.filter(game =>
      game.yourSeat !== null && game.yourSeat !== undefined &&
      game.winnerId === game.yourSeat).length;
    statWins.textContent = String(wins);
  }
}

function searchCard(game) {
  const card = el('article', 'search-card');
  const top = el('div', 'search-card-top');
  const titleWrap = el('div');
  titleWrap.append(el('h3', '', game.gameId));
  titleWrap.append(el('p', 'game-meta', `${game.joinedPlayers}/${game.playerCount} players · ${game.openSeats} open`));
  top.append(titleWrap, el('span', 'status-pill status-open', 'Open'));
  card.append(top);
  card.append(playerChips(game.players, null));

  const footer = el('div', 'search-card-footer');
  footer.append(el('span', 'game-time',
    game.createdAt ? `Created ${formatTimestamp(game.createdAt)}` : 'Open game'));
  const join = el('button', 'button button-primary button-small', 'Join game');
  join.type = 'button';
  join.addEventListener('click', () => joinGame(game.gameId, join));
  footer.append(join);
  card.append(footer);
  return card;
}

function renderSearch(games, query) {
  if (!searchResults) return;
  searchResults.textContent = '';
  if (!games.length) {
    const message = query
      ? `No open games match “${query}”. Try another ID or player name, or use the exact game ID below.`
      : 'No open games are waiting right now. Create one or join with an invite ID below.';
    searchResults.append(el('div', 'search-empty', message));
    return;
  }
  games.forEach(game => searchResults.append(searchCard(game)));
}

async function addAgent(gameId, button) {
  if (button) setButtonLoading(button, true, 'Adding…');
  showError('');
  try {
    await apiFetch(`/boards/${encodeURIComponent(gameId)}/agents`, { method: 'POST' });
    showToast(`AI player added to ${gameId}.`);
    await Promise.all([loadActive(), loadSearch(currentSearch)]);
  } catch (error) {
    if (handleAuthFailure(error)) return;
    if (button) setButtonLoading(button, false, 'Add AI');
    showToast(error.message || 'Could not add AI player.', true);
  }
}

async function joinGame(gameId, button) {
  if (button) setButtonLoading(button, true, 'Joining…');
  showError('');
  try {
    const response = await apiFetch(`/boards/${encodeURIComponent(gameId)}/join`, { method: 'POST' });
    const playerId = response.data && response.data.playerId;
    if (playerId === undefined || playerId === null) {
      throw new Error('Join response did not include a seat.');
    }
    window.location.assign(`/play/${encodeURIComponent(gameId)}/${playerId}`);
  } catch (error) {
    if (handleAuthFailure(error)) return;
    if (button) setButtonLoading(button, false, 'Join game');
    showToast(friendlyJoinError(error), true);
  }
}


async function loadActive() {
  setListBusy(activeList, true);
  try {
    const response = await apiFetch('/games/active');
    activeGames = Array.isArray(response.data) ? response.data : [];
    renderActive();
    updateStats();
  } catch (error) {
    if (handleAuthFailure(error)) return;
    if (activeList) {
      activeList.textContent = '';
      activeList.append(emptyState(
        'map',
        'Could not load active games',
        error.message || 'Something went wrong.',
        'Try again',
        loadActive
      ));
    }
    showError(error.message || 'Could not load active games.');
  } finally {
    setListBusy(activeList, false);
  }
}

async function loadHistory() {
  setListBusy(historyList, true);
  try {
    const response = await apiFetch('/games/history');
    historyGames = Array.isArray(response.data) ? response.data : [];
    renderHistory();
    updateStats();
  } catch (error) {
    if (handleAuthFailure(error)) return;
    if (historyList) {
      historyList.textContent = '';
      historyList.append(emptyState(
        'trophy',
        'Could not load history',
        error.message || 'Something went wrong.',
        'Try again',
        loadHistory
      ));
    }
    showError(error.message || 'Could not load game history.');
  } finally {
    setListBusy(historyList, false);
  }
}

async function loadSearch(query) {
  currentSearch = String(query || '').trim();
  if (searchClear && searchInput) searchClear.hidden = !searchInput.value;
  const sequence = ++searchSequence;
  setListBusy(searchResults, true);
  try {
    const response = await apiFetch(`/games/search?q=${encodeURIComponent(currentSearch)}`);
    if (sequence !== searchSequence) return;
    renderSearch(Array.isArray(response.data) ? response.data : [], currentSearch);
  } catch (error) {
    if (sequence !== searchSequence) return;
    if (handleAuthFailure(error)) return;
    if (searchResults) {
      searchResults.textContent = '';
      searchResults.append(el('div', 'search-empty', error.message || 'Could not search games.'));
    }
  } finally {
    if (sequence === searchSequence) setListBusy(searchResults, false);
  }
}

async function refreshAll() {
  if (refreshButton) {
    refreshButton.disabled = true;
    refreshButton.classList.add('is-spinning');
  }
  showError('');
  try {
    await Promise.all([loadActive(), loadHistory(), loadSearch(currentSearch)]);
  } finally {
    if (refreshButton) {
      refreshButton.disabled = false;
      refreshButton.classList.remove('is-spinning');
    }
  }
}

function generateGameId() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let suffix = '';
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    window.crypto.getRandomValues(bytes);
    suffix = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('');
  } else {
    suffix = Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  }
  return `game-${suffix}`;
}

function openNewGameDialog() {
  if (!newGameDialog) return;
  if (newGameError) {
    newGameError.textContent = '';
    newGameError.hidden = true;
  }
  if (newGameIdError) newGameIdError.textContent = '';
  if (newGameIdInput) {
    newGameIdInput.removeAttribute('aria-invalid');
    newGameIdInput.value = generateGameId();
  }
  if (typeof newGameDialog.showModal === 'function') {
    newGameDialog.showModal();
  } else {
    newGameDialog.setAttribute('open', '');
  }
  if (newGameIdInput) {
    setTimeout(() => {
      newGameIdInput.focus();
      newGameIdInput.select();
    }, 0);
  }
}

function closeNewGameDialog() {
  if (!newGameDialog) return;
  if (typeof newGameDialog.close === 'function' && newGameDialog.open) {
    newGameDialog.close();
  } else {
    newGameDialog.removeAttribute('open');
  }
}


function bindEvents() {
  if (logoutButton) {
    logoutButton.addEventListener('click', async () => {
      try {
        await apiFetch('/users/logout', { method: 'POST' });
      } catch {
        // Clearing the local token still signs this browser out.
      }
      clearToken();
      window.location.assign('/login');
    });
  }

  if (refreshButton) {
    refreshButton.addEventListener('click', () => refreshAll());
  }

  if (newGameButton) newGameButton.addEventListener('click', openNewGameDialog);
  if (closeNewGame) closeNewGame.addEventListener('click', closeNewGameDialog);
  if (cancelNewGame) cancelNewGame.addEventListener('click', closeNewGameDialog);
  if (newGameDialog) {
    newGameDialog.addEventListener('click', event => {
      if (event.target === newGameDialog) closeNewGameDialog();
    });
  }

  if (searchForm && searchInput) {
    searchForm.addEventListener('submit', event => {
      event.preventDefault();
      if (searchTimer) clearTimeout(searchTimer);
      loadSearch(searchInput.value);
    });
    searchInput.addEventListener('input', () => {
      if (searchClear) searchClear.hidden = !searchInput.value;
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadSearch(searchInput.value), 250);
    });
    searchInput.addEventListener('keydown', event => {
      if (event.key === 'Escape' && searchInput.value) {
        searchInput.value = '';
        if (searchClear) searchClear.hidden = true;
        if (searchTimer) clearTimeout(searchTimer);
        loadSearch('');
      }
    });
  }
  if (searchClear && searchInput) {
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      searchClear.hidden = true;
      if (searchTimer) clearTimeout(searchTimer);
      loadSearch('');
      searchInput.focus();
    });
  }

  if (joinIdForm && joinIdInput) {
    joinIdForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (joinIdSubmit && joinIdSubmit.disabled) return;
      const check = validateGameId(joinIdInput.value);
      if (!check.valid) {
        joinIdInput.setAttribute('aria-invalid', 'true');
        if (joinIdError) joinIdError.textContent = check.error;
        joinIdInput.focus();
        return;
      }
      joinIdInput.removeAttribute('aria-invalid');
      if (joinIdError) joinIdError.textContent = '';
      setButtonLoading(joinIdSubmit, true, 'Joining…');
      try {
        const response = await apiFetch(`/boards/${encodeURIComponent(check.id)}/join`, { method: 'POST' });
        const playerId = response.data && response.data.playerId;
        if (playerId === undefined || playerId === null) {
          throw new Error('Join response did not include a seat.');
        }
        window.location.assign(`/play/${encodeURIComponent(check.id)}/${playerId}`);
      } catch (error) {
        if (handleAuthFailure(error)) return;
        if (joinIdError) joinIdError.textContent = friendlyJoinError(error);
        setButtonLoading(joinIdSubmit, false, 'Join');
      }
    });
    joinIdInput.addEventListener('input', () => {
      joinIdInput.removeAttribute('aria-invalid');
      if (joinIdError) joinIdError.textContent = '';
    });
  }

  if (newGameIdInput) {
    newGameIdInput.addEventListener('input', () => {
      newGameIdInput.removeAttribute('aria-invalid');
      if (newGameIdError) newGameIdError.textContent = '';
      if (newGameError) {
        newGameError.textContent = '';
        newGameError.hidden = true;
      }
    });
  }

  if (newGameForm) {
    newGameForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (createGameSubmit && createGameSubmit.disabled) return;
      const check = validateGameId(newGameIdInput ? newGameIdInput.value : '');
      if (!check.valid) {
        if (newGameIdInput) newGameIdInput.setAttribute('aria-invalid', 'true');
        if (newGameIdError) newGameIdError.textContent = check.error;
        if (newGameIdInput) newGameIdInput.focus();
        return;
      }
      if (newGameIdInput) newGameIdInput.removeAttribute('aria-invalid');
      if (newGameIdError) newGameIdError.textContent = '';
      if (newGameError) {
        newGameError.textContent = '';
        newGameError.hidden = true;
      }
      const options = {
        playerCount: document.getElementById('new-game-players')?.value,
        diceCount: document.getElementById('new-game-dice')?.value,
        maxStack: document.getElementById('new-game-stack')?.value
      };
      setButtonLoading(createGameSubmit, true, 'Creating…');
      try {
        await apiFetch(newGamePath(check.id, options));
        closeNewGameDialog();
        highlightGameId = check.id;
        showToast(`Game ${check.id} created — share the ID so friends can join.`);
        await Promise.all([loadActive(), loadSearch(currentSearch)]);
      } catch (error) {
        if (handleAuthFailure(error)) return;
        if (error.status === 409) {
          if (newGameIdInput) {
            newGameIdInput.setAttribute('aria-invalid', 'true');
            newGameIdInput.focus();
          }
          if (newGameIdError) newGameIdError.textContent = 'That game ID is already taken. Try another.';
        } else if (newGameError) {
          newGameError.textContent = error.message || 'Could not create that game.';
          newGameError.hidden = false;
          newGameError.focus();
        }
      } finally {
        setButtonLoading(createGameSubmit, false, 'Create game');
      }
    });
  }
}

async function init() {
  bindEvents();
  if (!getToken()) {
    redirectToLogin('/dashboard');
    return;
  }
  try {
    const response = await apiFetch('/users/me');
    if (playerNameEl) playerNameEl.textContent = (response.data && response.data.name) || 'Player';
  } catch (error) {
    if (handleAuthFailure(error)) return;
    showError('Could not verify your session. Please refresh and try again.');
    return;
  }
  await Promise.all([loadActive(), loadHistory(), loadSearch('')]);
}

init();

