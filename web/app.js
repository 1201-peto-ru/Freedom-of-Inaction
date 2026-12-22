const messageEl = document.getElementById('message');
let csrfToken = '';
let me = null;

function showMessage(text) {
  messageEl.textContent = text || '';
}

async function loadCsrf() {
  const res = await fetch('/api/v1/auth/csrf', { credentials: 'include' });
  const data = await res.json();
  csrfToken = data.csrfToken;
}

async function api(method, path, body, retry = true) {
  if (!csrfToken && method !== 'GET') await loadCsrf();
  const res = await fetch(path, {
    method,
    credentials: 'include',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(csrfToken ? { 'x-csrf-token': csrfToken } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return { ok: true, data: null };
  let data = null;
  try { data = await res.json(); } catch { /* 本文なし */ }
  if (res.status === 403 && data?.error?.code === 'csrf_failed' && retry) {
    await loadCsrf();
    return api(method, path, body, false);
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message || `エラー (${res.status})`);
    err.status = res.status;
    err.code = data?.error?.code;
    throw err;
  }
  return { ok: true, data };
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of children) node.append(child);
  return node;
}

function renderAuth() {
  document.getElementById('auth-section').hidden = Boolean(me);
  document.getElementById('app-section').hidden = !me;
  document.getElementById('session-state').textContent = me
    ? `ログイン中: ${me.displayName} (@${me.handle})`
    : 'ログインしていません';

  if (me) {
    const form = document.getElementById('profile-form');
    document.getElementById('me-handle').textContent = me.handle;
    form.displayName.value = me.displayName;
    form.bio.value = me.bio;
    form.skills.value = (me.skills || []).join(', ');
    form.profileVisibility.value = me.profileVisibility;
    form.presenceVisibility.value = me.presenceVisibility;
    loadFriends();
    loadCatalog();
  }
}

async function loadOAuthProviders() {
  const box = document.getElementById('oauth-buttons');
  box.textContent = '';
  try {
    const { providers } = (await api('GET', '/api/v1/auth/oauth-providers')).data;
    for (const p of providers) {
      const label = { google: 'Google', github: 'GitHub', discord: 'Discord', apple: 'Apple' }[p.provider];
      if (p.configured) {
        box.append(el('a', { href: `/api/v1/auth/oauth/${p.provider}/start`, textContent: `${label} でログイン` }));
      } else {
        const s = el('span', { className: 'muted', textContent: `${label}（未設定）` });
        box.append(s);
      }
    }
  } catch { /* 一覧が取れなくてもメールログインは使える */ }
}

async function refreshSession() {
  const { data } = await api('GET', '/api/v1/auth/session');
  me = data.user;
  renderAuth();
}

async function loadFriends() {
  const { data } = await api('GET', '/api/v1/friends');
  const incoming = document.getElementById('incoming-list');
  const friends = document.getElementById('friends-list');
  const outgoing = document.getElementById('outgoing-list');
  incoming.textContent = '';
  friends.textContent = '';
  outgoing.textContent = '';

  for (const u of data.incoming) {
    const btn = el('button', { type: 'button', textContent: '承認' });
    btn.addEventListener('click', async () => {
      try {
        await api('POST', `/api/v1/friends/requests/${u.requestId}/accept`);
        showMessage(`${u.displayName} さんの申請を承認しました`);
        loadFriends();
      } catch (e) { showMessage(e.message); }
    });
    incoming.append(el('li', {}, [el('span', { textContent: `${u.displayName} (@${u.handle})` }), btn]));
  }
  if (!data.incoming.length) incoming.append(el('li', { className: 'muted', textContent: 'ありません' }));

  for (const u of data.friends) {
    const removeBtn = el('button', { type: 'button', className: 'secondary', textContent: '解除' });
    removeBtn.addEventListener('click', async () => {
      try {
        await api('DELETE', `/api/v1/friends/${u.friendshipId}`);
        showMessage(`${u.displayName} さんとのフレンドを解除しました`);
        loadFriends();
      } catch (e) { showMessage(e.message); }
    });
    const blockBtn = el('button', { type: 'button', className: 'secondary', textContent: 'ブロック' });
    blockBtn.addEventListener('click', async () => {
      if (!confirm(`${u.displayName} さんをブロックしますか？`)) return;
      try {
        await api('POST', `/api/v1/users/${u.id}/block`);
        showMessage(`${u.displayName} さんをブロックしました`);
        loadFriends();
      } catch (e) { showMessage(e.message); }
    });
    friends.append(el('li', {}, [
      el('span', { textContent: `${u.displayName} (@${u.handle})` }),
      el('span', {}, [removeBtn, document.createTextNode(' '), blockBtn]),
    ]));
  }
  if (!data.friends.length) friends.append(el('li', { className: 'muted', textContent: 'まだいません' }));

  for (const u of data.outgoing) {
    outgoing.append(el('li', {}, [el('span', { textContent: `${u.displayName} (@${u.handle})` }), el('span', { className: 'muted', textContent: '返事待ち' })]));
  }
  if (!data.outgoing.length) outgoing.append(el('li', { className: 'muted', textContent: 'ありません' }));
}

let avatarCatalog = null;

async function loadCatalog() {
  try {
    const { data } = await api('GET', '/api/v1/world/catalog');
    avatarCatalog = data;
    for (const slot of ['hair', 'outfit', 'color', 'accessory']) {
      const select = document.getElementById(`avatar-${slot}`);
      select.textContent = '';
      for (const item of data.items.filter((i) => i.kind === slot)) {
        const option = el('option', {
          value: item.assetKey,
          textContent: item.owned ? item.name : `${item.name}（未購入・第9段階）`,
        });
        if (!item.owned) option.disabled = true;
        select.append(option);
      }
      select.value = data.avatar[slot];
    }
  } catch { /* カタログが取れなくても他の機能は使える */ }
}

document.getElementById('avatar-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  try {
    const { data } = await api('PUT', '/api/v1/avatar', {
      hair: form.hair.value,
      outfit: form.outfit.value,
      color: form.color.value,
      accessory: form.accessory.value,
    });
    me.avatar = data.avatar;
    showMessage('アバターを保存しました');
    loadCatalog();
  } catch (e) { showMessage(e.message); }
});

document.getElementById('login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  try {
    const { data } = await api('POST', '/api/v1/auth/login', { email: form.email.value, password: form.password.value });
    me = data.user;
    form.reset();
    showMessage('ログインしました');
    renderAuth();
  } catch (e) { showMessage(e.message); }
});

document.getElementById('register-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  try {
    const { data } = await api('POST', '/api/v1/auth/register', {
      email: form.email.value,
      password: form.password.value,
      handle: form.handle.value,
      displayName: form.displayName.value,
    });
    me = data.user;
    form.reset();
    showMessage('登録しました');
    renderAuth();
  } catch (e) { showMessage(e.message); }
});

document.getElementById('logout-button').addEventListener('click', async () => {
  try {
    await api('POST', '/api/v1/auth/logout');
    me = null;
    showMessage('ログアウトしました');
    renderAuth();
  } catch (e) { showMessage(e.message); }
});

document.getElementById('profile-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  try {
    const { data } = await api('PATCH', '/api/v1/me', {
      displayName: form.displayName.value,
      bio: form.bio.value,
      skills: form.skills.value.split(',').map((s) => s.trim()).filter(Boolean),
      profileVisibility: form.profileVisibility.value,
      presenceVisibility: form.presenceVisibility.value,
    });
    me = data.user;
    showMessage('保存しました');
    renderAuth();
  } catch (e) { showMessage(e.message); }
});

document.getElementById('friend-request-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  try {
    const { data } = await api('POST', '/api/v1/friends/requests', { handle: form.handle.value });
    form.reset();
    showMessage(data.status === 'accepted' ? 'フレンドになりました' : '申請を送りました');
    loadFriends();
  } catch (e) { showMessage(e.message); }
});

document.getElementById('view-profile-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  const view = document.getElementById('profile-view');
  view.hidden = false;
  try {
    const { data } = await api('GET', `/api/v1/users/${encodeURIComponent(form.handle.value)}`);
    view.textContent = JSON.stringify(data, null, 2);
  } catch (e) {
    view.textContent = e.status === 404 ? '見つかりません（公開範囲が限定されているか、存在しません）' : e.message;
  }
});

(async () => {
  try {
    await loadCsrf();
    await refreshSession();
    if (!me) await loadOAuthProviders();
  } catch (e) {
    showMessage(e.message);
  }
  const params = new URLSearchParams(location.search);
  if (params.get('oauth_error')) showMessage(`ログインできませんでした (${params.get('oauth_error')})`);
})();
