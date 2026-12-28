// ==UserScript==
// @name         GSC Indexador
// @namespace    https://github.com/gdelacc/gsc-indexador
// @version      0.2.1
// @description  Cola de URLs por propiedad para «Solicitar indexación» en Search Console, con contador de cuota diaria.
// @author       gdelacc
// @match        https://search.google.com/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      *
// @updateURL    https://raw.githubusercontent.com/gdelacc/gsc-indexador/main/gsc-indexador.user.js
// @downloadURL  https://raw.githubusercontent.com/gdelacc/gsc-indexador/main/gsc-indexador.user.js
// ==/UserScript==

(function () {
  'use strict';

  const DEFAULT_LIMIT = 10;
  const HASH_KEY = '#gsci=';
  const SUCCESS_RE = /solicitado la indexaci|indexaci[oó]n solicitada|cola de rastreo prioritari|indexing requested|priority crawl queue/i;
  const QUOTA_RE = /cuota|quota/i;

  // ---------- helpers ----------

  // Google's daily quotas reset on Pacific time.
  const quotaDay = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());

  const currentProperty = () => {
    const p = new URLSearchParams(location.search).get('resource_id');
    return p ? decodeURIComponent(p) : null;
  };

  const belongsTo = (url, prop) => {
    try {
      if (prop.startsWith('sc-domain:')) {
        const d = prop.slice(10).toLowerCase();
        const h = new URL(url).hostname.toLowerCase();
        return h === d || h.endsWith('.' + d);
      }
      return url.startsWith(prop);
    } catch {
      return false;
    }
  };

  const shortProp = (p) => (p || '').replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const shortUrl = (u) => {
    try { const x = new URL(u); return x.pathname + x.search || '/'; } catch { return u; }
  };

  const globalCfg = () => GM_getValue('cfg', { minimized: false });
  const saveGlobalCfg = (c) => GM_setValue('cfg', c);

  function load(prop) {
    const s = GM_getValue('prop:' + prop, null) || {
      queue: [], done: {}, day: '', count: 0, exhausted: false, current: null, limit: DEFAULT_LIMIT,
    };
    if (s.day !== quotaDay()) {
      s.day = quotaDay();
      s.count = 0;
      s.exhausted = false;
    }
    return s;
  }
  const save = (prop, s) => GM_setValue('prop:' + prop, s);

  function enqueue(prop, urls) {
    const s = load(prop);
    let added = 0, foreign = 0;
    for (const raw of urls) {
      const u = raw.trim();
      if (!/^https?:\/\//.test(u)) continue;
      if (!belongsTo(u, prop)) { foreign++; continue; }
      if (s.queue.includes(u) || s.current === u) continue;
      s.queue.push(u);
      added++;
    }
    save(prop, s);
    return { added, foreign };
  }

  // ---------- load queue from #gsci= link ----------

  const pendingMsg = [];
  if (location.hash.startsWith(HASH_KEY)) {
    const prop = currentProperty();
    const urls = decodeURIComponent(location.hash.slice(HASH_KEY.length)).split(/\n+/);
    history.replaceState(null, '', location.pathname + location.search);
    if (prop) {
      const { added, foreign } = enqueue(prop, urls);
      pendingMsg.push(`${added} URL añadidas a la cola` + (foreign ? ` (${foreign} de otra web, descartadas)` : ''));
    } else {
      pendingMsg.push('El enlace no trae la propiedad (resource_id): no se ha cargado nada.');
    }
  }

  // ---------- sitemap ----------

  const get = (url) =>
    new Promise((resolve) =>
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 20000,
        onload: (r) => resolve(r.status >= 200 && r.status < 300 ? r.responseText : null),
        onerror: () => resolve(null), ontimeout: () => resolve(null),
      }));

  async function sitemapEntries(prop) {
    const bases = prop.startsWith('sc-domain:')
      ? [`https://${prop.slice(10)}/`, `https://www.${prop.slice(10)}/`]
      : [prop];
    for (const base of bases) {
      const robots = await get(base + 'robots.txt');
      const fromRobots = robots ? [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]) : [];
      const candidates = fromRobots.length ? fromRobots : [base + 'sitemap.xml', base + 'sitemap_index.xml'];
      const entries = [];
      for (const sm of candidates) await readSitemap(sm, entries, 0);
      if (entries.length) return entries;
    }
    return [];
  }

  async function readSitemap(url, out, depth) {
    const xml = await get(url);
    if (!xml) return;
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const children = [...doc.getElementsByTagNameNS('*', 'sitemap')];
    if (children.length && depth < 2) {
      for (const c of children.slice(0, 50)) {
        const loc = c.getElementsByTagNameNS('*', 'loc')[0]?.textContent.trim();
        if (loc) await readSitemap(loc, out, depth + 1);
      }
      return;
    }
    for (const u of doc.getElementsByTagNameNS('*', 'url')) {
      const loc = u.getElementsByTagNameNS('*', 'loc')[0]?.textContent.trim();
      const lastmod = u.getElementsByTagNameNS('*', 'lastmod')[0]?.textContent.trim().slice(0, 10) || '';
      if (loc) out.push({ loc, lastmod });
    }
  }

  async function loadFromSitemap(prop, days) {
    const cutoff = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    const s = load(prop);
    const entries = await sitemapEntries(prop);
    if (!entries.length) return 'No he encontrado el sitemap (probé robots.txt, sitemap.xml y sitemap_index.xml).';
    const fresh = entries
      .filter((e) => e.lastmod && e.lastmod >= cutoff)
      // Skip URLs already requested after their last change.
      .filter((e) => !(s.done[e.loc] && s.done[e.loc] >= e.lastmod))
      .sort((a, b) => b.lastmod.localeCompare(a.lastmod))
      .map((e) => e.loc);
    const { added } = enqueue(prop, fresh);
    const noDate = entries.filter((e) => !e.lastmod).length;
    return `Sitemap: ${entries.length} URL, ${fresh.length} cambiadas desde ${cutoff}, ${added} nuevas en la cola.` +
      (noDate ? ` ${noDate} sin fecha (ignoradas).` : '');
  }

  // ---------- Search Console interaction ----------

  function inspectorInput() {
    return [...document.querySelectorAll('input')].find((i) => {
      const label = (i.getAttribute('aria-label') || '') + ' ' + (i.placeholder || '');
      return /inspec/i.test(label) && i.offsetParent !== null;
    });
  }

  function typeIntoInspector(url) {
    const input = inspectorInput();
    if (!input) return false;
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, url);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    for (const type of ['keydown', 'keypress', 'keyup']) {
      input.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }
    input.form?.requestSubmit?.();
    return true;
  }

  // ---------- panel ----------

  let ui = null;
  let lastProp = null;
  let message = pendingMsg.join(' · ');

  // Search Console enforces Trusted Types, so the panel is built with DOM APIs (no innerHTML).
  const CSS = `
    :host { all: initial; }
    .p { position: fixed; left: 16px; bottom: 16px; z-index: 2147483647; width: 320px;
         font: 13px/1.4 system-ui, sans-serif; color: #202124; background: #fff;
         border: 1px solid #dadce0; border-radius: 10px; box-shadow: 0 4px 16px rgba(0,0,0,.15); }
    .h { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px;
         background: #1a73e8; color: #fff; border-radius: 10px 10px 0 0; cursor: pointer; }
    .b { padding: 10px; display: grid; gap: 8px; }
    .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    button { font: inherit; padding: 4px 9px; border: 1px solid #dadce0; border-radius: 6px;
             background: #f8f9fa; cursor: pointer; }
    button.main { background: #1a73e8; color: #fff; border-color: #1a73e8; }
    button:disabled { opacity: .5; cursor: default; }
    .cur { font-family: ui-monospace, monospace; font-size: 12px; word-break: break-all;
           background: #f1f3f4; padding: 4px 6px; border-radius: 4px; }
    .msg { font-size: 12px; color: #5f6368; }
    .bad { color: #d93025; font-weight: 600; }
    textarea { width: 100%; box-sizing: border-box; height: 120px; font: 12px ui-monospace, monospace; }
    input { width: 50px; font: inherit; }
    .hide { display: none; }
    .lim { text-decoration: underline dotted; cursor: pointer; }`;

  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v; else el.setAttribute(k, v);
    }
    for (const c of children) el.append(c);
    return el;
  }

  function buildPanel() {
    return h('div', { class: 'p' },
      h('div', { class: 'h' }, h('span', { class: 't' }), h('span', { class: 'mn' }, '–')),
      h('div', { class: 'b' },
        h('div', {}, h('span', { class: 'stats' })),
        h('div', { class: 'cur' }),
        h('div', { class: 'row' },
          h('button', { class: 'main next' }, 'Siguiente ▶'),
          h('button', { class: 'done' }, 'Hecho ✓'),
          h('button', { class: 'skip' }, 'Saltar'),
          h('button', { class: 'auto' }, 'Auto ▶▶')),
        h('div', { class: 'row' },
          h('button', { class: 'sm' }, 'Sitemap'), ' últimos ',
          h('input', { class: 'days', type: 'number', value: '7', min: '1' }), ' días'),
        h('div', { class: 'row' },
          h('button', { class: 'edit' }, 'Editar cola'),
          h('button', { class: 'clear' }, 'Vaciar cola')),
        h('div', { class: 'editor hide' },
          h('textarea', { placeholder: 'Una URL por línea' }),
          h('div', { class: 'row' },
            h('button', { class: 'savequeue main' }, 'Guardar cola'),
            h('button', { class: 'cancel' }, 'Cancelar'))),
        h('div', { class: 'msg' })));
  }

  function mount() {
    const host = document.createElement('div');
    host.id = 'gsc-indexador';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    root.append(style, buildPanel());
    document.documentElement.appendChild(host);
    const $ = (sel) => root.querySelector(sel);
    ui = { host, $, root };

    $('.h').onclick = () => { const c = globalCfg(); c.minimized = !c.minimized; saveGlobalCfg(c); render(); };
    $('.next').onclick = next;
    $('.done').onclick = () => markDone(lastProp);
    $('.skip').onclick = skip;
    $('.auto').onclick = () => (auto.on ? stopAuto('Auto parado.') : startAuto());
    $('.sm').onclick = async () => {
      if (!lastProp) return;
      say('Leyendo el sitemap…');
      say(await loadFromSitemap(lastProp, Math.max(1, +$('.days').value || 7)));
    };
    $('.edit').onclick = () => {
      const s = load(lastProp);
      $('textarea').value = s.queue.join('\n');
      $('.editor').classList.remove('hide');
    };
    $('.cancel').onclick = () => $('.editor').classList.add('hide');
    $('.savequeue').onclick = () => {
      const s = load(lastProp);
      s.queue = [];
      save(lastProp, s);
      const { added, foreign } = enqueue(lastProp, $('textarea').value.split(/\n+/));
      $('.editor').classList.add('hide');
      say(`Cola guardada: ${added} URL` + (foreign ? ` (${foreign} de otra web, descartadas)` : '') + '.');
    };
    $('.clear').onclick = () => {
      const s = load(lastProp); s.queue = []; s.current = null; save(lastProp, s); say('Cola vaciada.');
    };
    $('.stats').onclick = (e) => {
      if (!e.target.classList.contains('lim')) return;
      const s = load(lastProp);
      s.limit = s.limit >= 20 ? 5 : s.limit + 1; // cycle 5..20 by click
      save(lastProp, s);
      render();
    };
  }

  function say(m) { message = m; render(); }

  function render() {
    if (!ui) return;
    const prop = currentProperty();
    lastProp = prop;
    const { $ } = ui;
    const min = globalCfg().minimized;
    $('.b').classList.toggle('hide', min || !prop);
    if (!prop) { $('.t').textContent = 'Indexador · abre una propiedad'; return; }
    const s = load(prop);
    save(prop, s);
    $('.t').textContent = `Indexador · ${shortProp(prop)}` + (min ? `  ${s.count}/${s.limit} · cola ${s.queue.length}` : '');
    $('.mn').textContent = min ? '+' : '–';
    $('.stats').replaceChildren(
      'Hoy: ', h('b', {}, String(s.count)), '/',
      h('span', { class: 'lim', title: 'Clic para cambiar el límite' }, String(s.limit)),
      ' · Cola: ', h('b', {}, String(s.queue.length)),
      ...(s.exhausted ? [' · ', h('span', { class: 'bad' }, 'cuota agotada hasta mañana')] : []));
    $('.cur').textContent = s.current ? shortUrl(s.current) : '— (pulsa Siguiente)';
    $('.cur').title = s.current || '';
    const blocked = s.exhausted || s.count >= s.limit;
    $('.next').disabled = blocked || (!s.current && !s.queue.length);
    $('.done').disabled = !s.current;
    $('.skip').disabled = !s.current;
    $('.auto').textContent = auto.on ? 'Parar ■' : 'Auto ▶▶';
    $('.auto').disabled = !auto.on && (blocked || (!s.current && !s.queue.length));
    $('.msg').textContent = message;
  }

  function next() {
    const prop = lastProp;
    const s = load(prop);
    if (!s.current) s.current = s.queue.shift() || null;
    save(prop, s);
    if (!s.current) return say('La cola está vacía.');
    if (typeIntoInspector(s.current)) {
      say('Inspeccionando… cuando cargue, pulsa «Solicitar indexación».');
    } else {
      navigator.clipboard?.writeText(s.current);
      say('No encuentro el buscador de inspección: he copiado la URL, pégala arriba.');
    }
  }

  function markDone(prop) {
    const s = load(prop);
    if (!s.current) return;
    s.done[s.current] = new Date().toISOString().slice(0, 10);
    s.count++;
    const was = s.current;
    s.current = null;
    save(prop, s);
    say(`Hecho: ${shortUrl(was)}` + (s.count >= s.limit ? ' · has llegado al límite de hoy.' : ''));
  }

  function skip() {
    const s = load(lastProp);
    if (s.current) s.queue.push(s.current);
    s.current = null;
    save(lastProp, s);
    say('Saltada (va al final de la cola).');
  }

  // ---------- auto mode ----------
  // Runs only while the user keeps it on in this tab; never resumes after a reload.
  const auto = { on: false, timer: null, deadline: 0 };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (min, max) => min + Math.random() * (max - min);
  const visible = (el) => el && el.offsetParent !== null;

  function findByText(re, scope = document) {
    return [...scope.querySelectorAll('[role="button"], button, a, span, div')]
      .filter((el) => el.children.length <= 2 && re.test((el.textContent || '').trim()) && visible(el))
      .map((el) => el.closest('[role="button"], button, a') || el)
      .find(Boolean);
  }

  // Search Console keeps an invisible reCAPTCHA badge (api2/anchor) after the first request; that is
  // not a challenge. A real challenge shows the api2/bframe iframe inside the viewport.
  const challenged = () =>
    [...document.querySelectorAll('iframe')].some((f) => {
      if (!/recaptcha\/.*bframe/.test(f.src)) return false;
      const r = f.getBoundingClientRect();
      return r.width > 100 && r.height > 100 && r.top < innerHeight && r.left < innerWidth &&
        getComputedStyle(f).visibility !== 'hidden' && f.closest('[style*="visibility: hidden"]') === null;
    }) ||
    /no soy un robot|not a robot|tr[aá]fico inusual|unusual traffic/i.test(document.body.innerText);

  function stopAuto(msg) {
    auto.on = false;
    clearTimeout(auto.timer);
    if (msg) say(msg); else render();
  }

  function canContinue() {
    const s = load(lastProp);
    if (s.exhausted) return stopAuto('Cuota agotada: auto parado.'), false;
    if (s.count >= s.limit) return stopAuto(`Límite de hoy alcanzado (${s.limit}): auto parado.`), false;
    if (!s.current && !s.queue.length) return stopAuto('Cola terminada.'), false;
    return true;
  }

  async function startAuto() {
    if (!lastProp) return;
    auto.on = true;
    render();
    await autoStep();
  }

  async function autoStep() {
    if (!auto.on || !canContinue()) return;
    const before = location.href;
    next();
    // Wait for a new inspection result with its «Solicitar indexación» button.
    const t0 = Date.now();
    let btn = null;
    while (auto.on && Date.now() - t0 < 60000) {
      await sleep(1000);
      if (location.href === before && Date.now() - t0 < 4000) continue;
      if (challenged()) return stopAuto('Google pide verificación: auto parado. Resuélvela tú y vuelve a pulsar Auto.');
      btn = findByText(/^(solicitar indexaci[oó]n|request indexing)$/i);
      if (btn) break;
    }
    if (!auto.on) return;
    if (!btn) return stopAuto('No aparece «Solicitar indexación»: auto parado.');
    await sleep(jitter(2000, 4500));
    if (!auto.on) return;
    btn.click();
    say('Solicitando indexación… (Google tarda hasta un minuto)');
    // If no success/quota dialog arrives in time, stop rather than guess.
    clearTimeout(auto.timer);
    auto.timer = setTimeout(() => auto.on && stopAuto('Google no ha confirmado en 3 minutos: auto parado. Revisa la pantalla.'), 180000);
  }

  async function afterSuccess(node) {
    clearTimeout(auto.timer);
    if (!auto.on) return;
    await sleep(jitter(1500, 3000));
    const dialog = node.closest?.('[role="dialog"], [role="alertdialog"]') || document;
    findByText(/^(cerrar|close|ok|entendido)$/i, dialog)?.click();
    await sleep(jitter(4000, 9000));
    autoStep();
  }

  // Watch Search Console dialogs for the success or quota messages.
  let lastSignal = 0;
  function watch() {
    new MutationObserver((muts) => {
      if (!lastProp || Date.now() - lastSignal < 3000) return;
      const s = load(lastProp);
      if (!s.current) return;
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1 || ui?.host.contains(n)) continue;
          const text = n.textContent || '';
          if (text.length > 2000) continue;
          if (SUCCESS_RE.test(text)) {
            lastSignal = Date.now();
            markDone(lastProp);
            return afterSuccess(n);
          }
          if (QUOTA_RE.test(text) && /super|exceed|agot/i.test(text)) {
            lastSignal = Date.now();
            s.exhausted = true;
            save(lastProp, s);
            stopAuto();
            return say('Google dice que la cuota de hoy está agotada en esta propiedad. La URL sigue pendiente.');
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  function start() {
    mount();
    watch();
    render();
    // Search Console is a SPA: follow property changes.
    let href = location.href;
    setInterval(() => { if (location.href !== href) { href = location.href; render(); } }, 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
