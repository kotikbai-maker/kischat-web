/* KisChat Beta 9.0 — UI enhancements (menus, tabs, favorites, shortcuts).
   Runs after all inline scripts. Only adds behaviour; never removes existing API calls. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const on = (el, ev, fn, opts) => el && el.addEventListener(ev, fn, opts);
  const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const kischatCurrentUserId = () => { try { return (typeof user !== 'undefined' && user && user.id) ? String(user.id) : ''; } catch (e) { return ''; } };
  const kischatCoins = (n) => Number(n || 0).toLocaleString('ru-RU') + ' KisCoins';

  // One confirmation gate for every purchase in the app. Tests stub window.confirm.
  function kischatConfirmPurchase(message) {
    const text = String(message || 'Подтвердить покупку?');
    try {
      if (typeof window.confirm === 'function') return !!window.confirm(text);
    } catch (e) { console.warn('confirm', e); }
    return true;
  }
  window.kischatConfirmPurchase = kischatConfirmPurchase;

  /* ---------------------------------------------------------------- auth */
  const pwToggle = $('passwordToggle');
  on(pwToggle, 'click', () => {
    const input = $('password');
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    pwToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    pwToggle.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
    const use = pwToggle.querySelector('use');
    if (use) use.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
    input.focus();
  });

  /* ------------------------------------------------------- search block */
  function syncSearchBlock() {
    const input = $('search');
    const block = $('searchResultsBlock');
    if (!input || !block) return;
    block.classList.toggle('hidden', input.value.trim().length === 0);
  }
  const baseRenderPeople = renderPeople;
  renderPeople = function (rows) {
    baseRenderPeople(rows);
    syncSearchBlock();
  };
  on($('search'), 'input', syncSearchBlock);
  on($('search'), 'keydown', (e) => {
    if (e.key === 'Escape' && $('search').value) {
      e.stopPropagation();
      $('search').value = '';
      $('search').dispatchEvent(new Event('input', { bubbles: true }));
      $('search').blur();
    }
  });
  syncSearchBlock();

  /* search: users found by any owned collectible username, merged into normal search */
  if (typeof searchUsers === 'function') {
    const kisRenderPeopleWithAlias = renderPeople;
    renderPeople = function (rows) {
      kisRenderPeopleWithAlias(rows);
      const host = $('people');
      if (!host || !Array.isArray(rows)) return;
      const lines = host.querySelectorAll('.user-list-row');
      rows.forEach((p, i) => {
        const line = lines[i];
        if (!line || !p) return;
        const nicks = Array.isArray(p.kis_matched_usernames) ? p.kis_matched_usernames.filter(Boolean) : [];
        if (!nicks.length) return;
        const small = document.createElement('small');
        small.className = 'user-alias-line';
        small.textContent = (nicks.length > 1 ? 'Коллекционные ники: ' : 'Коллекционный ник: ')
          + nicks.map((u) => '@' + String(u).replace(/^@+/, '')).join(', ');
        const person = line.querySelector('.person');
        const spans = person ? person.querySelectorAll(':scope > span') : [];
        const wrap = spans.length ? spans[spans.length - 1] : person;
        if (wrap) wrap.append(small);
      });
    };
    searchUsers = async function (q, token) {
      try {
        if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
        const call = (name) => Promise.resolve()
          .then(() => db.rpc(name, { p_query: q }))
          .catch((e) => ({ error: e || new Error('Ошибка поиска.') }));
        const [baseRes, nickRes] = await Promise.all([
          call('search_kischat_users'),
          call('search_kischat_collectible_users')
        ]);
        if (token !== searchToken) return;
        const baseRows = (baseRes && !baseRes.error) ? (Array.isArray(baseRes.data) ? baseRes.data : []) : null;
        const nickRows = (nickRes && !nickRes.error && Array.isArray(nickRes.data)) ? nickRes.data : [];
        if (baseRows === null && !nickRows.length) {
          throw (baseRes && baseRes.error) || (nickRes && nickRes.error) || new Error('Ошибка поиска.');
        }
        const merged = [];
        const byId = new Map();
        const add = (row) => {
          if (!row || !row.id) return null;
          const key = String(row.id);
          if (byId.has(key)) return byId.get(key);
          const copy = Object.assign({}, row);
          merged.push(copy);
          byId.set(key, copy);
          return copy;
        };
        (baseRows || []).forEach(add);
        nickRows.forEach((row) => {
          if (!row || !row.id) return;
          const target = add(row);
          const nicks = Array.isArray(row.matched_usernames) ? row.matched_usernames.filter(Boolean) : [];
          if (target && nicks.length) target.kis_matched_usernames = nicks.slice();
        });
        peopleCache = await loadBadges(merged);
        if (token === searchToken) renderPeople(peopleCache);
      } catch (e) {
        if (token === searchToken) {
          const host = $('people');
          if (host) host.textContent = 'Ошибка поиска: ' + (e && e.message ? e.message : e);
        }
      }
    };
  }

  document.addEventListener('keydown', (e) => {
    const app = $('appView');
    if (!app || app.classList.contains('hidden')) return;
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
      e.preventDefault();
      $('search')?.focus();
      $('search')?.select();
    }
  });

  on($('refreshChatsBtn'), 'click', async () => {
    const btn = $('refreshChatsBtn');
    btn.classList.add('spinning');
    try { if (typeof refreshChatList === 'function') await refreshChatList(); } catch (err) { console.warn(err); }
    setTimeout(() => btn.classList.remove('spinning'), 600);
  });

  /* --------------------------------------------------- settings: tabs */
  const TAB_ICONS = { profile: 'i-user', usernames: 'i-crown', avatar: 'i-image', coins: 'i-coin', plus: 'i-sparkles', look: 'i-snow', notifications: 'i-bell', account: 'i-switch', owner: 'i-crown', market: 'i-cart' };
  const TAB_LABELS = { profile: 'Профиль', usernames: 'Ники', avatar: 'Аватар и рамки', coins: 'KisCoins', plus: 'KisChat Plus', look: 'Оформление', notifications: 'Уведомления', account: 'Аккаунты', owner: 'Владелец', market: 'Маркетплейс' };
  const TAB_ORDER = ['profile', 'usernames', 'avatar', 'coins', 'plus', 'look', 'notifications', 'account', 'market', 'owner'];
  let currentTab = 'profile';
  const tabsHost = $('settingsTabs');
  const sectionsHost = $('settingsContent');

  function sectionTab(sec) {
    const h = sec.querySelector('h3');
    const title = (h ? h.textContent : '').toLowerCase();
    if (sec.id === 'ownerSection') return 'owner';
    if (sec.id === 'usernameMarketSection') return 'usernames';
    if (sec.id === 'limitedMarketSection') return 'market';
    if (sec.id === 'selfGiftsSection') return 'profile';
    if (sec.id === 'customTagSection') return 'profile';
    if (title.includes('коллекционные ники')) return 'usernames';
    if (title.includes('маркетплейс')) return 'market';
    if (title.includes('мои подарки')) return 'profile';
    if (title.includes('профиль')) return 'profile';
    if (title.includes('аватар')) return 'avatar';
    if (title.includes('рамки')) return 'avatar';
    if (title.includes('kiscoins')) return 'coins';
    if (title.includes('plus')) return 'plus';
    if (title.includes('зимнее')) return 'look';
    if (title.includes('уведомления')) return 'notifications';
    if (title.includes('аккаунт')) return 'account';
    return 'profile';
  }

  function settingsSections() {
    return sectionsHost ? Array.from(sectionsHost.querySelectorAll(':scope > .settings-section')) : [];
  }

  function ownerVisible() {
    const o = $('ownerTools');
    return !!o && !o.classList.contains('hidden');
  }

  function ensureEmptyNode() {
    let empty = $('settingsEmpty');
    if (!empty && sectionsHost) {
      empty = document.createElement('div');
      empty.id = 'settingsEmpty';
      empty.className = 'settings-empty hidden';
      empty.textContent = 'Ничего не найдено. Попробуй другой запрос.';
      sectionsHost.appendChild(empty);
    }
    return empty;
  }

  function tagSections() {
    settingsSections().forEach((sec) => { sec.dataset.tab = sectionTab(sec); });
  }

  function buildTabs(active) {
    if (!tabsHost) return;
    tagSections();
    if (!active) active = currentTab;
    const present = new Set(settingsSections().map((s) => s.dataset.tab));
    const visible = TAB_ORDER.filter((id) => present.has(id) && (id !== 'owner' || ownerVisible()));
    if (!visible.includes(active)) active = visible[0] || 'profile';
    currentTab = active;
    tabsHost.innerHTML = '';
    visible.forEach((id) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-tab' + (id === currentTab ? ' active' : '');
      btn.dataset.tab = id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', id === currentTab ? 'true' : 'false');
      btn.innerHTML = '<svg class="ic"><use href="#' + TAB_ICONS[id] + '"/></svg><span>' + TAB_LABELS[id] + '</span>' + (id === 'owner' ? '<span class="tab-badge">владелец</span>' : '');
      btn.addEventListener('click', () => {
        const search = $('settingsSearch');
        if (search && search.value) search.value = '';
        applyTab(id);
      });
      tabsHost.appendChild(btn);
    });
  }

  function applyTab(id) {
    tagSections();
    currentTab = id;
    if (!tabsHost) return;
    tabsHost.querySelectorAll('.settings-tab').forEach((b) => {
      const active = b.dataset.tab === id;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    settingsSections().forEach((sec) => {
      sec.classList.toggle('tab-hidden', sec.dataset.tab !== id);
      sec.classList.remove('search-hidden', 'search-hit');
    });
    ensureEmptyNode()?.classList.add('hidden');
  }

  function applySettingsSearch(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) { applyTab(currentTab); return; }
    let hits = 0;
    settingsSections().forEach((sec) => {
      const match = sec.textContent.toLowerCase().includes(q);
      sec.classList.toggle('search-hidden', !match);
      sec.classList.remove('tab-hidden');
      sec.classList.toggle('search-hit', match);
      if (match) hits++;
    });
    const empty = ensureEmptyNode();
    if (empty) empty.classList.toggle('hidden', hits > 0);
  }
  on($('settingsSearch'), 'input', (e) => applySettingsSearch(e.target.value));
  on($('settingsSearch'), 'keydown', (e) => { if (e.key === 'Escape' && e.target.value) { e.stopPropagation(); e.target.value = ''; applySettingsSearch(''); } });

  function refreshSettingsUI(preferredTab) {
    tagSections();
    buildTabs(preferredTab || currentTab);
    const search = $('settingsSearch');
    if (search && search.value.trim()) applySettingsSearch(search.value);
    else applyTab(currentTab);
  }

  /* Rebuild tabs whenever the modal opens or new sections appear. */
  on($('openSettings'), 'click', () => { refreshSettingsUI(); loadCoinBuyLink({ syncInput: true, report: true }); if (ownerVisible()) { loadCoinKeys(); loadLimitedAdmin(); if (typeof window.__kisLoadUsernameAdmin === 'function') window.__kisLoadUsernameAdmin(); } refreshLimitedGifts({ report: true }); if (typeof window.__kisLoadUsernames === 'function') window.__kisLoadUsernames(); if (typeof window.__kisRefreshGiftStatus === 'function') window.__kisRefreshGiftStatus(); });
  on($('settingsOverlay'), 'click', (e) => { if (e.target === $('settingsOverlay')) { if ($('settingsSearch')) $('settingsSearch').value = ''; } });
  on($('closeSettings'), 'click', () => { if ($('settingsSearch')) $('settingsSearch').value = ''; });

  on($('upsellOpenSettings'), 'click', () => {
    refreshSettingsUI('plus');
    setTimeout(() => $('plusKeyInput')?.focus(), 30);
  });

  const plusCard = $('plusCard');
  if (plusCard) {
    const openPlus = () => { if (typeof openSettings === 'function') openSettings(); refreshSettingsUI('plus'); };
    on(plusCard, 'click', openPlus);
    on(plusCard, 'keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPlus(); } });
  }

  if (sectionsHost) {
    let scheduled = false;
    const mo = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => { scheduled = false; refreshSettingsUI(); });
    });
    mo.observe(sectionsHost, { childList: true });
    const ownerBox = $('ownerTools');
    if (ownerBox) {
      new MutationObserver(() => {
        refreshSettingsUI();
        if (ownerVisible()) { loadCoinKeys(); loadCoinBuyLink({ syncInput: true }); loadLimitedAdmin(); if (typeof window.__kisLoadUsernameAdmin === 'function') window.__kisLoadUsernameAdmin(); }
      }).observe(ownerBox, { attributes: true, attributeFilter: ['class'] });
    }
  }
  refreshSettingsUI('profile');

  /* --------------------------------------------------- promo keys (KisCoins) */
  function rpcErrorMessage(err, migrationFile) {
    const msg = String((err && (err.message || err.error_description || err.hint)) || err || '');
    const code = err && err.code;
    if (code === 'PGRST202' || /could not find the function|schema cache/i.test(msg)) {
      return 'Сервер ещё не обновлён. Владельцу нужно один раз выполнить migrations/' + (migrationFile || '005_kischat_coin_keys.sql') + ' в Supabase SQL Editor.';
    }
    if (code === '42501' || /permission denied/i.test(msg)) {
      return 'Недостаточно прав для этого действия.';
    }
    return msg || 'Не получилось. Попробуй ещё раз.';
  }

  function setStatus(el, text, kind) {
    if (!el) return;
    el.textContent = text || '';
    el.classList.remove('ok', 'error');
    if (kind === 'ok') el.classList.add('ok');
    if (kind === 'error') el.classList.add('error');
  }

  const coinKeyInput = $('coinKeyInput');
  const activateCoinKeyBtn = $('activateCoinKey');
  async function activateCoinKey() {
    const input = $('coinKeyInput');
    const status = $('coinKeyStatus');
    if (!input || !activateCoinKeyBtn) return;
    const raw = input.value.trim();
    if (!raw) {
      setStatus(status, 'Введи промокод.', 'error');
      input.focus();
      return;
    }
    activateCoinKeyBtn.disabled = true;
    setStatus(status, 'Активируем промокод…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('activate_kischat_coin_key', { p_key: raw });
      if (r.error) throw r.error;
      const data = r.data || {};
      const amount = Number(data.amount || 0);
      const balance = data.balance != null ? Number(data.balance) : null;
      let text = 'Промокод активирован: +' + amount.toLocaleString('ru-RU') + ' KisCoins.';
      if (balance != null) text += ' Баланс: ' + balance.toLocaleString('ru-RU') + ' KisCoins.';
      setStatus(status, text, 'ok');
      input.value = '';
      if (typeof showSystemNotice === 'function') showSystemNotice('Промокод активирован: +' + amount.toLocaleString('ru-RU') + ' KisCoins 🎁');
      if (typeof launchConfetti === 'function') launchConfetti();
      if (typeof refreshEconomyUI === 'function') { try { await refreshEconomyUI(); } catch (e) { console.warn(e); } }
    } catch (e) {
      setStatus(status, rpcErrorMessage(e), 'error');
    } finally {
      activateCoinKeyBtn.disabled = false;
    }
  }
  on(activateCoinKeyBtn, 'click', activateCoinKey);
  on(coinKeyInput, 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); activateCoinKey(); } });
  on(coinKeyInput, 'input', () => {
    const status = $('coinKeyStatus');
    if (status && status.classList.contains('error')) setStatus(status, '', '');
  });

  let lastCreatedCoinKeys = [];
  const coinKeyStatusLabels = { active: 'Активен', used: 'Использован', revoked: 'Отозван' };

  function formatKeyDate(v) {
    if (!v) return '';
    const d = new Date(v);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  async function loadCoinKeys() {
    const list = $('coinKeyList');
    if (!list) return;
    if (typeof db === 'undefined' || !db) return;
    list.innerHTML = '<div class="coin-key-empty">Загрузка промокодов…</div>';
    try {
      const r = await db.rpc('list_kischat_coin_keys');
      if (r.error) throw r.error;
      const rows = Array.isArray(r.data) ? r.data : [];
      list.innerHTML = '';
      if (!rows.length) {
        list.innerHTML = '<div class="coin-key-empty">Промокодов пока нет. Создай первый выше.</div>';
        return;
      }
      rows.forEach((row) => {
        const item = document.createElement('div');
        item.className = 'coin-key-row';
        const main = document.createElement('div');
        main.className = 'coin-key-main';
        const code = document.createElement('b');
        code.className = 'coin-key-code';
        code.textContent = row.hint || 'KISCOIN-••••';
        const meta = document.createElement('small');
        const parts = [Number(row.amount || 0).toLocaleString('ru-RU') + ' KisCoins', 'создан ' + formatKeyDate(row.created_at)];
        if (row.used_at) parts.push('использован ' + formatKeyDate(row.used_at) + (row.used_by_username ? ' · ' + row.used_by_username : ''));
        if (row.revoked_at) parts.push('отозван ' + formatKeyDate(row.revoked_at));
        meta.textContent = parts.filter(Boolean).join(' · ');
        main.append(code, meta);
        const badge = document.createElement('span');
        const st = row.status || (row.revoked_at ? 'revoked' : row.used_at ? 'used' : 'active');
        badge.className = 'coin-key-badge ' + st;
        badge.textContent = coinKeyStatusLabels[st] || st;
        item.append(main, badge);
        if (st === 'active' && row.id) {
          const revoke = document.createElement('button');
          revoke.type = 'button';
          revoke.className = 'subtle-btn coin-key-revoke';
          revoke.textContent = 'Отозвать';
          revoke.addEventListener('click', async () => {
            revoke.disabled = true;
            try {
              const rr = await db.rpc('revoke_kischat_coin_key', { p_id: row.id });
              if (rr.error) throw rr.error;
              setStatus($('coinKeyAdminStatus'), 'Промокод отозван.', 'ok');
              await loadCoinKeys();
            } catch (e) {
              setStatus($('coinKeyAdminStatus'), rpcErrorMessage(e), 'error');
              revoke.disabled = false;
            }
          });
          item.append(revoke);
        }
        list.append(item);
      });
    } catch (e) {
      list.innerHTML = '';
      const empty = document.createElement('div');
      empty.className = 'coin-key-empty';
      empty.textContent = rpcErrorMessage(e);
      list.append(empty);
    }
  }

  const createCoinKeyBtn = $('createCoinKey');
  on(createCoinKeyBtn, 'click', async () => {
    const status = $('coinKeyAdminStatus');
    const amountEl = $('coinKeyAmount');
    const countEl = $('coinKeyCount');
    const amount = Math.floor(Number(amountEl && amountEl.value));
    const count = Math.floor(Number(countEl && countEl.value));
    if (!Number.isFinite(amount) || amount < 1 || amount > 1000000) { setStatus(status, 'Количество KisCoins — от 1 до 1 000 000.', 'error'); return; }
    if (!Number.isFinite(count) || count < 1 || count > 50) { setStatus(status, 'За раз можно создать от 1 до 50 промокодов.', 'error'); return; }
    createCoinKeyBtn.disabled = true;
    setStatus(status, 'Создаём промокоды…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('create_kischat_coin_key', { p_amount: amount, p_count: count });
      if (r.error) throw r.error;
      const data = r.data || {};
      const keys = Array.isArray(data.keys) ? data.keys : [];
      lastCreatedCoinKeys = keys.map((k) => k.key_code).filter(Boolean);
      const out = $('createdCoinKeys');
      if (out) {
        out.textContent = lastCreatedCoinKeys.join('\n');
        out.classList.toggle('hidden', lastCreatedCoinKeys.length === 0);
      }
      const copyBtn = $('copyCoinKey');
      if (copyBtn) copyBtn.classList.toggle('hidden', lastCreatedCoinKeys.length === 0);
      setStatus(status, 'Создано промокодов: ' + (data.count || keys.length) + ' по ' + amount.toLocaleString('ru-RU') + ' KisCoins.', 'ok');
      await loadCoinKeys();
    } catch (e) {
      setStatus(status, rpcErrorMessage(e), 'error');
    } finally {
      createCoinKeyBtn.disabled = false;
    }
  });

  on($('refreshCoinKeys'), 'click', () => { setStatus($('coinKeyAdminStatus'), '', ''); loadCoinKeys(); });

  on($('copyCoinKey'), 'click', async () => {
    const status = $('coinKeyAdminStatus');
    if (!lastCreatedCoinKeys.length) return;
    try {
      await navigator.clipboard.writeText(lastCreatedCoinKeys.join('\n'));
      setStatus(status, 'Коды скопированы в буфер обмена.', 'ok');
    } catch (e) {
      const out = $('createdCoinKeys');
      if (out) {
        const range = document.createRange();
        range.selectNodeContents(out);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
      setStatus(status, 'Не удалось скопировать автоматически — код выделен, скопируй вручную.', 'error');
    }
  });

  /* --------------------------------------------- buy KisCoins button */
  const BUY_LINK_MIGRATION = '006_kischat_buy_link.sql';
  let coinBuyUrl = '';

  function applyCoinBuyLink(url) {
    coinBuyUrl = String(url || '').trim();
    const row = $('coinBuyRow');
    const link = $('coinBuyLink');
    if (link) {
      if (coinBuyUrl) link.setAttribute('href', coinBuyUrl);
      else link.removeAttribute('href');
    }
    if (row) row.classList.toggle('hidden', !coinBuyUrl);
  }

  async function loadCoinBuyLink(opts) {
    const o = opts || {};
    if (typeof db === 'undefined' || !db) return;
    const status = $('coinBuyUrlStatus');
    try {
      const r = await db.rpc('get_kischat_coin_buy_link');
      if (r.error) throw r.error;
      const data = r.data || {};
      const url = typeof data.url === 'string' ? data.url : '';
      applyCoinBuyLink(url);
      const input = $('coinBuyUrlInput');
      if (input && (o.syncInput || document.activeElement !== input)) input.value = url;
      if (status && status.classList.contains('error')) setStatus(status, '', '');
    } catch (e) {
      applyCoinBuyLink('');
      if (o.report && status) setStatus(status, rpcErrorMessage(e, BUY_LINK_MIGRATION), 'error');
    }
  }

  async function saveCoinBuyLink(raw) {
    const input = $('coinBuyUrlInput');
    const status = $('coinBuyUrlStatus');
    const buttons = [$('saveCoinBuyUrl'), $('clearCoinBuyUrl')].filter(Boolean);
    const value = String(raw == null ? (input ? input.value : '') : raw).trim();
    if (value) {
      if (value.length > 2048) { setStatus(status, 'Ссылка слишком длинная — максимум 2048 символов.', 'error'); return; }
      if (!/^https?:\/\/\S+$/i.test(value)) {
        setStatus(status, 'Ссылка должна начинаться с http:// или https:// и не содержать пробелов.', 'error');
        if (input) input.focus();
        return;
      }
    }
    buttons.forEach((b) => { b.disabled = true; });
    setStatus(status, 'Сохраняем ссылку…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('set_kischat_coin_buy_link', { p_url: value });
      if (r.error) throw r.error;
      const data = r.data || {};
      const url = typeof data.url === 'string' ? data.url : value;
      applyCoinBuyLink(url);
      if (input) input.value = url;
      setStatus(status, url ? 'Ссылка сохранена. Кнопка «Купить KisCoins» показана пользователям.' : 'Ссылка убрана. Кнопка «Купить KisCoins» скрыта.', 'ok');
    } catch (e) {
      setStatus(status, rpcErrorMessage(e, BUY_LINK_MIGRATION), 'error');
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  on($('saveCoinBuyUrl'), 'click', () => saveCoinBuyLink());
  on($('clearCoinBuyUrl'), 'click', () => saveCoinBuyLink(''));
  on($('coinBuyUrlInput'), 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveCoinBuyLink(); } });
  on($('coinBuyUrlInput'), 'input', () => {
    const status = $('coinBuyUrlStatus');
    if (status && status.classList.contains('error')) setStatus(status, '', '');
  });

  /* --------------------------------------------- composer auto-grow */
  const ta = $('messageInput');
  const resizeTA = () => {
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
  };
  on(ta, 'input', resizeTA);
  const composer = $('composer');
  if (composer && typeof composer.onsubmit === 'function') {
    const baseSubmit = composer.onsubmit;
    composer.onsubmit = async function (e) {
      const result = await baseSubmit.call(this, e);
      resizeTA();
      return result;
    };
  }

  /* --------------------------------------------- scroll to bottom */
  const messagesHost = $('messages');
  const scrollBtn = $('scrollBottomBtn');
  function syncScrollBtn() {
    if (!messagesHost || !scrollBtn) return;
    const far = messagesHost.scrollHeight - messagesHost.scrollTop - messagesHost.clientHeight > 260;
    scrollBtn.classList.toggle('hidden', !far);
  }
  on(messagesHost, 'scroll', syncScrollBtn, { passive: true });
  on(scrollBtn, 'click', () => messagesHost.scrollTo({ top: messagesHost.scrollHeight, behavior: 'smooth' }));
  if (messagesHost) new MutationObserver(syncScrollBtn).observe(messagesHost, { childList: true, subtree: true });
  syncScrollBtn();

  /* ------------------------------------------------- favorites (local) */
  const FAV_PREFIX = 'kischat.favorites.v1.';
  const currentUserId = () => {
    try { return (typeof user !== 'undefined' && user && user.id) ? user.id : 'local'; } catch { return 'local'; }
  };
  const favKey = () => FAV_PREFIX + currentUserId();
  function loadFavs() {
    try { const rows = JSON.parse(localStorage.getItem(favKey()) || '[]'); return Array.isArray(rows) ? rows.filter((x) => x && x.id) : []; } catch { return []; }
  }
  function saveFavs(rows) { try { localStorage.setItem(favKey(), JSON.stringify(rows)); } catch (e) { console.warn('favorites', e); } }
  const isFav = (id) => loadFavs().some((f) => String(f.id) === String(id));

  function decorateFavBubbles() {
    const ids = new Set(loadFavs().map((f) => String(f.id)));
    document.querySelectorAll('#messages .bubble[data-id]').forEach((node) => {
      node.classList.toggle('is-fav', ids.has(String(node.dataset.id)));
    });
  }

  const favOverlay = document.createElement('div');
  favOverlay.id = 'favoritesOverlay';
  favOverlay.className = 'modal-overlay hidden';
  favOverlay.setAttribute('role', 'dialog');
  favOverlay.setAttribute('aria-modal', 'true');
  favOverlay.setAttribute('aria-labelledby', 'favoritesTitle');
  favOverlay.innerHTML = '<div class="favorites-modal"><div class="settings-head"><div class="settings-head-copy"><h2 id="favoritesTitle">★ Избранное</h2><p class="settings-subtitle">Сохранённые сообщения · хранятся в этом браузере</p></div><button type="button" id="favoritesClose" class="settings-close"><svg class="ic"><use href="#i-close"/></svg><span>Закрыть</span></button></div><div id="favoritesList" class="favorites-list"></div></div>';
  document.body.appendChild(favOverlay);

  function closeFavorites() { favOverlay.classList.add('hidden'); }
  function openFavorites() { renderFavorites(); favOverlay.classList.remove('hidden'); }
  on($('favoritesOpen'), 'click', openFavorites);
  on($('favoritesClose'), 'click', closeFavorites);
  on(favOverlay, 'click', (e) => { if (e.target === favOverlay) closeFavorites(); });

  function renderFavorites() {
    const host = $('favoritesList');
    if (!host) return;
    const rows = loadFavs().sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
    host.innerHTML = '';
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'search-help';
      empty.textContent = 'Пока пусто. Нажми правой кнопкой мыши (или удерживай пальцем) на сообщении → «В избранное».';
      host.appendChild(empty);
      return;
    }
    rows.forEach((fav) => {
      const item = document.createElement('div');
      item.className = 'fav-item';
      const meta = document.createElement('div');
      meta.className = 'fav-meta';
      const who = document.createElement('b');
      who.textContent = fav.author || 'Сообщение';
      const peer = document.createElement('span');
      peer.className = 'fav-peer';
      peer.textContent = fav.peer ? '→ ' + (fav.peer.display_name || fav.peer.username || 'собеседник') : '';
      const when = document.createElement('span');
      when.textContent = fav.at ? new Date(fav.at).toLocaleString('ru-RU') : '';
      meta.append(who);
      if (peer.textContent) meta.append(peer);
      meta.append(when);
      const text = document.createElement('div');
      text.className = 'fav-text';
      text.textContent = fav.text || '';
      const actions = document.createElement('div');
      actions.className = 'fav-actions';
      if (fav.peer) {
        const open = document.createElement('button');
        open.type = 'button';
        open.textContent = 'Открыть чат';
        open.addEventListener('click', async () => {
          closeFavorites();
          try {
            if (typeof openChat === 'function') await openChat(fav.peer);
            setTimeout(() => {
              const node = document.querySelector('#messages .bubble[data-id="' + CSS.escape(String(fav.id)) + '"]');
              if (node) { node.scrollIntoView({ block: 'center', behavior: 'smooth' }); node.classList.add('flash'); setTimeout(() => node.classList.remove('flash'), 1600); }
            }, 900);
          } catch (err) { console.warn(err); }
        });
        actions.appendChild(open);
      }
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'subtle-btn';
      del.textContent = 'Убрать';
      del.addEventListener('click', () => {
        saveFavs(loadFavs().filter((f) => String(f.id) !== String(fav.id)));
        decorateFavBubbles();
        renderFavorites();
      });
      actions.appendChild(del);
      item.append(meta, text, actions);
      host.appendChild(item);
    });
  }

  /* Context menu: drop removed "edit" action, wire "favorite". */
  const ctxMenu = $('messageContextMenu');
  if (ctxMenu) {
    ctxMenu.querySelector('[data-action="edit"]')?.remove();
    on(ctxMenu, 'click', (e) => {
      const btn = e.target.closest('[data-action="favorite"]');
      if (!btn) return;
      const m = ctxMenu._kischatMessage;
      const node = ctxMenu._kischatNode;
      if (!m) return;
      const rows = loadFavs();
      const idx = rows.findIndex((f) => String(f.id) === String(m.id));
      if (idx >= 0) {
        rows.splice(idx, 1);
        saveFavs(rows);
        node?.classList.remove('is-fav');
        if (typeof showSystemNotice === 'function') showSystemNotice('Сообщение убрано из избранного');
      } else {
        let peer = null;
        try {
          if (typeof selected !== 'undefined' && selected) {
            peer = { id: selected.id, username: selected.username, display_name: selected.display_name, avatar_url: selected.avatar_url, avatar_frame_id: selected.avatar_frame_id, kisplus_active: selected.kisplus_active, emoji_status: selected.emoji_status, last_seen_at: selected.last_seen_at };
          }
        } catch {}
        const mine = (() => { try { return m.sender_id === user.id; } catch { return false; } })();
        rows.push({
          id: m.id,
          text: String(m.content || '[вложение]'),
          author: mine ? 'Вы' : (selected?.display_name || selected?.username || 'Собеседник'),
          peer,
          conversationId: active || null,
          at: m.created_at || new Date().toISOString(),
          savedAt: new Date().toISOString()
        });
        saveFavs(rows);
        node?.classList.add('is-fav');
        if (typeof showSystemNotice === 'function') showSystemNotice('★ Сообщение добавлено в избранное');
      }
      ctxMenu.classList.add('hidden');
      ctxMenu.querySelector('#contextReactions76')?.classList.add('hidden');
    });
  }

  const messagesObserver = new MutationObserver(() => decorateFavBubbles());
  if (messagesHost) messagesObserver.observe(messagesHost, { childList: true, subtree: true });

  /* ------------------------------------------------------ 3D gift models */
  const GIFT_BASE = './gifts/';
  const GIFT_MODELS = ['teddy', 'rose', 'bouquet', 'heart', 'star', 'diamond', 'crown', 'cake', 'giftbox', 'ring', 'champagne', 'santa', 'green_cat'];
  const GIFT_FILES = new Set(GIFT_MODELS.map((n) => n + '.glb'));
  // Checked in order: first keyword match wins (gift id, title or emoji from the server).
  const GIFT_MATCHERS = [
    ['santa', /(santa|санта|дед мороз|дедушк|🎅)/i],
    ['green_cat', /(green[ _-]?cat|greencat|grinch|гринч|грин[ _-]?кэт|зел[её]н\w* к[оа]т|🐱|🐈)/i],
    ['teddy', /(bear|teddy|мишк|медвед|🧸)/i],
    ['bouquet', /(bouquet|букет|💐)/i],
    ['rose', /(rose|роз[аыуе]|🌹|🌷)/i],
    ['diamond', /(diamond|бриллиант|алмаз|кристалл|💎)/i],
    ['ring', /(ring|кольц|💍)/i],
    ['crown', /(crown|корон|👑)/i],
    ['cake', /(cake|торт|пирож|десерт|🎂|🍰|🧁)/i],
    ['champagne', /(champagne|шампан|🍾|🥂|🍷)/i],
    ['heart', /(heart|сердц|любов|💖|💗|💘|💝|💕|💓|💞|❤)/i],
    ['star', /(star|звезд|⭐|🌟)/i],
    ['giftbox', /(gift|present|подар|box|🎁)/i]
  ];
  const LOCAL_GIFTS = [
    { name: 'teddy', title: 'Плюшевый мишка', emoji: '🧸' },
    { name: 'rose', title: 'Роза', emoji: '🌹' },
    { name: 'bouquet', title: 'Букет роз', emoji: '💐' },
    { name: 'heart', title: 'Сердце', emoji: '❤️' },
    { name: 'star', title: 'Звезда', emoji: '⭐' },
    { name: 'diamond', title: 'Бриллиант', emoji: '💎' },
    { name: 'crown', title: 'Корона', emoji: '👑' },
    { name: 'cake', title: 'Торт', emoji: '🎂' },
    { name: 'giftbox', title: 'Подарок', emoji: '🎁' },
    { name: 'ring', title: 'Кольцо', emoji: '💍' },
    { name: 'champagne', title: 'Шампанское', emoji: '🍾' },
    { name: 'santa', title: 'Santa — Дед Мороз', emoji: '🎅' },
    { name: 'green_cat', title: 'Грин Кэт', emoji: '🐱' }
  ];

  function giftModelSrc(g, index) {
    const hay = [g && g.gift_id, g && g.id, g && g.emoji, g && g.gift_emoji, g && g.title, g && g.gift_title, g && g.name]
      .filter(Boolean).join(' ').toLowerCase();
    for (const [name, re] of GIFT_MATCHERS) if (re.test(hay)) return GIFT_BASE + name + '.glb';
    const mp = g && (g.model_path || g.modelPath);
    if (mp) {
      if (/^https?:\/\//i.test(mp)) return mp;
      const file = String(mp).split(/[\\/]/).pop().toLowerCase();
      if (GIFT_FILES.has(file)) return GIFT_BASE + file;
    }
    // Stable fallback so every catalog entry is still a real 3D model.
    let h = 0;
    const key = String((g && (g.gift_id || g.id || g.title || g.gift_title)) || index || 0);
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    return GIFT_BASE + GIFT_MODELS[h % GIFT_MODELS.length] + '.glb';
  }

  function giftViewer(src, className, alt, emoji, opts) {
    const o = opts || {};
    const mv = document.createElement('model-viewer');
    mv.className = className;
    mv.setAttribute('src', src);
    mv.setAttribute('alt', alt);
    if (o.controls !== false) mv.setAttribute('camera-controls', '');
    const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (o.animate !== false && !reduced) {
      mv.setAttribute('autoplay', '');
      mv.setAttribute('animation-crossfade-duration', '0');
    }
    if (o.rotate !== false && !reduced) {
      mv.setAttribute('auto-rotate', '');
      mv.setAttribute('rotation-per-second', o.speed || '22deg');
    }
    mv.setAttribute('camera-orbit', o.orbit || '28deg 68deg 108%');
    mv.setAttribute('field-of-view', '27deg');
    mv.setAttribute('disable-zoom', '');
    mv.setAttribute('disable-pan', '');
    mv.setAttribute('tone-mapping', 'aces');
    mv.setAttribute('environment-image', 'neutral');
    mv.setAttribute('shadow-intensity', '1');
    mv.setAttribute('shadow-softness', '0.95');
    mv.setAttribute('exposure', '1.18');
    mv.setAttribute('min-camera-orbit', 'auto 20deg 90%');
    mv.setAttribute('max-camera-orbit', 'auto 110deg 130%');
    mv.setAttribute('interaction-prompt', o.prompt ? 'auto' : 'none');
    if (o.lazy) mv.setAttribute('loading', 'lazy');
    if (emoji) mv.dataset.emoji = emoji;
    return mv;
  }

  function giftEventFor(node) {
    try {
      if (typeof beta75GiftEventByMessage !== 'undefined' && beta75GiftEventByMessage) {
        return beta75GiftEventByMessage.get(String(node.dataset.id || '')) || null;
      }
    } catch (e) {}
    return null;
  }

  /* ------------------------------------------------------ self-purchased gifts */
  const SELF_GIFTS_MIGRATION = '008_kischat_self_gifts.sql';
  const giftSelfRequests = new Map();

  function selfGiftRequestId(giftId) {
    const key = String(giftId || '');
    if (!giftSelfRequests.has(key)) {
      const token = (window.crypto && typeof window.crypto.randomUUID === 'function')
        ? window.crypto.randomUUID()
        : (Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2));
      giftSelfRequests.set(key, 'gs-' + token);
    }
    return giftSelfRequests.get(key);
  }

  let kisGiftInfoCurrent = null;
  let kisGiftHistoryUserId = null;
  let kisMyGiftStatus = null;
  const KIS_MIGRATION_GIFTS = '012_kischat_gift_delete_status.sql';

  function kisGiftKind(g) {
    if (!g) return 'legacy';
    if (g.__kind) return g.__kind;
    if (g.collection_id || (g.serial_label != null && g.serial_number != null)) return 'limited';
    if (g.self_purchase) return 'self';
    if (g.can_delete) return 'event';
    return 'legacy';
  }

  function kisGiftCanModify(g) {
    const kind = kisGiftKind(g);
    if (kind !== 'self' && kind !== 'event') return false;
    if (g.__own === true) return true;
    if (g.__fromProfile) return String(g.__fromProfile) === kischatCurrentUserId();
    if (g.is_mine === false) return false;
    return true;
  }

  function kisGiftEmoji(g) {
    if (g.gift_emoji || g.emoji) return g.gift_emoji || g.emoji;
    const kind = kisGiftKind(g);
    if (kind === 'limited') {
      const r = String(g.rarity || 'common').toLowerCase();
      return ({ common: '🎁', rare: '💎', epic: '🔮', legendary: '👑', mythic: '🔥' })[r] || '🎁';
    }
    return '🎁';
  }

  function renderGiftHistoryItem(g, i) {
    const item = document.createElement('div');
    const kind = kisGiftKind(g);
    item.className = 'gift-history-item gift-kind-' + kind;
    item.dataset.giftKind = kind;
    if (g.id != null) item.dataset.giftId = String(g.id);
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    item.title = 'Открыть информацию о подарке';
    const label = g.gift_title || g.title || 'Подарок';
    const emoji = kisGiftEmoji(g);
    item.append(giftViewer(giftModelSrc(g, i), 'gift-history-model', '3D-подарок — ' + label, emoji, { speed: '18deg' }));
    const meta = document.createElement('div');
    meta.className = 'gift-history-meta';
    const title = document.createElement('b'); title.textContent = label;
    const from = document.createElement('small');
    if (kind === 'limited') {
      from.textContent = 'Лимитированный NFT · ' + (g.serial_label || ('#' + (g.serial_number || 0)));
    } else if (kind === 'self' || g.self_purchase) {
      from.textContent = 'Куплено себе';
    } else {
      from.textContent = 'От ' + (g.sender_display_name || g.sender_username || 'пользователя');
    }
    const amount = Number(g.acquired_price != null ? g.acquired_price : (g.price || 0));
    const price = document.createElement('small'); price.textContent = amount.toLocaleString('ru-RU') + ' KisCoins';
    const when = document.createElement('small'); when.textContent = new Date(g.created_at || g.acquired_at || g.minted_at || 0).toLocaleString('ru-RU');
    meta.append(title, from, price, when);
    if (kind === 'limited' && g.rarity) {
      const rar = document.createElement('small'); rar.className = 'gift-history-rarity';
      rar.textContent = 'Редкость: ' + String(g.rarity);
      meta.append(rar);
    }
    item.append(meta);
    const open = (e) => { if (e) e.stopPropagation(); openKisGiftInfo(g); };
    item.addEventListener('click', open);
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    return item;
  }

  async function kisRefreshHistoryAndStatus() {
    try { if (typeof window.__kisRefreshGiftStatus === 'function') await window.__kisRefreshGiftStatus(); } catch (e) {}
    try {
      if (typeof window.beta75LoadSelfGifts === 'function') window.beta75LoadSelfGifts();
    } catch (e) {}
    const overlay = $('publicProfileOverlay');
    if (overlay && !overlay.classList.contains('hidden') && kisGiftHistoryUserId) {
      try { await window.beta75LoadProfileGiftHistory(kisGiftHistoryUserId); } catch (e) {}
    }
  }

  function kisGiftInfoMeta(label, value) {
    const row = document.createElement('div');
    row.className = 'gift-info-row';
    const b = document.createElement('span'); b.textContent = label;
    const v = document.createElement('b'); v.textContent = value == null || value === '' ? '—' : String(value);
    row.append(b, v);
    return row;
  }

  function openKisGiftInfo(g) {
    if (!g) return;
    const kind = kisGiftKind(g);
    if (kind === 'limited') {
      if (g.id && typeof window.kischatLimitedGifts === 'object' && typeof window.kischatLimitedGifts.openGift === 'function') {
        window.kischatLimitedGifts.openGift(g.id);
        return;
      }
      if (g.id && typeof openLgDetailGift === 'function') { openLgDetailGift(g.id); return; }
    }
    const overlay = $('giftInfoOverlay');
    const body = $('giftInfoBody');
    if (!overlay || !body) return;
    kisGiftInfoCurrent = g;
    const label = g.gift_title || g.title || 'Подарок';
    $('giftInfoTitle').textContent = label;
    $('giftInfoSubtitle').textContent = kind === 'self' ? 'Личный 3D-подарок из каталога' : (kind === 'event' ? 'Полученный подарок' : 'Подарок из истории');
    body.replaceChildren();

    const hero = document.createElement('div');
    hero.className = 'gift-info-hero';
    hero.append(giftViewer(giftModelSrc(g, 0), 'gift-info-model', '3D-подарок — ' + label, kisGiftEmoji(g), { prompt: true, speed: '20deg', orbit: '26deg 68deg 108%' }));
    body.append(hero);

    const rows = document.createElement('div');
    rows.className = 'gift-info-rows';
    rows.append(kisGiftInfoMeta('Название', label));
    rows.append(kisGiftInfoMeta('Тип', kind === 'self' ? 'Куплен себе' : (kind === 'event' ? 'Полученный подарок' : 'Подарок')));
    if (kind === 'event') rows.append(kisGiftInfoMeta('Отправитель', (g.sender_display_name || '') + (g.sender_username ? ' (@' + g.sender_username + ')' : '') || '—'));
    rows.append(kisGiftInfoMeta('Стоимость', kischatCoins(Number(g.price || 0))));
    rows.append(kisGiftInfoMeta('Дата', new Date(g.created_at || 0).toLocaleString('ru-RU')));
    if (g.model_path) rows.append(kisGiftInfoMeta('3D-модель', String(g.model_path).split(/[\\/]/).pop()));
    body.append(rows);

    const status = document.createElement('div');
    status.className = 'settings-status';
    const actions = document.createElement('div');
    actions.className = 'gift-info-actions';

    if (kisGiftCanModify(g)) {
      const gid = g.id != null ? String(g.id) : '';
      const isActive = !!gid && !!(kisMyGiftStatus && kisMyGiftStatus.active && String(kisMyGiftStatus.ref) === gid && String(kisMyGiftStatus.kind) === kind);
      const wearBtn = document.createElement('button');
      wearBtn.type = 'button';
      wearBtn.className = 'btn-primary gift-info-wear' + (isActive ? ' is-active' : '');
      wearBtn.id = 'giftInfoWearBtn';
      wearBtn.textContent = isActive ? 'Снять статус подарка' : 'Носить около ника';
      wearBtn.disabled = !gid;
      wearBtn.onclick = async () => {
        if (!gid || wearBtn.disabled) return;
        wearBtn.disabled = true;
        setStatus(status, isActive ? 'Снимаем подарок с профиля…' : 'Надеваем подарок на профиль…', '');
        try {
          if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
          const r = isActive
            ? await db.rpc('clear_kischat_profile_gift_status')
            : await db.rpc('set_kischat_profile_gift_status', { p_kind: kind, p_ref: gid });
          if (r.error) throw r.error;
          if (typeof showSystemNotice === 'function') showSystemNotice(isActive ? ('Подарок «' + label + '» снят с профиля') : ('Подарок «' + label + '» теперь около ника ✨'));
          await kisRefreshHistoryAndStatus();
          openKisGiftInfo(g);
        } catch (e) {
          setStatus(status, rpcErrorMessage(e, KIS_MIGRATION_GIFTS), 'error');
          wearBtn.disabled = false;
        }
      };
      actions.append(wearBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'gift-info-delete';
      delBtn.id = 'giftInfoDeleteBtn';
      delBtn.textContent = 'Удалить подарок';
      delBtn.disabled = !gid;
      delBtn.onclick = async () => {
        if (!gid || delBtn.disabled) return;
        const noun = kind === 'self' ? 'личный подарок' : 'полученный подарок';
        if (!window.confirm('Удалить ' + noun + ' «' + label + '»? Он исчезнет из профиля и раздела «Полученные подарки». Отменить действие нельзя.')) return;
        delBtn.disabled = true;
        setStatus(status, 'Удаляем подарок…', '');
        try {
          if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
          const r = await db.rpc(kind === 'self' ? 'delete_kischat_self_gift' : 'delete_kischat_received_gift', { p_id: gid });
          if (r.error) throw r.error;
          if (typeof showSystemNotice === 'function') showSystemNotice('Подарок «' + label + '» удалён');
          closeKisGiftInfo();
          await kisRefreshHistoryAndStatus();
        } catch (e) {
          setStatus(status, rpcErrorMessage(e, KIS_MIGRATION_GIFTS), 'error');
          delBtn.disabled = false;
        }
      };
      actions.append(delBtn);
    }
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'subtle-btn gift-info-close';
    closeBtn.textContent = 'Закрыть';
    closeBtn.onclick = closeKisGiftInfo;
    actions.append(closeBtn);
    body.append(actions, status);
    overlay.classList.remove('hidden');
  }

  function closeKisGiftInfo() {
    const overlay = $('giftInfoOverlay');
    if (overlay) overlay.classList.add('hidden');
    kisGiftInfoCurrent = null;
  }

  if ($('giftInfoClose')) $('giftInfoClose').addEventListener('click', closeKisGiftInfo);
  if ($('giftInfoOverlay')) $('giftInfoOverlay').addEventListener('click', (e) => { if (e.target === $('giftInfoOverlay')) closeKisGiftInfo(); });

  function renderSelfGiftHosts(rows) {
    const list = Array.isArray(rows) ? rows : [];
    const settingsHost = $('selfGiftsHistory');
    if (settingsHost) {
      settingsHost.replaceChildren();
      if (!list.length) settingsHost.textContent = 'Ты пока не покупал подарки себе.';
      else list.forEach((g, i) => settingsHost.append(renderGiftHistoryItem(g, i)));
    }
    const overlayHost = $('giftSelfList');
    const overlayBlock = $('giftSelfBlock');
    if (overlayHost) {
      overlayHost.replaceChildren();
      if (!list.length) {
        if (overlayBlock) overlayBlock.classList.add('hidden');
      } else {
        list.forEach((g, i) => overlayHost.append(renderGiftHistoryItem(g, i)));
        if (overlayBlock) overlayBlock.classList.remove('hidden');
      }
    }
  }

  window.beta75LoadSelfGifts = async function () {
    const status = $('selfGiftsStatus');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('get_kischat_self_gifts');
      if (r.error) throw r.error;
      const rows = Array.isArray(r.data) ? r.data : [];
      renderSelfGiftHosts(rows);
      if (status) setStatus(status, '', '');
      return rows;
    } catch (e) {
      renderSelfGiftHosts([]);
      if (status) setStatus(status, rpcErrorMessage(e, SELF_GIFTS_MIGRATION), 'error');
      return [];
    }
  };

  // Replace the emoji catalog with interactive 3D models. The server catalog still
  // supplies gift ids and prices; when it is unavailable a local 3D showcase renders.
  window.beta74LoadGiftCatalog = async function () {
    const host = $('giftGrid');
    if (!host) return;
    const status = $('giftStatus');
    host.textContent = 'Загружаем подарки…';
    let rows = [];
    let failure = null;
    try {
      if (typeof db === 'undefined' || !db) throw new Error('нет подключения');
      const r = await db.rpc('get_kischat_gift_catalog');
      if (r.error) throw r.error;
      rows = Array.isArray(r.data) ? r.data : [];
    } catch (e) {
      failure = e;
    }
    host.replaceChildren();
    if (failure || !rows.length) {
      const note = document.createElement('div');
      note.className = 'gift-empty-note';
      note.textContent = failure
        ? 'Каталог подарков сейчас недоступен — показаны 3D-подарки.'
        : 'Каталог пока пуст — показаны 3D-подарки.';
      host.append(note);
      LOCAL_GIFTS.forEach((g) => {
        const card = document.createElement('div');
        card.className = 'gift-card is-local';
        card.append(giftViewer(GIFT_BASE + g.name + '.glb', 'kischat-gift-model', '3D-подарок — ' + g.title, g.emoji, { lazy: true, speed: '20deg' }));
        const title = document.createElement('b');
        title.textContent = g.title;
        const tag = document.createElement('span');
        tag.textContent = g.emoji + ' 3D-модель';
        card.append(title, tag);
        host.append(card);
      });
      if (status && failure) status.textContent = 'Не удалось загрузить каталог: ' + (failure.message || failure);
      return;
    }
    rows.forEach((g, i) => {
      const card = document.createElement('div');
      card.className = 'gift-card';
      const titleText = g.title || 'Подарок';
      card.append(giftViewer(giftModelSrc(g, i), 'kischat-gift-model', '3D-подарок ' + titleText, g.emoji, { lazy: true, speed: '20deg' }));
      const title = document.createElement('b');
      title.textContent = titleText;
      const price = document.createElement('span');
      price.textContent = Number(g.price).toLocaleString('ru-RU') + ' KisCoins';
      const send = document.createElement('button');
      send.type = 'button';
      send.textContent = 'Подарить';
      send.onclick = async () => {
        if (typeof active === 'undefined' || !active) { if (status) status.textContent = 'Сначала открой чат.'; return; }
        if (!kischatConfirmPurchase('Подарить подарок «' + titleText + '» ' + (g.emoji || '🎁') + ' за ' + kischatCoins(Number(g.price || 0)) + '?\nСумма спишется с твоего баланса KisCoins, а подарок появится в чате.')) return;
        send.disabled = true;
        if (status) status.textContent = 'Отправляем подарок…';
        try {
          if (typeof db === 'undefined' || !db) throw new Error('нет подключения');
          const sent = await db.rpc('send_kischat_gift', { p_conversation_id: active, p_gift_id: g.gift_id });
          if (sent.error) throw sent.error;
          if (typeof showSystemNotice === 'function') showSystemNotice('Подарок отправлен: ' + (g.emoji || '🎁') + ' ' + titleText);
          if (typeof launchConfetti === 'function') launchConfetti();
          if (typeof refreshEconomyUI === 'function') await refreshEconomyUI();
          if (typeof beta74ReloadActiveConversation === 'function') await beta74ReloadActiveConversation();
          if (status) status.textContent = 'Подарок отправлен!';
        } catch (e) {
          if (status) status.textContent = e.message || 'Не удалось отправить подарок.';
        } finally { send.disabled = false; }
      };
      const selfBtn = document.createElement('button');
      selfBtn.type = 'button';
      selfBtn.className = 'gift-self-btn';
      selfBtn.textContent = 'Купить себе';
      selfBtn.dataset.giftSelf = String(g.gift_id || '');
      selfBtn.onclick = async () => {
        if (selfBtn.disabled) return;
        if (!kischatConfirmPurchase('Купить подарок «' + titleText + '» ' + (g.emoji || '🎁') + ' себе за ' + kischatCoins(Number(g.price || 0)) + '?\nСумма спишется с баланса KisCoins, а подарок появится в твоём профиле.')) return;
        selfBtn.disabled = true;
        const reqId = selfGiftRequestId(g.gift_id);
        if (status) setStatus(status, 'Покупаем «' + titleText + '» себе…', '');
        try {
          if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
          const bought = await db.rpc('buy_kischat_gift_self', { p_gift_id: g.gift_id, p_request_id: reqId });
          if (bought.error) throw bought.error;
          giftSelfRequests.delete(String(g.gift_id || ''));
          if (typeof showSystemNotice === 'function') showSystemNotice('Подарок «' + titleText + '» куплен себе! ' + (g.emoji || '🎁'));
          if (typeof launchConfetti === 'function') launchConfetti();
          if (typeof refreshEconomyUI === 'function') { try { await refreshEconomyUI(); } catch (e) {} }
          if (status) setStatus(status, 'Подарок «' + titleText + '» куплен себе — он в твоём профиле.', 'ok');
          window.beta75LoadSelfGifts();
        } catch (e) {
          if (status) setStatus(status, rpcErrorMessage(e, SELF_GIFTS_MIGRATION), 'error');
        } finally {
          selfBtn.disabled = false;
        }
      };
      card.append(title, price, send, selfBtn);
      if (g.can_manage) {
        const admin = document.createElement('div');
        admin.className = 'gift-price-admin';
        const input = document.createElement('input');
        input.type = 'number'; input.min = '1'; input.max = '100000'; input.value = g.price;
        input.setAttribute('aria-label', 'Новая цена ' + titleText);
        const save = document.createElement('button');
        save.type = 'button'; save.textContent = 'Цена';
        save.onclick = async () => {
          save.disabled = true;
          try {
            const upd = await db.rpc('set_kischat_gift_price', { p_gift_id: g.gift_id, p_price: Number(input.value) });
            if (upd.error) throw upd.error;
            if (status) status.textContent = 'Цена подарка обновлена.';
            await window.beta74LoadGiftCatalog();
          } catch (e) {
            if (status) status.textContent = e.message || 'Не удалось изменить цену.';
          } finally { save.disabled = false; }
        };
        admin.append(input, save);
        card.append(admin);
      }
      host.append(card);
    });
    if (typeof window.beta75LoadSelfGifts === 'function') window.beta75LoadSelfGifts();
  };

  // Gift notices inside the chat get a 3D model for every gift, not only the bear.
  window.beta75DecorateGiftNotice = function (node) {
    if (!node) return;
    const existing = node.querySelector('model-viewer.kischat-gift-message');
    if (existing) {
      if (!existing.getAttribute('src')) existing.setAttribute('src', giftModelSrc(giftEventFor(node), 0));
      return;
    }
    const gift = giftEventFor(node);
    const label = (gift && (gift.gift_title || gift.title)) || '';
    const mv = giftViewer(giftModelSrc(gift, 0), 'kischat-gift-message', '3D-подарок' + (label ? ' — ' + label : ''), (gift && (gift.gift_emoji || gift.emoji)) || '🎁', { prompt: true, speed: '22deg' });
    node.append(mv);
  };

  // «Полученные подарки»: полученные события, личные 3D-подарки и лимитированные NFT.
  // Каждая строка кликабельна: NFT открывает карточку подарка, остальные — info-модалку.
  window.beta75LoadProfileGiftHistory = async function (userId) {
    const host = $('publicProfileGiftHistory');
    if (!host) return;
    kisGiftHistoryUserId = userId || null;
    host.textContent = 'Загружаем подарки…';
    try {
      const ownId = kischatCurrentUserId();
      const isOwnProfile = !!userId && (!ownId || String(userId) === String(ownId));
      const safeCall = (name, args) => {
        try { return Promise.resolve(db.rpc(name, args)).catch((e) => ({ error: e })); }
        catch (e) { return Promise.resolve({ error: e }); }
      };
      const settled = await Promise.all([
        safeCall('get_kischat_gift_history', { p_user_id: userId }),
        safeCall('get_kischat_self_gifts', { p_user_id: userId }),
        safeCall('get_kischat_limited_user_gifts', { p_user_id: userId, p_sort: 'date' }),
        safeCall('get_kischat_received_gifts', { p_user_id: userId, p_sort: 'date' })
      ]);
      const take = (r) => (r && !r.error && Array.isArray(r.data)) ? r.data : null;
      const legacy = take(settled[0]);
      if (legacy === null) {
        const firstErr = settled[0] && settled[0].error;
        throw (firstErr || new Error('Не удалось загрузить историю подарков.'));
      }
      const selfRows = take(settled[1]) || [];
      const limitedRows = take(settled[2]) || [];
      const receivedRows = take(settled[3]) || [];

      const rows = [];
      const byKey = new Map();
      const keysOf = (g) => {
        const keys = [];
        if (g && g.id != null && g.id !== '') keys.push('id:' + String(g.id));
        const when = (g && (g.created_at || g.acquired_at || g.minted_at)) || '';
        const what = String((g && (g.gift_id || g.gift_title || g.title)) || '');
        // Legacy gift-history rows and 012 event rows describe the same event;
        // link them by title/time so an event row replaces the legacy copy.
        if (what && when) keys.push('k:' + what + '|' + String(when));
        if (!keys.length) keys.push('empty:' + String((g && g.title) || ''));
        return keys;
      };
      const pushUnique = (g, meta, replace) => {
        if (!g || typeof g !== 'object') return;
        const keys = keysOf(g);
        let existing = null;
        for (const key of keys) {
          if (byKey.has(key)) { existing = byKey.get(key); break; }
        }
        if (existing != null) {
          rows[existing] = replace
            ? Object.assign({}, rows[existing], g, meta)
            : Object.assign(rows[existing], meta);
          keys.forEach((key) => byKey.set(key, existing));
          return;
        }
        const idx = rows.length;
        keys.forEach((key) => byKey.set(key, idx));
        rows.push(Object.assign({}, g, meta));
      };

      legacy.forEach((g) => pushUnique(g, { __source: 'history', __fromProfile: userId }));
      selfRows.forEach((g) => pushUnique(g, { __kind: 'self', __source: 'self', __fromProfile: userId, self_purchase: true }));
      receivedRows.forEach((g) => pushUnique(g, { __kind: 'event', __source: 'received', __fromProfile: userId }, true));
      limitedRows.forEach((g) => pushUnique(g, { __kind: 'limited', __source: 'limited', __fromProfile: userId }));

      if (isOwnProfile) {
        rows.forEach((g) => {
          g.__own = true;
          if (g.__source === 'self' || g.__source === 'received') g.is_mine = true;
        });
      } else {
        rows.forEach((g) => { g.__own = false; if (g.__source !== 'limited') g.can_delete = false; });
      }
      const dateOf = (g) => {
        const raw = g && (g.created_at || g.acquired_at || g.minted_at);
        const t = raw ? new Date(raw).getTime() : 0;
        return isNaN(t) ? 0 : t;
      };
      rows.sort((a, b) => dateOf(b) - dateOf(a));
      host.replaceChildren();
      if (!rows.length) { host.textContent = 'Подарков пока нет.'; return; }
      rows.forEach((g, i) => host.append(renderGiftHistoryItem(g, i)));
    } catch (e) {
      host.textContent = 'Не удалось загрузить подарки: ' + (e.message || e);
    }
  };

  on($('openSettings'), 'click', () => { if (typeof window.beta75LoadSelfGifts === 'function') window.beta75LoadSelfGifts(); });

  /* --------------------------------------------------- model-viewer fallback */
  document.addEventListener('error', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'MODEL-VIEWER') return;
    const fb = document.createElement('div');
    const isLg = el.classList.contains('lg-model');
    const isHistory = el.classList.contains('gift-history-model');
    const isMessage = el.classList.contains('kischat-gift-message');
    const isStatus = el.classList.contains('gift-status-model');
    if (isLg) {
      fb.className = el.className + ' model-fallback';
      fb.style.cssText = el.style.cssText;
    } else {
      fb.className = (isHistory ? 'gift-history-model ' : '') + (isMessage ? 'kischat-gift-message ' : '') + (isStatus ? 'gift-status-model ' : '') + 'model-fallback';
    }
    fb.textContent = el.dataset.emoji || (isMessage || isStatus ? '🧸' : '🎁');
    if (isStatus) fb.title = el.title || '';
    el.replaceWith(fb);
  }, true);

  /* ================================================ KisChat 13: ники, QR-вход, статус подарка */

  const KIS_UN_MIG = '010_kischat_username_market.sql';

  async function kisRpcSafe(name, args) {
    try {
      if (typeof db === 'undefined' || !db) return { data: null, error: new Error('Нет подключения к серверу.'), missing: false };
      const r = await db.rpc(name, args || {});
      if (!r) return { data: null, error: new Error('Сервер не ответил.'), missing: false };
      if (r.error) {
        const msg = String(r.error.message || '');
        const missing = r.error.code === 'PGRST202' || /could not find the function|schema cache|does not exist/i.test(msg);
        return { data: null, error: r.error, missing: missing };
      }
      return { data: r.data, error: null, missing: false };
    } catch (e) {
      return { data: null, error: e, missing: false };
    }
  }

  function kisMissingMigrationMessage(migration) {
    return 'Сервер ещё не обновлён — примени migrations/' + migration + ' в Supabase SQL Editor и повтори.';
  }

  /* ------------------------------------------------ gift status near nickname */
  const KIS_STATUS_EMOJI = { common: '🎁', rare: '✨', epic: '💎', legendary: '🔥', mythic: '👑' };
  let kisPublicStatusUserId = null;
  let kisPublicStatusValue = null;

  function kisGiftStatusActive(st) { return !!(st && st.active); }
  function kisGiftStatusColor(st) {
    const c = String((st && (st.color || st.wear_color)) || '');
    return /^#[0-9a-f]{6}$/i.test(c) ? c : '#a78bfa';
  }
  function kisGiftStatusEmoji(st) {
    if (st && st.emoji) return String(st.emoji);
    const rarity = String((st && st.rarity) || '').toLowerCase();
    return KIS_STATUS_EMOJI[rarity] || '🎁';
  }
  function kisGiftStatusLabel(st) {
    return kisGiftStatusEmoji(st) + ' ' + String((st && st.label) || 'Подарок');
  }
  function kisGiftStatusTitle(st) {
    return 'Подарок у ника: ' + String((st && st.title) || 'Подарок') + (st && st.kind === 'limited' && st.label ? ' · ' + st.label : '');
  }
  function kisGiftStatusModelSrc(st) {
    const mp = String((st && st.model_path) || '').trim();
    if (mp) {
      if (/^(https?:\/\/|data:|blob:)/i.test(mp)) return mp;
      if (/^\.{0,2}\//.test(mp)) return mp;
      if (/^gifts\//i.test(mp)) return './' + mp;
      const file = mp.split(/[\\/]/).pop().toLowerCase();
      if (GIFT_FILES.has(file)) return GIFT_BASE + file;
      return './' + mp.replace(/^\/+/, '');
    }
    return giftModelSrc(st, 0);
  }
  function kisRenderGiftStatusBadge(node, st) {
    if (!node || !kisGiftStatusActive(st)) return;
    const src = kisGiftStatusModelSrc(st);
    const title = String((st && st.title) || 'Подарок');
    const label = String((st && st.label) || '').trim();
    const alt = '3D-модель подарка — ' + title + (label ? ' ' + label : '');
    const existing = node.querySelector('model-viewer.gift-status-model');
    if (existing && existing.getAttribute('src') === src && existing.getAttribute('alt') === alt) return;
    node.replaceChildren();
    const mv = giftViewer(src, 'gift-status-model', alt, kisGiftStatusEmoji(st), {
      speed: '26deg',
      orbit: '24deg 68deg 112%',
      controls: false,
      prompt: false
    });
    mv.setAttribute('aria-label', alt);
    mv.title = kisGiftStatusTitle(st);
    node.append(mv);
  }

  function kisApplyGiftBadgeNode(node, st, host) {
    if (!node) return;
    const active = kisGiftStatusActive(st);
    if (host) host.classList.toggle('has-gift-status', active);
    if (!active) {
      node.classList.add('hidden');
      node.replaceChildren();
      node.removeAttribute('title');
      node.style.removeProperty('--gift-status-color');
      return;
    }
    node.classList.remove('hidden');
    node.title = kisGiftStatusTitle(st);
    node.style.setProperty('--gift-status-color', kisGiftStatusColor(st));
    node.dataset.giftKind = st.kind || '';
    kisRenderGiftStatusBadge(node, st);
  }

  function kisApplyOwnGiftStatusToMe() {
    const me = $('me');
    if (!me) return;
    const nameNode = me.querySelector('.me-name');
    if (!nameNode) return;
    const existing = nameNode.querySelector('.gift-status-badge');
    if (existing) existing.remove();
    const st = kisMyGiftStatus;
    const active = kisGiftStatusActive(st);
    nameNode.classList.toggle('has-gift-status', active);
    if (!active) return;
    const badge = document.createElement('span');
    badge.className = 'gift-status-badge chat-gift-status';
    badge.title = kisGiftStatusTitle(st);
    badge.style.setProperty('--gift-status-color', kisGiftStatusColor(st));
    badge.dataset.giftKind = st.kind || '';
    kisRenderGiftStatusBadge(badge, st);
    const mark = nameNode.querySelector('.plus-mark');
    nameNode.insertBefore(badge, mark || null);
  }

  function kisApplyPublicGiftStatus(userId, st) {
    if (!userId || kisPublicStatusUserId !== userId) return;
    const overlay = $('publicProfileOverlay');
    if (!overlay) return;
    const badge = $('publicProfileGiftStatus');
    const host = overlay.querySelector('.public-profile-name');
    if (badge) kisApplyGiftBadgeNode(badge, st, host);
    else if (host) host.classList.toggle('has-gift-status', kisGiftStatusActive(st));
  }

  window.__kisRefreshGiftStatus = async function (userId) {
    const own = kischatCurrentUserId();
    let target = userId || own;
    if (!target) return null;
    let profileId = userId || null;
    if (profileId && own && String(profileId) === String(own)) profileId = null;
    const res = await kisRpcSafe('get_kischat_profile_gift_status', { p_user_id: profileId });
    if (res.error) {
      if (!profileId) {
        kisMyGiftStatus = null;
        try { kisApplyOwnGiftStatusToMe(); kisUpdateProfileShowcase(); } catch (e) {}
      }
      return null;
    }
    const st = (res.data && typeof res.data === 'object' && !Array.isArray(res.data)) ? res.data : null;
    const active = kisGiftStatusActive(st) ? st : null;
    if (profileId) {
      if (kisPublicStatusUserId === profileId) {
        kisPublicStatusValue = active;
        kisApplyPublicGiftStatus(profileId, active);
      }
      return active;
    }
    kisMyGiftStatus = active;
    try { kisApplyOwnGiftStatusToMe(); kisUpdateProfileShowcase(); } catch (e) {}
    return active;
  };

  /* ------------------------------------------------ collectible username info + profile chips */
  let kisUnInfoCurrent = null;
  let kisPublicUsernameData = null;

  function kisOwnBuyerFallback() {
    const prof = (typeof myProfile !== 'undefined' && myProfile) ? myProfile : {};
    const uid = kischatCurrentUserId();
    const uname = String(prof.username || '').replace(/^@+/, '');
    return {
      id: uid,
      username: uname,
      display_name: String(prof.display_name || '').trim() || (uname ? '@' + uname : 'Пользователь')
    };
  }

  function kisUnPriceLabel(value) {
    if (value === null || value === undefined || value === '') return 'Не указано';
    const n = Number(value);
    if (!isFinite(n)) return 'Не указано';
    return n <= 0 ? 'Бесплатно' : kischatCoins(n);
  }

  function kisUnBuyer(item, fallback) {
    const src = (item && typeof item === 'object') ? item : {};
    const b = (src.buyer && typeof src.buyer === 'object') ? src.buyer : {};
    const fb = (fallback && typeof fallback === 'object') ? fallback : {};
    const username = String(b.username || src.buyer_username || fb.username || '').replace(/^@+/, '').trim();
    const display = String(b.display_name || src.buyer_display_name || fb.display_name || '').trim();
    const id = String(b.id || src.buyer_id || fb.id || '');
    const name = display || (username ? '@' + username : 'Не указано');
    const text = (username && name !== username && name !== '@' + username)
      ? name + ' (@' + username + ')'
      : (username ? '@' + username : name);
    return { id, username, display_name: name, text };
  }

  function kisOwnedUsernameList() {
    const data = (kisUnData && typeof kisUnData === 'object' && !Array.isArray(kisUnData)) ? kisUnData : {};
    const list = Array.isArray(data.collection) ? data.collection.filter((x) => x && x.username) : [];
    const eq = kisUnEquipped();
    if (eq && eq.username && !list.some((x) => x && x.username === eq.username)) list.unshift(eq);
    return list;
  }

  function kisCloseUsernameInfo() {
    const overlay = $('usernameInfoOverlay');
    if (overlay) overlay.classList.add('hidden');
    kisUnInfoCurrent = null;
  }

  function kisOpenUsernameInfo(item, fallbackBuyer) {
    if (!item || !item.username) return;
    const overlay = $('usernameInfoOverlay');
    if (!overlay) return;
    const username = String(item.username).replace(/^@+/, '');
    const rarity = String(item.rarity || 'common').toLowerCase();
    const title = $('usernameInfoTitle');
    if (title) title.textContent = '@' + username;
    const subtitle = $('usernameInfoSubtitle');
    if (subtitle) subtitle.textContent = 'Коллекционный ник · ' + kisUnRarityLabel(rarity);
    const body = $('usernameInfoBody');
    if (!body) return;
    body.replaceChildren();
    const card = document.createElement('div');
    card.className = 'un-info-card ' + kisUnRarityClass(rarity);
    const hero = document.createElement('div');
    hero.className = 'un-info-hero';
    const nick = document.createElement('b');
    nick.className = 'un-info-nick';
    nick.textContent = '@' + username;
    const badge = document.createElement('span');
    badge.className = 'un-rarity';
    badge.textContent = kisUnRarityLabel(rarity);
    const equipped = !!item.equipped;
    const state = document.createElement('span');
    state.className = 'un-info-state' + (equipped ? ' is-equipped' : '');
    state.textContent = equipped ? 'Надет на профиль' : 'В коллекции';
    hero.append(nick, badge, state);
    card.append(hero);

    const rows = document.createElement('div');
    rows.className = 'gift-info-rows un-info-rows';
    const addRow = (label, value) => {
      const row = document.createElement('div');
      row.className = 'gift-info-row un-info-row';
      row.dataset.unInfoRow = label;
      const l = document.createElement('span');
      l.textContent = label;
      const v = document.createElement('b');
      v.textContent = value;
      row.append(l, v);
      rows.append(row);
    };
    const caption = String(item.caption || '').trim();
    const buyer = kisUnBuyer(item, fallbackBuyer);
    addRow('Описание', caption || 'Без описания');
    addRow('Куплен за', kisUnPriceLabel(item.acquired_price));
    addRow('Кем куплен', buyer.text);
    const rawDate = item.acquired_at ? new Date(item.acquired_at) : null;
    const dateText = rawDate && !isNaN(rawDate.getTime()) ? rawDate.toLocaleDateString('ru-RU') : 'Не указано';
    addRow('Дата покупки', dateText);
    addRow('Статус', equipped ? 'Надет на профиль' : 'В коллекции');
    card.append(rows);
    body.append(card);
    overlay.classList.remove('hidden');
    kisUnInfoCurrent = username;
  }

  function kisBuildUsernameChips(items, fallbackBuyer, opts) {
    const list = (Array.isArray(items) ? items : []).filter((x) => x && x.username);
    if (!list.length) return null;
    const wrap = document.createElement('div');
    wrap.className = 'un-mini-list' + (opts && opts.className ? ' ' + opts.className : '');
    list.forEach((item) => {
      const username = String(item.username).replace(/^@+/, '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'un-mini-chip ' + kisUnRarityClass(item.rarity) + (item.equipped ? ' is-equipped' : '');
      btn.dataset.unInfo = username;
      btn.title = 'Информация о нике @' + username;
      const nick = document.createElement('span');
      nick.className = 'un-mini-nick';
      nick.textContent = '@' + username;
      btn.append(nick);
      if (item.equipped) {
        const mark = document.createElement('span');
        mark.className = 'un-mini-mark';
        mark.textContent = 'основной';
        btn.append(mark);
      }
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        kisOpenUsernameInfo(item, fallbackBuyer);
      });
      wrap.append(btn);
    });
    return wrap;
  }

  function kisRenderPublicUsernameCollection(items, fallbackBuyer) {
    const host = $('publicProfileUsernameCollection');
    if (!host) return;
    host.replaceChildren();
    const list = (Array.isArray(items) ? items : []).filter((x) => x && x.username);
    if (!list.length) { host.classList.add('hidden'); return; }
    const label = document.createElement('span');
    label.className = 'un-mini-label';
    label.textContent = 'Коллекционные ники';
    host.append(label);
    const chips = kisBuildUsernameChips(list, fallbackBuyer, { className: 'un-mini-list-inline' });
    if (chips) host.append(chips);
    host.classList.remove('hidden');
  }

  function kisRenderShowcaseUsernameCollection() {
    const host = $('psUsernameCollection');
    if (!host) return;
    host.replaceChildren();
    const list = kisOwnedUsernameList();
    if (!list.length) { host.classList.add('hidden'); return; }
    const chips = kisBuildUsernameChips(list, kisOwnBuyerFallback(), { className: 'un-mini-list-inline' });
    if (chips) host.append(chips);
    host.classList.remove('hidden');
  }

  function kisResetPublicUsernameUI() {
    kisPublicUsernameData = null;
    const host = $('publicProfileUsernameCollection');
    if (host) { host.replaceChildren(); host.classList.add('hidden'); }
    const node = $('publicProfileUsername');
    if (node) {
      node.classList.remove('is-collectible-link');
      node.removeAttribute('title');
      node.removeAttribute('tabindex');
      node.removeAttribute('role');
    }
    const cap = $('publicProfileUsernameCaption');
    if (cap) { cap.textContent = ''; cap.classList.add('hidden'); }
  }

  function kisOpenPublicEquippedUsername() {
    const st = kisPublicUsernameData;
    if (!st || !st.eq || !st.eq.username) return;
    kisOpenUsernameInfo(st.eq, st.buyerFallback);
  }

  /* ------------------------------------------------ username caption on public profiles */
  async function kisLoadPublicUsername(userId) {
    if (!userId) return;
    if (kisPublicStatusUserId !== userId) return;
    const res = await kisRpcSafe('get_kischat_user_usernames', { p_user_id: userId });
    if (kisPublicStatusUserId !== userId) return;
    if (res.error || !res.data || Array.isArray(res.data) || typeof res.data !== 'object') {
      kisRenderPublicUsernameCollection([], null);
      return;
    }
    const data = res.data;
    const collection = Array.isArray(data.collection) ? data.collection.filter((x) => x && x.username) : [];
    const eq = data.equipped || collection.find((x) => x && x.equipped) || null;
    const uname = (eq && eq.username) ? String(eq.username) : String(data.current_username || '');
    const overlay = $('publicProfileOverlay');
    if (!overlay) return;
    const usernameNode = $('publicProfileUsername');
    const captionNode = $('publicProfileUsernameCaption');
    const fallback = {
      id: String(userId),
      username: String(data.current_username || (eq && eq.username) || '').replace(/^@+/, ''),
      display_name: (() => {
        const dn = String($('publicProfileDisplayName')?.textContent || '').trim();
        if (dn && dn !== '—') return dn;
        const nm = String($('publicProfileName')?.textContent || '').trim();
        return (nm && nm !== 'Загружаем профиль…' && nm !== 'Не удалось открыть профиль') ? nm : '';
      })()
    };
    const buyerFallback = (data.buyer && typeof data.buyer === 'object') ? data.buyer : fallback;
    kisPublicUsernameData = { userId: String(userId), data, eq, buyerFallback };
    if (usernameNode && uname) {
      usernameNode.textContent = '@' + uname;
      usernameNode.dataset.rarity = (eq && eq.rarity) ? String(eq.rarity) : '';
      const clickable = !!(eq && eq.username);
      usernameNode.classList.toggle('is-collectible-link', clickable);
      if (clickable) {
        usernameNode.title = 'Информация о нике @' + eq.username;
        usernameNode.tabIndex = 0;
        usernameNode.setAttribute('role', 'button');
      } else {
        usernameNode.removeAttribute('title');
        usernameNode.removeAttribute('tabindex');
        usernameNode.removeAttribute('role');
      }
    }
    const caption = (eq && eq.caption) ? String(eq.caption).trim() : '';
    if (captionNode) {
      captionNode.textContent = caption;
      captionNode.classList.toggle('hidden', !caption);
      captionNode.dataset.rarity = (eq && eq.rarity) ? String(eq.rarity) : '';
    }
    kisRenderPublicUsernameCollection(collection, buyerFallback);
  }

  if (typeof window.openPublicProfile === 'function') {
    const kisBaseOpenPublicProfile = window.openPublicProfile;
    window.openPublicProfile = async function (userId) {
      kisPublicStatusUserId = userId || null;
      kisPublicStatusValue = null;
      try { kisResetPublicUsernameUI(); } catch (e) {}
      const out = await kisBaseOpenPublicProfile.apply(this, arguments);
      if (userId) {
        try { kisApplyPublicGiftStatus(userId, null); } catch (e) {}
        try {
          await Promise.all([
            window.__kisRefreshGiftStatus(userId).catch(() => null),
            kisLoadPublicUsername(userId).catch(() => null)
          ]);
        } catch (e) {}
      }
      return out;
    };
  }

  if ($('publicProfileUsername')) {
    $('publicProfileUsername').addEventListener('click', kisOpenPublicEquippedUsername);
    $('publicProfileUsername').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      kisOpenPublicEquippedUsername();
    });
  }
  if ($('usernameInfoClose')) $('usernameInfoClose').addEventListener('click', kisCloseUsernameInfo);
  if ($('usernameInfoOverlay')) $('usernameInfoOverlay').addEventListener('click', (e) => {
    if (e.target === $('usernameInfoOverlay')) kisCloseUsernameInfo();
  });

  /* ------------------------------------------------ profile preview in settings */
  let kisUnMarket = [];
  let kisUnData = null;
  let kisUnRarityMap = { common: 'Common', rare: 'Rare', epic: 'Epic', legendary: 'Legendary', mythic: 'Mythic' };

  function kisUnRarityLabel(r) { return kisUnRarityMap[String(r || 'common').toLowerCase()] || 'Common'; }
  function kisUnRarityClass(r) { return 'un-r-' + (kisUnRarityMap[String(r || 'common').toLowerCase()] ? String(r).toLowerCase() : 'common'); }
  function kisUnEquipped() {
    if (!kisUnData || typeof kisUnData !== 'object') return null;
    if (kisUnData.equipped) return kisUnData.equipped;
    if (Array.isArray(kisUnData.collection)) return kisUnData.collection.find((x) => x && x.equipped) || null;
    return null;
  }

  function kisUpdateProfileShowcase() {
    if (!$('profileShowcase')) return;
    const prof = (typeof myProfile !== 'undefined' && myProfile) ? myProfile : null;
    const curUser = (typeof user !== 'undefined' && user) ? user : null;
    const avatar = $('psAvatar');
    if (avatar) {
      if (prof && typeof renderAvatar === 'function') {
        try { renderAvatar(avatar, Object.assign({}, prof, { id: curUser && curUser.id }), 'ps-avatar'); } catch (e) {}
      }
      if (!avatar.firstChild && !String(avatar.textContent || '').trim()) {
        avatar.textContent = String((prof && (prof.display_name || prof.username)) || 'K').trim().charAt(0).toUpperCase() || 'K';
      }
    }
    const nameNode = $('psName');
    if (nameNode) nameNode.textContent = (prof && (prof.display_name || prof.username)) || 'Пользователь';
    const active = kisGiftStatusActive(kisMyGiftStatus);
    const row = document.querySelector('#profileShowcase .ps-name-row');
    if (row) row.classList.toggle('has-gift-status', active);
    const emojiNode = $('psEmoji');
    if (emojiNode) emojiNode.textContent = (!active && prof && prof.emoji_status) ? String(prof.emoji_status) : '';
    const giftNode = $('psGift');
    if (giftNode) {
      if (active) {
        giftNode.classList.remove('hidden');
        giftNode.title = kisGiftStatusTitle(kisMyGiftStatus);
        giftNode.style.setProperty('--gift-status-color', kisGiftStatusColor(kisMyGiftStatus));
        giftNode.dataset.giftKind = kisMyGiftStatus.kind || '';
        kisRenderGiftStatusBadge(giftNode, kisMyGiftStatus);
      } else {
        giftNode.classList.add('hidden');
        giftNode.replaceChildren();
        giftNode.removeAttribute('title');
        giftNode.style.removeProperty('--gift-status-color');
      }
    }
    const eq = kisUnEquipped();
    const uname = (eq && eq.username) || (prof && prof.username) || 'username';
    const unameNode = $('psUsername');
    if (unameNode) {
      unameNode.textContent = '@' + uname;
      unameNode.dataset.rarity = (eq && eq.rarity) ? String(eq.rarity) : '';
    }
    const caption = (eq && eq.caption) ? String(eq.caption).trim() : '';
    const capNode = $('psCaption');
    if (capNode) { capNode.textContent = caption; capNode.classList.toggle('hidden', !caption); }
    try { kisRenderShowcaseUsernameCollection(); } catch (e) {}
    const descNode = $('psDescription');
    if (descNode) descNode.textContent = String((prof && prof.profile_status) || '').trim() || 'Описание профиля пока не заполнено.';
    const clearBtn = $('psClearGiftStatus');
    if (clearBtn) clearBtn.classList.toggle('hidden', !active);
  }
  window.__kisRefreshShowcase = kisUpdateProfileShowcase;

  function kisBuildPreviewCard() {
    const body = $('usernamePreviewBody');
    if (!body) return;
    body.replaceChildren();
    const prof = (typeof myProfile !== 'undefined' && myProfile) ? myProfile : {};
    const active = kisGiftStatusActive(kisMyGiftStatus);
    const card = document.createElement('div');
    card.className = 'uv-card' + (active ? ' has-gift-status' : '');
    const cover = document.createElement('div');
    cover.className = 'uv-cover';
    if (active) cover.style.setProperty('--gift-status-color', kisGiftStatusColor(kisMyGiftStatus));
    const avatar = document.createElement('div');
    avatar.className = 'avatar uv-avatar';
    if (typeof renderAvatar === 'function') {
      try { renderAvatar(avatar, Object.assign({}, prof, { id: kischatCurrentUserId() }), 'uv-avatar'); } catch (e) {}
    }
    if (!avatar.firstChild && !String(avatar.textContent || '').trim()) avatar.textContent = 'K';
    cover.append(avatar);
    const copy = document.createElement('div');
    copy.className = 'uv-copy';
    const nameRow = document.createElement('div');
    nameRow.className = 'uv-name-row' + (active ? ' has-gift-status' : '');
    const name = document.createElement('b');
    name.className = 'uv-name';
    name.textContent = prof.display_name || prof.username || 'Пользователь';
    nameRow.append(name);
    if (active) {
      const badge = document.createElement('span');
      badge.className = 'gift-status-badge';
      badge.title = kisGiftStatusTitle(kisMyGiftStatus);
      badge.style.setProperty('--gift-status-color', kisGiftStatusColor(kisMyGiftStatus));
      badge.dataset.giftKind = kisMyGiftStatus.kind || '';
      kisRenderGiftStatusBadge(badge, kisMyGiftStatus);
      nameRow.append(badge);
    } else if (prof.emoji_status) {
      const em = document.createElement('span');
      em.className = 'chat-emoji-status';
      em.textContent = String(prof.emoji_status);
      nameRow.append(em);
    }
    const eq = kisUnEquipped();
    const un = document.createElement('div');
    un.className = 'uv-username';
    un.textContent = '@' + ((eq && eq.username) || prof.username || 'username');
    if (eq && eq.rarity) un.dataset.rarity = String(eq.rarity);
    copy.append(nameRow, un);
    const caption = (eq && eq.caption) ? String(eq.caption).trim() : '';
    if (caption) {
      const cap = document.createElement('div');
      cap.className = 'username-caption uv-caption';
      cap.textContent = caption;
      copy.append(cap);
    }
    const ownChips = kisBuildUsernameChips(kisOwnedUsernameList(), kisOwnBuyerFallback(), { className: 'un-mini-list-inline' });
    if (ownChips) {
      const strip = document.createElement('div');
      strip.className = 'username-collection-strip';
      strip.append(ownChips);
      copy.append(strip);
    }
    const desc = document.createElement('p');
    desc.className = 'uv-desc';
    desc.textContent = String(prof.profile_status || '').trim() || 'Описание профиля пока не заполнено.';
    copy.append(desc);
    card.append(cover, copy);
    const hint = document.createElement('div');
    hint.className = 'uv-hint';
    hint.textContent = 'Так твой профиль видят другие пользователи KisChat.';
    body.append(card, hint);
  }

  if ($('psPreviewOpen')) $('psPreviewOpen').addEventListener('click', () => {
    kisBuildPreviewCard();
    $('usernamePreviewOverlay')?.classList.remove('hidden');
  });
  if ($('usernamePreviewClose')) $('usernamePreviewClose').addEventListener('click', () => $('usernamePreviewOverlay')?.classList.add('hidden'));
  if ($('usernamePreviewOverlay')) $('usernamePreviewOverlay').addEventListener('click', (e) => { if (e.target === $('usernamePreviewOverlay')) $('usernamePreviewOverlay').classList.add('hidden'); });

  if ($('psClearGiftStatus')) $('psClearGiftStatus').addEventListener('click', async () => {
    const btn = $('psClearGiftStatus');
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    const status = $('psStatus');
    setStatus(status, 'Убираем статус подарка…', '');
    const res = await kisRpcSafe('clear_kischat_profile_gift_status', {});
    if (res.error) {
      setStatus(status, res.missing ? kisMissingMigrationMessage(KIS_MIGRATION_GIFTS) : rpcErrorMessage(res.error, KIS_MIGRATION_GIFTS), 'error');
      btn.disabled = false;
      return;
    }
    kisMyGiftStatus = null;
    try { if (typeof window.kischatLimitedGifts === 'object' && typeof window.kischatLimitedGifts.reload === 'function') await window.kischatLimitedGifts.reload(); } catch (e) {}
    await window.__kisRefreshGiftStatus();
    try { if (typeof refreshEconomyUI === 'function') await refreshEconomyUI(); } catch (e) {}
    setStatus(status, 'Статус подарка убран.', 'ok');
    btn.disabled = false;
    btn.classList.add('hidden');
  });

  if (typeof window.updateMyProfileDisplay === 'function') {
    const kisBaseUpdateMyProfileDisplay = window.updateMyProfileDisplay;
    window.updateMyProfileDisplay = function () {
      const out = kisBaseUpdateMyProfileDisplay.apply(this, arguments);
      try { kisApplyOwnGiftStatusToMe(); kisUpdateProfileShowcase(); } catch (e) {}
      return out;
    };
  }

  /* ------------------------------------------------ collectible usernames */
  function kisRenderUsernameCollection() {
    const currentHost = $('usernameCurrent');
    const host = $('usernameCollection');
    const data = (kisUnData && typeof kisUnData === 'object' && !Array.isArray(kisUnData)) ? kisUnData : { collection: [] };
    const eq = kisUnEquipped();
    const currentName = (eq && eq.username) || String(data.current_username || '');
    if (currentHost) {
      currentHost.replaceChildren();
      if (!currentName) {
        const empty = document.createElement('div');
        empty.className = 'un-current-empty';
        empty.textContent = 'Коллекционных ников пока нет — выбери первый в маркетплейсе ниже.';
        currentHost.append(empty);
      } else {
        const chip = document.createElement('div');
        chip.className = 'un-current-card ' + (eq ? kisUnRarityClass(eq.rarity) : '');
        const label = document.createElement('span');
        label.className = 'un-current-label';
        label.textContent = 'Сейчас на профиле';
        const nick = document.createElement('b');
        nick.className = 'un-current-nick';
        nick.textContent = '@' + currentName;
        chip.append(label, nick);
        if (eq && eq.caption) {
          const cap = document.createElement('span');
          cap.className = 'username-caption';
          cap.textContent = eq.caption;
          chip.append(cap);
        }
        currentHost.append(chip);
      }
    }
    if (host) {
      host.replaceChildren();
      const list = Array.isArray(data.collection) ? data.collection : [];
      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'un-empty';
        empty.textContent = 'Купленные коллекционные ники появятся здесь.';
        host.append(empty);
      } else {
        list.forEach((item) => {
          if (!item || !item.username) return;
          const card = document.createElement('article');
          card.className = 'un-card ' + kisUnRarityClass(item.rarity) + (item.equipped ? ' is-equipped' : '');
          card.dataset.username = item.username;
          const top = document.createElement('div');
          top.className = 'un-card-top';
          const nick = document.createElement('b');
          nick.className = 'un-card-nick';
          nick.textContent = '@' + item.username;
          const rar = document.createElement('span');
          rar.className = 'un-rarity';
          rar.textContent = kisUnRarityLabel(item.rarity);
          top.append(nick, rar);
          card.append(top);
          if (item.caption) {
            const cap = document.createElement('p');
            cap.className = 'username-caption un-card-caption';
            cap.textContent = item.caption;
            card.append(cap);
          }
          if (item.acquired_at) {
            const date = document.createElement('small');
            date.className = 'un-card-date';
            date.textContent = 'Куплен ' + new Date(item.acquired_at).toLocaleDateString('ru-RU');
            card.append(date);
          }
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'un-equip-btn' + (item.equipped ? ' is-equipped' : '');
          btn.textContent = item.equipped ? 'Надет' : 'Надеть';
          btn.disabled = !!item.equipped;
          btn.dataset.unEquip = item.username;
          if (!item.equipped) btn.onclick = () => kisEquipUsername(item, btn, $('usernameCollectionStatus'));
          card.append(btn);
          host.append(card);
        });
      }
    }
  }

  function kisRenderUsernameMarket(errorText) {
    const host = $('usernameMarket');
    if (!host) return;
    host.replaceChildren();
    if (errorText) {
      const e = document.createElement('div');
      e.className = 'un-empty un-error';
      e.textContent = errorText;
      host.append(e);
      return;
    }
    if (!kisUnMarket.length) {
      const e = document.createElement('div');
      e.className = 'un-empty';
      e.textContent = 'Свободных коллекционных ников сейчас нет — загляни позже.';
      host.append(e);
      return;
    }
    const frag = document.createDocumentFragment();
    kisUnMarket.forEach((item) => {
      if (!item || !item.id || !item.username) return;
      const card = document.createElement('article');
      card.className = 'un-card un-market-card ' + kisUnRarityClass(item.rarity);
      card.dataset.listingId = String(item.id);
      card.dataset.username = item.username;
      const top = document.createElement('div');
      top.className = 'un-card-top';
      const nick = document.createElement('b');
      nick.className = 'un-card-nick';
      nick.textContent = '@' + item.username;
      const rar = document.createElement('span');
      rar.className = 'un-rarity';
      rar.textContent = kisUnRarityLabel(item.rarity);
      top.append(nick, rar);
      card.append(top);
      if (item.caption) {
        const cap = document.createElement('p');
        cap.className = 'username-caption un-card-caption';
        cap.textContent = item.caption;
        card.append(cap);
      }
      const foot = document.createElement('div');
      foot.className = 'un-card-foot';
      const price = document.createElement('b');
      price.className = 'un-price';
      price.textContent = Number(item.price || 0) === 0 ? 'Бесплатно' : kischatCoins(Number(item.price || 0));
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'un-buy-btn';
      btn.dataset.unBuy = String(item.id);
      btn.textContent = 'Купить';
      btn.onclick = () => kisBuyUsername(item, btn);
      foot.append(price, btn);
      card.append(foot);
      frag.append(card);
    });
    host.append(frag);
  }

  window.__kisLoadUsernames = async function () {
    const status = $('usernameMarketStatus');
    const cstatus = $('usernameCollectionStatus');
    const sort = ($('usernameSort') && $('usernameSort').value) || 'rarity';
    const results = await Promise.all([
      kisRpcSafe('get_kischat_username_marketplace', { p_sort: sort }),
      kisRpcSafe('get_kischat_user_usernames', { p_user_id: null })
    ]);
    const mkt = results[0] || { error: new Error('Нет ответа.'), data: null, missing: false };
    const coll = results[1] || { error: new Error('Нет ответа.'), data: null, missing: false };
    if (mkt.error) {
      kisUnMarket = [];
      const msg = mkt.missing ? 'Маркетплейс ников ещё не подключён на сервере.' : rpcErrorMessage(mkt.error, KIS_UN_MIG);
      kisRenderUsernameMarket(msg);
      if (status) setStatus(status, mkt.missing ? kisMissingMigrationMessage(KIS_UN_MIG) : msg, 'error');
    } else {
      kisUnMarket = Array.isArray(mkt.data) ? mkt.data : [];
      kisRenderUsernameMarket('');
      if (status && status.classList.contains('error')) setStatus(status, '', '');
    }
    if (coll.error) {
      kisUnData = { collection: [] };
      kisRenderUsernameCollection();
      if (cstatus) setStatus(cstatus, coll.missing ? kisMissingMigrationMessage(KIS_UN_MIG) : rpcErrorMessage(coll.error, KIS_UN_MIG), 'error');
    } else {
      kisUnData = (coll.data && typeof coll.data === 'object' && !Array.isArray(coll.data)) ? coll.data : { collection: [] };
      kisRenderUsernameCollection();
      if (cstatus && cstatus.classList.contains('error')) setStatus(cstatus, '', '');
    }
    try { kisUpdateProfileShowcase(); } catch (e) {}
    return { market: kisUnMarket, data: kisUnData };
  };

  async function kisEquipUsername(item, btn, statusEl) {
    if (!item || !item.username || !btn || btn.disabled) return;
    const status = statusEl || $('usernameCollectionStatus');
    btn.disabled = true;
    setStatus(status, 'Надеваем @' + item.username + '…', '');
    const res = await kisRpcSafe('equip_kischat_collectible_username', { p_username: item.username });
    if (res.error) {
      setStatus(status, res.missing ? kisMissingMigrationMessage(KIS_UN_MIG) : rpcErrorMessage(res.error, KIS_UN_MIG), 'error');
      btn.disabled = false;
      return;
    }
    const data = res.data || {};
    const username = String(data.username || item.username);
    if (typeof myProfile !== 'undefined' && myProfile) myProfile.username = username;
    const input = $('usernameInput');
    if (input) input.value = username;
    if (typeof showSystemNotice === 'function') showSystemNotice('Ник @' + username + ' надет на профиль ✨');
    try { updateMyProfileDisplay(); } catch (e) {}
    try { if (typeof refreshCurrentSearch === 'function') await refreshCurrentSearch(); } catch (e) {}
    try { if (typeof refreshChatList === 'function') await refreshChatList(); } catch (e) {}
    setStatus(status, '@' + username + ' теперь на твоём профиле.' + (item.caption ? ' Подпись: ' + item.caption : ''), 'ok');
    await window.__kisLoadUsernames();
  }

  async function kisBuyUsername(item, btn) {
    if (!item || !item.id || !item.username || !btn || btn.disabled) return;
    const price = Number(item.price || 0);
    const captionPart = item.caption ? ' с подписью «' + item.caption + '»' : '';
    if (!kischatConfirmPurchase('Купить коллекционный ник @' + item.username + captionPart + ' за ' + kischatCoins(price) + '?\nСумма спишется с баланса KisCoins, а ник сразу станет твоим основным.')) return;
    const status = $('usernameMarketStatus');
    const oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Покупаем…';
    setStatus(status, 'Покупаем @' + item.username + '…', '');
    const res = await kisRpcSafe('buy_kischat_username', { p_listing_id: item.id });
    if (res.error) {
      setStatus(status, res.missing ? kisMissingMigrationMessage(KIS_UN_MIG) : rpcErrorMessage(res.error, KIS_UN_MIG), 'error');
      btn.disabled = false;
      btn.textContent = oldText;
      return;
    }
    const data = res.data || {};
    const username = String(data.username || item.username);
    if (typeof myProfile !== 'undefined' && myProfile) myProfile.username = username;
    const input = $('usernameInput');
    if (input) input.value = username;
    if (typeof showSystemNotice === 'function') showSystemNotice('Куплен коллекционный ник @' + username + ' за ' + kischatCoins(Number(data.price != null ? data.price : price)) + ' 🎉');
    if (typeof launchConfetti === 'function') launchConfetti();
    try { if (typeof refreshEconomyUI === 'function') await refreshEconomyUI(); } catch (e) {}
    try { updateMyProfileDisplay(); } catch (e) {}
    try { if (typeof refreshCurrentSearch === 'function') await refreshCurrentSearch(); } catch (e) {}
    try { if (typeof refreshChatList === 'function') await refreshChatList(); } catch (e) {}
    setStatus(status, 'Ник @' + username + ' куплен и уже на твоём профиле.' + (item.caption ? ' Подпись: ' + item.caption : ''), 'ok');
    await window.__kisLoadUsernames();
  }

  /* ------------------------------------------------ owner: username marketplace admin */
  function kisAdminResetForm() {
    const id = $('unAdminEditId'); if (id) id.value = '';
    const un = $('unAdminUsername'); if (un) { un.disabled = false; un.value = ''; }
    const cap = $('unAdminCaption'); if (cap) cap.value = '';
    const rar = $('unAdminRarity'); if (rar) rar.value = 'rare';
    const price = $('unAdminPrice'); if (price) price.value = '1000';
    const cancel = $('unAdminCancelEdit'); if (cancel) cancel.classList.add('hidden');
    const create = $('unAdminCreate'); if (create) create.textContent = 'Создать ник';
  }

  function kisAdminEdit(item) {
    if (!item || !item.id) return;
    const id = $('unAdminEditId'); if (id) id.value = String(item.id);
    const un = $('unAdminUsername'); if (un) { un.value = item.username || ''; un.disabled = true; }
    const cap = $('unAdminCaption'); if (cap) cap.value = item.caption || '';
    const rar = $('unAdminRarity'); if (rar) rar.value = ['common', 'rare', 'epic', 'legendary', 'mythic'].includes(item.rarity) ? item.rarity : 'rare';
    const price = $('unAdminPrice'); if (price) price.value = item.price != null ? item.price : 0;
    const cancel = $('unAdminCancelEdit'); if (cancel) cancel.classList.remove('hidden');
    const create = $('unAdminCreate'); if (create) create.textContent = 'Сохранить изменения';
    setStatus($('unAdminStatus'), 'Редактируем @' + item.username + '. Изменить можно подпись, редкость и цену.', '');
  }

  async function kisAdminSubmit() {
    const status = $('unAdminStatus');
    const id = String($('unAdminEditId')?.value || '').trim();
    const usernameRaw = String($('unAdminUsername')?.value || '').trim().replace(/^@+/, '').toLowerCase();
    const caption = String($('unAdminCaption')?.value || '').trim();
    const rarity = String($('unAdminRarity')?.value || 'rare');
    const price = Number($('unAdminPrice')?.value);
    if (caption.length > 80) { setStatus(status, 'Подпись под ником — максимум 80 символов.', 'error'); return; }
    if (!Number.isInteger(price) || price < 0 || price > 1000000) { setStatus(status, 'Цена должна быть целым числом от 0 до 1 000 000 KisCoins.', 'error'); return; }
    if (!id && !/^[a-z0-9_]{3,20}$/.test(usernameRaw)) { setStatus(status, 'Ник: 3–20 символов, только латиница, цифры и _.', 'error'); return; }
    const btn = $('unAdminCreate');
    if (btn) btn.disabled = true;
    setStatus(status, id ? 'Сохраняем изменения…' : 'Создаём ник…', '');
    const res = id
      ? await kisRpcSafe('admin_update_kischat_username_listing', { p_id: id, p_caption: caption, p_rarity: rarity, p_price: price })
      : await kisRpcSafe('admin_create_kischat_username_listing', { p_username: usernameRaw, p_caption: caption, p_rarity: rarity, p_price: price });
    if (btn) btn.disabled = false;
    if (res.error) {
      setStatus(status, res.missing ? kisMissingMigrationMessage(KIS_UN_MIG) : rpcErrorMessage(res.error, KIS_UN_MIG), 'error');
      return;
    }
    const data = res.data || {};
    const uname = String(data.username || usernameRaw);
    setStatus(status, id ? ('Ник @' + uname + ' обновлён.') : ('Ник @' + uname + ' добавлен в маркетплейс.'), 'ok');
    kisAdminResetForm();
    await window.__kisLoadUsernameAdmin();
    if (typeof window.__kisLoadUsernames === 'function') window.__kisLoadUsernames();
  }

  async function kisAdminDelete(item) {
    if (!item || !item.id) return;
    if (!window.confirm('Удалить коллекционный ник @' + item.username + ' из маркетплейса? Проданные ники удалить нельзя.')) return;
    const status = $('unAdminStatus');
    setStatus(status, 'Удаляем @' + item.username + '…', '');
    const res = await kisRpcSafe('admin_delete_kischat_username_listing', { p_id: item.id });
    if (res.error) {
      setStatus(status, res.missing ? kisMissingMigrationMessage(KIS_UN_MIG) : rpcErrorMessage(res.error, KIS_UN_MIG), 'error');
      return;
    }
    setStatus(status, 'Ник @' + item.username + ' удалён из маркетплейса.', 'ok');
    if ($('unAdminEditId') && String($('unAdminEditId').value) === String(item.id)) kisAdminResetForm();
    await window.__kisLoadUsernameAdmin();
    if (typeof window.__kisLoadUsernames === 'function') window.__kisLoadUsernames();
  }

  window.__kisLoadUsernameAdmin = async function () {
    const status = $('unAdminStatus');
    const res = await kisRpcSafe('admin_get_kischat_username_stats', {});
    if (res.error) {
      const sum = $('unAdminSummary'); if (sum) sum.replaceChildren();
      const list = $('unAdminList'); if (list) list.replaceChildren();
      if (status && (res.missing || !status.classList.contains('error'))) setStatus(status, res.missing ? kisMissingMigrationMessage(KIS_UN_MIG) : rpcErrorMessage(res.error, KIS_UN_MIG), 'error');
      return;
    }
    const data = (res.data && typeof res.data === 'object') ? res.data : {};
    const listings = Array.isArray(data.listings) ? data.listings : [];
    const summary = data.summary || {};
    const sum = $('unAdminSummary');
    if (sum) {
      sum.replaceChildren();
      const cells = [
        ['Всего', summary.total || 0],
        ['В продаже', summary.available || 0],
        ['Продано', summary.sold || 0],
        ['Выручка', Number(summary.revenue || 0).toLocaleString('ru-RU') + ' KisCoins']
      ];
      cells.forEach((pair) => {
        const c = document.createElement('div');
        c.className = 'un-admin-sum-cell';
        const l = document.createElement('small'); l.textContent = pair[0];
        const b = document.createElement('b'); b.textContent = String(pair[1]);
        c.append(l, b);
        sum.append(c);
      });
    }
    const list = $('unAdminList');
    if (list) {
      list.replaceChildren();
      if (!listings.length) {
        const empty = document.createElement('div');
        empty.className = 'un-empty';
        empty.textContent = 'В маркетплейсе ников пока нет объявлений.';
        list.append(empty);
      } else {
        listings.forEach((item) => {
          if (!item || !item.id) return;
          const row = document.createElement('article');
          row.className = 'un-admin-row ' + (item.status === 'sold' ? 'is-sold' : 'is-available') + ' ' + kisUnRarityClass(item.rarity);
          row.dataset.unAdminId = String(item.id);
          const copy = document.createElement('div');
          copy.className = 'un-admin-copy';
          const top = document.createElement('div');
          top.className = 'un-admin-top';
          const nick = document.createElement('b');
          nick.textContent = '@' + (item.username || '');
          const badge = document.createElement('span');
          badge.className = 'un-admin-badge ' + (item.status === 'sold' ? 'is-sold' : 'is-available');
          badge.textContent = item.status === 'sold' ? 'Продан' : (item.status === 'archived' ? 'Архив' : 'В продаже');
          top.append(nick, badge);
          copy.append(top);
          const meta = document.createElement('small');
          meta.className = 'un-admin-meta';
          meta.textContent = kisUnRarityLabel(item.rarity) + ' · ' + kischatCoins(Number(item.price || 0)) + (item.sold_price != null ? ' · продан за ' + kischatCoins(Number(item.sold_price)) : '');
          copy.append(meta);
          if (item.caption) {
            const cap = document.createElement('small');
            cap.className = 'username-caption';
            cap.textContent = item.caption;
            copy.append(cap);
          }
          if (item.status === 'sold' && item.sold_to_username) {
            const buyer = document.createElement('small');
            buyer.className = 'un-admin-buyer';
            buyer.textContent = 'Покупатель: @' + item.sold_to_username + (item.sold_at ? ' · ' + new Date(item.sold_at).toLocaleString('ru-RU') : '');
            copy.append(buyer);
          }
          const actions = document.createElement('div');
          actions.className = 'un-admin-actions';
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'subtle-btn';
          editBtn.dataset.unAdminAction = 'edit';
          editBtn.textContent = 'Изменить';
          editBtn.onclick = () => kisAdminEdit(item);
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'subtle-btn un-admin-del';
          delBtn.dataset.unAdminAction = 'delete';
          delBtn.textContent = 'Удалить';
          delBtn.disabled = item.status === 'sold';
          delBtn.title = item.status === 'sold' ? 'Проданный ник удалить нельзя' : 'Удалить из маркетплейса';
          if (item.status !== 'sold') delBtn.onclick = () => kisAdminDelete(item);
          actions.append(editBtn, delBtn);
          row.append(copy, actions);
          list.append(row);
        });
      }
    }
    if (status && status.classList.contains('error')) setStatus(status, '', '');
  };

  /* ------------------------------------------------ QR-code login */
  let kisQrCurrentCode = null;
  let kisQrExpiresAt = 0;
  let kisQrPollTimer = null;
  let kisQrTickTimer = null;
  let kisQrStarting = false;
  let kisQrLastApproved = '';
  let kisQrApproveCode = null;
  let kisQrHandledParam = '';
  let kisQrLoginBusy = false;

  function kisQrStopTimers() {
    if (kisQrPollTimer) { clearInterval(kisQrPollTimer); kisQrPollTimer = null; }
    if (kisQrTickTimer) { clearInterval(kisQrTickTimer); kisQrTickTimer = null; }
  }

  function kisQrRenderCode(code) {
    const box = $('qrLoginBox');
    if (!box) return;
    box.replaceChildren();
    const text = String(code || '');
    if (!text) {
      const ph = document.createElement('div');
      ph.className = 'qr-placeholder';
      ph.textContent = 'QR-код недоступен.';
      box.append(ph);
      return;
    }
    const link = window.location.origin + window.location.pathname + '?qr=' + encodeURIComponent(text);
    let svg = '';
    try {
      if (typeof window.qrcode === 'function') {
        const qr = window.qrcode(0, 'M');
        qr.addData(link);
        qr.make();
        svg = qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true, alt: { text: 'QR-код для входа в KisChat' } });
      }
    } catch (e) { svg = ''; }
    if (svg) {
      const wrap = document.createElement('div');
      wrap.className = 'qr-svg';
      wrap.innerHTML = svg;
      box.append(wrap);
    } else {
      const ph = document.createElement('div');
      ph.className = 'qr-placeholder';
      ph.textContent = 'Не удалось нарисовать QR — введи код вручную.';
      box.append(ph);
    }
    const codeNode = $('qrLoginCode');
    if (codeNode) codeNode.textContent = text;
    const copyBtn = $('qrLoginCopy');
    if (copyBtn) copyBtn.disabled = false;
  }

  function kisQrUpdateCountdown() {
    const expire = $('qrLoginExpire');
    if (!expire) return;
    if (!kisQrCurrentCode || !kisQrExpiresAt) { expire.textContent = ''; expire.classList.remove('is-expired'); return; }
    const left = Math.max(0, Math.round((kisQrExpiresAt - Date.now()) / 1000));
    if (left > 0) {
      expire.textContent = 'Код действует ещё ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
      expire.classList.remove('is-expired');
    } else {
      expire.textContent = 'Срок действия кода истёк — нажми «Новый QR-код».';
      expire.classList.add('is-expired');
    }
  }

  function kisQrSchedule() {
    kisQrStopTimers();
    kisQrUpdateCountdown();
    kisQrTickTimer = setInterval(kisQrUpdateCountdown, 1000);
    kisQrPollTimer = setInterval(kisQrPoll, 2000);
  }

  function kisDecodeJwt(token) {
    try {
      const part = String(token || '').split('.')[1];
      if (!part) return null;
      let b64 = part.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const bin = atob(b64);
      let json = '';
      for (let i = 0; i < bin.length; i += 1) json += '%' + ('00' + bin.charCodeAt(i).toString(16)).slice(-2);
      return JSON.parse(decodeURIComponent(json));
    } catch (e) { return null; }
  }

  async function kisQrLoginWithSession(data, code) {
    const status = $('qrLoginStatus');
    const access = String(data && data.access_token || '');
    const refresh = String(data && data.refresh_token || '');
    if (!access || !refresh) {
      setStatus(status, 'Сервер вернул неполную сессию. Создай новый QR-код.', 'error');
      return;
    }
    if (kisQrLastApproved === code || kisQrLoginBusy) return;
    kisQrLastApproved = code;
    kisQrLoginBusy = true;
    try {
      const payload = kisDecodeJwt(access) || {};
      const uid = String(payload.sub || payload.user_id || '');
      if (!uid) throw new Error('Не удалось определить аккаунт из сессии. Создай новый QR-код.');
      const session = { access_token: access, refresh_token: refresh, user: { id: uid, email: payload.email || '' } };
      if (typeof window.attachSessionToAccount !== 'function' || typeof window.start !== 'function') {
        throw new Error('Приложение ещё не готово. Попробуй ещё раз через пару секунд.');
      }
      await window.attachSessionToAccount(session);
      try { user = session.user; } catch (e) {}
      const linkId = String(data && data.link_id || '');
      if (linkId) {
        try { localStorage.setItem('kischat_qr_link_id', linkId); } catch (e) {}
      }
      await window.start();
      setStatus(status, 'Вход выполнен!', 'ok');
      const overlay = $('qrLoginOverlay');
      if (overlay) overlay.classList.add('hidden');
      if (typeof showSystemNotice === 'function') showSystemNotice('Вход по QR-коду выполнен ✅');
      try { if (typeof window.kischatConfirmPurchase === 'function') {} } catch (e) {}
      if (typeof window.__kisRefreshGiftStatus === 'function') { try { await window.__kisRefreshGiftStatus(); } catch (e) {} }
    } catch (e) {
      kisQrLastApproved = '';
      setStatus(status, e.message || 'Не удалось войти по QR-коду.', 'error');
      kisQrSchedule();
    } finally {
      kisQrLoginBusy = false;
    }
  }

  async function kisQrPoll() {
    if (!kisQrCurrentCode) return;
    if (Date.now() > kisQrExpiresAt + 1500) {
      kisQrStopTimers();
      kisQrUpdateCountdown();
      setStatus($('qrLoginStatus'), 'Срок действия QR-кода истёк. Нажми «Новый QR-код».', 'error');
      return;
    }
    const code = kisQrCurrentCode;
    const res = await kisRpcSafe('get_kischat_qr_login_status', { p_code: code });
    if (res.error || !res.data || code !== kisQrCurrentCode) return;
    const data = res.data;
    if (data.status === 'pending') {
      if (data.expires_at) {
        const exp = new Date(data.expires_at).getTime();
        if (!isNaN(exp)) kisQrExpiresAt = exp;
      }
      return;
    }
    if (data.status === 'approved') {
      kisQrStopTimers();
      setStatus($('qrLoginStatus'), 'Вход подтверждён — выполняем вход…', 'ok');
      await kisQrLoginWithSession(data, code);
      return;
    }
    if (data.status === 'expired' || data.status === 'consumed') {
      kisQrStopTimers();
      const expire = $('qrLoginExpire');
      if (expire) { expire.textContent = ''; expire.classList.remove('is-expired'); }
      setStatus($('qrLoginStatus'), data.status === 'consumed' ? 'Этот QR-код уже использован. Создай новый.' : 'Срок действия QR-кода истёк. Нажми «Новый QR-код».', 'error');
    }
  }

  async function kisQrStart() {
    if (kisQrStarting) return;
    kisQrStarting = true;
    kisQrStopTimers();
    kisQrCurrentCode = null;
    kisQrLastApproved = '';
    const status = $('qrLoginStatus');
    const sub = $('qrLoginSubtitle');
    const expire = $('qrLoginExpire');
    const codeNode = $('qrLoginCode');
    const copyBtn = $('qrLoginCopy');
    if (sub) sub.textContent = 'Отсканируй QR-код телефоном, на котором уже открыт KisChat';
    if (expire) { expire.textContent = ''; expire.classList.remove('is-expired'); }
    if (codeNode) codeNode.textContent = '••••••••';
    if (copyBtn) copyBtn.disabled = true;
    const box = $('qrLoginBox');
    if (box) {
      box.replaceChildren();
      const ph = document.createElement('div');
      ph.className = 'qr-placeholder';
      ph.textContent = 'Генерируем QR-код…';
      box.append(ph);
    }
    setStatus(status, 'Создаём QR-код…', '');
    try {
      if (typeof window.ensureDb === 'function') { try { await window.ensureDb(); } catch (e) {} }
      const res = await kisRpcSafe('create_kischat_qr_login', {});
      if (res.error) {
        setStatus(status, res.missing ? kisMissingMigrationMessage(KIS_UN_MIG) : rpcErrorMessage(res.error, KIS_UN_MIG), 'error');
        if (box) {
          box.replaceChildren();
          const ph = document.createElement('div');
          ph.className = 'qr-placeholder is-error';
          ph.textContent = 'Вход по QR-коду пока недоступен.';
          box.append(ph);
        }
        return;
      }
      const data = (res.data && typeof res.data === 'object') ? res.data : {};
      const code = String(data.code || '').trim();
      if (!code) throw new Error('Сервер не вернул код входа.');
      kisQrCurrentCode = code;
      const parsed = data.expires_at ? new Date(data.expires_at).getTime() : NaN;
      kisQrExpiresAt = !isNaN(parsed) ? parsed : (Date.now() + Number(data.expires_in || 180) * 1000);
      kisQrRenderCode(code);
      setStatus(status, 'Ожидаем подтверждение на телефоне…', '');
      kisQrSchedule();
    } catch (e) {
      setStatus(status, e.message || 'Не удалось создать QR-код.', 'error');
    } finally {
      kisQrStarting = false;
    }
  }

  function kisOpenQrApprove(code) {
    const c = String(code || '').trim();
    if (!c) return;
    kisQrApproveCode = c;
    const overlay = $('qrApproveOverlay');
    if (!overlay) return;
    const codeNode = $('qrApproveOverlayCode');
    if (codeNode) codeNode.textContent = c;
    const btn = $('qrApproveOverlayConfirm');
    if (btn) btn.disabled = false;
    setStatus($('qrApproveOverlayStatus'), '', '');
    overlay.classList.remove('hidden');
  }

  async function kisConfirmQrApprove() {
    const code = kisQrApproveCode || '';
    const status = $('qrApproveOverlayStatus');
    const btn = $('qrApproveOverlayConfirm');
    if (!code || !btn || btn.disabled) return;
    btn.disabled = true;
    setStatus(status, 'Получаем сессию и подтверждаем вход…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      let session = null;
      try {
        const got = await db.auth.getSession();
        session = got && got.data ? got.data.session : null;
      } catch (e) {}
      if (!session || !session.access_token || !session.refresh_token) {
        try {
          const ref = await db.auth.refreshSession();
          if (ref && ref.data) session = ref.data.session;
        } catch (e) {}
      }
      if (!session || !session.access_token || !session.refresh_token) {
        throw new Error('Не удалось получить сессию текущего устройства. Войди в аккаунт заново.');
      }
      const res = await kisRpcSafe('approve_kischat_qr_login', {
        p_code: code,
        p_access_token: session.access_token,
        p_refresh_token: session.refresh_token
      });
      if (res.error) {
        setStatus(status, res.missing ? kisMissingMigrationMessage(KIS_UN_MIG) : rpcErrorMessage(res.error, KIS_UN_MIG), 'error');
        btn.disabled = false;
        return;
      }
      if (!res.data || !res.data.ok) throw new Error('Не удалось подтвердить вход.');
      setStatus(status, 'Вход подтверждён! На другом устройстве откроется KisChat.', 'ok');
      setTimeout(() => {
        const overlay = $('qrApproveOverlay');
        if (overlay) overlay.classList.add('hidden');
        kisQrApproveCode = null;
      }, 900);
    } catch (e) {
      setStatus(status, e.message || 'Не удалось подтвердить вход.', 'error');
      btn.disabled = false;
    }
  }

  function kisHandleQrParam(force) {
    try {
      const params = new URLSearchParams(window.location.search || '');
      const qr = String(params.get('qr') || '').trim();
      if (!qr) return false;
      if (!force && kisQrHandledParam === qr) return false;
      if (typeof user === 'undefined' || !user) return false;
      const overlay = $('qrApproveOverlay');
      if (!overlay) return false;
      kisQrHandledParam = qr;
      kisOpenQrApprove(qr);
      return true;
    } catch (e) { return false; }
  }
  window.__kisHandleQrParam = kisHandleQrParam;

  function kisAfterLoginTasks() {
    if (typeof user === 'undefined' || !user) return;
    try { kisHandleQrParam(); } catch (e) {}
    try { window.__kisRefreshGiftStatus(); } catch (e) {}
    try { kisUpdateProfileShowcase(); } catch (e) {}
  }

  /* ------------------------------------------------ event bindings: usernames + QR + settings preview */
  on($('usernameSort'), 'change', () => { window.__kisLoadUsernames(); });
  on($('usernameCollectionRefresh'), 'click', () => { window.__kisLoadUsernames(); });
  on($('usernameMarketRefresh'), 'click', () => { window.__kisLoadUsernames(); });
  on($('unAdminCreate'), 'click', kisAdminSubmit);
  on($('unAdminCancelEdit'), 'click', () => { kisAdminResetForm(); setStatus($('unAdminStatus'), '', ''); });
  on($('unAdminRefresh'), 'click', () => { window.__kisLoadUsernameAdmin(); });
  on($('openSettings'), 'click', () => { try { kisUpdateProfileShowcase(); } catch (e) {} });

  on($('openQrLogin'), 'click', () => {
    $('qrLoginOverlay')?.classList.remove('hidden');
    kisQrStart();
  });
  on($('qrLoginRefresh'), 'click', () => kisQrStart());
  on($('qrLoginClose'), 'click', () => {
    kisQrStopTimers();
    $('qrLoginOverlay')?.classList.add('hidden');
    kisQrCurrentCode = null;
  });
  if ($('qrLoginOverlay')) $('qrLoginOverlay').addEventListener('click', (e) => {
    if (e.target !== $('qrLoginOverlay')) return;
    kisQrStopTimers();
    $('qrLoginOverlay').classList.add('hidden');
    kisQrCurrentCode = null;
  });
  on($('qrLoginCopy'), 'click', async () => {
    const code = kisQrCurrentCode;
    const status = $('qrLoginStatus');
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setStatus(status, 'Код скопирован.', 'ok');
    } catch (e) {
      setStatus(status, 'Не удалось скопировать автоматически — выдели код и скопируй вручную.', 'error');
    }
  });
  on($('qrApproveBtn'), 'click', () => {
    const input = $('qrApproveInput');
    const code = String(input?.value || '').trim().replace(/\s+/g, '');
    if (!code) { setStatus($('qrApproveStatus'), 'Вставь код из QR-окна.', 'error'); return; }
    if (input) input.value = '';
    setStatus($('qrApproveStatus'), '', '');
    kisOpenQrApprove(code);
  });
  on($('qrApproveOverlayConfirm'), 'click', kisConfirmQrApprove);
  on($('qrApproveOverlayCancel'), 'click', () => {
    $('qrApproveOverlay')?.classList.add('hidden');
    kisQrApproveCode = null;
  });
  if ($('qrApproveOverlay')) $('qrApproveOverlay').addEventListener('click', (e) => {
    if (e.target !== $('qrApproveOverlay')) return;
    $('qrApproveOverlay').classList.add('hidden');
    kisQrApproveCode = null;
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const order = ['usernameInfoOverlay', 'usernamePreviewOverlay', 'giftInfoOverlay', 'qrApproveOverlay', 'qrLoginOverlay'];
    let hit = null;
    for (let i = 0; i < order.length; i += 1) {
      const node = $(order[i]);
      if (node && !node.classList.contains('hidden')) { hit = node; break; }
    }
    if (!hit) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (hit.id === 'qrLoginOverlay') {
      kisQrStopTimers();
      hit.classList.add('hidden');
      kisQrCurrentCode = null;
    } else if (hit.id === 'qrApproveOverlay') {
      hit.classList.add('hidden');
      kisQrApproveCode = null;
    } else if (hit.id === 'giftInfoOverlay') {
      closeKisGiftInfo();
    } else if (hit.id === 'usernameInfoOverlay') {
      kisCloseUsernameInfo();
    } else {
      hit.classList.add('hidden');
    }
  }, true);

  if (typeof window.start === 'function') {
    const kisBaseStart = window.start;
    window.start = async function () {
      const out = await kisBaseStart.apply(this, arguments);
      setTimeout(() => { try { kisAfterLoginTasks(); } catch (e) {} }, 0);
      return out;
    };
  }

  setTimeout(() => { try { kisAfterLoginTasks(); } catch (e) {} }, 1200);
  setInterval(() => {
    if (typeof user !== 'undefined' && user) {
      try { if (kisHandleQrParam()) return; } catch (e) {}
    }
  }, 1500);

  /* ==================================================== Limited Gifts */
  const LG_MIGRATION = '007_kischat_limited_gifts.sql';
  const LG_MIGRATION_WEAR = '009_kischat_limited_wear_fee.sql';
  const LG_MIGRATION_APPEARANCE = '011_kischat_limited_gift_appearance.sql';
  const LG_CUSTOMIZE_PRICE = 50;
  const LG_BUCKET = 'kischat-limited-gifts';
  const LG_RARITY = {
    common: { label: 'Common', ru: 'Обычный', icon: '✦', rank: 1 },
    rare: { label: 'Rare', ru: 'Редкий', icon: '✧', rank: 2 },
    epic: { label: 'Epic', ru: 'Эпический', icon: '❖', rank: 3 },
    legendary: { label: 'Legendary', ru: 'Легендарный', icon: '👑', rank: 4 },
    mythic: { label: 'Mythic', ru: 'Мифический', icon: '☄', rank: 5 }
  };
  const LG_MEDIA_EMOJI = { common: '🎁', rare: '💎', epic: '🔮', legendary: '👑', mythic: '🔥' };
  let lgCatalog = [];
  let lgOwned = [];
  let lgPurchaseState = null;
  let lgNotifTimer = null;
  let lgNotifBusy = false;
  let lgHighlightKey = null;
  let lgMarket = [];
  let lgMarketPurchase = null;
  let lgEditingId = null;
  let lgOwnAppearance = null;
  let lgPublicProfileSeq = 0;
  let lgPublicProfileUserId = null;
  let lgWearBusy = false;

  const lgRarity = (r) => LG_RARITY[String(r || 'common').toLowerCase()] || LG_RARITY.common;
  const lgCoins = (n) => Number(n || 0).toLocaleString('ru-RU') + ' KisCoins';
  const lgDate = (v) => { if (!v) return '—'; const d = new Date(v); return isNaN(d.getTime()) ? '—' : d.toLocaleString('ru-RU'); };
  const lgEl = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const lgNormalizeUrl = (u) => String(u || '').trim();
  const lgUuid = () => (window.crypto && typeof window.crypto.randomUUID === 'function')
    ? window.crypto.randomUUID()
    : (Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2));

  function lgEmojiList(value) {
    let arr = [];
    if (Array.isArray(value)) arr = value.slice();
    else if (typeof value === 'string') arr = value.split(/[\s,]+/);
    const seen = new Set();
    const out = [];
    arr.forEach((raw) => {
      const s = String(raw == null ? '' : raw).trim();
      if (!s || seen.has(s)) return;
      seen.add(s);
      out.push(s);
    });
    return out.slice(0, 12);
  }

  function lgWearColor(value) {
    const v = String(value || '').trim().toLowerCase();
    return /^#[0-9a-f]{6}$/.test(v) ? v : '#6d5cff';
  }

  function lgConfirm(message) {
    try {
      if (typeof kischatConfirmPurchase === 'function') return !!kischatConfirmPurchase(message);
      if (typeof window.confirm === 'function') return !!window.confirm(message);
    } catch (e) { console.warn('confirm', e); }
    return true;
  }

  function lgGiftLook(item) {
    const src = item || {};
    const hasOwnColor = src.wear_color != null && String(src.wear_color).trim() !== '';
    const hasOwnEmojis = Array.isArray(src.wear_emojis) && src.wear_emojis.length > 0;
    const color = lgWearColor(hasOwnColor ? src.wear_color : src.collection_wear_color);
    const emojis = hasOwnEmojis ? lgEmojiList(src.wear_emojis) : lgEmojiList(src.collection_wear_emojis);
    return { color, emojis, custom: !!src.appearance_custom };
  }

  function lgLookChip(item, cls) {
    const look = lgGiftLook(item);
    const wrap = lgEl('div', 'lg-look' + (cls ? ' ' + cls : ''));
    wrap.dataset.lgLookColor = look.color;
    wrap.dataset.lgLookCustom = look.custom ? '1' : '0';
    const dot = lgEl('span', 'lg-look-dot');
    dot.style.background = look.color;
    dot.setAttribute('aria-hidden', 'true');
    wrap.append(dot);
    wrap.append(lgEl('span', 'lg-look-emojis', look.emojis.length ? look.emojis.slice(0, 6).join(' ') : '🎁'));
    wrap.append(lgEl('span', 'lg-look-label', look.custom ? 'Индивидуально' : 'Оформление'));
    return wrap;
  }

  async function lgRefreshGiftStatusUI() {
    try {
      if (typeof window.__kisRefreshGiftStatus === 'function') await window.__kisRefreshGiftStatus();
    } catch (e) {}
    try {
      if (typeof window.__kisRefreshShowcase === 'function') window.__kisRefreshShowcase();
    } catch (e) {}
  }

  function lgBuildEmojiLayer(emojis, count) {
    const layer = lgEl('div', 'lg-wear-emojis');
    layer.setAttribute('aria-hidden', 'true');
    if (!emojis.length) return layer;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i += 1) frag.append(lgEl('span', null, emojis[i % emojis.length]));
    layer.append(frag);
    return layer;
  }

  function lgApplyMeAppearance() {
    const me = $('me');
    if (!me) return;
    const old = me.querySelector(':scope > .lg-wear-emojis');
    if (old) old.remove();
    const data = lgOwnAppearance && lgOwnAppearance.worn ? lgOwnAppearance : null;
    if (!data) {
      me.classList.remove('lg-wearing');
      me.style.removeProperty('--lg-wear-color');
      return;
    }
    const color = lgWearColor(data.wear_color);
    const emojis = lgEmojiList(data.wear_emojis);
    me.style.setProperty('--lg-wear-color', color);
    me.classList.add('lg-wearing');
    if (emojis.length) me.prepend(lgBuildEmojiLayer(emojis, 36));
  }

  function lgResetPublicProfileAppearance() {
    const overlay = $('publicProfileOverlay');
    if (!overlay) return;
    const modal = overlay.querySelector('.profile-modal');
    const cover = overlay.querySelector('.profile-cover');
    if (modal) {
      modal.classList.remove('lg-wearing');
      modal.style.removeProperty('--lg-wear-color');
    }
    if (cover) {
      cover.classList.remove('lg-wearing');
      cover.style.removeProperty('--lg-wear-color');
      cover.querySelectorAll(':scope > .lg-wear-emojis').forEach((n) => n.remove());
    }
  }

  function lgApplyPublicProfileAppearance(data) {
    const overlay = $('publicProfileOverlay');
    if (!overlay) return;
    const modal = overlay.querySelector('.profile-modal');
    const cover = overlay.querySelector('.profile-cover');
    if (!modal || !cover) return;
    cover.querySelectorAll(':scope > .lg-wear-emojis').forEach((n) => n.remove());
    if (!data || !data.worn) {
      modal.classList.remove('lg-wearing');
      modal.style.removeProperty('--lg-wear-color');
      cover.classList.remove('lg-wearing');
      cover.style.removeProperty('--lg-wear-color');
      return;
    }
    const color = lgWearColor(data.wear_color);
    const emojis = lgEmojiList(data.wear_emojis);
    modal.style.setProperty('--lg-wear-color', color);
    modal.classList.add('lg-wearing');
    cover.style.setProperty('--lg-wear-color', color);
    cover.classList.add('lg-wearing');
    if (emojis.length) cover.append(lgBuildEmojiLayer(emojis, 63));
  }

  async function loadOwnLimitedAppearance() {
    if (typeof db === 'undefined' || !db || typeof user === 'undefined' || !user) {
      lgOwnAppearance = null;
      lgApplyMeAppearance();
      return;
    }
    try {
      const r = await db.rpc('get_kischat_limited_profile_appearance', { p_user_id: null });
      if (r && r.error) {
        const msg = String(r.error.message || '');
        if (r.error.code === 'PGRST202' || /could not find the function|schema cache/i.test(msg)) {
          lgOwnAppearance = null;
          lgApplyMeAppearance();
        }
        return;
      }
      lgOwnAppearance = r && r.data && r.data.worn ? r.data : null;
      lgApplyMeAppearance();
    } catch (e) {
      // 009 may not be applied yet — keep the current profile look.
    }
  }

  async function lgLoadPublicProfileAppearance(userId) {
    if (!userId || typeof db === 'undefined' || !db) return;
    const seq = ++lgPublicProfileSeq;
    const overlay = $('publicProfileOverlay');
    try {
      const r = await db.rpc('get_kischat_limited_profile_appearance', { p_user_id: userId });
      if (!r || r.error) return;
      if (seq !== lgPublicProfileSeq || !overlay || overlay.classList.contains('hidden')) return;
      lgApplyPublicProfileAppearance(r.data || null);
    } catch (e) {}
  }

  async function lgRefreshOpenPublicAppearance() {
    const overlay = $('publicProfileOverlay');
    if (!overlay || overlay.classList.contains('hidden') || !lgPublicProfileUserId) return;
    await lgLoadPublicProfileAppearance(lgPublicProfileUserId);
  }

  if (typeof window.openPublicProfile === 'function') {
    const lgBaseOpenPublicProfile = window.openPublicProfile;
    window.openPublicProfile = async function (userId) {
      lgPublicProfileUserId = userId || null;
      lgPublicProfileSeq += 1;
      lgResetPublicProfileAppearance();
      try { await lgBaseOpenPublicProfile.apply(this, arguments); } catch (e) { console.warn('public profile', e); }
      if (userId) await lgLoadPublicProfileAppearance(userId);
    };
  }

  if (typeof window.updateMyProfileDisplay === 'function') {
    const lgBaseUpdateMyProfileDisplay = window.updateMyProfileDisplay;
    window.updateMyProfileDisplay = function () {
      const out = lgBaseUpdateMyProfileDisplay.apply(this, arguments);
      lgApplyMeAppearance();
      return out;
    };
  }

  const lgPublicOverlay = $('publicProfileOverlay');
  if (lgPublicOverlay) {
    lgPublicOverlay.addEventListener('click', (e) => {
      if (e.target !== lgPublicOverlay && !(e.target.closest && e.target.closest('#closePublicProfile'))) return;
      lgPublicProfileSeq += 1;
      lgPublicProfileUserId = null;
      setTimeout(lgResetPublicProfileAppearance, 0);
    }, true);
  }

  function lgModelSrc(item) {
    const mp = lgNormalizeUrl(item && item.model_path);
    if (mp) {
      if (/^https?:\/\//i.test(mp)) return mp;
      if (/^\.{0,2}\//.test(mp)) return mp;
      if (/^gifts\//i.test(mp)) return './' + mp;
      const file = mp.split(/[\\/]/).pop().toLowerCase();
      if (GIFT_FILES.has(file)) return GIFT_BASE + file;
      return './' + mp.replace(/^\/+/, '');
    }
    return giftModelSrc(item, 0);
  }

  function lgMedia(item, cls, opts) {
    const o = opts || {};
    const title = (item && item.title) || 'Лимитированный подарок';
    const rarity = lgRarity(item && item.rarity);
    const mv = giftViewer(lgModelSrc(item), 'lg-model ' + (cls || ''), 'Подарок — ' + title, o.emoji || LG_MEDIA_EMOJI[rarity.label.toLowerCase()] || '🎁', {
      lazy: !!o.lazy,
      speed: o.speed || '18deg',
      orbit: o.orbit || '30deg 70deg 112%',
      prompt: !!o.prompt
    });
    if (!o.interactive) {
      mv.removeAttribute('camera-controls');
      mv.removeAttribute('interaction-prompt');
      mv.style.pointerEvents = 'none';
    }
    const img = lgNormalizeUrl(item && item.image_url);
    if (img && /^(https?:\/\/|\.{0,2}\/)/i.test(img)) mv.setAttribute('poster', img);
    return mv;
  }

  function lgProgress(issued, total) {
    const wrap = lgEl('div', 'lg-progress');
    const bar = lgEl('span');
    const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((Number(issued || 0) / Number(total)) * 100))) : 0;
    bar.style.width = pct + '%';
    wrap.append(bar);
    return wrap;
  }

  function lgRarityBadge(rarity) {
    const r = lgRarity(rarity);
    const badge = lgEl('span', 'lg-rarity-badge', r.icon + ' ' + r.label);
    badge.title = r.ru;
    return badge;
  }

  function lgCard(item, mode) {
    const owned = mode === 'owned';
    const rarity = lgRarity(item.rarity).label.toLowerCase();
    const card = lgEl('article', 'lg-card lg-r-' + rarity);
    card.tabIndex = 0;
    if (owned) card.dataset.giftId = item.id;
    else card.dataset.collectionId = item.id;
    if (owned && lgHighlightKey === item.id) card.classList.add('is-highlight');
    if (!owned && lgHighlightKey === 'collection:' + item.id) card.classList.add('is-highlight');

    const media = lgEl('div', 'lg-card-media');
    media.append(lgMedia(item, 'lg-card-model', { lazy: true, speed: rarity === 'mythic' ? '30deg' : '18deg' }));
    const top = lgEl('div', 'lg-card-top');
    top.append(lgRarityBadge(item.rarity));
    const serial = owned ? item.serial_label : (item.status === 'ended' ? 'Завершён' : 'Тираж ' + Number(item.total_supply).toLocaleString('ru-RU'));
    top.append(lgEl('span', 'lg-serial-chip', serial));
    media.append(top);
    card.append(media);

    const body = lgEl('div', 'lg-card-body');
    body.append(lgEl('h4', 'lg-card-title', item.title || 'Подарок'));
    const desc = lgEl('p', 'lg-card-desc', item.description || 'Лимитированный цифровой подарок KisChat.');
    body.append(desc);

    if (owned) {
      const meta = lgEl('div', 'lg-card-meta');
      meta.append(lgEl('span', 'lg-edition', 'Серия ' + item.serial_label + ' из ' + Number(item.total_supply).toLocaleString('ru-RU')));
      meta.append(lgEl('span', null, lgDate(item.acquired_at).split(',')[0]));
      body.append(meta);
      body.append(lgLookChip(item, 'lg-card-look'));
      if (item.listing_id) {
        const flag = lgEl('div', 'lg-listing-flag');
        flag.append(lgEl('span', null, 'На продаже · ' + lgCoins(item.listing_price)));
        body.append(flag);
      }
      const foot = lgEl('div', 'lg-card-foot');
      foot.append(lgEl('span', 'lg-edition', lgRarity(item.rarity).ru));
      if (item.listing_id) {
        const cancelBtn = lgEl('button', 'lg-btn lg-btn-ghost', 'Снять с продажи');
        cancelBtn.type = 'button';
        cancelBtn.dataset.lgCancelListing = item.listing_id;
        cancelBtn.onclick = (e) => { e.stopPropagation(); lgCancelListing(item.listing_id, cancelBtn); };
        foot.append(cancelBtn);
      }
      const wearBtn = lgEl('button', 'lg-btn lg-btn-ghost lg-wear-btn' + (item.is_worn ? ' is-worn' : ''), item.is_worn ? 'Снять' : 'Носить');
      wearBtn.type = 'button';
      wearBtn.dataset.lgWear = item.id;
      wearBtn.dataset.lgWearAction = item.is_worn ? 'unwear' : 'wear';
      wearBtn.title = item.is_worn ? 'Снять подарок с профиля' : 'Носить подарок на профиле';
      wearBtn.setAttribute('aria-label', wearBtn.title);
      wearBtn.onclick = (e) => { e.stopPropagation(); lgToggleWear(item, wearBtn, $('lgOwnedStatus')); };
      foot.append(wearBtn);
      const btn = lgEl('button', 'lg-btn lg-btn-ghost', 'Открыть');
      btn.type = 'button';
      btn.dataset.lgOpenGift = item.id;
      btn.onclick = (e) => { e.stopPropagation(); openLgDetailGift(item.id); };
      foot.append(btn);
      body.append(foot);
    } else {
      const issued = Number(item.issued_count || 0);
      const total = Number(item.total_supply || 0);
      const remaining = item.remaining != null ? Number(item.remaining) : Math.max(0, total - issued);
      const meta = lgEl('div', 'lg-card-meta');
      meta.append(lgEl('span', 'lg-edition', 'Выпущено ' + issued.toLocaleString('ru-RU') + ' / ' + total.toLocaleString('ru-RU')));
      meta.append(lgEl('span', 'lg-edition', remaining > 0 ? 'Осталось ' + remaining.toLocaleString('ru-RU') : 'Тираж закончен'));
      body.append(meta);
      body.append(lgProgress(issued, total));
      const foot = lgEl('div', 'lg-card-foot');
      foot.append(lgEl('span', 'lg-price' + (Number(item.price) === 0 ? ' is-free' : ''), Number(item.price) === 0 ? 'Бесплатно' : lgCoins(item.price)));
      const canBuy = item.status === 'active' && remaining > 0;
      const btn = lgEl('button', 'lg-btn', canBuy ? 'Купить' : 'Открыть');
      btn.type = 'button';
      btn.dataset.rarity = rarity;
      if (item.status === 'active' && remaining > 0) btn.classList.add('lg-btn');
      btn.onclick = (e) => { e.stopPropagation(); openLgDetailCollection(item); };
      foot.append(btn);
      body.append(foot);
    }
    card.append(body);

    const openCard = () => { if (owned) openLgDetailGift(item.id); else openLgDetailCollection(item); };
    card.addEventListener('click', openCard);
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCard(); } });
    return card;
  }

  function lgSortPrimary(items, sort) {
    const arr = items.slice();
    const mode = String(sort || 'new');
    const dateOf = (x) => {
      const d = new Date(x.launched_at || x.created_at || 0).getTime();
      return isNaN(d) ? 0 : d;
    };
    arr.sort((a, b) => {
      if (mode === 'price_asc') return Number(a.price || 0) - Number(b.price || 0) || dateOf(b) - dateOf(a);
      if (mode === 'price_desc') return Number(b.price || 0) - Number(a.price || 0) || dateOf(b) - dateOf(a);
      if (mode === 'rarity') return lgRarity(b.rarity).rank - lgRarity(a.rarity).rank || dateOf(b) - dateOf(a);
      return dateOf(b) - dateOf(a);
    });
    return arr;
  }

  function lgRenderPrimary(error) {
    const host = $('lgMarketPrimary');
    if (!host) return;
    host.replaceChildren();
    if (error) {
      host.append(lgEl('div', 'lg-empty', 'Не удалось загрузить доступные подарки.'));
      return;
    }
    const sort = ($('lgMarketSort') && $('lgMarketSort').value) || 'new';
    const offers = lgSortPrimary(lgCatalog.filter((item) => item && item.status === 'active'), sort);
    if (!offers.length) {
      host.append(lgEl('div', 'lg-empty', 'Сейчас нет доступных к покупке лимитированных подарков. Загляни позже.'));
      return;
    }
    const frag = document.createDocumentFragment();
    offers.forEach((item) => frag.append(lgCard(item, 'catalog')));
    host.append(frag);
  }

  async function loadLimitedCatalog(report) {
    const status = $('lgMarketStatus');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('get_kischat_limited_catalog');
      if (r.error) throw r.error;
      lgCatalog = Array.isArray(r.data) ? r.data : [];
      lgRenderPrimary();
      if (report && status && status.classList.contains('error')) setStatus(status, '', '');
    } catch (e) {
      lgCatalog = [];
      lgRenderPrimary(e);
      if (report && status) setStatus(status, rpcErrorMessage(e, LG_MIGRATION), 'error');
    }
  }

  function lgRenderOwned() {
    const host = $('lgOwned');
    const summary = $('lgOwnedSummary');
    if (!host) return;
    host.replaceChildren();
    if (summary) {
      if (!lgOwned.length) summary.textContent = 'У тебя пока нет лимитированных подарков.';
      else {
        const counts = {};
        lgOwned.forEach((g) => { const k = lgRarity(g.rarity).label; counts[k] = (counts[k] || 0) + 1; });
        const parts = Object.keys(counts).sort((a, b) => (LG_RARITY[b.toLowerCase()] || LG_RARITY.common).rank - (LG_RARITY[a.toLowerCase()] || LG_RARITY.common).rank).map((k) => k + ': ' + counts[k]);
        summary.textContent = 'В коллекции ' + lgOwned.length + ' ' + (lgOwned.length === 1 ? 'подарок' : (lgOwned.length < 5 ? 'подарка' : 'подарков')) + ' · ' + parts.join(' · ');
      }
    }
    if (!lgOwned.length) {
      host.append(lgEl('div', 'lg-empty', 'Здесь появятся купленные и подаренные тебе лимитированные подарки.'));
      return;
    }
    const frag = document.createDocumentFragment();
    lgOwned.forEach((item) => frag.append(lgCard(item, 'owned')));
    host.append(frag);
  }

  async function loadLimitedMyGifts() {
    const host = $('lgOwned');
    const status = $('lgOwnedStatus');
    if (!host) return;
    const sort = ($('lgSort') && $('lgSort').value) || 'date';
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('get_kischat_limited_my_gifts', { p_sort: sort });
      if (r.error) throw r.error;
      lgOwned = Array.isArray(r.data) ? r.data : [];
      lgRenderOwned();
      if (status && status.classList.contains('error')) setStatus(status, '', '');
    } catch (e) {
      host.replaceChildren();
      host.append(lgEl('div', 'lg-empty', 'Не удалось загрузить твои подарки.'));
      if (status) setStatus(status, rpcErrorMessage(e, LG_MIGRATION), 'error');
    }
  }

  async function lgToggleWear(gift, btn, statusEl) {
    if (!gift || !gift.id || lgWearBusy) return;
    const makeWorn = !gift.is_worn;
    lgWearBusy = true;
    if (btn) { btn.disabled = true; btn.dataset.lgWearBusy = '1'; }
    const status = statusEl || $('lgOwnedStatus');
    setStatus(status, makeWorn ? 'Надеваем подарок на профиль…' : 'Снимаем подарок с профиля…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = makeWorn
        ? await db.rpc('wear_kischat_limited_gift', { p_gift_id: gift.id })
        : await db.rpc('unwear_kischat_limited_gift', {});
      if (r.error) throw r.error;
      const data = r.data || {};
      const worn = makeWorn ? data.worn !== false : false;
      gift.is_worn = worn;
      lgOwned.forEach((g) => { if (g.id === gift.id) g.is_worn = worn; });
      if (worn) {
        lgOwnAppearance = Object.assign({}, data, {
          worn: true,
          wear_color: data.wear_color || gift.wear_color,
          wear_emojis: data.wear_emojis != null ? data.wear_emojis : (gift.wear_emojis || [])
        });
      } else {
        lgOwnAppearance = null;
      }
      lgApplyMeAppearance();
      if (btn) {
        btn.textContent = worn ? 'Снять' : 'Носить';
        btn.classList.toggle('is-worn', worn);
        btn.dataset.lgWearAction = worn ? 'unwear' : 'wear';
        btn.title = worn ? 'Снять подарок с профиля' : 'Носить подарок на профиле';
        btn.setAttribute('aria-label', btn.title);
      }
      setStatus(status, worn ? 'Подарок надет: профиль перекрашен, фоновые эмодзи включены.' : 'Подарок снят с профиля.', 'ok');
      if (typeof showSystemNotice === 'function') {
        showSystemNotice(worn
          ? 'Подарок «' + (gift.title || '') + '» теперь на твоём профиле ✨'
          : 'Подарок «' + (gift.title || '') + '» снят с профиля');
      }
      await Promise.all([loadLimitedMyGifts(), loadLimitedMarketplace(false), loadOwnLimitedAppearance()]);
      await lgRefreshOpenPublicAppearance();
      await lgRefreshGiftStatusUI();
      if (ownerVisible()) loadLimitedAdmin();
    } catch (e) {
      setStatus(status, rpcErrorMessage(e, LG_MIGRATION_WEAR), 'error');
    } finally {
      lgWearBusy = false;
      if (btn && btn.isConnected) { btn.disabled = false; btn.removeAttribute('data-lg-wear-busy'); }
    }
  }

  /* ------------------------------------------------ marketplace */
  function lgMarketCard(item) {
    const rarity = lgRarity(item.rarity).label.toLowerCase();
    const card = lgEl('article', 'lg-card lg-r-' + rarity);
    card.tabIndex = 0;
    card.dataset.listingId = item.listing_id;
    card.dataset.giftId = item.gift_id;

    const media = lgEl('div', 'lg-card-media');
    media.append(lgMedia(item, 'lg-card-model', { lazy: true, speed: rarity === 'mythic' ? '30deg' : '18deg' }));
    const top = lgEl('div', 'lg-card-top');
    top.append(lgRarityBadge(item.rarity));
    top.append(lgEl('span', 'lg-serial-chip', item.serial_label || ('#' + item.serial_number)));
    media.append(top);
    card.append(media);

    const body = lgEl('div', 'lg-card-body');
    body.append(lgEl('h4', 'lg-card-title', item.title || 'Лимитированный подарок'));
    body.append(lgEl('p', 'lg-card-desc', item.description || 'Лимитированный цифровой подарок KisChat.'));
    const meta = lgEl('div', 'lg-card-meta');
    meta.append(lgEl('span', 'lg-edition', 'Продавец: @' + (item.seller_username || 'пользователь')));
    meta.append(lgEl('span', 'lg-edition', 'Серия ' + (item.serial_label || ('#' + item.serial_number)) + ' / ' + Number(item.total_supply).toLocaleString('ru-RU')));
    body.append(meta);
    body.append(lgLookChip(item, 'lg-card-look'));
    const foot = lgEl('div', 'lg-card-foot');
    foot.append(lgEl('span', 'lg-price', lgCoins(item.price)));
    const buy = lgEl('button', 'lg-btn', item.is_mine ? 'Ваш лот' : 'Купить');
    buy.type = 'button';
    buy.dataset.rarity = rarity;
    buy.dataset.lgMarketBuy = item.listing_id;
    buy.disabled = !!item.is_mine;
    if (!item.is_mine) buy.onclick = (e) => { e.stopPropagation(); lgBuyListing(item, buy); };
    foot.append(buy);
    body.append(foot);
    card.append(body);

    const open = () => openLgDetailGift(item.gift_id);
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    return card;
  }

  function lgRenderMarketplace(error) {
    const host = $('lgMarket');
    if (!host) return;
    host.replaceChildren();
    if (error) {
      host.append(lgEl('div', 'lg-empty', 'Не удалось загрузить лоты коллекционеров.'));
      return;
    }
    if (!lgMarket.length) {
      host.append(lgEl('div', 'lg-empty', 'На маркетплейсе пока нет активных лотов. Выстави свой подарок из коллекции или загляни позже.'));
      return;
    }
    const frag = document.createDocumentFragment();
    lgMarket.forEach((item) => frag.append(lgMarketCard(item)));
    host.append(frag);
  }

  async function loadLimitedMarketplace(report) {
    const host = $('lgMarket');
    const status = $('lgMarketStatus');
    if (!host) return;
    let catErr = null;
    let mktErr = null;
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const sort = ($('lgMarketSort') && $('lgMarketSort').value) || 'new';
      const [catRes, mktRes] = await Promise.all([
        db.rpc('get_kischat_limited_catalog'),
        db.rpc('get_kischat_limited_marketplace', { p_sort: sort })
      ]);
      if (catRes.error) catErr = catRes.error;
      else lgCatalog = Array.isArray(catRes.data) ? catRes.data : [];
      if (mktRes.error) mktErr = mktRes.error;
      else lgMarket = Array.isArray(mktRes.data) ? mktRes.data : [];
    } catch (e) {
      catErr = e;
      mktErr = e;
    }
    if (catErr) lgCatalog = [];
    if (mktErr) lgMarket = [];
    lgRenderPrimary(catErr);
    lgRenderMarketplace(mktErr);
    const firstErr = mktErr || catErr;
    if (firstErr) {
      if (status) setStatus(status, rpcErrorMessage(firstErr, LG_MIGRATION), 'error');
    } else if (status && (report || status.classList.contains('error'))) {
      setStatus(status, '', '');
    }
  }

  async function lgBuyListing(item, btn, statusEl) {
    if (!item || !item.listing_id) return;
    if (lgMarketPurchase && lgMarketPurchase.listingId === item.listing_id && lgMarketPurchase.busy) return;
    const confirmed = lgConfirm('Купить подарок «' + (item.title || 'Лимитированный подарок') + '» ' + (item.serial_label || ('#' + (item.serial_number || ''))) + ' за ' + lgCoins(item.price) + '?\nСумма спишется с твоего баланса KisCoins, а подарок станет твоим.');
    if (!confirmed) return;
    const reqId = (lgMarketPurchase && lgMarketPurchase.listingId === item.listing_id && lgMarketPurchase.requestId)
      ? lgMarketPurchase.requestId
      : ('mkt-' + lgUuid());
    lgMarketPurchase = { listingId: item.listing_id, requestId: reqId, busy: true };
    const status = statusEl || $('lgMarketStatus');
    const oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Покупаем…';
    setStatus(status, 'Проверяем баланс и покупаем лот…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('buy_kischat_limited_listing', { p_listing_id: item.listing_id, p_request_id: reqId });
      if (r.error) throw r.error;
      const data = r.data || {};
      lgMarketPurchase = null;
      if (typeof showSystemNotice === 'function') showSystemNotice('Куплен подарок «' + (data.title || item.title) + '» ' + (data.serial_label || '') + ' за ' + lgCoins(data.price) + ' 🎉');
      if (typeof launchConfetti === 'function') launchConfetti();
      if (typeof refreshEconomyUI === 'function') { try { await refreshEconomyUI(); } catch (e) {} }
      await Promise.all([loadLimitedMyGifts(), loadLimitedMarketplace(false)]);
      if (ownerVisible()) loadLimitedAdmin();
      lgOpenReveal(data);
    } catch (e) {
      if (lgMarketPurchase) lgMarketPurchase.busy = false;
      btn.disabled = false;
      btn.textContent = oldText;
      setStatus(status, rpcErrorMessage(e, LG_MIGRATION), 'error');
    }
  }

  async function lgCancelListing(listingId, btn, giftId) {
    if (!listingId) return;
    if (btn) btn.disabled = true;
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('cancel_kischat_limited_listing', { p_listing_id: listingId });
      if (r.error) throw r.error;
      if (typeof showSystemNotice === 'function') showSystemNotice('Лот снят с продажи');
      await Promise.all([loadLimitedMyGifts(), loadLimitedMarketplace(false)]);
      if (ownerVisible()) loadLimitedAdmin();
      if (giftId && lgDetailOverlay && !lgDetailOverlay.classList.contains('hidden')) openLgDetailGift(giftId);
    } catch (e) {
      if (giftId && !lgDetailOverlay.classList.contains('hidden')) openLgDetailGift(giftId);
      if ($('lgOwnedStatus')) setStatus($('lgOwnedStatus'), rpcErrorMessage(e, LG_MIGRATION), 'error');
      if ($('lgMarketStatus')) setStatus($('lgMarketStatus'), rpcErrorMessage(e, LG_MIGRATION), 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function lgCreateListing(gift, input, btn, status) {
    const raw = String((input && input.value) || '').trim();
    const price = Number(raw);
    if (!raw || !Number.isInteger(price) || price < 1 || price > 1000000) {
      setStatus(status, 'Укажи цену целым числом от 1 до 1 000 000 KisCoins.', 'error');
      if (input) input.focus();
      return;
    }
    btn.disabled = true;
    setStatus(status, 'Выставляем подарок на продажу…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('create_kischat_limited_listing', { p_gift_id: gift.id, p_price: price });
      if (r.error) throw r.error;
      setStatus(status, 'Подарок выставлен на маркетплейс за ' + lgCoins(price) + '.', 'ok');
      if (typeof showSystemNotice === 'function') showSystemNotice('Подарок «' + (gift.title || '') + '» ' + (gift.serial_label || '') + ' выставлен на маркетплейсе');
      await Promise.all([loadLimitedMyGifts(), loadLimitedMarketplace(false)]);
      if (ownerVisible()) loadLimitedAdmin();
      setTimeout(() => { if (!lgDetailOverlay.classList.contains('hidden')) openLgDetailGift(gift.id); }, 400);
    } catch (e) {
      setStatus(status, rpcErrorMessage(e, LG_MIGRATION), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  /* ------------------------------------------------ detail modal */
  const lgDetailOverlay = $('lgDetailOverlay');
  const lgDetailBody = $('lgDetailBody');
  const lgDetailModal = lgDetailOverlay ? lgDetailOverlay.querySelector('.settings-modal') : null;
  let lgDetailSeq = 0;

  // Escape сначала закрывает карточку подарка и не даёт ему заодно закрыть настройки.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !lgDetailOverlay || lgDetailOverlay.classList.contains('hidden')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    lgCloseDetail();
  }, true);

  function lgResetDetail() {
    if (!lgDetailBody) return;
    lgDetailSeq += 1;
    lgDetailBody.replaceChildren();
    lgDetailBody.classList.remove('lg-reveal-host');
    lgDetailBody.style.position = '';
    lgDetailBody.style.minHeight = '';
    if (lgDetailModal) {
      lgDetailModal.classList.remove('lg-r-common', 'lg-r-rare', 'lg-r-epic', 'lg-r-legendary', 'lg-r-mythic');
      lgDetailModal.style.removeProperty('--lg-detail-c1');
      lgDetailModal.style.removeProperty('--lg-detail-glow');
    }
  }

  function lgCloseDetail() {
    if (!lgDetailOverlay) return;
    lgDetailOverlay.classList.add('hidden');
    lgResetDetail();
  }

  function lgOpenDetailShell() {
    if (!lgDetailOverlay) return;
    lgDetailOverlay.classList.remove('hidden');
    lgResetDetail();
  }

  function lgSetDetailRarity(rarity) {
    if (!lgDetailModal) return;
    const key = lgRarity(rarity).label.toLowerCase();
    lgDetailModal.classList.remove('lg-r-common', 'lg-r-rare', 'lg-r-epic', 'lg-r-legendary', 'lg-r-mythic');
    lgDetailModal.classList.add('lg-r-' + key);
    lgDetailModal.dataset.rarity = key;
  }

  function lgStat(label, value) {
    const box = lgEl('div', 'lg-stat');
    box.append(lgEl('span', null, label), lgEl('b', null, value == null || value === '' ? '—' : String(value)));
    return box;
  }

  function lgTimeline(owners) {
    const wrap = lgEl('div', 'lg-history');
    wrap.append(lgEl('h4', null, 'История владельцев'));
    if (!owners || !owners.length) {
      wrap.append(lgEl('div', 'settings-note', 'История пока пуста.'));
      return wrap;
    }
    const list = lgEl('div', 'lg-timeline');
    owners.forEach((o) => {
      const row = lgEl('div', 'lg-timeline-item');
      row.append(lgEl('span', 'lg-timeline-dot'));
      const copy = lgEl('div', 'lg-timeline-copy');
      let title = '';
      let sub = '';
      const fromName = o.from_display_name || (o.from_username ? '@' + o.from_username : '');
      const toName = o.to_display_name || (o.to_username ? '@' + o.to_username : '');
      if (o.kind === 'transfer') {
        title = fromName + ' → ' + toName;
        sub = 'Передача · ' + lgDate(o.created_at);
      } else if (o.kind === 'marketplace') {
        title = fromName + ' → ' + toName;
        sub = 'Покупка на маркетплейсе за ' + lgCoins(o.price) + ' · ' + lgDate(o.created_at);
      } else if (o.kind === 'admin_grant') {
        title = 'Выдан владельцем · ' + toName;
        sub = 'Бесплатный экземпляр · ' + lgDate(o.created_at);
      } else {
        title = 'Выпущен · первый владелец ' + toName;
        sub = (Number(o.price || 0) > 0 ? 'Покупка за ' + lgCoins(o.price) : 'Бесплатный выпуск') + ' · ' + lgDate(o.created_at);
      }
      copy.append(lgEl('b', null, title), lgEl('small', null, sub));
      row.append(copy);
      list.append(row);
    });
    wrap.append(list);
    return wrap;
  }

  function lgShowInCollection(giftId, collectionId) {
    lgCloseDetail();
    try {
      if (typeof openSettings === 'function') openSettings();
    } catch (e) { console.warn('openSettings', e); }
    try { refreshSettingsUI(giftId ? 'profile' : 'market'); } catch (e) {}
    setTimeout(() => {
      const sec = $(giftId ? 'limitedGiftsSection' : 'limitedMarketSection');
      if (sec && typeof sec.scrollIntoView === 'function') sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      let card = null;
      if (giftId) card = document.querySelector('#lgOwned .lg-card[data-gift-id="' + String(giftId).replace(/"/g, '\\"') + '"]');
      if (!card && collectionId) {
        const primary = document.querySelector('#lgMarketPrimary .lg-card[data-collection-id="' + String(collectionId).replace(/"/g, '\\"') + '"]');
        card = primary;
      }
      if (card) {
        card.classList.add('is-highlight');
        setTimeout(() => card.classList.remove('is-highlight'), 2000);
      }
    }, 160);
  }

  // Открывает модалку (если покупка шла с карточки маркета) и показывает анимацию вскрытия.
  function lgOpenReveal(data) {
    if (!lgDetailOverlay || !lgDetailBody) return;
    if (lgDetailOverlay.classList.contains('hidden')) lgOpenDetailShell();
    lgDetailSeq += 1;
    if ($('lgDetailTitle')) $('lgDetailTitle').textContent = 'Подарок получен';
    if ($('lgDetailSubtitle')) $('lgDetailSubtitle').textContent = 'Лимитированный подарок теперь в твоей коллекции';
    showLgReveal(data);
  }

  function showLgReveal(data) {
    if (!lgDetailBody) return;
    const rarity = lgRarity(data.rarity).label.toLowerCase();
    lgSetDetailRarity(rarity);
    if (lgDetailModal) {
      lgDetailModal.style.setProperty('--lg-detail-c1', 'var(--lg-' + rarity + '-1)');
      lgDetailModal.style.setProperty('--lg-detail-glow', 'var(--lg-' + rarity + '-glow)');
    }
    lgDetailBody.replaceChildren();
    lgDetailBody.classList.add('lg-reveal-host');
    lgDetailBody.style.position = 'relative';
    lgDetailBody.style.minHeight = '460px';

    const reveal = lgEl('div', 'lg-reveal lg-r-' + rarity);
    reveal.append(lgEl('div', 'lg-reveal-rays'));
    const gift = lgEl('div', 'lg-reveal-gift', '🎁');
    reveal.append(gift);

    const modelHolder = lgEl('div');
    modelHolder.style.position = 'relative';
    modelHolder.style.zIndex = '1';
    modelHolder.style.display = 'none';
    modelHolder.style.width = 'min(240px,60vw)';
    modelHolder.style.height = '210px';
    reveal.append(modelHolder);

    const title = lgEl('h3', 'lg-reveal-title', data.title || 'Лимитированный подарок');
    const serialLine = lgEl('div', 'lg-reveal-serial');
    serialLine.append(lgEl('span', null, lgRarity(data.rarity).icon + ' ' + lgRarity(data.rarity).ru), lgEl('span', null, data.serial_label || ('#' + data.serial_number)));
    const sub = lgEl('p', 'lg-reveal-sub', 'Серийный номер ' + (data.serial_label || ('#' + data.serial_number)) + ' из ' + Number(data.total_supply || 0).toLocaleString('ru-RU') + ' · ' + (Number(data.price || 0) > 0 ? lgCoins(data.price) : 'Бесплатно'));
    const actions = lgEl('div', 'lg-reveal-actions');
    const showBtn = lgEl('button', 'lg-btn', 'Показать в коллекции');
    showBtn.type = 'button';
    showBtn.dataset.rarity = rarity;
    showBtn.onclick = () => {
      lgHighlightKey = data.gift_id || null;
      setTimeout(() => { lgHighlightKey = null; }, 2600);
      lgShowInCollection(data.gift_id, data.collection_id);
    };
    const continueBtn = lgEl('button', 'lg-btn lg-btn-ghost', 'К коллекции');
    continueBtn.type = 'button';
    continueBtn.onclick = () => { lgCloseDetail(); const sec = $('limitedGiftsSection'); if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    actions.append(showBtn, continueBtn);
    reveal.append(title, serialLine, sub, actions);
    lgDetailBody.append(reveal);

    setTimeout(() => {
      gift.remove();
      const mv = lgMedia(data, 'lg-reveal-model lg-model', { interactive: false, emoji: LG_MEDIA_EMOJI[rarity] || '🎁', prompt: false });
      mv.style.width = '100%';
      mv.style.height = '100%';
      modelHolder.append(mv);
      modelHolder.style.display = 'block';
    }, 620);
  }

  function openLgDetailCollection(col) {
    if (!col || !lgDetailOverlay) return;
    lgOpenDetailShell();
    const rarity = lgRarity(col.rarity).label.toLowerCase();
    lgSetDetailRarity(rarity);
    if (lgDetailModal) {
      lgDetailModal.style.setProperty('--lg-detail-c1', 'var(--lg-' + rarity + '-1)');
      lgDetailModal.style.setProperty('--lg-detail-glow', 'var(--lg-' + rarity + '-glow)');
    }
    $('lgDetailTitle').textContent = col.title || 'Лимитированный подарок';
    $('lgDetailSubtitle').textContent = 'Лимитированная коллекция · ' + lgRarity(col.rarity).label;

    const body = lgEl('div', 'lg-detail-inner');
    const hero = lgEl('div', 'lg-detail-hero');
    hero.append(lgMedia(col, 'lg-detail-model', { interactive: true, emoji: LG_MEDIA_EMOJI[rarity] || '🎁', prompt: true }));
    const heroTop = lgEl('div', 'lg-card-top');
    heroTop.append(lgRarityBadge(col.rarity));
    if (Number(col.issued_count || 0) > 0) heroTop.append(lgEl('span', 'lg-serial-chip', 'Выпущено ' + Number(col.issued_count).toLocaleString('ru-RU')));
    else heroTop.append(lgEl('span', 'lg-serial-chip', 'Свободен'));
    hero.append(heroTop);

    const info = lgEl('div', 'lg-detail-info');
    const badgeRow = lgEl('div');
    badgeRow.style.display = 'flex';
    badgeRow.style.gap = '6px';
    badgeRow.style.flexWrap = 'wrap';
    badgeRow.append(lgRarityBadge(col.rarity));
    badgeRow.append(lgEl('span', 'lg-serial-chip', 'Тираж ' + Number(col.total_supply).toLocaleString('ru-RU')));
    info.append(badgeRow);
    info.append(lgEl('h3', 'lg-detail-title', col.title || 'Лимитированный подарок'));
    info.append(lgEl('p', 'lg-detail-desc', col.description || 'Лимитированный цифровой подарок KisChat с уникальным серийным номером.'));

    const issued = Number(col.issued_count || 0);
    const total = Number(col.total_supply || 0);
    const remaining = col.remaining != null ? Number(col.remaining) : Math.max(0, total - issued);
    const stats = lgEl('div', 'lg-detail-stats');
    stats.append(lgStat('Редкость', lgRarity(col.rarity).ru + ' · ' + lgRarity(col.rarity).label));
    stats.append(lgStat('Цена', Number(col.price) === 0 ? 'Бесплатно' : lgCoins(col.price)));
    stats.append(lgStat('Выпущено', issued.toLocaleString('ru-RU') + ' / ' + total.toLocaleString('ru-RU')));
    stats.append(lgStat('Осталось', remaining > 0 ? remaining.toLocaleString('ru-RU') : 'Тираж закончен'));
    info.append(stats);
    info.append(lgProgress(issued, total));

    const note = lgEl('div', 'settings-note', 'Каждый экземпляр получает уникальный серийный номер при покупке. Номер назначается сервером и не повторяется.');
    info.append(note);

    const actions = lgEl('div', 'lg-detail-actions');
    const status = lgEl('div', 'lg-detail-status');
    const canBuy = col.status === 'active' && remaining > 0;
    let label = 'Купить за ' + lgCoins(col.price);
    if (col.status === 'ended') label = 'Выпуск завершён';
    else if (col.status === 'draft') label = 'Выпуск ещё не запущен';
    else if (remaining <= 0) label = 'Тираж закончен';
    const buyBtn = lgEl('button', 'lg-btn lg-btn-block', label);
    buyBtn.type = 'button';
    buyBtn.id = 'lgBuyButton';
    buyBtn.dataset.rarity = rarity;
    buyBtn.disabled = !canBuy;
    if (canBuy) {
      buyBtn.onclick = () => lgBuyCollection(col, buyBtn, status);
    }
    actions.append(buyBtn, status);
    const viewBtn = lgEl('button', 'lg-btn lg-btn-ghost lg-btn-block', 'Показать на маркетплейсе');
    viewBtn.type = 'button';
    viewBtn.onclick = () => lgShowInCollection(null, col.id);
    actions.append(viewBtn);
    info.append(actions);

    body.append(hero, info);
    lgDetailBody.append(body);
  }

  async function lgBuyCollection(col, btn, status) {
    if (!col) return;
    if (lgPurchaseState && lgPurchaseState.collectionId === col.id && lgPurchaseState.busy) return;
    const priceLabel = Number(col.price) === 0 ? 'бесплатно' : 'за ' + lgCoins(col.price);
    const confirmed = lgConfirm('Купить лимитированный подарок «' + (col.title || '') + '» ' + priceLabel + '?\n' + (Number(col.price) === 0 ? 'Экземпляр с уникальным номером появится в твоей коллекции.' : 'Сумма спишется с твоего баланса KisCoins, а экземпляр с уникальным номером появится в твоей коллекции.'));
    if (!confirmed) return;
    const reqId = (lgPurchaseState && lgPurchaseState.collectionId === col.id && lgPurchaseState.requestId)
      ? lgPurchaseState.requestId
      : ('lg-' + lgUuid());
    lgPurchaseState = { collectionId: col.id, requestId: reqId, busy: true };
    btn.disabled = true;
    setStatus(status, 'Проверяем баланс и оформляем покупку…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('buy_kischat_limited_gift', { p_collection_id: col.id, p_request_id: reqId });
      if (r.error) throw r.error;
      const data = r.data || {};
      lgPurchaseState = null;
      if (typeof showSystemNotice === 'function') showSystemNotice('Подарок «' + (data.title || col.title) + '» ' + (data.serial_label || '') + ' теперь твой! 🎉');
      if (typeof launchConfetti === 'function') launchConfetti();
      if (typeof refreshEconomyUI === 'function') { try { await refreshEconomyUI(); } catch (e) {} }
      loadLimitedMyGifts();
      loadLimitedMarketplace(false);
      if (ownerVisible()) loadLimitedAdmin();
      lgOpenReveal(data);
    } catch (e) {
      if (lgPurchaseState) lgPurchaseState.busy = false;
      btn.disabled = false;
      setStatus(status, rpcErrorMessage(e, LG_MIGRATION), 'error');
    }
  }

  async function openLgDetailGift(giftId) {
    if (!giftId || !lgDetailOverlay) return;
    lgOpenDetailShell();
    const seq = lgDetailSeq;
    $('lgDetailTitle').textContent = 'Лимитированный подарок';
    $('lgDetailSubtitle').textContent = 'Загружаем карточку…';
    const loading = lgEl('div', 'lg-empty', 'Загружаем подарок…');
    lgDetailBody.append(loading);
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('get_kischat_limited_gift', { p_gift_id: giftId });
      if (r.error) throw r.error;
      const data = r.data || {};
      const g = data.gift;
      if (!g) throw new Error('Подарок не найден.');
      if (seq !== lgDetailSeq || lgDetailOverlay.classList.contains('hidden')) return;
      const owners = Array.isArray(data.owners) ? data.owners : [];
      const rarity = lgRarity(g.rarity).label.toLowerCase();
      lgDetailBody.replaceChildren();
      lgSetDetailRarity(rarity);
      if (lgDetailModal) {
        lgDetailModal.style.setProperty('--lg-detail-c1', 'var(--lg-' + rarity + '-1)');
        lgDetailModal.style.setProperty('--lg-detail-glow', 'var(--lg-' + rarity + '-glow)');
      }
      $('lgDetailTitle').textContent = g.title || 'Лимитированный подарок';
      $('lgDetailSubtitle').textContent = lgRarity(g.rarity).label + ' · экземпляр ' + g.serial_label + ' из ' + Number(g.total_supply).toLocaleString('ru-RU');

      const body = lgEl('div', 'lg-detail-inner');
      const hero = lgEl('div', 'lg-detail-hero');
      hero.append(lgMedia(g, 'lg-detail-model', { interactive: true, emoji: LG_MEDIA_EMOJI[rarity] || '🎁', prompt: true }));
      const heroTop = lgEl('div', 'lg-card-top');
      heroTop.append(lgRarityBadge(g.rarity));
      heroTop.append(lgEl('span', 'lg-serial-chip', g.serial_label || ('#' + g.serial_number)));
      hero.append(heroTop);

      const info = lgEl('div', 'lg-detail-info');
      info.append(lgEl('h3', 'lg-detail-title', g.title || 'Лимитированный подарок'));
      info.append(lgEl('p', 'lg-detail-desc', g.description || 'Лимитированный цифровой подарок KisChat.'));
      const stats = lgEl('div', 'lg-detail-stats');
      stats.append(lgStat('Серийный номер', (g.serial_label || ('#' + g.serial_number)) + ' / ' + Number(g.total_supply).toLocaleString('ru-RU')));
      stats.append(lgStat('Редкость', lgRarity(g.rarity).ru));
      stats.append(lgStat('Дата выпуска', lgDate(g.minted_at)));
      stats.append(lgStat('Владелец', g.owner_display_name ? (g.owner_display_name + (g.owner_username ? ' (@' + g.owner_username + ')' : '')) : (g.owner_username ? '@' + g.owner_username : '—')));
      stats.append(lgStat('Получен', lgDate(g.acquired_at)));
      stats.append(lgStat('Как получен', g.acquired_via === 'transfer' ? 'Передача' : (g.acquired_via === 'admin_grant' ? 'Выдан владельцем' : (g.acquired_via === 'marketplace' ? 'Маркетплейс' : 'Покупка') + (Number(g.acquired_price) > 0 ? ' за ' + lgCoins(g.acquired_price) : ''))));
      const look = lgGiftLook(g);
      stats.append(lgStat('Оформление', look.custom ? 'Индивидуальное' : 'Базовое'));
      stats.append(lgStat('Цвет и эмодзи', look.color + ' · ' + (look.emojis.length ? look.emojis.join(' ') : '🎁')));
      info.append(stats);
      info.append(lgLookChip(g, 'lg-detail-look'));

      const actions = lgEl('div', 'lg-detail-actions');
      const status = lgEl('div', 'lg-detail-status');
      const showBtn = lgEl('button', 'lg-btn lg-btn-block', 'Показать в коллекции');
      showBtn.type = 'button';
      showBtn.dataset.rarity = rarity;
      showBtn.onclick = () => lgShowInCollection(g.id, g.collection_id);
      actions.append(showBtn);
      const continueBtn = lgEl('button', 'lg-btn lg-btn-ghost lg-btn-block', 'К коллекции');
      continueBtn.type = 'button';
      continueBtn.onclick = () => { lgCloseDetail(); const sec = $('limitedGiftsSection'); if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
      actions.append(continueBtn);

      if (g.is_owner) {
        const wearBtn = lgEl('button', 'lg-btn lg-btn-block lg-wear-btn' + (g.is_worn ? ' is-worn' : ''), g.is_worn ? 'Снять' : 'Носить');
        wearBtn.type = 'button';
        wearBtn.id = 'lgDetailWearButton';
        wearBtn.dataset.lgWear = g.id;
        wearBtn.dataset.lgWearAction = g.is_worn ? 'unwear' : 'wear';
        wearBtn.title = g.is_worn ? 'Снять подарок с профиля' : 'Носить подарок на профиле';
        wearBtn.setAttribute('aria-label', wearBtn.title);
        wearBtn.onclick = () => lgToggleWear(g, wearBtn, status);
        actions.append(wearBtn);

        const custom = lgEl('div', 'lg-customize');
        custom.id = 'lgCustomizeBox';
        const cLab = lgEl('label', null, 'Оформление подарка · ' + LG_CUSTOMIZE_PRICE + ' KisCoins');
        cLab.htmlFor = 'lgCustomColor';
        const cRow = lgEl('div', 'lg-customize-row');
        const cColor = document.createElement('input');
        cColor.type = 'color';
        cColor.id = 'lgCustomColor';
        cColor.value = look.color;
        cColor.setAttribute('aria-label', 'Цвет оформления подарка');
        const cEmojis = document.createElement('input');
        cEmojis.type = 'text';
        cEmojis.id = 'lgCustomEmojis';
        cEmojis.maxLength = 200;
        cEmojis.placeholder = 'Эмодзи через пробел, до 12';
        cEmojis.value = look.emojis.join(' ');
        cEmojis.autocomplete = 'off';
        cRow.append(cColor, cEmojis);
        const presetRow = lgEl('div', 'lg-customize-presets');
        ['✨', '🔥', '💎', '👑', '🎁', '💖', '🎄', '❄️', '🌙', '⭐', '🍀', '⚡'].forEach((emoji) => {
          const chip = lgEl('button', 'lg-emoji-chip', emoji);
          chip.type = 'button';
          chip.title = 'Добавить ' + emoji;
          chip.onclick = () => {
            const cur = lgEmojiList(cEmojis.value);
            if (!cur.includes(emoji) && cur.length < 12) {
              cur.push(emoji);
              cEmojis.value = cur.join(' ');
            }
            cEmojis.focus();
          };
          presetRow.append(chip);
        });
        const cActions = lgEl('div', 'lg-customize-actions');
        const cBtn = lgEl('button', 'lg-btn', 'Настроить за ' + LG_CUSTOMIZE_PRICE + ' KisCoins');
        cBtn.type = 'button';
        cBtn.id = 'lgCustomizeButton';
        cBtn.onclick = () => lgCustomizeGift(g, { color: cColor, emojis: cEmojis }, cBtn, status);
        const cReset = lgEl('button', 'lg-btn lg-btn-ghost', 'Вернуть текущие');
        cReset.type = 'button';
        cReset.id = 'lgCustomizeReset';
        cReset.onclick = () => { cColor.value = look.color; cEmojis.value = look.emojis.join(' '); };
        cActions.append(cBtn, cReset);
        custom.append(cLab, cRow, presetRow, cActions, lgEl('div', 'settings-note', 'Индивидуальный цвет и фоновые эмодзи для твоего экземпляра. Настройка стоит ' + LG_CUSTOMIZE_PRICE + ' KisCoins и списывается с баланса. Если подарок надет, профиль сразу перекрасится.'));
        actions.append(custom);
      }

      if (g.is_owner && g.listing_id) {
        const listed = lgEl('div', 'lg-transfer');
        listed.append(lgEl('label', null, 'Выставлен на маркетплейсе за ' + lgCoins(g.listing_price)));
        const cancelBtn = lgEl('button', 'lg-btn lg-btn-ghost lg-btn-block', 'Снять с продажи');
        cancelBtn.type = 'button';
        cancelBtn.id = 'lgCancelListingButton';
        cancelBtn.onclick = () => lgCancelListing(g.listing_id, cancelBtn, g.id);
        listed.append(cancelBtn);
        actions.append(listed);
      } else if (g.is_owner) {
        const sale = lgEl('div', 'lg-transfer');
        const saleLab = lgEl('label', null, 'Выставить на продажу за KisCoins');
        saleLab.htmlFor = 'lgSalePriceInput';
        const saleRow = lgEl('div', 'lg-transfer-row');
        const priceInput = document.createElement('input');
        priceInput.id = 'lgSalePriceInput';
        priceInput.type = 'number';
        priceInput.min = '1';
        priceInput.max = '1000000';
        priceInput.step = '1';
        priceInput.placeholder = 'Цена, например 1500';
        const saleBtn = lgEl('button', 'lg-btn', 'Продать');
        saleBtn.type = 'button';
        saleBtn.id = 'lgCreateListingButton';
        saleBtn.onclick = () => lgCreateListing(g, priceInput, saleBtn, status);
        priceInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lgCreateListing(g, priceInput, saleBtn, status); } });
        saleRow.append(priceInput, saleBtn);
        sale.append(saleLab, saleRow);
        actions.append(sale);

        const transfer = lgEl('div', 'lg-transfer');
        const lab = lgEl('label', null, 'Передать подарок другому пользователю · 25 KisCoins');
        lab.htmlFor = 'lgTransferInput';
        const row = lgEl('div', 'lg-transfer-row');
        const input = document.createElement('input');
        input.id = 'lgTransferInput';
        input.maxLength = 80;
        input.placeholder = 'Ник получателя (@username)';
        input.autocomplete = 'off';
        const sendBtn = lgEl('button', 'lg-btn lg-btn-ghost', 'Передать');
        sendBtn.type = 'button';
        sendBtn.id = 'lgTransferButton';
        sendBtn.onclick = () => lgTransferGift(g, input, sendBtn, status);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lgTransferGift(g, input, sendBtn, status); } });
        row.append(input, sendBtn);
        transfer.append(lab, row);
        transfer.append(lgEl('div', 'settings-note', 'Стоимость передачи — 25 KisCoins. Сумма списывается с твоего баланса KisCoins.'));
        actions.append(transfer);
      } else if (g.listing_id) {
        const buyBox = lgEl('div', 'lg-transfer');
        buyBox.append(lgEl('label', null, 'Продаётся на маркетплейсе за ' + lgCoins(g.listing_price)));
        const buyBtn = lgEl('button', 'lg-btn lg-btn-block', 'Купить на маркетплейсе за ' + lgCoins(g.listing_price));
        buyBtn.type = 'button';
        buyBtn.id = 'lgDetailBuyListing';
        buyBtn.onclick = () => lgBuyListing({ listing_id: g.listing_id, gift_id: g.id, title: g.title, rarity: g.rarity, serial_label: g.serial_label, serial_number: g.serial_number, total_supply: g.total_supply, price: g.listing_price }, buyBtn, status);
        buyBox.append(buyBtn);
        actions.append(buyBox);
      }
      actions.append(status);
      info.append(actions);
      body.append(hero, info);
      body.append(lgTimeline(owners));
      if (lgDetailBody) lgDetailBody.append(body);
    } catch (e) {
      if (seq !== lgDetailSeq || lgDetailOverlay.classList.contains('hidden')) return;
      lgDetailBody.replaceChildren();
      const box = lgEl('div', 'lg-empty', rpcErrorMessage(e, LG_MIGRATION));
      lgDetailBody.append(box);
    }
  }

  async function lgTransferGift(gift, input, btn, status) {
    const target = String((input && input.value) || '').trim().replace(/^@+/, '');
    if (!target) { setStatus(status, 'Укажи ник получателя.', 'error'); if (input) input.focus(); return; }
    const confirmed = typeof window.confirm === 'function'
      ? window.confirm('Передать подарок «' + (gift.title || '') + '» ' + (gift.serial_label || '') + ' пользователю @' + target + '? Передача стоит 25 KisCoins — сумма спишется с твоего баланса. После передачи вернуть его сможет только получатель.')
      : true;
    if (!confirmed) return;
    btn.disabled = true;
    setStatus(status, 'Передаём подарок…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('transfer_kischat_limited_gift', { p_gift_id: gift.id, p_to_username: target });
      if (r.error) throw r.error;
      const data = r.data || {};
      const fee = Number(data.fee != null ? data.fee : 25);
      setStatus(status, 'Подарок передан пользователю @' + (data.recipient_username || target) + '. Списано ' + fee + ' KisCoins.' + (data.balance != null ? ' Баланс: ' + lgCoins(data.balance) + '.' : ''), 'ok');
      if (typeof showSystemNotice === 'function') showSystemNotice('Подарок «' + (data.title || gift.title) + '» ' + (data.serial_label || '') + ' передан @' + (data.recipient_username || target) + ' · списано ' + fee + ' KisCoins');
      if (typeof refreshEconomyUI === 'function') { try { await refreshEconomyUI(); } catch (e) {} }
      await Promise.all([loadLimitedMyGifts(), loadLimitedMarketplace(false), loadOwnLimitedAppearance()]);
      lgRefreshOpenPublicAppearance();
      await lgRefreshGiftStatusUI();
      if (ownerVisible()) loadLimitedAdmin();
      setTimeout(() => { if (gift && gift.id && !lgDetailOverlay.classList.contains('hidden')) openLgDetailGift(gift.id); }, 500);
    } catch (e) {
      setStatus(status, rpcErrorMessage(e, LG_MIGRATION), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function lgCustomizeGift(gift, fields, btn, status) {
    if (!gift || !gift.id) return;
    const rawColor = String((fields && fields.color && fields.color.value) || '').trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(rawColor)) {
      setStatus(status, 'Выбери цвет в формате #RRGGBB.', 'error');
      return;
    }
    const rawEmojis = String((fields && fields.emojis && fields.emojis.value) || '').trim();
    const tokens = rawEmojis ? rawEmojis.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean) : [];
    const emojis = [];
    const seen = new Set();
    for (const token of tokens) {
      if ([...token].length > 16) {
        setStatus(status, 'Один эмодзи слишком длинный — максимум 16 символов.', 'error');
        return;
      }
      if (!seen.has(token)) { seen.add(token); emojis.push(token); }
    }
    if (!emojis.length) {
      setStatus(status, 'Добавь хотя бы один эмодзи для оформления.', 'error');
      if (fields && fields.emojis && fields.emojis.focus) fields.emojis.focus();
      return;
    }
    if (emojis.length > 12) {
      setStatus(status, 'Фоновых эмодзи можно указать не больше 12.', 'error');
      return;
    }
    const color = rawColor.toLowerCase();
    const ok = lgConfirm('Настроить оформление подарка «' + (gift.title || '') + '» ' + (gift.serial_label || '') + ' за ' + LG_CUSTOMIZE_PRICE + ' KisCoins?\nСумма спишется с твоего баланса KisCoins, а экземпляр получит индивидуальный цвет и фоновые эмодзи.');
    if (!ok) return;
    if (btn) btn.disabled = true;
    setStatus(status, 'Оформляем подарок…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('customize_kischat_limited_gift', { p_gift_id: gift.id, p_color: color, p_emojis: emojis });
      if (r.error) throw r.error;
      const data = r.data || {};
      const fee = Number(data.price != null ? data.price : LG_CUSTOMIZE_PRICE);
      const nextColor = lgWearColor(data.wear_color || color);
      const nextEmojis = lgEmojiList(data.wear_emojis && data.wear_emojis.length ? data.wear_emojis : emojis);
      if (typeof showSystemNotice === 'function') showSystemNotice('Оформление подарка «' + (data.title || gift.title || '') + '» обновлено ✨ списано ' + lgCoins(fee));
      if (typeof refreshEconomyUI === 'function') { try { await refreshEconomyUI(); } catch (e) {} }
      await Promise.all([loadLimitedMyGifts(), loadLimitedMarketplace(false), loadOwnLimitedAppearance()]);
      await lgRefreshOpenPublicAppearance();
      await lgRefreshGiftStatusUI();
      if (ownerVisible()) loadLimitedAdmin();
      if (lgDetailOverlay && !lgDetailOverlay.classList.contains('hidden') && lgDetailBody) {
        const openSame = !!lgDetailBody.querySelector('#lgCustomizeBox');
        if (openSame) {
          await openLgDetailGift(gift.id);
          const freshStatus = lgDetailBody.querySelector('.lg-detail-status');
          if (freshStatus) setStatus(freshStatus, 'Оформление обновлено: ' + nextColor + ' · ' + nextEmojis.join(' ') + (data.balance != null ? ' · баланс ' + lgCoins(data.balance) : ''), 'ok');
        }
      }
      if (btn && btn.isConnected) btn.disabled = false;
    } catch (e) {
      if (btn && btn.isConnected) btn.disabled = false;
      setStatus(status, rpcErrorMessage(e, LG_MIGRATION_APPEARANCE), 'error');
    }
  }

  /* ------------------------------------------------ admin panel */
  const LG_ADMIN_STATUS = { draft: 'Черновик', active: 'Запущен', ended: 'Завершён' };
  const LG_ADMIN_ACTION = {
    create_collection: 'Создана коллекция',
    start_collection: 'Запущен выпуск',
    end_collection: 'Завершён выпуск',
    grant_gift: 'Выдан подарок',
    update_collection: 'Изменена коллекция'
  };

  let lgAdminData = null;

  function lgAdminStat(label, value) {
    const box = lgEl('div', 'lg-stat');
    box.append(lgEl('span', null, label), lgEl('b', null, value));
    return box;
  }

  function lgRenderAdmin() {
    const summaryHost = $('lgAdminSummary');
    const listHost = $('lgAdminList');
    if (!summaryHost || !listHost) return;
    summaryHost.replaceChildren();
    listHost.replaceChildren();
    if (!lgAdminData) return;
    const s = lgAdminData.summary || {};
    summaryHost.append(
      lgAdminStat('Коллекций', Number(s.collections_total || 0).toLocaleString('ru-RU')),
      lgAdminStat('Активных', Number(s.collections_active || 0).toLocaleString('ru-RU')),
      lgAdminStat('Выдано подарков', Number(s.gifts_issued || 0).toLocaleString('ru-RU')),
      lgAdminStat('Выручка', lgCoins(s.gross_revenue))
    );
    const cols = Array.isArray(lgAdminData.collections) ? lgAdminData.collections : [];
    if (!cols.length) {
      listHost.append(lgEl('div', 'lg-empty', 'Коллекций пока нет. Создай первую в форме выше.'));
    } else {
      cols.forEach((c) => {
        const item = lgEl('div', 'lg-admin-item');
        const head = lgEl('div', 'lg-admin-item-head');
        const titleWrap = lgEl('div');
        titleWrap.style.display = 'flex';
        titleWrap.style.alignItems = 'center';
        titleWrap.style.gap = '7px';
        titleWrap.style.flexWrap = 'wrap';
        titleWrap.append(lgEl('b', null, c.title));
        const rarity = lgRarity(c.rarity).label.toLowerCase();
        const badge = lgRarityBadge(c.rarity);
        titleWrap.append(badge);
        const statusPill = lgEl('span', 'lg-serial-chip', LG_ADMIN_STATUS[c.status] || c.status);
        titleWrap.append(statusPill);
        head.append(titleWrap);
        const rev = lgEl('span', 'lg-price', 'Выручка: ' + lgCoins(c.revenue));
        head.append(rev);
        item.append(head);

        const meta = lgEl('div', 'lg-admin-item-meta');
        meta.append(
          lgEl('span', null, 'Тираж: ' + Number(c.issued_count || 0) + ' / ' + Number(c.total_supply || 0) + ' (осталось ' + Number(c.remaining || 0) + ')'),
          lgEl('span', null, 'Цена: ' + (Number(c.price) === 0 ? 'бесплатно' : lgCoins(c.price))),
          lgEl('span', null, 'Владельцев: ' + Number(c.owners_count || 0)),
          lgEl('span', null, 'Создана: ' + lgDate(c.created_at)),
          lgEl('span', null, 'Запуск: ' + lgDate(c.launched_at))
        );
        if (c.ended_at) meta.append(lgEl('span', null, 'Завершён: ' + lgDate(c.ended_at)));
        const wearMeta = lgEl('span', 'lg-admin-wear-meta');
        const dot = lgEl('i', 'lg-admin-color-dot');
        dot.style.background = lgWearColor(c.wear_color);
        const adminEmojis = lgEmojiList(c.wear_emojis);
        wearMeta.append(dot, document.createTextNode('Оформление профиля: ' + lgWearColor(c.wear_color) + (adminEmojis.length ? ' · ' + adminEmojis.join(' ') : '')));
        meta.append(wearMeta);
        item.append(meta);
        item.append(lgProgress(Number(c.issued_count || 0), Number(c.total_supply || 0)));

        const actions = lgEl('div', 'lg-admin-actions');
        if (c.status === 'draft') {
          const startBtn = lgEl('button', 'lg-btn', 'Запустить выпуск');
          startBtn.type = 'button';
          startBtn.dataset.lgAdminAction = 'start';
          startBtn.onclick = () => lgAdminAction('start', c, startBtn);
          actions.append(startBtn);
        }
        if (c.status === 'active') {
          const endBtn = lgEl('button', 'lg-btn lg-btn-ghost', 'Завершить выпуск');
          endBtn.type = 'button';
          endBtn.dataset.lgAdminAction = 'end';
          endBtn.onclick = () => lgAdminAction('end', c, endBtn);
          actions.append(endBtn);
        }
        const editBtn = lgEl('button', 'lg-btn lg-btn-ghost', 'Настроить');
        editBtn.type = 'button';
        editBtn.dataset.lgAdminAction = 'edit';
        editBtn.onclick = () => lgAdminEdit(c);
        actions.append(editBtn);
        item.append(actions);

        if (c.status === 'active') {
          const grantRow = lgEl('div', 'lg-transfer-row');
          grantRow.style.marginTop = '8px';
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.placeholder = 'Ник получателя для выдачи';
          inp.dataset.lgGrantInput = c.id;
          const gbtn = lgEl('button', 'lg-btn lg-btn-ghost', 'Выдать подарок');
          gbtn.type = 'button';
          gbtn.dataset.lgAdminAction = 'grant';
          gbtn.onclick = () => lgAdminGrant(c, inp, gbtn);
          grantRow.append(inp, gbtn);
          item.append(grantRow);
        }

        const owners = Array.isArray(c.owners) ? c.owners : [];
        const details = document.createElement('details');
        details.className = 'lg-admin-owners';
        const sum = document.createElement('summary');
        sum.textContent = 'Владельцы и экземпляры (' + owners.length + ')';
        details.append(sum);
        if (owners.length) {
          const ul = document.createElement('ul');
          owners.forEach((o) => {
            const li = document.createElement('li');
            const who = o.username ? '@' + o.username : (o.display_name || 'пользователь');
            const via = o.acquired_via === 'admin_grant' ? 'выдан владельцем' : (o.acquired_via === 'transfer' ? 'передача' : (o.acquired_via === 'marketplace' ? 'маркетплейс' : 'покупка'));
            li.textContent = (o.serial_label || '#' + o.serial_number) + ' · ' + who + ' · ' + via + (o.is_worn ? ' · надет' : '') + (Number(o.acquired_price) > 0 ? ' · ' + lgCoins(o.acquired_price) : '') + ' · ' + lgDate(o.acquired_at);
            ul.append(li);
          });
          details.append(ul);
        } else details.append(lgEl('div', 'settings-note', 'Экземпляров пока нет.'));
        item.append(details);
        listHost.append(item);
      });
    }

    const logs = Array.isArray(lgAdminData.logs) ? lgAdminData.logs : [];
    if (logs.length) {
      const logBox = document.createElement('details');
      logBox.className = 'lg-admin-log';
      const sum = document.createElement('summary');
      sum.textContent = 'Журнал действий владельца (' + logs.length + ')';
      logBox.append(sum);
      const ul = document.createElement('ul');
      logs.forEach((l) => {
        const li = document.createElement('li');
        const d = l.details || {};
        const extra = d.title || d.collection_id || '';
        const tail = d.serial_label || (d.serial_number ? '#' + d.serial_number : '');
        li.textContent = lgDate(l.created_at) + ' · ' + (LG_ADMIN_ACTION[l.action] || l.action) + (extra ? ' · ' + extra : '') + (tail ? ' · ' + tail : '');
        ul.append(li);
      });
      logBox.append(ul);
      listHost.append(logBox);
    }
  }

  async function loadLimitedAdmin() {
    const summaryHost = $('lgAdminSummary');
    const listHost = $('lgAdminList');
    const status = $('lgAdminStatus');
    if (!summaryHost || !listHost) return;
    if (!ownerVisible()) return;
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('admin_get_kischat_limited_stats');
      if (r.error) throw r.error;
      lgAdminData = r.data || null;
      lgRenderAdmin();
      if (status && status.classList.contains('error')) setStatus(status, '', '');
    } catch (e) {
      summaryHost.replaceChildren();
      listHost.replaceChildren();
      if (status) setStatus(status, rpcErrorMessage(e, LG_MIGRATION), 'error');
    }
  }

  async function lgAdminAction(action, col, btn) {
    const status = $('lgAdminStatus');
    if (action === 'end') {
      const ok = typeof window.confirm === 'function' ? window.confirm('Завершить выпуск коллекции «' + col.title + '»? После завершения покупка станет недоступна, а запустить её повторно будет нельзя.') : true;
      if (!ok) return;
    }
    btn.disabled = true;
    setStatus(status, action === 'start' ? 'Запускаем выпуск…' : 'Завершаем выпуск…', '');
    try {
      const rpcName = action === 'start' ? 'admin_start_kischat_limited_collection' : 'admin_end_kischat_limited_collection';
      const r = await db.rpc(rpcName, { p_id: col.id });
      if (r.error) throw r.error;
      setStatus(status, action === 'start' ? 'Выпуск «' + col.title + '» запущен.' : 'Выпуск «' + col.title + '» завершён.', 'ok');
      if (typeof showSystemNotice === 'function') showSystemNotice(action === 'start' ? 'Выпуск «' + col.title + '» запущен 🚀' : 'Выпуск «' + col.title + '» завершён');
      loadLimitedAdmin();
      loadLimitedMyGifts();
      loadLimitedMarketplace(false);
    } catch (e) {
      setStatus(status, rpcErrorMessage(e, LG_MIGRATION), 'error');
    } finally { btn.disabled = false; }
  }

  async function lgAdminGrant(col, input, btn) {
    const status = $('lgAdminStatus');
    const target = String((input && input.value) || '').trim().replace(/^@+/, '');
    if (!target) { setStatus(status, 'Укажи ник получателя для выдачи.', 'error'); if (input) input.focus(); return; }
    btn.disabled = true;
    setStatus(status, 'Выдаём экземпляр…', '');
    try {
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      const r = await db.rpc('admin_grant_kischat_limited_gift', { p_collection_id: col.id, p_username: target });
      if (r.error) throw r.error;
      const data = r.data || {};
      setStatus(status, 'Подарок «' + col.title + '» ' + (data.serial_label || '') + ' выдан @' + (data.recipient_username || target) + '.', 'ok');
      if (input) input.value = '';
      loadLimitedAdmin();
      loadLimitedMarketplace(false);
    } catch (e) {
      setStatus(status, rpcErrorMessage(e, LG_MIGRATION), 'error');
    } finally { btn.disabled = false; }
  }

  const LG_IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

  function lgFileExt(name) {
    const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }

  async function lgUploadFile(file, kind) {
    if (!file) return '';
    const isImage = kind === 'image';
    const max = isImage ? 5 * 1024 * 1024 : 10 * 1024 * 1024;
    const name = String(file.name || '');
    const fileExt = lgFileExt(name);
    // Windows browsers report .glb as application/octet-stream or empty, and the
    // storage bucket rejects octet-stream — resolve the canonical MIME by extension.
    let mime = '';
    let ext = '';
    if (isImage) {
      const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
      const declared = String(file.type || '').toLowerCase();
      const byExt = LG_IMAGE_MIME[fileExt] || '';
      if (allowed.includes(declared)) mime = declared;
      else if (byExt) mime = byExt;
      if (!mime) throw new Error('Изображение должно быть PNG, JPG, WebP или GIF.');
      ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' })[mime];
    } else {
      const declared = String(file.type || '').toLowerCase();
      if (fileExt !== 'glb' && declared !== 'model/gltf-binary') throw new Error('3D-модель должна быть в формате .glb.');
      mime = 'model/gltf-binary';
      ext = 'glb';
    }
    if (file.size > max) throw new Error((isImage ? 'Изображение' : '3D-модель') + ' слишком большой — максимум ' + (isImage ? '5' : '10') + ' МБ.');
    if (typeof db === 'undefined' || !db || !db.storage) throw new Error('Хранилище файлов недоступно. Проверь подключение.');
    const uploadName = (name && fileExt ? name.slice(0, name.length - fileExt.length - 1) : (isImage ? 'image' : 'model')) + '.' + ext;
    const uploadFile = new File([file], uploadName, { type: mime, lastModified: file.lastModified || Date.now() });
    const uid = (typeof user !== 'undefined' && user && user.id) ? user.id : 'owner';
    const objectPath = 'limited/' + uid + '/' + lgUuid() + '.' + ext;
    const bucket = db.storage.from(LG_BUCKET);
    const up = await bucket.upload(objectPath, uploadFile, { cacheControl: '31536000', upsert: false, contentType: mime });
    if (up && up.error) throw up.error;
    const pub = bucket.getPublicUrl(objectPath);
    const url = pub && pub.data && pub.data.publicUrl ? pub.data.publicUrl : '';
    if (!url) throw new Error('Не удалось получить ссылку на загруженный файл.');
    return url;
  }

  function lgAdminResetForm() {
    lgEditingId = null;
    ['lgAdminTitle', 'lgAdminDescription', 'lgAdminImageUrl', 'lgAdminModelPath'].forEach((id) => { if ($(id)) $(id).value = ''; });
    if ($('lgAdminImageFile')) $('lgAdminImageFile').value = '';
    if ($('lgAdminModelFile')) $('lgAdminModelFile').value = '';
    if ($('lgAdminSupply')) $('lgAdminSupply').value = '100';
    if ($('lgAdminPrice')) $('lgAdminPrice').value = '1000';
    if ($('lgAdminRarity')) $('lgAdminRarity').value = 'common';
    if ($('lgAdminWearColor')) $('lgAdminWearColor').value = '#6d5cff';
    if ($('lgAdminWearEmojis')) $('lgAdminWearEmojis').value = '';
    if ($('lgAdminCreate')) $('lgAdminCreate').textContent = 'Создать коллекцию';
    const banner = $('lgAdminEditBanner');
    if (banner) { banner.classList.add('hidden'); banner.textContent = ''; }
    const cancel = $('lgAdminCancelEdit');
    if (cancel) cancel.classList.add('hidden');
  }

  function lgAdminEdit(col) {
    if (!col) return;
    lgEditingId = col.id;
    if ($('lgAdminTitle')) $('lgAdminTitle').value = col.title || '';
    if ($('lgAdminDescription')) $('lgAdminDescription').value = col.description || '';
    if ($('lgAdminRarity')) $('lgAdminRarity').value = lgRarity(col.rarity).label.toLowerCase();
    if ($('lgAdminSupply')) $('lgAdminSupply').value = col.total_supply != null ? col.total_supply : 100;
    if ($('lgAdminPrice')) $('lgAdminPrice').value = col.price != null ? col.price : 0;
    if ($('lgAdminModelPath')) $('lgAdminModelPath').value = col.model_path || '';
    if ($('lgAdminImageUrl')) $('lgAdminImageUrl').value = col.image_url || '';
    if ($('lgAdminImageFile')) $('lgAdminImageFile').value = '';
    if ($('lgAdminModelFile')) $('lgAdminModelFile').value = '';
    if ($('lgAdminWearColor')) $('lgAdminWearColor').value = lgWearColor(col.wear_color);
    if ($('lgAdminWearEmojis')) $('lgAdminWearEmojis').value = lgEmojiList(col.wear_emojis).join(' ');
    if ($('lgAdminCreate')) $('lgAdminCreate').textContent = 'Сохранить изменения';
    const banner = $('lgAdminEditBanner');
    if (banner) {
      const issued = Number(col.issued_count || 0);
      const statusLabel = LG_ADMIN_STATUS[col.status] || col.status;
      banner.textContent = 'Настройка коллекции «' + col.title + '» · статус: ' + statusLabel + (issued > 0 ? ' · уже выпущено: ' + issued : '') + '. Измени поля и нажми «Сохранить изменения».';
      banner.classList.remove('hidden');
    }
    const cancel = $('lgAdminCancelEdit');
    if (cancel) cancel.classList.remove('hidden');
    setStatus($('lgAdminStatus'), '', '');
    const formHost = $('lgAdminTitle');
    if (formHost && typeof formHost.scrollIntoView === 'function') formHost.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (formHost) setTimeout(() => formHost.focus(), 80);
  }

  async function lgAdminCreate() {
    const status = $('lgAdminStatus');
    const btn = $('lgAdminCreate');
    const title = String(($('lgAdminTitle') || {}).value || '').trim();
    const desc = String(($('lgAdminDescription') || {}).value || '').trim();
    const rarity = String(($('lgAdminRarity') || {}).value || 'common').toLowerCase();
    const supply = Number(($('lgAdminSupply') || {}).value);
    const price = Number(($('lgAdminPrice') || {}).value);
    let imageUrl = String(($('lgAdminImageUrl') || {}).value || '').trim();
    let modelPath = String(($('lgAdminModelPath') || {}).value || '').trim();
    const rawColor = String(($('lgAdminWearColor') || {}).value || '#6d5cff').trim();
    const wearEmojis = [];
    const wearSeen = new Set();
    const wearTokens = String(($('lgAdminWearEmojis') || {}).value || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    if (!title) { setStatus(status, 'Введи название коллекции.', 'error'); if ($('lgAdminTitle')) $('lgAdminTitle').focus(); return; }
    if (!LG_RARITY[rarity]) { setStatus(status, 'Выбери редкость.', 'error'); return; }
    if (!Number.isInteger(supply) || supply < 1 || supply > 100000) { setStatus(status, 'Тираж должен быть целым числом от 1 до 100 000.', 'error'); return; }
    if (!Number.isInteger(price) || price < 0 || price > 1000000) { setStatus(status, 'Цена должна быть целым числом от 0 до 1 000 000 KisCoins.', 'error'); return; }
    if (imageUrl && !/^(https?:\/\/\S+|\.{0,2}\/\S+)$/i.test(imageUrl)) { setStatus(status, 'Ссылка на изображение должна начинаться с http(s):// или быть относительным путём.', 'error'); return; }
    if (modelPath && !/^(https?:\/\/\S+|\.{0,2}\/\S+)$/i.test(modelPath)) { setStatus(status, 'Ссылка на 3D-модель должна начинаться с http(s):// или быть относительным путём.', 'error'); return; }
    if (!/^#[0-9a-fA-F]{6}$/.test(rawColor)) { setStatus(status, 'Цвет профиля должен быть в формате #RRGGBB.', 'error'); return; }
    for (const token of wearTokens) {
      if ([...token].length > 16) { setStatus(status, 'Один эмодзи слишком длинный — максимум 16 символов.', 'error'); return; }
      if (!wearSeen.has(token)) { wearSeen.add(token); wearEmojis.push(token); }
    }
    if (wearEmojis.length > 12) { setStatus(status, 'Фоновых эмодзи можно указать не больше 12.', 'error'); return; }
    const wearColor = rawColor.toLowerCase();

    const imgFile = $('lgAdminImageFile') && $('lgAdminImageFile').files ? $('lgAdminImageFile').files[0] : null;
    const modelFile = $('lgAdminModelFile') && $('lgAdminModelFile').files ? $('lgAdminModelFile').files[0] : null;
    btn.disabled = true;
    try {
      if (imgFile) { setStatus(status, 'Загружаем изображение…', ''); imageUrl = await lgUploadFile(imgFile, 'image'); }
      if (modelFile) { setStatus(status, 'Загружаем 3D-модель…', ''); modelPath = await lgUploadFile(modelFile, 'model'); }
      const editingId = lgEditingId;
      setStatus(status, editingId ? 'Сохраняем изменения…' : 'Создаём коллекцию…', '');
      if (typeof db === 'undefined' || !db) throw new Error('Нет подключения к серверу.');
      let r;
      if (editingId) {
        r = await db.rpc('admin_update_kischat_limited_collection', {
          p_id: editingId,
          p_title: title,
          p_description: desc,
          p_image_url: imageUrl,
          p_model_path: modelPath,
          p_rarity: rarity,
          p_total_supply: supply,
          p_price: price,
          p_wear_color: wearColor,
          p_wear_emojis: wearEmojis
        });
      } else {
        r = await db.rpc('admin_create_kischat_limited_collection', {
          p_title: title,
          p_description: desc,
          p_image_url: imageUrl,
          p_model_path: modelPath,
          p_rarity: rarity,
          p_total_supply: supply,
          p_price: price,
          p_status: 'draft',
          p_wear_color: wearColor,
          p_wear_emojis: wearEmojis
        });
      }
      if (r.error) throw r.error;
      const data = r.data || {};
      if (editingId) {
        setStatus(status, 'Коллекция «' + (data.title || title) + '» сохранена. Статус: ' + (LG_ADMIN_STATUS[data.status] || data.status) + '.', 'ok');
        if (typeof showSystemNotice === 'function') showSystemNotice('Коллекция «' + (data.title || title) + '» обновлена');
      } else {
        setStatus(status, 'Коллекция «' + (data.title || title) + '» создана как черновик. Нажми «Запустить выпуск», чтобы открыть продажи.', 'ok');
        if (typeof showSystemNotice === 'function') showSystemNotice('Коллекция «' + (data.title || title) + '» создана');
      }
      lgAdminResetForm();
      loadLimitedAdmin();
      loadLimitedMarketplace(false);
    } catch (e) {
      setStatus(status, rpcErrorMessage(e, LG_MIGRATION), 'error');
    } finally { btn.disabled = false; }
  }

  /* ------------------------------------------------ notifications */
  async function lgPollNotifications() {
    if (lgNotifBusy || typeof db === 'undefined' || !db) return;
    if (typeof user === 'undefined' || !user) return;
    lgNotifBusy = true;
    try {
      const r = await db.rpc('get_kischat_limited_notifications');
      if (r.error) return;
      const rows = Array.isArray(r.data) ? r.data : [];
      if (!rows.length) return;
      const ids = [];
      for (const n of rows) {
        const text = (n.title || 'Уведомление') + (n.body ? ': ' + n.body : '');
        if (typeof showSystemNotice === 'function') showSystemNotice(text);
        if (typeof launchConfetti === 'function') launchConfetti();
        ids.push(n.id);
      }
      try { await db.rpc('mark_kischat_limited_notifications_read', { p_ids: ids }); } catch (e) {}
      await Promise.all([loadLimitedMyGifts(), loadLimitedMarketplace(false), loadOwnLimitedAppearance()]);
      if (ownerVisible()) loadLimitedAdmin();
    } catch (e) {
      console.warn('limited notifications', e);
    } finally {
      lgNotifBusy = false;
    }
  }

  async function refreshLimitedGifts(opts) {
    const o = opts || {};
    if (typeof user === 'undefined' || !user) return;
    await Promise.all([
      loadOwnLimitedAppearance(),
      loadLimitedMyGifts(),
      loadLimitedMarketplace(!!o.report)
    ]);
    if (ownerVisible()) await loadLimitedAdmin();
  }

  function startLimitedGifts() {
    if (lgNotifTimer) { clearInterval(lgNotifTimer); lgNotifTimer = null; }
    refreshLimitedGifts({ report: true });
    lgPollNotifications();
    lgNotifTimer = setInterval(lgPollNotifications, 25000);
  }

  /* ------------------------------------------------ UI bindings */
  on($('lgSort'), 'change', () => loadLimitedMyGifts());
  on($('lgMarketRefresh'), 'click', () => loadLimitedMarketplace(true));
  on($('lgMarketSort'), 'change', () => { lgRenderPrimary(); loadLimitedMarketplace(false); });
  on($('lgAdminCancelEdit'), 'click', () => { lgAdminResetForm(); setStatus($('lgAdminStatus'), '', ''); });
  on($('lgDetailClose'), 'click', () => lgCloseDetail());
  if (lgDetailOverlay) on(lgDetailOverlay, 'click', (e) => { if (e.target === lgDetailOverlay) lgCloseDetail(); });
  on($('lgAdminCreate'), 'click', lgAdminCreate);
  on($('lgAdminRefresh'), 'click', () => loadLimitedAdmin());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { lgPollNotifications(); loadOwnLimitedAppearance(); } });
  window.addEventListener('focus', () => { lgPollNotifications(); loadOwnLimitedAppearance(); });

  // Expose small hooks for tests / other scripts.
  window.kischatLimitedGifts = {
    reload: () => refreshLimitedGifts({ report: true }),
    openGift: (id) => openLgDetailGift(id),
    openCollection: (id) => { const c = lgCatalog.find((x) => x.id === id); if (c) openLgDetailCollection(c); },
    poll: () => lgPollNotifications(),
    getCatalog: () => lgCatalog.slice(),
    getOwned: () => lgOwned.slice(),
    getMarket: () => lgMarket.slice(),
    getOwnAppearance: () => (lgOwnAppearance ? JSON.parse(JSON.stringify(lgOwnAppearance)) : null),
    editAdmin: (id) => { if (lgAdminData && Array.isArray(lgAdminData.collections)) { const c = lgAdminData.collections.find((x) => x.id === id); if (c) lgAdminEdit(c); } }
  };

  /* ------------------------------------------------------------- Escape key */
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const isOpen = (id) => { const n = $(id); return n && !n.classList.contains('hidden'); };
    if (isOpen('styleMenu')) { $('styleMenu').classList.add('hidden'); return; }
    if (isOpen('favoritesOverlay')) { closeFavorites(); return; }
    if (isOpen('paidSendOverlay')) { $('paidSendCancel').click(); return; }
    if (isOpen('coinTransferOverlay')) { $('coinTransferCancel').click(); return; }
    if (isOpen('pollOverlay')) { $('pollCancel').click(); return; }
    if (isOpen('giftOverlay')) { $('giftClose').click(); return; }
    if (isOpen('plusUpsellOverlay')) { $('upsellClose').click(); return; }
    if (isOpen('lgDetailOverlay')) { if (typeof lgCloseDetail === 'function') lgCloseDetail(); else $('lgDetailClose')?.click(); return; }
    if (isOpen('publicProfileOverlay')) { $('closePublicProfile').click(); return; }
  });

  /* Load the public buy link whenever the app starts; the settings open hook refreshes it too. */
  if (typeof start === 'function') {
    const baseStart = start;
    start = async function () {
      const result = await baseStart.apply(this, arguments);
      try { await loadCoinBuyLink({ syncInput: true }); } catch (e) { console.warn('buy link', e); }
      try { startLimitedGifts(); } catch (e) { console.warn('limited gifts', e); }
      return result;
    };
  } else {
    loadCoinBuyLink();
  }
  // If the app already finished its first start() before this bundle loaded,
  // make sure limited gifts (and the worn profile appearance) still initialize.
  if (typeof user !== 'undefined' && user && typeof db !== 'undefined' && db) {
    try { startLimitedGifts(); } catch (e) { console.warn('limited gifts', e); }
  }

  /* A tiny welcome hint once per browser for the owner-only transparency. */
  console.info('%cKisChat Beta 9.0 — Aurora Glass UI', 'color:#a78bfa;font-weight:700');
})();
