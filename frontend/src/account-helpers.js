export const TOKEN_KEY = 'banandamonium.token';

export function validateAuthForm(mode, values = {}) {
  const errors = {};
  const username = String(values.username || '').trim();
  const password = String(values.password || '');

  if (!username) {
    errors.username = 'Enter your player name.';
  } else if (mode === 'signup' && username.length < 2) {
    errors.username = 'Use at least 2 characters for your player name.';
  } else if (username.length > 40) {
    errors.username = 'Keep your player name under 40 characters.';
  }

  if (!password) {
    errors.password = 'Enter your password.';
  } else if (mode === 'signup' && password.length < 4) {
    errors.password = 'Use at least 4 characters for your password.';
  }

  if (mode === 'signup') {
    const confirm = String(values.confirmPassword || '');
    if (!confirm) {
      errors.confirmPassword = 'Confirm your password.';
    } else if (password !== confirm) {
      errors.confirmPassword = 'Passwords do not match.';
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function safeNextPath(search) {
  try {
    const next = new URLSearchParams(search || '').get('next');
    if (next && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\')) {
      return next;
    }
  } catch {
    // Ignore malformed query strings and fall back to the dashboard.
  }
  return '/dashboard';
}

export function validateGameId(value) {
  const id = String(value || '').trim();
  if (!id) return { valid: false, id, error: 'Enter a game ID.' };
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) {
    return {
      valid: false,
      id,
      error: 'Use letters, numbers, hyphens or underscores (max 64 characters).'
    };
  }
  return { valid: true, id, error: '' };
}

export function newGamePath(id, options = {}) {
  const playerCount = Number(options.playerCount) || 4;
  const diceCount = Number(options.diceCount) || 2;
  const maxStack = Number(options.maxStack) || 2;
  const params = new URLSearchParams({
    playerCount: String(playerCount),
    diceCount: String(diceCount),
    maxStack: String(maxStack)
  });
  return `/newBoard/${encodeURIComponent(id)}?${params.toString()}`;
}

export function gameStatus(summary) {
  if (summary.status === 'finished') {
    return { label: 'Finished', tone: 'finished' };
  }
  if (summary.status === 'open') {
    return { label: 'Waiting for players', tone: 'open' };
  }
  if (summary.yourTurn) {
    return { label: 'Your turn', tone: 'your-turn' };
  }
  const name = summary.currentPlayerName || `Player ${Number(summary.currentPlayer) + 1}`;
  return { label: `${name}'s turn`, tone: 'active' };
}

export function formatTimestamp(ms, now = Date.now()) {
  if (!ms) return '—';
  const time = Number(ms);
  if (!Number.isFinite(time)) return '—';
  const elapsed = Math.max(0, now - time);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (elapsed < minute) return 'Just now';
  if (elapsed < hour) return `${Math.floor(elapsed / minute)}m ago`;
  if (elapsed < day) return `${Math.floor(elapsed / hour)}h ago`;
  if (elapsed < 7 * day) return `${Math.floor(elapsed / day)}d ago`;
  return new Date(time).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: new Date(time).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric'
  });
}

export function friendlyAuthError(error, mode) {
  const status = error && error.status;
  if (mode === 'signup') {
    if (status === 409) return 'That player name is already taken. Try another.';
    if (status === 400) return 'Please check your player name and password.';
  } else {
    if (status === 401 || status === 404) {
      return 'That player name and password do not match.';
    }
  }
  return (error && error.message) || 'Something went wrong. Please try again.';
}

export function friendlyJoinError(error) {
  const status = error && error.status;
  const message = (error && error.message) || '';
  if (status === 404) return 'No game found with that ID.';
  if (status === 409) {
    return /finished/i.test(message)
      ? 'That game has already finished.'
      : 'That game is full.';
  }
  if (status === 401) return 'Your session expired. Please sign in again.';
  return message || 'Could not join that game. Please try again.';
}
