'use strict';

const $ = (selector) => document.querySelector(selector);
const categories = {
  expense: ['Food', 'Transport', 'Shopping', 'Bills', 'Health', 'Education', 'Entertainment', 'Other'],
  income: ['Salary', 'Freelance', 'Investment', 'Gift', 'Other']
};
const palette = ['#286b54', '#98c468', '#e0aa69', '#789bbb', '#ba9ebc', '#4f9f8c', '#edc982', '#9ba6a0'];
const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* This browser only supports the current session. */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* Current session state is cleared separately. */ } }
};

const today = () => {
  const now = new Date();
  const pad = (number) => String(number).padStart(2, '0');
  return [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
};
const cash = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const dateLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' });
const month = $('#month');
const filter = $('#filter');
const editor = $('#editor');
const form = $('#transaction-form');
const authForm = $('#auth-form');
let user = null;
let token = storage.get('pocketwise-session');
let editingId = null;
let authMode = 'login';
let authReady = false;
let renderVersion = 0;
month.value = today().slice(0, 7);

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

async function api(path, method = 'GET', body) {
  const sessionToken = token;
  const headers = {};
  if (sessionToken) headers.Authorization = 'Bearer ' + sessionToken;
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch('/api/' + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    });
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new Error('Pocketwise took too long to respond. Check that Node.js and MySQL are running, then retry.');
    }
    throw new Error('Can’t reach the Pocketwise server. Start the app, then open http://localhost:3100.');
  }
  if (response.status === 204) return;
  const value = await response.json().catch(() => null);
  if (!value || (response.status === 404 && path === 'health')) {
    throw new Error('This address does not serve the Pocketwise API. Open the app at http://localhost:3100 after starting the server.');
  }
  if (!response.ok) {
    if (response.status === 401 && sessionToken && sessionToken === token) signOut();
    throw new Error(value.error || 'The Pocketwise server could not complete the request.');
  }
  return value;
}

function showDashboard(name) {
  $('#auth').hidden = true;
  $('#dashboard').hidden = false;
  $('#account-name').textContent = name;
  $('#avatar').textContent = name.charAt(0).toUpperCase();
  refresh();
}

function signOut() {
  renderVersion++;
  user = null;
  token = null;
  storage.remove('pocketwise-session');
  if (editor.open) editor.close();
  $('#dashboard').hidden = true;
  $('#list').replaceChildren();
  $('#spending-content').replaceChildren();
  for (const key of ['income', 'expenses', 'balance']) $('#' + key).textContent = cash.format(0);
  $('#feedback').textContent = '';
  $('#auth').hidden = false;
}

async function refresh() {
  const version = ++renderVersion;
  const selectedMonth = month.value || today().slice(0, 7);
  const selectedType = filter.value;
  try {
    const query = new URLSearchParams({ month: selectedMonth });
    const summaryRequest = api('transactions/summary?' + query);
    if (selectedType !== 'all') query.set('type', selectedType);
    const [summary, { transactions: rows }] = await Promise.all([summaryRequest, api('transactions?' + query)]);
    if (version !== renderVersion) return;
    $('#period-label').textContent = monthLabel.format(new Date(selectedMonth + '-01T12:00:00'));
    for (const key of ['income', 'expenses', 'balance']) $('#' + key).textContent = cash.format(summary[key]);
    renderRows(rows);
    renderSpending(summary);
  } catch (error) {
    if (version === renderVersion) $('#feedback').textContent = error.message;
  }
}

function renderRows(rows) {
  const list = $('#list');
  list.replaceChildren();
  $('#activity-count').textContent = rows.length === 200
    ? 'Showing the latest 200 matching entries'
    : rows.length + (rows.length === 1 ? ' entry' : ' entries');
  if (!rows.length) {
    list.append(element('p', 'empty', 'No entries match this month and filter.'));
    return;
  }
  for (const row of rows) {
    const item = element('article', 'transaction');
    const symbol = element('span', 'tx-icon', row.type === 'income' ? '↙' : '↗');
    symbol.setAttribute('aria-hidden', 'true');
    const info = element('div', 'tx-info');
    const date = dateLabel.format(new Date(row.date + 'T12:00:00'));
    info.append(element('strong', '', row.description), element('small', '', row.category + ' · ' + date));
    const amount = element('span', 'tx-amount ' + row.type, (row.type === 'income' ? '+' : '−') + cash.format(row.amount));
    const buttons = element('div', 'row-actions');
    for (const [icon, label, action] of [['✎', 'Edit', () => openEditor(row)], ['×', 'Delete', () => deleteRow(row)]]) {
      const button = element('button', 'icon', icon);
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label + ' ' + row.description);
      button.addEventListener('click', action);
      buttons.append(button);
    }
    item.append(symbol, info, amount, buttons);
    list.append(item);
  }
}

function renderSpending(summary) {
  const panel = $('#spending-content');
  panel.replaceChildren();
  if (!summary.breakdown.length) {
    panel.append(element('p', 'empty', 'Add an expense to see the category breakdown.'));
    return;
  }
  const ring = element('div', 'ring');
  const center = element('div', '', cash.format(summary.expenses));
  center.append(element('small', '', 'Total spent'));
  ring.append(center);
  const legend = element('ul', 'legend');
  const segments = [];
  let start = 0;
  summary.breakdown.forEach(({ category, total }, index) => {
    const percent = 100 * Number(total) / summary.expenses;
    const end = index === summary.breakdown.length - 1 ? 100 : Math.min(100, start + percent);
    const color = palette[index % palette.length];
    segments.push(color + ' ' + start + '% ' + end + '%');
    start = end;
    const row = element('li');
    const swatch = element('span', 'swatch');
    swatch.style.backgroundColor = color;
    row.append(swatch, element('span', '', category), element('strong', '', cash.format(total)));
    legend.append(row);
  });
  ring.style.background = 'conic-gradient(' + segments.join(', ') + ')';
  panel.append(ring, legend);
}

function fillCategories(selected) {
  const options = categories[form.elements.type.value].map((name) => new Option(name, name));
  form.elements.category.replaceChildren(...options);
  if (selected) form.elements.category.value = selected;
}

function openEditor(row) {
  form.reset();
  editingId = row?.id ?? null;
  $('#editor-title').textContent = row ? 'Edit transaction' : 'Add transaction';
  $('#editor-error').textContent = '';
  form.elements.type.value = row?.type || (filter.value === 'income' ? 'income' : 'expense');
  fillCategories(row?.category);
  form.elements.description.value = row?.description ?? '';
  form.elements.amount.value = row?.amount ?? '';
  form.elements.date.value = row?.date || (month.value && month.value !== today().slice(0, 7) ? month.value + '-01' : today());
  editor.showModal();
}

async function deleteRow(row) {
  if (!confirm('Delete "' + row.description + '"?')) return;
  try {
    await api('transactions/' + row.id, 'DELETE');
    $('#feedback').textContent = 'Transaction deleted.';
    await refresh();
  } catch (error) { $('#feedback').textContent = error.message; }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  data.description = data.description.trim();
  if (!data.description) {
    $('#editor-error').textContent = 'Enter a description.';
    return;
  }
  data.amount = Number(data.amount);
  $('#save').disabled = true;
  $('#editor-error').textContent = '';
  const id = editingId;
  try {
    await api(id ? 'transactions/' + id : 'transactions', id ? 'PUT' : 'POST', data);
    month.value = data.date.slice(0, 7);
    if (filter.value !== 'all' && filter.value !== data.type) filter.value = 'all';
    editor.close();
    $('#feedback').textContent = id ? 'Transaction updated.' : 'Transaction added.';
    await refresh();
  } catch (error) {
    $(editor.open ? '#editor-error' : '#feedback').textContent = error.message;
  } finally {
    $('#save').disabled = false;
  }
});

$('#auth-toggle').addEventListener('click', () => {
  authMode = authMode === 'login' ? 'register' : 'login';
  const register = authMode === 'register';
  $('#auth-title').textContent = register ? 'Create an account' : 'Sign in';
  $('#auth-submit').textContent = register ? 'Create account' : 'Sign in';
  $('#auth-toggle').textContent = register ? 'Already have an account? Sign in' : 'Create an account';
  $('#name-field').hidden = !register;
  authForm.elements.name.required = register;
  authForm.elements.password.autocomplete = register ? 'new-password' : 'current-password';
  if (authReady) $('#auth-error').textContent = '';
});
authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!authReady) return;
  $('#auth-error').textContent = '';
  $('#auth-submit').disabled = true;
  try {
    const data = await api('auth/' + authMode, 'POST', Object.fromEntries(new FormData(authForm)));
    if (!data.token || !data.user?.name) throw new Error('The server returned an invalid sign-in response.');
    token = data.token;
    user = data.user;
    storage.set('pocketwise-session', token);
    authForm.reset();
    showDashboard(user.name);
  } catch (error) { $('#auth-error').textContent = error.message; }
  finally { $('#auth-submit').disabled = false; }
});

for (const button of ['#close-editor', '#cancel-editor']) $(button).addEventListener('click', () => editor.close());
form.elements.type.addEventListener('change', () => fillCategories());
$('#add').addEventListener('click', () => openEditor());
$('#logout').addEventListener('click', signOut);
for (const field of [month, filter]) field.addEventListener('change', () => {
  if (!month.value) month.value = today().slice(0, 7);
  $('#feedback').textContent = '';
  refresh();
});

const retryAuth = $('#auth-retry');
retryAuth.addEventListener('click', start);

async function start() {
  $('#auth').hidden = false;
  $('#auth-submit').disabled = true;
  retryAuth.hidden = true;
  authReady = false;
  if (window.location.protocol === 'file:') {
    $('#auth-error').textContent = 'Start Pocketwise first, then open http://localhost:3100 to create an account or sign in.';
    return;
  }
  $('#auth-error').textContent = 'Connecting to Pocketwise…';
  try {
    const health = await api('health');
    if (health?.app !== 'pocketwise' || health.status !== 'ready') {
      throw new Error('Start this version of Pocketwise and open it at http://localhost:3100.');
    }
    authReady = true;
    $('#auth-error').textContent = '';
    $('#auth-submit').disabled = false;
  } catch (error) {
    $('#auth-error').textContent = error.message;
    retryAuth.hidden = false;
    return;
  }
  if (!token) return;
  try {
    ({ user } = await api('auth/me'));
    showDashboard(user.name);
  } catch (error) {
    $('#auth-error').textContent = error.message;
  }
}

start();
