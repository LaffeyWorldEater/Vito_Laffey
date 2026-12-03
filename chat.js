(function () {
  'use strict';

  const API       = "https://d1-get-started.jajobinks480.workers.dev";
  const USER_KEY  = "user";
  const TOKEN_KEY = "token";
  const USERS_REGISTRY_KEY = "photo_chat_users";
  const MESSAGES_KEY       = "photo_chat_messages_v1";

  // ---------- Проверка сессии (только здесь и при явном выходе чистим) ----------
  const userRaw = localStorage.getItem(USER_KEY);
  if (!userRaw) { location.replace('reg.html#login'); return; }

  let me = null;
  try { me = JSON.parse(userRaw); } catch { me = null; }
  if (!me || (!me.username && !me.email)) {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(TOKEN_KEY);
    location.replace('reg.html#login');
    return;
  }

  // ---------- Утилиты ----------
  const $ = (id) => document.getElementById(id);
  const getMyId   = () => me.id ?? me.userId ?? me.user_id ?? null;
  const getUserId = (u) => u && (u.id ?? u.userId ?? u.user_id ?? null);
  const userKey   = (u) => String((u && (u.email || u.username)) || '').toLowerCase().trim();
  const peerKey   = (u) => {
    const id = getUserId(u);
    return id != null ? ('id:' + id) : ('k:' + userKey(u));
  };
  const myKey = () => {
    const id = getMyId();
    return id != null ? ('id:' + id) : ('k:' + userKey(me));
  };
  const convId = (a, b) => [a, b].sort().join('::');

  function escapeHtml(s) {
    const d = document.createElement('div');
    d.textContent = String(s);
    return d.innerHTML;
  }
  function formatTime(ts) {
    const d = new Date(ts);
    const now = new Date();
    const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return time;
    return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) + ', ' + time;
  }

  // ---------- API (без авто-logout!) ----------
  const authHeaders = () => ({
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + (localStorage.getItem(TOKEN_KEY) || '')
  });

  async function apiGet(path) {
    const res = await fetch(API + path, { headers: authHeaders() });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }
  async function apiPost(path, body) {
    const res = await fetch(API + path, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  // ---------- Локальный fallback ----------
  function getLocalUsers() {
    try {
      const arr = JSON.parse(localStorage.getItem(USERS_REGISTRY_KEY) || '[]');
      return arr.filter(x => userKey(x) !== userKey(me));
    } catch { return []; }
  }
  function getAllLocalMessages() {
    try { return JSON.parse(localStorage.getItem(MESSAGES_KEY) || '{}'); }
    catch { return {}; }
  }
  function getLocalMessages(peer) {
    return getAllLocalMessages()[convId(myKey(), peerKey(peer))] || [];
  }
  function appendLocalMessage(peer, msg) {
    const all = getAllLocalMessages();
    const id = convId(myKey(), peerKey(peer));
    (all[id] = all[id] || []).push(msg);
    localStorage.setItem(MESSAGES_KEY, JSON.stringify(all));
  }

  // ---------- Состояние ----------
  const state = {
    users: [],
    activeUser: null,
    searchQuery: '',
    pollTimer: null,
    lastJson: '',
    source: 'unknown' // 'backend' | 'local'
  };

  // ---------- DOM ----------
  const listEl     = $('user-list');
  const messagesEl = $('chat-messages');
  const headerEl   = $('chat-header');
  const inputEl    = $('chat-input');
  const sendBtn    = $('chat-send');
  const formEl     = $('chat-form');
  const searchEl   = $('user-search');
  const meNameEl   = $('me-name');

  // ---------- /api/me (только чтобы дотянуть me.id) ----------
  async function ensureMe() {
    if (getMyId()) return;
    try {
      const fresh = await apiGet('/api/me');
      me = { ...me, ...fresh };
      localStorage.setItem(USER_KEY, JSON.stringify(me));
    } catch (e) {
      // тихо: останемся в локальном режиме
      console.warn('ensureMe failed → local mode:', e.message);
    }
  }

  // ---------- Список пользователей: БД → fallback ----------
  async function loadUsers() {
    let backendUsers = null;
    try {
      const arr = await apiGet('/api/users');
      backendUsers = Array.isArray(arr) ? arr : (arr.users || []);
      state.source = 'backend';
    } catch (e) {
      console.warn('loadUsers: backend недоступен → local:', e.message);
      state.source = 'local';
    }

    const myId = getMyId() != null ? String(getMyId()) : null;
    if (backendUsers) {
      state.users = backendUsers.filter(u => {
        if (myId != null) return String(getUserId(u)) !== myId;
        return userKey(u) !== userKey(me);
      });
    } else {
      state.users = getLocalUsers();
    }
    renderUserList();
  }

  // ---------- Сообщения: БД → fallback ----------
  async function loadMessages(peer) {
    let msgs = null;
    if (state.source === 'backend' && getUserId(peer) != null && getMyId() != null) {
      try {
        const arr = await apiGet('/api/messages/' + encodeURIComponent(getUserId(peer)));
        msgs = Array.isArray(arr) ? arr : (arr.messages || []);
      } catch (e) {
        console.warn('loadMessages: backend → local:', e.message);
      }
    }

    if (!msgs) {
      msgs = getLocalMessages(peer).map(m => ({
        sender_id:   m.from === myKey() ? (getMyId()   ?? '__me__')   : (getUserId(peer) ?? '__them__'),
        receiver_id: m.from === myKey() ? (getUserId(peer) ?? '__them__') : (getMyId() ?? '__me__'),
        text: m.text,
        created_at: m.ts,
        _localFrom: m.from
      }));
    }

    const json = JSON.stringify(msgs);
    if (json === state.lastJson) return;
    state.lastJson = json;
    renderMessages(msgs, peer);
  }

  async function sendMessage(peer, text) {
    if (state.source === 'backend' && getUserId(peer) != null && getMyId() != null) {
      try {
        await apiPost('/api/messages', {
          receiver_id: parseInt(getUserId(peer), 10),
          text
        });
        state.lastJson = '';
        await loadMessages(peer);
        return;
      } catch (e) {
        console.warn('sendMessage: backend → local:', e.message);
      }
    }
    // Локальный режим
    appendLocalMessage(peer, {
      from: myKey(),
      fromName: me.username || me.email,
      text,
      ts: Date.now()
    });
    state.lastJson = '';
    await loadMessages(peer);
  }

  // ---------- Рендер списка ----------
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
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-user-btn';
      if (state.activeUser && peerKey(state.activeUser) === peerKey(u)) {
        btn.classList.add('active');
      }

      const name = u.username || u.email || 'Пользователь';
      btn.innerHTML =
        '<span class="chat-avatar">' + escapeHtml(name.charAt(0).toUpperCase()) + '</span>' +
        '<span class="chat-user-meta">' +
          '<span class="chat-user-name">' + escapeHtml(name) + '</span>' +
          (u.email && u.email !== u.username
            ? '<span class="chat-user-sub">' + escapeHtml(u.email) + '</span>'
            : '') +
        '</span>';

      btn.addEventListener('click', () => navigate(u));
      li.appendChild(btn);
      frag.appendChild(li);
    });
    listEl.appendChild(frag);
  }

  // ---------- Рендер сообщений ----------
  function renderMessages(msgs, peer) {
    messagesEl.innerHTML = '';
    if (!msgs.length) {
      messagesEl.innerHTML = '<p class="chat-empty">Сообщений пока нет. Напишите первым!</p>';
      return;
    }

    const myId  = getMyId()  != null ? String(getMyId())  : null;
    const othId = getUserId(peer) != null ? String(getUserId(peer)) : null;
    const myK   = myKey();

    const frag = document.createDocumentFragment();
    msgs.forEach(m => {
      const isMine = (m._localFrom != null)
        ? m._localFrom === myK
        : (myId != null && String(m.sender_id) === myId) ||
          (othId != null && String(m.sender_id) !== othId && myId == null);

      const div = document.createElement('div');
      div.className = 'chat-msg ' + (isMine ? 'mine' : 'theirs');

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

  // ---------- SPA routing по hash ----------
  function parseHash() {
  const m = location.hash.match(/^#\/u\/(.+)$/);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

function navigate(u) {
  const h = '#/u/' + encodeURIComponent(peerKey(u));
  if (location.hash === h) applyRoute();
  else location.hash = h;
}

  async function applyRoute() {
    const key = parseHash();
    if (!key) {
      state.activeUser = null;
      headerEl.textContent = 'Собеседник не выбран';
      inputEl.disabled = true;
      sendBtn.disabled = true;
      state.lastJson = '';
      messagesEl.innerHTML = '<p class="chat-empty">Выберите пользователя слева, чтобы начать общение.</p>';
      renderUserList();
      return;
    }

    const u = state.users.find(x => peerKey(x) === key);
    if (!u) {
      // возможно список ещё не загружен — попробуем после loadUsers
      state.activeUser = null;
      return;
    }

    state.activeUser = u;
    headerEl.textContent = u.username || u.email || 'Собеседник';
    inputEl.disabled = false;
    sendBtn.disabled = false;
    inputEl.focus();
    renderUserList();
    state.lastJson = '';
    await loadMessages(u);
  }

  window.addEventListener('hashchange', applyRoute);

  // ---------- События ----------
  formEl.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!state.activeUser) return;
    const text = inputEl.value.trim();
    if (!text) return;
    inputEl.value = '';
    sendMessage(state.activeUser, text);
  });

  searchEl.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderUserList();
  });

  document.querySelectorAll('a.logout').forEach(a => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      if (state.pollTimer) clearInterval(state.pollTimer);
      localStorage.removeItem(USER_KEY);
      localStorage.removeItem(TOKEN_KEY);
      location.href = 'reg.html#login';
    });
  });

  // ---------- Поллинг ----------
  function startPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(async () => {
      if (document.hidden || !state.activeUser) return;
      try { await loadMessages(state.activeUser); } catch {}
    }, 4000);
  }

  // ---------- Инициализация ----------
  async function init() {
    meNameEl.textContent = me.username || me.email || '—';
    await ensureMe();      // может дополнить me.id
    await loadUsers();     // backend | local
    await applyRoute();    // подхватить #/u/...
    startPolling();
  }
  init();
})();
