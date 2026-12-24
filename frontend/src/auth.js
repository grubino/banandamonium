import { apiFetch, clearToken, getToken, setToken } from './api.js';
import {
  friendlyAuthError,
  safeNextPath,
  validateAuthForm
} from './account-helpers.js';

const mode = document.body.dataset.authMode === 'signup' ? 'signup' : 'login';
const form = document.getElementById('auth-form');
const submitButton = document.getElementById('auth-submit');
const summary = document.getElementById('auth-error');
const usernameInput = document.getElementById('username');
const passwordInput = document.getElementById('password');
const confirmInput = document.getElementById('confirm-password');
const togglePassword = document.getElementById('toggle-password');

const fieldInputs = {
  username: usernameInput,
  password: passwordInput,
  confirmPassword: confirmInput
};

const fieldErrors = {
  username: document.getElementById('username-error'),
  password: document.getElementById('password-error'),
  confirmPassword: document.getElementById('confirm-password-error')
};

let submitting = false;

function values() {
  return {
    username: usernameInput ? usernameInput.value : '',
    password: passwordInput ? passwordInput.value : '',
    confirmPassword: confirmInput ? confirmInput.value : ''
  };
}

function setFieldError(name, message) {
  const input = fieldInputs[name];
  const errorEl = fieldErrors[name];
  if (!input || !errorEl) return;
  errorEl.textContent = message || '';
  if (message) {
    input.setAttribute('aria-invalid', 'true');
  } else {
    input.removeAttribute('aria-invalid');
  }
}

function setSummary(message) {
  if (!summary) return;
  if (message) {
    summary.textContent = message;
    summary.hidden = false;
  } else {
    summary.textContent = '';
    summary.hidden = true;
  }
}

function clearFieldErrors() {
  Object.keys(fieldInputs).forEach(name => setFieldError(name, ''));
}

function validateSingleField(name) {
  if (!form) return;
  const check = validateAuthForm(mode, values());
  setFieldError(name, check.errors[name] || '');
  return !check.errors[name];
}

function setLoading(loading) {
  submitting = loading;
  if (!submitButton) return;
  submitButton.disabled = loading;
  submitButton.classList.toggle('is-loading', loading);
  const label = submitButton.querySelector('.button-label');
  if (label) {
    label.textContent = loading
      ? (mode === 'signup' ? 'Creating account…' : 'Signing in…')
      : (mode === 'signup' ? 'Create account' : 'Sign in');
  }
}

function showInvalid() {
  const check = validateAuthForm(mode, values());
  clearFieldErrors();
  let firstInvalid = null;
  ['username', 'password', 'confirmPassword'].forEach(name => {
    const message = check.errors[name];
    if (message) {
      setFieldError(name, message);
      if (!firstInvalid) firstInvalid = fieldInputs[name];
    }
  });
  setSummary('Check the highlighted fields and try again.');
  if (summary) summary.focus();
  if (firstInvalid) firstInvalid.focus();
}

['username', 'password', 'confirmPassword'].forEach(name => {
  const input = fieldInputs[name];
  if (!input) return;
  input.addEventListener('blur', () => validateSingleField(name));
  input.addEventListener('input', () => {
    if (input.getAttribute('aria-invalid') === 'true') {
      validateSingleField(name);
    }
    if (summary && !summary.hidden) setSummary('');
  });
});

if (togglePassword && passwordInput) {
  togglePassword.addEventListener('click', () => {
    const show = passwordInput.type === 'password';
    passwordInput.type = show ? 'text' : 'password';
    if (confirmInput) confirmInput.type = show ? 'text' : 'password';
    togglePassword.setAttribute('aria-pressed', String(show));
    togglePassword.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
}

if (form) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitting) return;

    const check = validateAuthForm(mode, values());
    if (!check.valid) {
      showInvalid();
      return;
    }

    clearFieldErrors();
    setSummary('');
    setLoading(true);

    const credentials = values();
    const playerName = credentials.username.trim();
    try {
      if (mode === 'signup') {
        await apiFetch('/users', {
          method: 'POST',
          token: '',
          body: { name: playerName, password: credentials.password }
        });
      }
      const response = await apiFetch('/users/login', {
        method: 'POST',
        token: '',
        body: { userName: playerName, password: credentials.password }
      });
      const token = response.data && response.data.token;
      if (!token) throw new Error('Login response did not include a token.');
      setToken(token);
      window.location.assign(mode === 'signup' ? '/dashboard' : safeNextPath(window.location.search));
    } catch (error) {
      if (mode === 'signup' && error.status === 409) {
        setFieldError('username', 'That player name is already taken.');
      } else if (mode === 'login' && (error.status === 401 || error.status === 404)) {
        setFieldError('password', 'Player name or password is incorrect.');
      } else if (mode === 'signup' && error.status === 400) {
        setFieldError('username', 'Check your player name.');
        setFieldError('password', 'Check your password.');
      }
      setSummary(friendlyAuthError(error, mode));
      if (summary) summary.focus();
    } finally {
      setLoading(false);
    }
  });
}

async function redirectIfAlreadySignedIn() {
  if (new URLSearchParams(window.location.search).get('logout') === '1') {
    clearToken();
    return;
  }
  if (!getToken()) return;
  try {
    await apiFetch('/users/me');
    window.location.replace(safeNextPath(window.location.search));
  } catch (error) {
    if (error.status === 401) clearToken();
  }
}

redirectIfAlreadySignedIn();
