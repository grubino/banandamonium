import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimestamp,
  friendlyAuthError,
  friendlyJoinError,
  gameStatus,
  newGamePath,
  safeNextPath,
  validateAuthForm,
  validateGameId,
  TOKEN_KEY
} from '../src/account-helpers.js';

test('token storage key is stable', () => {
  assert.equal(TOKEN_KEY, 'banandamonium.token');
});

test('login validation requires a player name and password only', () => {
  assert.deepEqual(validateAuthForm('login', { username: ' ', password: '' }), {
    valid: false,
    errors: {
      username: 'Enter your player name.',
      password: 'Enter your password.'
    }
  });
  assert.equal(validateAuthForm('login', { username: 'alice', password: 'secret' }).valid, true);
});

test('signup validation checks length and password confirmation', () => {
  const short = validateAuthForm('signup', {
    username: 'a', password: 'abc', confirmPassword: 'abc'
  });
  assert.equal(short.valid, false);
  assert.match(short.errors.username, /at least 2/);
  assert.match(short.errors.password, /at least 4/);

  const mismatch = validateAuthForm('signup', {
    username: 'alice', password: 'secret', confirmPassword: 'nope'
  });
  assert.equal(mismatch.valid, false);
  assert.equal(mismatch.errors.confirmPassword, 'Passwords do not match.');

  const ok = validateAuthForm('signup', {
    username: ' alice ', password: 'secret', confirmPassword: 'secret'
  });
  assert.equal(ok.valid, true);
});

test('next redirect only allows local paths', () => {
  assert.equal(safeNextPath('?next=/play/demo/1'), '/play/demo/1');
  assert.equal(safeNextPath('?next=//evil.example'), '/dashboard');
  assert.equal(safeNextPath('?next=https://evil.example'), '/dashboard');
  assert.equal(safeNextPath('?next=/\\evil'), '/dashboard');
  assert.equal(safeNextPath(''), '/dashboard');
  assert.equal(safeNextPath('?next=/dashboard%3Ftab%3Dhistory'), '/dashboard?tab=history');
});

test('game IDs are URL-safe and bounded', () => {
  assert.equal(validateGameId('game-abc_123').valid, true);
  assert.equal(validateGameId('').valid, false);
  assert.match(validateGameId('bad id!').error, /letters, numbers/);
  assert.equal(validateGameId('x'.repeat(65)).valid, false);
});

test('new game path encodes the id and options', () => {
  assert.equal(
    newGamePath('game id', { playerCount: 3, diceCount: 1, maxStack: 2 }),
    '/newBoard/game%20id?playerCount=3&diceCount=1&maxStack=2'
  );
});

test('game status labels prioritize finished, open and active turns', () => {
  assert.deepEqual(gameStatus({ status: 'finished' }), { label: 'Finished', tone: 'finished' });
  assert.deepEqual(gameStatus({ status: 'open', yourTurn: true }), {
    label: 'Waiting for players',
    tone: 'open'
  });
  assert.deepEqual(gameStatus({ status: 'in_progress', yourTurn: true }), {
    label: 'Your turn',
    tone: 'your-turn'
  });
  assert.deepEqual(gameStatus({
    status: 'in_progress', yourTurn: false, currentPlayer: 1, currentPlayerName: 'Bob'
  }), { label: "Bob's turn", tone: 'active' });
  assert.deepEqual(gameStatus({
    status: 'in_progress', yourTurn: false, currentPlayer: 2
  }), { label: "Player 3's turn", tone: 'active' });
});

test('timestamps format recent values and handle missing values', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatTimestamp(null, now), '—');
  assert.equal(formatTimestamp(now - 30_000, now), 'Just now');
  assert.equal(formatTimestamp(now - 5 * 60_000, now), '5m ago');
  assert.equal(formatTimestamp(now - 3 * 3_600_000, now), '3h ago');
  assert.equal(formatTimestamp(now - 2 * 86_400_000, now), '2d ago');
});

test('auth and join errors map to friendly messages', () => {
  assert.match(friendlyAuthError({ status: 401 }, 'login'), /do not match/);
  assert.match(friendlyAuthError({ status: 409 }, 'signup'), /already taken/);
  assert.equal(friendlyJoinError({ status: 404 }), 'No game found with that ID.');
  assert.equal(friendlyJoinError({ status: 409, message: 'game is already finished' }),
    'That game has already finished.');
  assert.equal(friendlyJoinError({ status: 409, message: 'board is full' }), 'That game is full.');
});
