(() => {
  'use strict';

  const els = {
    toast: document.getElementById('toast'),
    authView: document.getElementById('auth-view'),
    authForm: document.getElementById('auth-form'),
    email: document.getElementById('email'),
    password: document.getElementById('password'),
    name: document.getElementById('name'),
    authError: document.getElementById('auth-error'),
    loginBtn: document.getElementById('login-btn'),
    registerBtn: document.getElementById('register-btn'),
    chatView: document.getElementById('chat-view'),
    onlineCount: document.getElementById('online-count'),
    onlineList: document.getElementById('online-list'),
    roomForm: document.getElementById('room-form'),
    roomInput: document.getElementById('room-input'),
    activeRoom: document.getElementById('active-room'),
    activeRoomName: document.getElementById('active-room-name'),
    leaveRoomBtn: document.getElementById('leave-room-btn'),
    currentUserName: document.getElementById('current-user-name'),
    currentUserRole: document.getElementById('current-user-role'),
    logoutBtn: document.getElementById('logout-btn'),
    globalTab: document.getElementById('global-tab'),
    roomTab: document.getElementById('room-tab'),
    connectionStatus: document.getElementById('connection-status'),
    messages: document.getElementById('messages'),
    messageForm: document.getElementById('message-form'),
    messageInput: document.getElementById('message-input'),
  };

  const state = {
    accessToken: null,
    user: null,
    socket: null,
    onlineUsers: new Map(),
    activeRoom: null,
    activeTab: 'global',
    globalMessages: [],
    roomMessages: [],
    authBusy: false,
    roomBusy: false,
    refreshing: null,
    authRetryUsed: false,
    lastError: { key: '', at: 0 },
    toastTimer: null,
  };

  const CONNECTION_LABELS = {
    online: 'в сети',
    connecting: 'подключение…',
    offline: 'нет соединения',
  };

  // ---------- Helpers ----------

  async function api(path, { method = 'GET', body } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (state.accessToken) headers.Authorization = `Bearer ${state.accessToken}`;

    let response;
    try {
      response = await fetch(path, {
        method,
        headers,
        credentials: 'same-origin',
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (networkError) {
      const error = new Error('Сервер недоступен. Проверьте, что он запущен.');
      error.status = 0;
      throw error;
    }

    let data = null;
    if (response.status !== 204) {
      try {
        data = await response.json();
      } catch (parseError) {
        data = null;
      }
    }

    if (!response.ok) {
      const message =
        (data && typeof data.error === 'string' && data.error) ||
        `Ошибка запроса (${response.status})`;
      const error = new Error(message);
      error.status = response.status;
      error.data = data;
      throw error;
    }

    return data;
  }

  function errorText(error) {
    if (error && Array.isArray(error.details) && error.details.length > 0) {
      return error.details[0];
    }
    return (error && error.message) || 'Неизвестная ошибка';
  }

  function showToast(message, type = 'error') {
    window.clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.dataset.type = type;
    els.toast.hidden = false;
    state.toastTimer = window.setTimeout(() => {
      els.toast.hidden = true;
    }, 4200);
  }

  // The server reports failures both via ack and via chat:error; collapse the
  // duplicate notification when both arrive for the same failure.
  function noticeError(error) {
    const payload = error || { message: 'Неизвестная ошибка' };
    const message = errorText(payload);
    const key = `${payload.code || ''}:${message}`;
    const now = Date.now();

    if (state.lastError.key === key && now - state.lastError.at < 700) {
      return;
    }

    state.lastError = { key, at: now };
    showToast(message, 'error');
  }

  function formatTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function setConnectionStatus(status, detail) {
    const label = CONNECTION_LABELS[status] || status;
    els.connectionStatus.className = `connection ${status}`;
    els.connectionStatus.textContent = detail ? `${label} · ${detail}` : label;
  }

  // ---------- Session ----------

  function refreshSession() {
    if (state.refreshing) return state.refreshing;

    state.refreshing = (async () => {
      try {
        const data = await api('/auth/refresh', { method: 'POST' });
        state.accessToken = data.accessToken;
        state.user = data.user;
        return data;
      } catch (error) {
        state.accessToken = null;
        return null;
      } finally {
        state.refreshing = null;
      }
    })();

    return state.refreshing;
  }

  function setAuthError(message) {
    els.authError.textContent = message || '';
    els.authError.hidden = !message;
  }

  function setAuthBusy(busy) {
    state.authBusy = busy;
    els.loginBtn.disabled = busy;
    els.registerBtn.disabled = busy;
    els.authForm.setAttribute('aria-busy', String(busy));
  }

  async function loginWith(email, password) {
    const data = await api('/auth/login', {
      method: 'POST',
      body: { email, password },
    });

    state.accessToken = data.accessToken;
    state.user = data.user;
    els.password.value = '';
    enterChat(data.user);
  }

  async function handleLogin() {
    if (state.authBusy) return;

    const email = els.email.value.trim().toLowerCase();
    const password = els.password.value;

    if (!email || !password) {
      setAuthError('Введите email и пароль.');
      return;
    }

    setAuthError('');
    setAuthBusy(true);
    try {
      await loginWith(email, password);
    } catch (error) {
      setAuthError(errorText(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleRegister() {
    if (state.authBusy) return;

    const email = els.email.value.trim().toLowerCase();
    const password = els.password.value;
    const name = els.name.value.trim();

    if (!email || !password) {
      setAuthError('Введите email и пароль.');
      return;
    }

    setAuthError('');
    setAuthBusy(true);
    try {
      const payload = { email, password };
      if (name) payload.name = name;

      await api('/auth/register', { method: 'POST', body: payload });
      await loginWith(email, password);
    } catch (error) {
      setAuthError(errorText(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    els.logoutBtn.disabled = true;
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch (error) {
      // Local logout still proceeds if the request failed.
    } finally {
      els.logoutBtn.disabled = false;
      showAuthView();
    }
  }

  function showAuthView(message) {
    disconnectSocket();

    state.accessToken = null;
    state.user = null;
    state.onlineUsers.clear();
    state.activeRoom = null;
    state.activeTab = 'global';
    state.globalMessages = [];
    state.roomMessages = [];
    state.roomBusy = false;

    els.chatView.hidden = true;
    els.authView.hidden = false;
    els.password.value = '';
    setAuthError(message || '');
  }

  function enterChat(user) {
    state.user = user;
    state.onlineUsers.clear();
    state.activeRoom = null;
    state.activeTab = 'global';
    state.globalMessages = [];
    state.roomMessages = [];
    state.roomBusy = false;
    state.authRetryUsed = false;
    state.lastError = { key: '', at: 0 };

    els.currentUserName.textContent = user.name;
    els.currentUserRole.textContent = `роль: ${user.role}`;
    els.roomInput.value = '';
    els.messageInput.value = '';
    els.authView.hidden = true;
    els.chatView.hidden = false;

    renderOnlineList();
    updateRoomUI();
    connectSocket();
  }

  // ---------- Socket.IO ----------

  function disconnectSocket() {
    const socket = state.socket;
    state.socket = null;

    if (socket) {
      socket.removeAllListeners();
      socket.disconnect();
    }
  }

  function connectSocket() {
    disconnectSocket();

    if (typeof window.io !== 'function') {
      setConnectionStatus('offline', 'клиент Socket.IO не загружен');
      return;
    }

    const socket = window.io({ auth: { token: state.accessToken } });
    state.socket = socket;
    state.authRetryUsed = false;
    setConnectionStatus('connecting');

    socket.on('connect', () => {
      state.authRetryUsed = false;
      setConnectionStatus('online');

      // After an automatic reconnect the server sees a new socket, so room
      // membership has to be restored and the missed history reloaded.
      if (state.activeRoom) {
        rejoinActiveRoom();
      }
    });

    socket.on('disconnect', (reason) => {
      state.onlineUsers.clear();
      renderOnlineList();

      if (reason === 'io server disconnect') {
        setConnectionStatus('offline', 'сервер разорвал соединение');
      } else {
        setConnectionStatus('offline', 'переподключение…');
      }
    });

    socket.on('connect_error', async (error) => {
      const code = error && error.data && error.data.code;

      if (code === 'UNAUTHORIZED') {
        if (state.authRetryUsed) {
          showAuthView('Сессия истекла. Войдите снова.');
          return;
        }

        state.authRetryUsed = true;
        setConnectionStatus('connecting');

        const session = await refreshSession();
        if (!session) {
          showAuthView('Сессия истекла. Войдите снова.');
          return;
        }

        if (state.socket !== socket) return;

        socket.auth = { token: session.accessToken };
        socket.connect();
        return;
      }

      setConnectionStatus('offline', 'сервер недоступен');
    });

    socket.on('users:online', (users) => {
      const list = Array.isArray(users) ? users : [];
      state.onlineUsers = new Map(list.map((user) => [user.id, user]));
      renderOnlineList();
    });

    socket.on('user:online', (user) => {
      if (!user) return;
      state.onlineUsers.set(user.id, user);
      renderOnlineList();
    });

    socket.on('user:offline', (user) => {
      if (!user) return;
      state.onlineUsers.delete(user.id);
      renderOnlineList();
    });

    socket.on('message:new', (message) => {
      if (!message) return;
      if (state.globalMessages.some((item) => item.id === message.id)) return;

      state.globalMessages.push(message);
      if (state.activeTab === 'global') {
        appendMessage(message);
      }
    });

    socket.on('room:message', (message) => {
      if (!message || !message.room || !state.activeRoom) return;
      if (message.room.id !== state.activeRoom.id) return;
      if (state.roomMessages.some((item) => item.id === message.id)) return;

      state.roomMessages.push(message);
      if (state.activeTab === 'room') {
        appendMessage(message);
      }
    });

    socket.on('chat:error', (payload) => {
      if (payload && payload.error) {
        noticeError(payload.error);
      }
    });
  }

  function emitWithAck(event, payload) {
    return new Promise((resolve, reject) => {
      const socket = state.socket;

      if (!socket || !socket.connected) {
        reject(new Error('Нет соединения с сервером.'));
        return;
      }

      socket.timeout(6000).emit(event, payload, (timeoutError, response) => {
        if (timeoutError) {
          reject(new Error('Сервер не ответил вовремя.'));
          return;
        }
        resolve(response);
      });
    });
  }

  async function handleRoomJoin(event) {
    event.preventDefault();
    if (state.roomBusy) return;

    const name = els.roomInput.value.trim().toLowerCase();

    if (!name) {
      showToast('Введите название комнаты.', 'info');
      els.roomInput.focus();
      return;
    }

    if (!/^[a-z0-9_-]+$/.test(name)) {
      showToast('Название комнаты: латиница, цифры, «_» и «-».', 'info');
      return;
    }

    if (state.activeRoom && state.activeRoom.name === name) {
      els.roomInput.value = '';
      setTab('room');
      return;
    }

    state.roomBusy = true;
    try {
      if (state.activeRoom) {
        const previousName = state.activeRoom.name;
        state.activeRoom = null;
        state.roomMessages = [];
        refreshTabs();
        renderMessages();

        try {
          await emitWithAck('room:leave', { room: previousName });
        } catch (leaveError) {
          // If the socket is down, the join below reports the connection error.
        }
      }

      const response = await emitWithAck('room:join', { room: name });

      if (!response || !response.ok) {
        noticeError(
          response && response.error
            ? response.error
            : { message: 'Не удалось войти в комнату.' }
        );
        return;
      }

      state.activeRoom = response.room;
      state.roomMessages = Array.isArray(response.history)
        ? response.history.slice()
        : [];
      state.activeTab = 'room';
      els.roomInput.value = '';
      updateRoomUI();
      els.messageInput.focus();
    } catch (error) {
      noticeError({ message: error.message });
    } finally {
      state.roomBusy = false;
    }
  }

  async function handleRoomLeave() {
    if (!state.activeRoom || state.roomBusy) return;

    state.roomBusy = true;
    const roomName = state.activeRoom.name;

    try {
      if (state.socket && state.socket.connected) {
        const response = await emitWithAck('room:leave', { room: roomName });
        if (response && response.ok === false) {
          noticeError(response.error);
        }
      }
    } catch (error) {
      noticeError({ message: error.message });
    } finally {
      state.activeRoom = null;
      state.roomMessages = [];
      state.roomBusy = false;
      updateRoomUI();
      showToast(`Вы вышли из комнаты #${roomName}.`, 'info');
    }
  }

  async function rejoinActiveRoom() {
    const room = state.activeRoom;
    if (!room) return;

    try {
      const response = await emitWithAck('room:join', { room: room.name });
      if (!response || !response.ok) return;

      // Ignore a late ack if the user already switched/left the room.
      if (!state.activeRoom || state.activeRoom.name !== room.name) return;

      state.activeRoom = response.room;
      state.roomMessages = Array.isArray(response.history)
        ? response.history.slice()
        : [];
      updateRoomUI();
    } catch (error) {
      // The next reconnect will try again.
    }
  }

  async function handleMessageSubmit(event) {
    event.preventDefault();

    const content = els.messageInput.value.trim();
    if (!content) return;

    if (state.activeTab === 'room' && !state.activeRoom) {
      setTab('global');
      return;
    }

    if (!state.socket || !state.socket.connected) {
      noticeError({ message: 'Нет соединения с сервером.' });
      return;
    }

    const isRoom = state.activeTab === 'room';
    const eventName = isRoom ? 'room:message' : 'message:send';
    const payload = isRoom
      ? { room: state.activeRoom.name, content }
      : { content };

    els.messageInput.value = '';

    try {
      const response = await emitWithAck(eventName, payload);
      if (!response || !response.ok) {
        if (!els.messageInput.value) els.messageInput.value = content;
        noticeError(
          response && response.error
            ? response.error
            : { message: 'Не удалось отправить сообщение.' }
        );
      }
    } catch (error) {
      if (!els.messageInput.value) els.messageInput.value = content;
      noticeError({ message: error.message });
    }
  }

  // ---------- Rendering ----------

  function renderOnlineList() {
    const users = [...state.onlineUsers.values()].sort((a, b) => a.id - b.id);
    els.onlineCount.textContent = String(users.length);
    els.onlineList.replaceChildren();

    if (users.length === 0) {
      const placeholder = document.createElement('li');
      placeholder.className = 'placeholder';
      placeholder.textContent = 'Ожидание подключения…';
      els.onlineList.append(placeholder);
      return;
    }

    for (const user of users) {
      const item = document.createElement('li');
      item.className = 'online-user';

      const dot = document.createElement('span');
      dot.className = 'online-dot';
      dot.setAttribute('aria-hidden', 'true');

      const name = document.createElement('span');
      name.className = 'online-name';
      const isSelf = state.user && user.id === state.user.id;
      name.textContent = isSelf ? `${user.name} (вы)` : user.name;
      name.title = name.textContent;

      const role = document.createElement('span');
      role.className = 'role-pill';
      role.textContent = user.role;

      item.append(dot, name, role);
      els.onlineList.append(item);
    }
  }

  function refreshTabs() {
    if (!state.activeRoom && state.activeTab === 'room') {
      state.activeTab = 'global';
    }

    const isRoom = state.activeTab === 'room';

    els.roomTab.disabled = !state.activeRoom;
    els.roomTab.textContent = state.activeRoom
      ? `# ${state.activeRoom.name}`
      : 'Комната';
    els.globalTab.classList.toggle('active', !isRoom);
    els.roomTab.classList.toggle('active', isRoom);
    els.globalTab.setAttribute('aria-selected', String(!isRoom));
    els.roomTab.setAttribute('aria-selected', String(isRoom));
    els.messageInput.placeholder = isRoom
      ? `Сообщение в комнату #${state.activeRoom.name}`
      : 'Сообщение в общий чат…';
  }

  function updateRoomUI() {
    els.activeRoom.hidden = !state.activeRoom;
    if (state.activeRoom) {
      els.activeRoomName.textContent = `# ${state.activeRoom.name}`;
    }
    refreshTabs();
    renderMessages();
  }

  function setTab(tab) {
    if (tab === 'room' && !state.activeRoom) return;
    state.activeTab = tab;
    refreshTabs();
    renderMessages();
  }

  function createMessageElement(message) {
    const author = message.author || { id: null, name: 'Неизвестный', role: '' };
    const own = Boolean(state.user && author.id === state.user.id);

    const article = document.createElement('article');
    article.className = own ? 'message own' : 'message';

    const meta = document.createElement('div');
    meta.className = 'message-meta';

    const name = document.createElement('strong');
    name.textContent = author.name;

    meta.append(name);

    if (author.role) {
      const role = document.createElement('span');
      role.className = 'role-pill';
      role.textContent = author.role;
      meta.append(role);
    }

    const time = document.createElement('time');
    time.dateTime = message.createdAt;
    time.textContent = formatTime(message.createdAt);
    meta.append(time);

    const bubble = document.createElement('p');
    bubble.className = 'message-bubble';
    bubble.textContent = message.content;

    article.append(meta, bubble);
    return article;
  }

  function renderMessages() {
    const list =
      state.activeTab === 'room' ? state.roomMessages : state.globalMessages;
    els.messages.replaceChildren();

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent =
        state.activeTab === 'room'
          ? `В комнате #${state.activeRoom.name} пока нет сообщений. Напишите первым!`
          : 'В общем чате пока тихо. Напишите первое сообщение — его увидят все онлайн-пользователи.';
      els.messages.append(empty);
      return;
    }

    for (const message of list) {
      els.messages.append(createMessageElement(message));
    }
    els.messages.scrollTop = els.messages.scrollHeight;
  }

  function appendMessage(message) {
    const empty = els.messages.querySelector('.empty-state');
    if (empty) empty.remove();

    els.messages.append(createMessageElement(message));
    els.messages.scrollTop = els.messages.scrollHeight;
  }

  // ---------- Events & bootstrap ----------

  function bindEvents() {
    els.authForm.addEventListener('submit', (event) => {
      event.preventDefault();
      handleLogin();
    });
    els.registerBtn.addEventListener('click', handleRegister);
    els.authForm.addEventListener('input', () => setAuthError(''));

    els.roomForm.addEventListener('submit', handleRoomJoin);
    els.leaveRoomBtn.addEventListener('click', handleRoomLeave);
    els.globalTab.addEventListener('click', () => setTab('global'));
    els.roomTab.addEventListener('click', () => setTab('room'));
    els.messageForm.addEventListener('submit', handleMessageSubmit);
    els.logoutBtn.addEventListener('click', handleLogout);
  }

  async function init() {
    bindEvents();
    setAuthBusy(true);

    // The refresh token lives in an httpOnly cookie, so a page reload can
    // restore the session without ever storing tokens in localStorage.
    const session = await refreshSession();

    setAuthBusy(false);
    if (session && session.user) {
      enterChat(session.user);
    } else {
      showAuthView();
    }
  }

  init();
})();
