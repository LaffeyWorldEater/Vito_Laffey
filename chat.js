(function () {
  'use strict';

  const API      = "https://d1-get-started.jajobinks480.workers.dev";
  const USER_KEY = "user";
  const TOKEN_KEY = "token";

  // ---------- Auth ----------
  let token = localStorage.getItem(TOKEN_KEY);
  let userRaw = localStorage.getItem(USER_KEY);
  if (!token || !userRaw) { location.replace('reg.html#login'); return; }

  let me = null;
  try { me = JSON.parse(userRaw); } catch { me = null; }
  if (!me) {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(TOKEN_KEY);
    location.replace('reg.html#login');
    return;
  }

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + localStorage.getItem(TOKEN_KEY)
  });

  // ---------- Helpers ----------
  function getMyId() {
    return me.id ?? me.userId ?? me.user_id ?? null;
  }
  function getUserId(u) {
    return u.id ?? u.userId ?? u.user_id ?? null;
  }
  function escapeHtml(s) {
    const d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }
  function formatTime(ts) {
    const d = new Date(ts);
    const now = new Date();
    const same = d.toDateString() === now.toDateString();
    const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    return same
      ? time
      : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) + ', ' + time;
  }
  function logout() {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(TOKEN_KEY);
    if (state.pollTimer) clearInterval(state.pollTimer);
    location.href = 'reg.html#login';
  }

  // ---------- State ----------
  const state = {
    users: [],
    activeUserId: null,
    searchQuery: '',
    pollTimer: null,
    lastRenderedJson: ''
  };

  // ---------- DOM ----------
  const el = (id) => document.getElementById(id);
  const listEl    = el('user-list');
  const messagesEl = el('chat-messages');
  const headerEl  = el('chat-header');
  const inputEl   = el('chat-input');
  const sendBtn   = el('chat-send');
  const formEl    = el('chat-form');
  const searchEl  = el('user-search');
  const meNameEl  = el('me-name');

  // ---------- API ----------
  async function apiGet(path) {
    const res = await fetch(API + path, { headers: authHeaders() });
    if (res.status === 401) { logout(); throw new Error('Unauthorized'); }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }
  async function apiPost(path, body) {
    const res = await fetch(API + path, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(body)
    });
    if (res.status === 401) { logout(); throw new Error('Unauthorized'); }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  // ---------- Load / ensure me.id ----------
  async function ensureMe() {
    if (getMyId()) return;
    const fresh = await apiGet('/api/me');
    me = { ...me, ...fresh };
    localStorage.setItem(USER_KEY, JSON.stringify(me));
  }

  async function loadUsers() {
    try {
      const arr = await apiGet('/api/users');
      const list = Array.isArray(arr) ? arr : (arr.users || []);
      const myId = String(getMyId());
      state.users = list.filter(u => String(getUserId(u)) !== myId);
      renderUserList();
    } catch (e) {
      console.error(e);
      listEl.innerHTML = '<li class="chat-empty-list">Не удалось загрузить пользователей</li>';
    }
  }

  async function loadMessages(userId) {
    try {
      const arr = await apiGet('/api/messages/' + encodeURIComponent(userId));
      const msgs = Array.isArray(arr) ? arr : (arr.messages || []);
      const key = JSON.stringify(msgs);
      if (key === state.lastRenderedJson) return; // не перерисовываем зря
      state.lastRenderedJson = key;
      renderMessages(msgs);
    } catch (e) {
      console.error(e);
    }
  }

  async function sendMessage(text) {
    if (!state.activeUserId) return;
    try {
      await apiPost('/api/messages', {
        receiver_id: parseInt(state.activeUserId, 10),
        text: text
      });
      state.lastRenderedJson = ''; // форсим перерисовку
      await loadMessages(state.activeUserId);
    } catch (e) {
      console.error(e);
    }
  }

  // ---------- Render ----------
  function renderUserList() {
    const q = state.searchQuery.toLowerCase().trim();
    const filtered = state.users.filter(u => {
      if (!q) return true;
      return ((u.username || '') + ' ' + (u.email || '')).toLowerCase().includes(q);
    });

    listEl.innerHTML = '';
    if (!filtered.length) {
      const li = document.createElement('li');
      li.className = 'chat-empty-list';
      li.textContent = q ? 'Никого не найдено' : 'Пока нет других пользователей';
      listEl.appendChild(li);
      return;
    }

    const frag = document.createDocumentFragment();
    filtered.forEach(u => {
      const id = String(getUserId(u));
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-user-btn';
      if (String(state.activeUserId) === id) btn.classList.add('active');

      const name = u.username || u.email || 'Пользователь';
      btn.innerHTML =
        '<span class="chat-avatar">' + escapeHtml(name.charAt(0).toUpperCase()) + '</span>' +
        '<span class="chat-user-meta">' +
          '<span class="chat-user-name">' + escapeHtml(name) + '</span>' +
          (u.email && u.email !== u.username
            ? '<span class="chat-user-sub">' + escapeHtml(u.email) + '</span>'
            : '') +
        '</span>';

      btn.addEventListener('click', () => navigate(getUserId(u)));
      li.appendChild(btn);
      frag.appendChild(li);
    });
    listEl.appendChild(frag);
  }

  function renderMessages(msgs) {
    messagesEl.innerHTML = '';
    if (!msgs.length) {
      messagesEl.innerHTML = '<p class="chat-empty">Сообщений пока нет. Напишите первым!</p>';
      return;
    }
    const myId = String(getMyId());
    const frag = document.createDocumentFragment();
    msgs.forEach(m => {
      const div = document.createElement('div');
      div.className = 'chat-msg ' + (String(m.sender_id) === myId ? 'mine' : 'theirs');

      const txt = document.createElement('span');
      txt.textContent = m.text;
      div.appendChild(txt);

      const time = document.createElement('span');
      time.className = 'chat-msg-time';
      time.textContent = formatTime(m.created_at);
      div.appendChild(time);

      frag.appendChild(div);
    });
    messagesEl.appendChild(frag);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  // ---------- SPA routing ----------
  function parseHash() {
    const m = location.hash.match(/^#\/u\/(\d+)$/);
    return m ? parseInt(m[1], 10) : null;
  }
  function navigate(userId) {
    location.hash = userId ? ('#/u/' + userId) : '';
  }

  async function applyRoute() {
    const userId = parseHash();
    state.activeUserId = userId;

    if (!userId) {
      headerEl.textContent = 'Собеседник не выбран';
      inputEl.disabled = true;
      sendBtn.disabled = true;
      state.lastRenderedJson = '';
      messagesEl.innerHTML = '<p class="chat-empty">Выберите пользователя слева, чтобы начать общение.</p>';
      renderUserList();
      return;
    }

    const u = state.users.find(x => String(getUserId(x)) === String(userId));
    headerEl.textContent = u ? (u.username || u.email || 'Собеседник') : 'Собеседник';
    inputEl.disabled = false;
    sendBtn.disabled = false;
    inputEl.focus();
    renderUserList();
    state.lastRenderedJson = '';
    await loadMessages(userId);
  }

  window.addEventListener('hashchange', applyRoute);

  // ---------- Events ----------
  formEl.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = inputEl.value.trim();
    if (!text) return;
    inputEl.value = '';
    sendMessage(text);
  });

  searchEl.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderUserList();
  });

  document.querySelectorAll('a.logout').forEach(a => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      logout();
    });
  });

  // ---------- Polling новых сообщений ----------
  function startPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(async () => {
      if (document.hidden) return;
      if (!state.activeUserId) return;
      try { await loadMessages(state.activeUserId); } catch { /* ignore */ }
    }, 4000);
  }

  // ---------- Init ----------
  async function init() {
    meNameEl.textContent = me.username || me.email || '—';
    try {
      await ensureMe();
      await loadUsers();
      await applyRoute();
      startPolling();
    } catch (e) {
      console.error('init error:', e);
    }
  }
  init();
})();
