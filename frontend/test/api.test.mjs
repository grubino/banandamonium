import test from 'node:test';
import assert from 'node:assert/strict';
import { authHeaders } from '../src/api.js';

test('authHeaders adds a bearer token and keeps extra headers', () => {
  const originalWindow = globalThis.window;
  try {
    globalThis.window = {
      localStorage: { getItem: () => 'token-123' }
    };
    const headers = authHeaders({ 'Content-Type': 'application/json' });
    assert.equal(headers.Authorization, 'Bearer token-123');
    assert.equal(headers.Accept, 'application/json');
    assert.equal(headers['Content-Type'], 'application/json');

    globalThis.window = { localStorage: { getItem: () => '' } };
    assert.equal(authHeaders().Authorization, undefined);
  } finally {
    globalThis.window = originalWindow;
  }
});
