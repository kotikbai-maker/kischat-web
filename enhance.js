/* KisChat Beta 9.0 — UI enhancements (menus, tabs, favorites, shortcuts).
   Runs after all inline scripts. Only adds behaviour; never removes existing API calls. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const on = (el, ev, fn, opts) => el && el.addEventListener(ev, fn, opts);
  const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
  const TAB_ICONS = { profile: 'i-user', avatar: 'i-image', coins: 'i-coin', plus: 'i-sparkles', look: 'i-snow', notifications: 'i-bell', account: 'i-switch', owner: 'i-crown' };
  const TAB_LABELS = { profile: 'Профиль', avatar: 'Аватар и рамки', coins: 'KisCoins', plus: 'KisChat Plus', look: 'Оформление', notifications: 'Уведомления', account: 'Аккаунты', owner: 'Владелец' };
  const TAB_ORDER = ['profile', 'avatar', 'coins', 'plus', 'look', 'notifications', 'account', 'owner'];
  let currentTab = 'profile';
  const tabsHost = $('settingsTabs');
  const sectionsHost = $('settingsContent');

  function sectionTab(sec) {
    const h = sec.querySelector('h3');
    const title = (h ? h.textContent : '').toLowerCase();
    if (sec.id === 'ownerSection') return 'owner';
    if (sec.id === 'customTagSection') return 'profile';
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
  on($('openSettings'), 'click', () => { refreshSettingsUI(); loadCoinBuyLink({ syncInput: true, report: true }); if (ownerVisible()) loadCoinKeys(); });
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
        if (ownerVisible()) { loadCoinKeys(); loadCoinBuyLink({ syncInput: true }); }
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
  const GIFT_MODELS = ['teddy', 'rose', 'bouquet', 'heart', 'star', 'diamond', 'crown', 'cake', 'giftbox', 'ring', 'champagne'];
  const GIFT_FILES = new Set(GIFT_MODELS.map((n) => n + '.glb'));
  // Checked in order: first keyword match wins (gift id, title or emoji from the server).
  const GIFT_MATCHERS = [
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
    { name: 'champagne', title: 'Шампанское', emoji: '🍾' }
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
    mv.src = src;
    mv.setAttribute('alt', alt);
    mv.setAttribute('camera-controls', '');
    if (o.rotate !== false) {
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
      card.append(title, price, send);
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

  // Gift history in public profiles: always render the 3D model.
  window.beta75LoadProfileGiftHistory = async function (userId) {
    const host = $('publicProfileGiftHistory');
    if (!host) return;
    host.textContent = 'Загружаем подарки…';
    try {
      const r = await db.rpc('get_kischat_gift_history', { p_user_id: userId });
      if (r.error) throw r.error;
      host.replaceChildren();
      const rows = r.data || [];
      if (!rows.length) { host.textContent = 'Подарков пока нет.'; return; }
      rows.forEach((g, i) => {
        const item = document.createElement('div');
        item.className = 'gift-history-item';
        const label = g.gift_title || g.title || 'Подарок';
        item.append(giftViewer(giftModelSrc(g, i), 'gift-history-model', '3D-подарок — ' + label, g.gift_emoji || g.emoji || '🎁', { speed: '18deg' }));
        const meta = document.createElement('div');
        meta.className = 'gift-history-meta';
        const title = document.createElement('b'); title.textContent = label;
        const from = document.createElement('small'); from.textContent = 'От ' + (g.sender_display_name || g.sender_username || 'пользователя');
        const price = document.createElement('small'); price.textContent = Number(g.price || 0).toLocaleString('ru-RU') + ' KisCoins';
        const when = document.createElement('small'); when.textContent = new Date(g.created_at).toLocaleString('ru-RU');
        meta.append(title, from, price, when);
        item.append(meta);
        host.append(item);
      });
    } catch (e) {
      host.textContent = 'Не удалось загрузить подарки: ' + (e.message || e);
    }
  };

  /* --------------------------------------------------- model-viewer fallback */
  document.addEventListener('error', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'MODEL-VIEWER') return;
    const fb = document.createElement('div');
    const isHistory = el.classList.contains('gift-history-model');
    const isMessage = el.classList.contains('kischat-gift-message');
    fb.className = (isHistory ? 'gift-history-model ' : '') + (isMessage ? 'kischat-gift-message ' : '') + 'model-fallback';
    fb.textContent = el.dataset.emoji || (isMessage ? '🧸' : '🎁');
    el.replaceWith(fb);
  }, true);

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
    if (isOpen('publicProfileOverlay')) { $('closePublicProfile').click(); return; }
  });

  /* Load the public buy link whenever the app starts; the settings open hook refreshes it too. */
  if (typeof start === 'function') {
    const baseStart = start;
    start = async function () {
      const result = await baseStart.apply(this, arguments);
      try { await loadCoinBuyLink({ syncInput: true }); } catch (e) { console.warn('buy link', e); }
      return result;
    };
  } else {
    loadCoinBuyLink();
  }

  /* A tiny welcome hint once per browser for the owner-only transparency. */
  console.info('%cKisChat Beta 9.0 — Aurora Glass UI', 'color:#a78bfa;font-weight:700');
})();
