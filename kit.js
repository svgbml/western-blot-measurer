'use strict';
// Shared by all tools made from the starter kit: files, tables, language, theme, storage and updates.
// Keep changes for one tool in app.js, so that this file stays the same everywhere.

// ---------- without a screen (also used by test.js) ----------
const Kit = {
  // Reads comma, semicolon or tab separated text, with quotes, into rows of cells.
  parseCsv(text) {
    text = text.replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '');
    const sep = [';', '\t', ','].map((s) => [first.split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1];
    const rows = [];
    let row = [], cell = '', quoted = false;
    const endRow = () => { row.push(cell); if (row.length > 1 || row[0].trim()) rows.push(row); row = []; cell = ''; };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') cell += c;
        else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else if (c === '"' && cell === '') quoted = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; endRow(); }
      else cell += c;
    }
    if (cell || row.length) endRow();
    return rows;
  },
  // Dutch Excel expects a semicolon and a decimal comma. Text that Excel would run as a formula gets an apostrophe.
  toCsv(rows, lang) {
    const nl = lang === 'nl', sep = nl ? ';' : ',';
    const cell = (v) => {
      if (typeof v === 'number') return nl ? String(v).replace('.', ',') : String(v);
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s) && Kit.number(s) === null) s = `'${s}`;
      return /[";,\t\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    return '\uFEFF' + rows.map((r) => r.map(cell).join(sep)).join('\r\n') + '\r\n';
  },
  // '1.234,5', '1,234.5', '12,4' and '1e-3' become numbers; anything else becomes null.
  // One separator is read as the decimal sign, so '1.234' is 1.234.
  number(s) {
    s = String(s).trim().replace(/[\s\u00a0\u202f]/g, '');
    if (/^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(s) || /^[+-]?\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replaceAll('.', '').replace(',', '.');
    else if (/^[+-]?\d{1,3}(,\d{3})+\.\d+$/.test(s) || /^[+-]?\d{1,3}(,\d{3}){2,}$/.test(s)) s = s.replaceAll(',', '');
    else s = s.replace(',', '.');
    return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s) ? Number(s) : null;
  },
  isNewer(a, b) { // is version a newer than version b?
    const [x, y] = [a, b].map((v) => v.split('.').map(Number));
    const i = x.findIndex((n, k) => n !== y[k]);
    return i >= 0 && x[i] > y[i];
  },
};
globalThis.Kit = Kit;

if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

  // ---------- storage ----------
  // All tools on svgbml.github.io share one storage, so every key starts with the name of the tool.
  const recall = (key, fallback = null) => { try { return JSON.parse(localStorage.getItem(`${TOOL.id}:${key}`)) ?? fallback; } catch { return fallback; } };
  const remember = (key, value) => { try { localStorage.setItem(`${TOOL.id}:${key}`, JSON.stringify(value)); return true; } catch { return false; } };

  // ---------- language and theme ----------
  let lang = recall('lang') || (navigator.language.startsWith('nl') ? 'nl' : 'en');
  const all = (key) => TEXT[lang][key] ?? KIT_TEXT[lang][key];
  const t = (key, vars = {}) => all(key).replace(/\{(\w+)\}/g, (_, k) => vars[k]);
  const num = (n, digits = 2) => (n === null ? '' : n.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB', { maximumFractionDigits: digits }));
  const themes = ['system', 'light', 'dark'];
  let theme = recall('theme', 'system');
  function setTheme() {
    if (theme === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme;
    $('theme').value = theme;
  }
  function renderText() {
    document.documentElement.lang = lang;
    document.title = t('app');
    document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = t(e.dataset.t); });
    $('lang').textContent = t('other');
    $('lang').lang = lang === 'nl' ? 'en' : 'nl';
    $('limits').replaceChildren(...all('limits').map((x) => el('li', {}, x)));
    $('network').textContent = [TOOL.connect.length ? t('networkOther', { hosts: TOOL.connect.map((u) => new URL(u).host).join(', ') }) : t('networkSealed'), t('networkUpdates'), t('versionNow', { v: TOOL.version })].join(' ');
    $('theme').replaceChildren(...themes.map((x) => el('option', { value: x }, t('theme_' + x))));
    setTheme();
    renderFeedback();
    renderUpdate();
    render(); // in app.js
  }

  // ---------- files ----------
  function download(name, content, type = 'text/csv') {
    const a = el('a', { href: URL.createObjectURL(new Blob([content], { type })), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  // UTF-8, or the older Windows encoding that Excel and many instruments still write.
  async function readText(file) {
    const bytes = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
  }
  // Calls open(files) for the file button and for files dropped anywhere in the window.
  function onFiles(open) {
    let depth = 0;
    const hint = (on) => { $('hint').hidden = !on; };
    const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
    $('files').onchange = async (e) => { const list = [...e.target.files]; e.target.value = ''; if (list.length) { seal(); await open(list); } };
    addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; hint(true); });
    addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; hint(false); } });
    addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    addEventListener('drop', async (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; hint(false); const list = [...e.dataTransfer.files]; if (list.length) { seal(); await open(list); } });
  }

  // ---------- feedback ----------
  // Fills in a new issue on GitHub. The person sees it there and sends it. Nothing from the person's files, answers or
  // screen may go in here: only the name and version of the tool, the browser and the language.
  function browserName(ua = navigator.userAgent) {
    const [, name, v] = [['Edge', /Edg\w*\/(\d+)/], ['Opera', /OPR\/(\d+)/], ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/], ['Chrome', /(?:Chrome|CriOS)\/(\d+)/], ['Safari', /Version\/(\d+).*Safari/]]
      .map(([n, re]) => [re.test(ua), n, ua.match(re)?.[1]]).find(([ok]) => ok) ?? [];
    const on = [['Android', /Android/], ['iPhone/iPad', /iPhone|iPad/], ['Windows', /Windows/], ['macOS', /Macintosh/], ['Linux', /Linux|CrOS/]].find(([, re]) => re.test(ua))?.[0];
    return [name ? `${name} ${v}` : '?', on].filter(Boolean).join(', ');
  }
  function feedbackUrl() {
    const facts = [`${TOOL.id} ${TOOL.version}`, browserName(), t('feedbackLang'), t(location.protocol === 'file:' ? 'feedbackFile' : 'feedbackWeb')];
    const body = `${t('feedbackWhat')}\n\n\n\n${t('feedbackBefore')}\n\n\n\n${t('feedbackPublic')}\n\n---\n${facts.join('\n')}\n`;
    return `https://github.com/svgbml/${TOOL.id}/issues/new?body=${encodeURIComponent(body)}`;
  }
  const feedbackBox = el('div', { id: 'feedback' }); // the kit makes this itself, so index.html needs nothing for it
  function renderFeedback() {
    feedbackBox.replaceChildren(el('h3', {}, t('feedbackTitle')), el('p', {}, t('feedbackText')),
      el('p', {}, el('a', { href: feedbackUrl(), target: '_blank', rel: 'noreferrer' }, t('feedbackOpen'))));
    if (!feedbackBox.isConnected) $('updates').before(feedbackBox);
  }

  // ---------- progress of practice tools ----------
  // Puts a link after an element that opens the page with the results of all practice tools.
  // parts: [[name nl, name en, right, total], ...] in whole numbers, counted since the results were last cleared.
  // points: the numbers are points instead of questions. Call it each time the results are drawn; without results it hides.
  // Leave out a total whose parts are in the list too, or answers count twice. The part after # is not sent to a server.
  const bothNames = (key) => [TEXT.nl[key], TEXT.en[key]];
  const progressBox = el('p', { id: 'progressLink' });
  function showProgress(after, parts, points = false) {
    const p = parts.filter((x) => x[3] > 0);
    const code = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ v: 1, t: TOOL.id, k: points ? 'p' : 'n', p }))));
    const href = `https://svgbml.github.io/#voortgang=${code.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
    progressBox.replaceChildren(el('a', { href, target: '_blank', rel: 'noreferrer' }, t('progressOpen')), ` ${t('progressText')}`);
    progressBox.hidden = !p.length;
    if (!progressBox.isConnected) after.after(progressBox);
  }

  // ---------- updates ----------
  // The release workflow puts the newest program and latest.json on the branch "program".
  // Only for the downloaded file: a page on the web is always the newest version.
  const canUpdate = location.protocol === 'file:';
  const source = `https://raw.githubusercontent.com/svgbml/${TOOL.id}/program/`;
  const releases = `https://github.com/svgbml/${TOOL.id}/releases/latest`;
  let updateState = null, newest = null, later = false, sealed = false; // newest: { version, bytes }, downloaded and checked
  const get = async (name) => {
    const r = await fetch(source + name, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(r.status);
    return r;
  };
  function renderUpdate() {
    const vars = { v: newest?.version, now: TOOL.version };
    $('update').hidden = !newest || later;
    $('updateText').textContent = newest ? t(updateState === 'updateSaved' || updateState === 'updateWriteFail' ? updateState : 'updateNew', vars) : '';
    $('updates').hidden = !canUpdate;
    $('updateAuto').checked = recall('auto', true);
    $('updateCheck').disabled = sealed || updateState === 'updateBusy';
    $('updatePage').href = releases;
    $('updateState').textContent = sealed && !newest ? t('updateSealed') : updateState ? t(updateState, vars) : '';
  }
  async function checkUpdate() {
    updateState = 'updateBusy';
    renderUpdate();
    try {
      const { version, sha256 } = await (await get('latest.json')).json();
      if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('version');
      remember('newest', version);
      if (Kit.isNewer(version, TOOL.version)) {
        const bytes = await (await get(`v${version}.html`)).arrayBuffer();
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
        if (hash !== sha256) throw new Error('incomplete download');
        newest = { version, bytes };
        later = false;
        updateState = 'updateNew';
      } else updateState = 'updateNone';
    } catch { updateState = 'updateFail'; } // offline, no release yet, or an incomplete download
    remember('checked', Date.now());
    renderUpdate();
  }
  // Chrome and Edge can replace the program itself; other browsers save the new file as a download.
  async function installUpdate() {
    const { version, bytes } = newest;
    if (!globalThis.showSaveFilePicker) {
      download(TOOL.file, bytes, 'text/html');
      updateState = 'updateSaved';
      return renderUpdate();
    }
    try {
      const own = decodeURIComponent(location.pathname.split('/').pop()) || TOOL.file;
      const handle = await showSaveFilePicker({ id: 'program', startIn: 'downloads', suggestedName: own, types: [{ accept: { 'text/html': ['.html'] } }] });
      const out = await handle.createWritable();
      await out.write(bytes);
      await out.close();
      remember('installed', version);
      location.reload(); // the same file, now with the new version in it
    } catch (e) {
      if (e.name === 'AbortError') return; // the person closed the window
      updateState = 'updateWriteFail';
      renderUpdate();
    }
  }
  // After this the browser refuses every connection until the page is loaded again.
  // onFiles calls it; call it yourself when private data comes in another way, such as typing or pasting.
  function seal() {
    if (sealed || TOOL.connect.length) return;
    sealed = true;
    document.head.append(el('meta', { httpEquiv: 'Content-Security-Policy', content: "connect-src 'none'" }));
    renderUpdate();
  }

  // ---------- start ----------
  // app.js calls this once, after it has defined render().
  function start() {
    $('lang').onclick = () => { lang = lang === 'nl' ? 'en' : 'nl'; remember('lang', lang); renderText(); };
    $('theme').onchange = () => { theme = $('theme').value; remember('theme', theme); setTheme(); };
    $('help').onclick = () => $('about').showModal();
    $('clear').onclick = () => location.reload(); // empties everything and allows the update check again
    $('updateCheck').onclick = checkUpdate;
    $('updateInstall').onclick = installUpdate;
    $('updateLater').onclick = () => { later = true; renderUpdate(); };
    $('updateAuto').onchange = () => remember('auto', $('updateAuto').checked);
    renderText();
    const installed = recall('installed'); // set just before the restart after an update
    if (installed) {
      remember('installed', null);
      $('status').textContent = installed === TOOL.version ? t('updateDone', { v: installed }) : t('updateElsewhere', { v: installed });
      if (installed !== TOOL.version) return;
    }
    const known = recall('newest') || TOOL.version;
    if (canUpdate && recall('auto', true) && (Date.now() - recall('checked', 0) > 864e5 || Kit.isNewer(known, TOOL.version))) checkUpdate();
  }
  Object.assign(globalThis, { $, el, recall, remember, t, num, download, readText, onFiles, seal, start, showProgress, bothNames });
  Object.defineProperty(globalThis, 'lang', { get: () => lang });
}
