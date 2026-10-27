/* Crawl Ledger UI. Log data is untrusted: everything from a log reaches the DOM via textContent. */
(function () {
  'use strict';
  const CL = window.CrawlLedger;
  const SAMPLE = window.CrawlLedgerSample;
  const { CATEGORIES, CAT_BY_ID, fmtBytes, fmtInt, pct } = CL;
  const $ = s => document.querySelector(s);
  const svgNS = 'http://www.w3.org/2000/svg';

  const state = {
    result: null, source: 'sample', fileName: null,
    metric: 'bytes', policy: 'balanced', rateLimit: 30,
    overrides: new Map(), decisions: new Map(), suggestions: new Map(),
    sort: { key: 'bytes', dir: -1 }, catFilter: null, search: '', fmt: 'nginx', rules: null,
    shared: null, // { id, created, updated, settings } when viewing a saved report
  };
  const robotsText = () => state.shared ? state.shared.settings.robotsTxt : $('#robotsBox').value;

  // ---------- small DOM helpers ----------
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'style') n.setAttribute('style', v);
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid.nodeType ? kid : String(kid));
    return n;
  }
  function svg(tag, attrs) {
    const n = document.createElementNS(svgNS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }
  const nextFrame = () => new Promise(r => setTimeout(r, 0));
  const fmtDay = d => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); };
  const fmtVal = v => state.metric === 'bytes' ? fmtBytes(v) : fmtInt(v);
  const ACTION_LABEL = { allow: 'Allow', ratelimit: 'Rate-limit', block: 'Block' };

  // ---------- theme ----------
  const THEMES = ['auto', 'light', 'dark'];
  function applyTheme(t) {
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
    $('#themeLabel').textContent = t[0].toUpperCase() + t.slice(1);
    $('#themeIcon').textContent = t === 'auto' ? '◐' : t === 'light' ? '☀' : '☾';
    $('#themeBtn').setAttribute('aria-label', 'Colour theme: ' + t);
  }
  let theme = 'auto';
  try { theme = localStorage.getItem('cl-theme') || 'auto'; } catch (e) { /* storage blocked */ }
  applyTheme(theme);
  $('#themeBtn').addEventListener('click', () => {
    theme = THEMES[(THEMES.indexOf(theme) + 1) % 3];
    applyTheme(theme);
    try { localStorage.setItem('cl-theme', theme); } catch (e) { /* ignore */ }
  });

  // ---------- source tabs ----------
  function setupTabs(list, onSelect) {
    const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
    const select = tab => {
      for (const t of tabs) {
        const on = t === tab;
        t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1;
        const pane = t.getAttribute('aria-controls') && document.getElementById(t.getAttribute('aria-controls'));
        if (pane) pane.hidden = !on;
      }
      onSelect && onSelect(tab);
    };
    list.addEventListener('click', e => { const t = e.target.closest('[role="tab"]'); if (t) select(t); });
    list.addEventListener('keydown', e => {
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      let j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
      if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
      if (j !== null) { e.preventDefault(); tabs[j].focus(); select(tabs[j]); }
    });
  }
  setupTabs(document.querySelector('.source .tabs'));

  // ---------- progress ----------
  function progress(fraction, text) {
    $('#progress').hidden = false;
    $('#progressFill').style.width = fraction === null ? '35%' : Math.round(fraction * 100) + '%';
    $('#progressText').textContent = text;
  }
  function progressDone() { $('#progress').hidden = true; }

  // ---------- loading ----------
  async function analyzeLines(lines, label) {
    const an = CL.createAnalyzer();
    const CHUNK = 8000;
    for (let i = 0; i < lines.length; i += CHUNK) {
      const end = Math.min(lines.length, i + CHUNK);
      for (let j = i; j < end; j++) an.addLine(lines[j]);
      progress(end / lines.length, `${label}: ${fmtInt(end)} of ${fmtInt(lines.length)} lines`);
      await nextFrame();
    }
    return an.finish({ robotsTxt: robotsText() });
  }

  let busy = false;
  async function runJob(fn) {
    if (busy) return;
    busy = true;
    document.body.style.cursor = 'progress';
    try { await fn(); } catch (err) {
      console.error(err);
      $('#parseStatus').textContent = 'Could not read that log: ' + (err && err.message ? err.message : err);
    } finally { busy = false; document.body.style.cursor = ''; progressDone(); }
  }

  async function loadSample() {
    await runJob(async () => {
      state.source = 'sample'; state.fileName = null;
      $('#robotsBox').value = SAMPLE.SAMPLE_ROBOTS;
      progress(null, 'Generating two weeks of sample logs…');
      await nextFrame();
      const text = SAMPLE.generate();
      const lines = text.split('\n');
      const r = await analyzeLines(lines, 'Reading sample');
      show(r);
    });
  }

  async function loadFile(file) {
    await runJob(async () => {
      state.source = 'file'; state.fileName = file.name;
      const gz = /\.gz$/i.test(file.name) || file.type === 'application/gzip';
      if (gz && typeof DecompressionStream === 'undefined') throw new Error('this browser cannot unzip .gz files; decompress it first');
      let stream = file.stream();
      if (gz) stream = stream.pipeThrough(new DecompressionStream('gzip'));
      const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
      const an = CL.createAnalyzer();
      let rest = '', readBytes = 0, lastPaint = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        readBytes += value.length;
        const parts = (rest + value).split('\n');
        rest = parts.pop();
        for (const l of parts) an.addLine(l);
        if (performance.now() - lastPaint > 120) {
          lastPaint = performance.now();
          progress(gz ? null : Math.min(1, readBytes / file.size), `Reading ${file.name}: ${fmtInt(an.stats.lines)} lines`);
          await nextFrame();
        }
      }
      if (rest) an.addLine(rest);
      if (!an.stats.parsed) throw new Error(`none of the ${fmtInt(an.stats.lines)} lines looked like an access log. ${an.stats.skippedSamples[0] ? 'First line: ' + an.stats.skippedSamples[0] : ''}`);
      show(an.finish({ robotsTxt: robotsText() }));
    });
  }

  async function loadPaste() {
    const text = $('#pasteBox').value;
    if (!text.trim()) { $('#parseStatus').textContent = 'Paste some log lines first.'; return; }
    await runJob(async () => {
      state.source = 'paste'; state.fileName = null;
      const r = await analyzeLines(text.split(/\r?\n/), 'Reading pasted lines');
      if (!r.stats.parsed) throw new Error('none of the pasted lines looked like an access log line. Expected Apache/nginx combined format or JSON lines.');
      show(r);
    });
  }

  $('#loadSample').addEventListener('click', loadSample);
  $('#analyzePaste').addEventListener('click', loadPaste);
  $('#fileInput').addEventListener('change', e => { const f = e.target.files[0]; if (f) loadFile(f); e.target.value = ''; });
  const drop = $('#drop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) loadFile(f); });

  let robotsTimer = null;
  $('#robotsBox').addEventListener('input', () => {
    clearTimeout(robotsTimer);
    robotsTimer = setTimeout(() => {
      if (!state.result) return;
      CL.applyRobots(state.result, $('#robotsBox').value);
      recompute(); renderKpis(); renderAgents(); renderRules();
    }, 250);
  });

  // ---------- core state updates ----------
  function show(result, settings) {
    state.result = result;
    state.overrides.clear();
    state.catFilter = null; state.search = ''; $('#agentSearch').value = '';
    state.rateLimit = Math.max(10, Math.min(120, Math.ceil(result.humanP95 * 2)));
    if (settings) {
      state.policy = settings.policy; state.rateLimit = settings.rateLimit;
      for (const [k, v] of Object.entries(settings.overrides || {})) state.overrides.set(k, v);
      document.querySelectorAll('#policySeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.policy === state.policy));
    }
    $('#rateLimit').value = state.rateLimit;
    $('#shareResult').hidden = true; $('#shareStatus').textContent = '';
    const st = result.stats;
    const fmt = st.formats.json && st.formats.clf ? 'mixed formats' : st.formats.json ? 'JSON lines' : 'combined log format';
    const src = { sample: 'Sample: Polyshelf (fictional)', file: state.fileName, paste: 'Pasted lines', api: 'Sent through the API' }[state.source] || 'Log';
    if (!state.shared) $('#shareName').value = state.source === 'sample' ? 'Polyshelf sample audit' : state.source === 'file' ? state.fileName.replace(/\.(log|txt|gz|jsonl?)+$/i, '') : '';
    $('#parseStatus').textContent = `${src} · ${fmtInt(st.parsed)} requests read${st.skipped ? `, ${fmtInt(st.skipped)} lines skipped` : ''} · ${result.firstDay === result.lastDay ? fmtDay(result.firstDay) : fmtDay(result.firstDay) + ' to ' + fmtDay(result.lastDay) + ' ' + result.lastDay.slice(0, 4)} · ${fmt}`;
    $('#main').hidden = false;
    recompute();
    renderKpis(); renderChart(); renderChips(); renderAgents(); renderRules();
  }

  function recompute() {
    const r = state.result;
    state.suggestions.clear(); state.decisions.clear();
    for (const a of r.agents) {
      const s = CL.recommend(a, state.policy, { rateLimit: state.rateLimit });
      state.suggestions.set(a.key, s);
      state.decisions.set(a.key, state.overrides.get(a.key) || s.action);
    }
  }

  // ---------- KPIs ----------
  function renderKpis() {
    const r = state.result;
    const human = r.agents.find(a => a.human);
    const bots = r.agents.filter(a => !a.human);
    const botBytes = bots.reduce((s, a) => s + a.bytes, 0);
    const botReq = bots.reduce((s, a) => s + a.requests, 0);
    $('#kTotal').textContent = fmtBytes(r.totalBytes);
    $('#kTotalSub').textContent = `${fmtInt(r.totalReq)} requests over ${r.days.length} day${r.days.length === 1 ? '' : 's'}`;
    $('#kBots').textContent = pct(r.totalBytes ? botBytes / r.totalBytes : 0);
    $('#kBotsSub').textContent = `${fmtBytes(botBytes)} · ${pct(r.totalReq ? botReq / r.totalReq : 0)} of requests` + (human ? ` · people got ${fmtBytes(human.bytes)}` : '');
    const top = bots[0];
    $('#kTop').textContent = top ? top.name : 'None';
    $('#kTopSub').textContent = top ? `${fmtBytes(top.bytes)}, ${pct(top.share)} of all bandwidth${human && top.bytes > human.bytes ? ` · ${(top.bytes / Math.max(1, human.bytes)).toFixed(1)}× all humans` : ''}` : 'No bot traffic found';
    if (!r.robotsGiven) {
      $('#kViol').textContent = '–';
      $('#kViolSub').textContent = state.shared ? 'No robots.txt was saved with this report' : 'Add your robots.txt above to check this';
    } else {
      const v = bots.filter(a => a.violations > 0);
      $('#kViol').textContent = fmtInt(v.reduce((s, a) => s + a.violations, 0));
      $('#kViolSub').textContent = v.length ? `from ${v.length} client${v.length === 1 ? '' : 's'}, ${fmtBytes(v.reduce((s, a) => s + a.violationBytes, 0))} served` : 'Every bot stayed inside your rules';
    }
  }

  // ---------- stacked bar chart ----------
  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }

  const tooltip = $('#tooltip');
  function showTooltip(target, build) {
    tooltip.replaceChildren(...build());
    tooltip.hidden = false;
    const r = target.getBoundingClientRect();
    const tw = tooltip.offsetWidth, th = tooltip.offsetHeight;
    let x = r.right + 10;
    if (x + tw > window.innerWidth - 8) x = r.left - tw - 10;
    if (x < 8) x = Math.max(8, Math.min(window.innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
    let y = r.top + r.height / 2 - th / 2;
    y = Math.max(8, Math.min(window.innerHeight - th - 8, y));
    tooltip.style.left = x + 'px'; tooltip.style.top = y + 'px';
  }
  function hideTooltip() { tooltip.hidden = true; }
  window.addEventListener('scroll', hideTooltip, { passive: true });

  function stackedBars(container, rows, series, opts) {
    const fmt = opts.fmt;
    const W = Math.max(280, container.clientWidth);
    const H = opts.height || (W < 560 ? 220 : 270);
    const m = { l: 56, r: 6, t: 8, b: 26 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const totals = rows.map(r => series.reduce((s, c) => s + (r.values[c.id] || 0), 0));
    const max = niceMax(Math.max(...totals, 0));
    const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': opts.label });
    for (let i = 0; i <= 4; i++) {
      const y = m.t + ph - (ph * i) / 4;
      if (i > 0) s.append(svg('line', { x1: m.l, x2: W - m.r, y1: Math.round(y) + 0.5, y2: Math.round(y) + 0.5, class: 'grid' }));
      const t = svg('text', { x: m.l - 8, y: y + 4, 'text-anchor': 'end' });
      t.textContent = fmt((max * i) / 4);
      s.append(t);
    }
    const n = rows.length, band = pw / n;
    const bw = Math.max(3, Math.min(38, band * 0.68));
    const every = Math.max(1, Math.ceil(n * 46 / pw));
    const marks = svg('g', {});
    const hits = svg('g', {});
    rows.forEach((row, i) => {
      const cx = m.l + band * i + band / 2;
      let y0 = m.t + ph;
      const present = series.filter(c => (row.values[c.id] || 0) > 0);
      present.forEach((c, k) => {
        const h = (row.values[c.id] / max) * ph;
        const top = y0 - h;
        const gap = k > 0 && h > 3 ? 2 : 0; // 2px surface gap between stacked segments
        const isTop = k === present.length - 1;
        const x = cx - bw / 2, segH = Math.max(isTop ? 1 : 0, h - gap);
        if (segH <= 0) { y0 = top; return; }
        const r = isTop ? Math.min(4, segH, bw / 2) : 0;
        const yy = y0 - gap - segH;
        const d = r ? `M${x},${y0 - gap}V${yy + r}Q${x},${yy} ${x + r},${yy}H${x + bw - r}Q${x + bw},${yy} ${x + bw},${yy + r}V${y0 - gap}Z`
          : `M${x},${y0 - gap}V${yy}H${x + bw}V${y0 - gap}Z`;
        marks.append(svg('path', { d, fill: c.color }));
        y0 = top;
      });
      if (i % every === 0) {
        const t = svg('text', { x: cx, y: H - 8, 'text-anchor': 'middle' });
        t.textContent = opts.xLabel(row);
        s.append(t);
      }
      const hit = svg('rect', { x: m.l + band * i, y: m.t, width: band, height: ph, class: 'hit', tabindex: 0, role: 'img', 'aria-label': `${opts.xLabel(row, true)}: ${fmt(totals[i])}` });
      const build = () => {
        const kids = [el('div', { class: 'tt-title', text: opts.xLabel(row, true) })];
        for (const c of series.slice().reverse()) {
          const v = row.values[c.id] || 0;
          if (!v && series.length > 1) continue;
          kids.push(el('div', { class: 'tt-row' }, el('span', { class: 'tt-key', style: `background:${c.color}` }), el('span', { class: 'tt-val', text: fmt(v) }), el('span', { class: 'tt-lab', text: c.label })));
        }
        if (series.length > 1) kids.push(el('div', { class: 'tt-total', text: `Total ${fmt(totals[i])}` }));
        return kids;
      };
      hit.addEventListener('pointerenter', () => { hit.classList.add('on'); showTooltip(hit, build); });
      hit.addEventListener('pointerleave', () => { hit.classList.remove('on'); hideTooltip(); });
      hit.addEventListener('focus', () => showTooltip(hit, build));
      hit.addEventListener('blur', hideTooltip);
      hits.append(hit);
    });
    s.append(hits, marks);
    marks.setAttribute('pointer-events', 'none');
    s.append(svg('line', { x1: m.l, x2: W - m.r, y1: m.t + ph + 0.5, y2: m.t + ph + 0.5, class: 'base' }));
    container.replaceChildren(s);
  }

  function renderChart() {
    const r = state.result;
    const rows = CL.dailyByCategory(r, state.metric);
    const used = CATEGORIES.filter(c => rows.some(row => row.values[c.id] > 0));
    $('#legend').replaceChildren(...used.map(c => el('li', null, el('span', { class: 'sw', style: `background:${c.color}` }), c.label)));
    stackedBars($('#chart'), rows, used, {
      fmt: v => state.metric === 'bytes' ? fmtBytes(v) : fmtInt(v),
      xLabel: (row, long) => long ? new Date(row.day + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : fmtDay(row.day),
      label: `Stacked bars: ${state.metric === 'bytes' ? 'bandwidth' : 'requests'} per day by traffic type`,
    });
    // table view
    const head = el('tr', null, el('th', { scope: 'col', text: 'Day' }), used.map(c => el('th', { scope: 'col', class: 'num', text: c.label })), el('th', { scope: 'col', class: 'num', text: 'Total' }));
    const body = rows.map(row => el('tr', null, el('td', { text: fmtDay(row.day) }), used.map(c => el('td', { class: 'num', text: fmtVal(row.values[c.id]) })), el('td', { class: 'num', text: fmtVal(used.reduce((s, c) => s + row.values[c.id], 0)) })));
    $('#chartTable').replaceChildren(el('thead', null, head), el('tbody', null, body));
  }
  document.querySelectorAll('[data-metric]').forEach(b => b.addEventListener('click', () => {
    state.metric = b.dataset.metric;
    document.querySelectorAll('[data-metric]').forEach(x => x.setAttribute('aria-pressed', x === b));
    renderChart();
  }));
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (state.result) renderChart(); }, 120); });

  // ---------- agents table ----------
  function renderChips() {
    const counts = {};
    for (const a of state.result.agents) counts[a.cat] = (counts[a.cat] || 0) + 1;
    const mk = (id, label) => el('button', {
      class: 'chip', type: 'button', 'aria-pressed': state.catFilter === id,
      onclick: () => { state.catFilter = state.catFilter === id || id === null ? null : id; renderChips(); renderAgents(); },
    }, id ? el('span', { class: 'sw', style: `background:${CAT_BY_ID[id].color}` }) : null, label);
    $('#catChips').replaceChildren(mk(null, `All (${state.result.agents.length})`), ...CATEGORIES.filter(c => counts[c.id]).map(c => mk(c.id, `${c.label} (${counts[c.id]})`)));
    if (state.catFilter === null) $('#catChips').firstChild.setAttribute('aria-pressed', 'true');
  }
  $('#agentSearch').addEventListener('input', e => { state.search = e.target.value.trim().toLowerCase(); renderAgents(); });
  document.querySelectorAll('#agentsTable th[data-sort]').forEach(th => {
    th.tabIndex = 0;
    const go = () => {
      const k = th.dataset.sort;
      state.sort = state.sort.key === k ? { key: k, dir: -state.sort.dir } : { key: k, dir: k === 'name' || k === 'cat' ? 1 : -1 };
      document.querySelectorAll('#agentsTable th[data-sort]').forEach(x => x.removeAttribute('aria-sort'));
      th.setAttribute('aria-sort', state.sort.dir > 0 ? 'ascending' : 'descending');
      renderAgents();
    };
    th.addEventListener('click', go);
    th.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });

  function visibleAgents() {
    const { key, dir } = state.sort;
    const order = Object.fromEntries(CATEGORIES.map((c, i) => [c.id, i]));
    return state.result.agents
      .filter(a => !state.catFilter || a.cat === state.catFilter)
      .filter(a => !state.search || (a.name + ' ' + a.op + ' ' + a.prefixes.slice(0, 50).join(' ')).toLowerCase().includes(state.search))
      .sort((x, y) => {
        let a = x[key], b = y[key];
        if (key === 'cat') { a = order[a]; b = order[b]; }
        if (typeof a === 'string') return dir * a.localeCompare(b);
        return dir * ((a || 0) - (b || 0));
      });
  }

  function robotsCell(a) {
    if (a.human) return el('span', { class: 'muted rb', text: 'n/a' });
    if (!state.result.robotsGiven) return el('span', { class: 'rb muted', text: a.robotsFetches ? `read ${fmtInt(a.robotsFetches)}×` : 'never read' });
    if (a.violations) return el('span', { class: 'rb bad', title: `${fmtBytes(a.violationBytes)} served from disallowed paths` }, '⚠ ', `${fmtInt(a.violations)} ignored`);
    return el('span', { class: 'rb muted', text: a.robotsFetches ? `✓ obeyed, read ${fmtInt(a.robotsFetches)}×` : '✓ no disallowed hits' });
  }

  function actionSelect(a) {
    const cur = state.decisions.get(a.key);
    const sug = state.suggestions.get(a.key);
    const sel = el('select', {
      class: 'act ' + cur + (state.overrides.has(a.key) ? ' changed' : ''),
      'aria-label': `Action for ${a.name}`,
      disabled: a.human || null,
      title: sug ? 'Suggested: ' + ACTION_LABEL[sug.action] + ' — ' + sug.why.join('; ') : null,
      onclick: e => e.stopPropagation(),
      onchange: e => {
        const v = e.target.value;
        if (v === sug.action) state.overrides.delete(a.key); else state.overrides.set(a.key, v);
        state.decisions.set(a.key, v);
        e.target.className = 'act ' + v + (state.overrides.has(a.key) ? ' changed' : '');
        renderRules();
      },
    }, ['allow', 'ratelimit', 'block'].map(v => el('option', { value: v, selected: v === cur || null, text: ACTION_LABEL[v] + (v === sug.action && !a.human ? ' ★' : '') })));
    return sel;
  }

  function renderAgents() {
    const rows = visibleAgents();
    const maxBytes = Math.max(1, ...state.result.agents.map(a => a.bytes));
    const tb = $('#agentsTable tbody');
    tb.replaceChildren(...rows.map(a => {
      const cat = CAT_BY_ID[a.cat];
      const badges = [];
      if (a.verified === 'verified') badges.push(el('span', { class: 'badge ok', title: 'All requests came from published IP ranges' }, '✓ verified IPs'));
      if (a.verified === 'failed') badges.push(el('span', { class: 'badge bad', title: 'User agent claims a crawler, IPs are outside its published ranges' }, '⚠ spoofed?'));
      if (a.violations) badges.push(el('span', { class: 'badge bad show-sm' }, `⚠ ignores robots.txt`));
      if (a.flagReasons) badges.push(el('span', { class: 'badge bad', title: a.flagReasons.join('; ') }, '⚠ scraper pattern'));
      const tr = el('tr', { onclick: () => openDetail(a) },
        el('td', null, el('div', { class: 'agent-name' }, el('span', { class: 'sw', style: `background:${cat.color}`, title: cat.label }),
          el('div', null, el('button', { type: 'button', text: a.name, onclick: e => { e.stopPropagation(); openDetail(a); } }),
            el('span', { class: 'agent-op', text: a.human ? `${fmtInt(a.prefixCount || 0)} networks, ${fmtInt(a.ipCount !== undefined ? a.ipCount : a.ips.size)} IPs` : a.op }), badges.length ? el('div', { style: 'display:flex;gap:4px;flex-wrap:wrap;margin-top:3px' }, badges) : null))),
        el('td', { class: 'hide-sm small', text: cat.label }),
        el('td', { class: 'num hide-sm', text: fmtInt(a.requests) }),
        el('td', { class: 'num bwcell' },
          el('div', { class: 'bw' }, el('div', { class: 'bw-track' }, el('div', { class: 'bw-fill', style: `width:${(a.bytes / maxBytes * 100).toFixed(1)}%;background:${cat.color}` })), el('span', { text: fmtBytes(a.bytes) })),
          el('span', { class: 'bw-pct', text: pct(a.share) })),
        el('td', { class: 'num hide-sm', text: fmtInt(a.peakRpm) }),
        el('td', { class: 'hide-sm' }, robotsCell(a)),
        el('td', null, actionSelect(a)));
      return tr;
    }));
    const shown = rows.length, total = state.result.agents.length;
    $('#agentsFoot').textContent = (shown === total ? `${total} clients.` : `Showing ${shown} of ${total} clients.`) + ' ★ marks the suggested action; a blue ring marks your changes.';
  }

  $('#exportCsv').addEventListener('click', () => {
    const q = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
    const lines = [['client', 'operator', 'type', 'requests', 'bytes', 'share', 'peak_per_min', 'robots_fetches', 'robots_violations', 'networks', 'suggested', 'chosen'].join(',')];
    for (const a of state.result.agents) lines.push([a.name, a.op, CAT_BY_ID[a.cat].label, a.requests, a.bytes, a.share.toFixed(5), a.peakRpm, a.robotsFetches, a.violations, a.human ? a.prefixCount : a.prefixes.slice(0, 20).join(' '), state.suggestions.get(a.key).action, state.decisions.get(a.key)].map(q).join(','));
    download('crawl-ledger-clients.csv', lines.join('\n') + '\n', 'text/csv');
  });

  // ---------- detail dialog ----------
  const dlg = $('#detail');
  $('#dClose').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', hideTooltip);

  function topTable(map, n, label, keyFmt) {
    const rows = Array.from(map.entries()).sort((a, b) => b[1].b - a[1].b || b[1].n - a[1].n).slice(0, n);
    return el('table', { class: 'data' },
      el('thead', null, el('tr', null, el('th', { scope: 'col', text: label }), el('th', { scope: 'col', class: 'num', text: 'Req' }), el('th', { scope: 'col', class: 'num', text: 'Bytes' }))),
      el('tbody', null, rows.map(([k, v]) => el('tr', null, el('td', { text: keyFmt ? keyFmt(k) : k }), el('td', { class: 'num', text: fmtInt(v.n) }), el('td', { class: 'num', text: fmtBytes(v.b) })))));
  }

  function openDetail(a) {
    const cat = CAT_BY_ID[a.cat];
    const sug = state.suggestions.get(a.key);
    $('#dTitle').textContent = a.name;
    $('#dSub').textContent = `${a.op} · ${cat.label}${a.first ? ` · seen ${a.first.replace('T', ' ')} to ${a.last.replace('T', ' ')}` : ''}`;
    let nets = a.nets;
    if (!nets) {
      nets = new Map();
      for (const [ip, v] of a.ips) { const p = CL.prefixOf(ip); const t = nets.get(p) || { n: 0, b: 0 }; t.n += v.n; t.b += v.b; nets.set(p, t); }
    }
    const netsBlock = nets.size ? el('div', { class: 'table-scroll' }, topTable(nets, 8, 'Network'))
      : el('p', { class: 'small muted', text: a.human ? 'Visitor networks are not kept in saved reports.' : 'No network data.' });
    const stat = (v, l) => el('div', { class: 'stat' }, el('b', { text: v }), el('span', { text: l }));
    const chartBox = el('div', { class: 'chart' });
    const body = [
      el('div', { class: 'stats' },
        stat(fmtBytes(a.bytes), `${pct(a.share)} of all bandwidth`),
        stat(fmtInt(a.requests), 'requests'),
        stat(fmtInt(a.peakRpm), a.human ? 'busiest network, req/min (95th pct)' : 'peak requests / minute'),
        stat(fmtInt(a.largeReq), 'responses over 1 MB')),
      el('h3', { text: a.human ? 'Status' : `Suggested: ${ACTION_LABEL[sug.action]}` }),
      el('ul', { class: 'why' }, sug.why.map(w => el('li', { text: w[0].toUpperCase() + w.slice(1) }))),
      el('h3', { text: 'Bandwidth per day' }), chartBox,
      el('div', { class: 'two' },
        el('div', null, el('h3', { text: 'Top paths' }), el('div', { class: 'table-scroll' }, a.paths.size ? topTable(a.paths, 8, 'Path') : el('p', { class: 'small muted', text: 'No paths recorded.' }))),
        el('div', null, el('h3', { text: a.human ? 'Busiest networks' : 'Networks' }), netsBlock)),
      el('h3', { text: 'Status codes' }),
      el('p', { class: 'small', text: Object.entries(a.status).filter(([, v]) => v).map(([k, v]) => `${k}: ${fmtInt(v)}`).join(' · ') || '–' }),
      el('h3', { text: a.uas.size > 1 ? 'User agents seen' : 'User agent' }),
      Array.from(a.uas).map(u => el('div', { class: 'ua', text: u })),
    ];
    $('#dBody').replaceChildren(...body);
    if (!dlg.open) dlg.showModal();
    const rows = state.result.days.map(d => ({ day: d, values: { x: (a.days.get(d) || { b: 0 }).b } }));
    stackedBars(chartBox, rows, [{ id: 'x', label: a.name, color: cat.color }], {
      height: 170, fmt: fmtBytes,
      xLabel: (row, long) => long ? new Date(row.day + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : fmtDay(row.day),
      label: `Bandwidth per day for ${a.name}`,
    });
  }

  // ---------- rules ----------
  const FORMATS = [
    { id: 'nginx', label: 'nginx', file: 'crawl-ledger-nginx.conf', note: 'Reload with nginx -t && systemctl reload nginx. Blocked clients get 403, rate-limited ones get 429 once they exceed the limit.' },
    { id: 'robots', label: 'robots.txt', file: 'robots.txt', note: 'Only well-behaved crawlers read robots.txt. Use it alongside a server or CDN rule, never instead of one.' },
    { id: 'cloudflare', label: 'Cloudflare', file: 'crawl-ledger-cloudflare.txt', note: 'Paste each expression into the rule builder\'s expression editor. Cloudflare also offers a one-click AI crawler block under Security > Bots.' },
    { id: 'apache', label: 'Apache', file: '.htaccess', note: 'Goes in the site root .htaccess (or a <Directory> block). Requires mod_rewrite and AllowOverride.' },
    { id: 'caddy', label: 'Caddy', file: 'Caddyfile.crawl-ledger', note: 'Paste inside your site block. The rate_limit directive needs a Caddy build with the caddy-ratelimit plugin.' },
  ];
  $('#fmtTabs').replaceChildren(...FORMATS.map((f, i) => el('button', { role: 'tab', type: 'button', 'aria-selected': i === 0, tabindex: i === 0 ? 0 : -1, 'data-fmt': f.id, text: f.label })));
  setupTabs($('#fmtTabs'), tab => { state.fmt = tab.dataset.fmt; renderCode(); });

  $('#policySeg').replaceChildren(...Object.entries(CL.POLICIES).map(([id, p]) => el('button', {
    type: 'button', 'aria-pressed': id === state.policy, 'data-policy': id, text: p.label,
    onclick: e => {
      state.policy = id; state.overrides.clear();
      document.querySelectorAll('#policySeg button').forEach(b => b.setAttribute('aria-pressed', b === e.currentTarget));
      recompute(); renderAgents(); renderRules();
    },
  })));
  $('#rateLimit').addEventListener('change', e => {
    const v = Math.round(+e.target.value);
    if (!(v >= 1 && v <= 600)) { e.target.value = state.rateLimit; return; }
    state.rateLimit = v; recompute(); renderAgents(); renderRules();
  });

  function renderRules() {
    const r = state.result;
    $('#policyHint').textContent = CL.POLICIES[state.policy].hint + ` Suggested rate limit is twice the busiest 5% of human networks (${fmtInt(r.humanP95)} req/min).`;
    state.rules = CL.buildRules(r, state.decisions, { rateLimit: state.rateLimit, robotsTxt: robotsText() });
    const sv = state.rules.savings, c = state.rules.counts;
    $('#savings').replaceChildren(
      el('span', { class: 'big', text: fmtBytes(sv.total) }),
      el('span', { class: 'of', text: `of ${fmtBytes(r.totalBytes)} served (${pct(sv.share)}) would not have left your server under these rules.` }),
      el('span', { class: 'split', text: `${c.block} blocked (${fmtBytes(sv.blocked)}) · ${c.ratelimit} rate-limited at ${state.rateLimit}/min (${fmtBytes(sv.limited)}) · ${state.overrides.size ? state.overrides.size + ' manual change' + (state.overrides.size === 1 ? '' : 's') : 'no manual changes'}` }));
    renderCode();
  }
  function renderCode() {
    if (!state.rules) return;
    const f = FORMATS.find(x => x.id === state.fmt);
    $('#codeOut').textContent = state.rules[f.id];
    $('#fmtNote').textContent = f.note;
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
    const a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('#dlBtn').addEventListener('click', () => { const f = FORMATS.find(x => x.id === state.fmt); download(f.file, state.rules[f.id]); });
  $('#copyBtn').addEventListener('click', async () => {
    const btn = $('#copyBtn'), text = $('#codeOut').textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
    catch (e) {
      const range = document.createRange(); range.selectNodeContents($('#codeOut'));
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
      btn.textContent = 'Selected, press Ctrl+C';
    }
    setTimeout(() => { btn.textContent = 'Copy'; }, 1800);
  });

  // ---------- saving and sharing ----------
  // Edit tokens live only in this browser's localStorage, keyed by report id.
  const MINE_KEY = 'cl-reports';
  function readMine() { try { return JSON.parse(localStorage.getItem(MINE_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function writeMine(m) { try { localStorage.setItem(MINE_KEY, JSON.stringify(m)); } catch (e) { /* storage blocked */ } }
  function renderMine() {
    const mine = Object.entries(readMine()).sort((a, b) => (b[1].created || '').localeCompare(a[1].created || ''));
    $('#myReports').hidden = !mine.length;
    $('#myReportsList').replaceChildren(...mine.slice(0, 10).map(([id, r]) => el('li', null,
      el('a', { href: '/r/' + id, text: r.title || id }), ' ',
      el('span', { text: r.created ? '· saved ' + new Date(r.created).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '' }))));
  }

  function currentSettings() {
    return {
      policy: state.policy, rateLimit: state.rateLimit, robotsTxt: robotsText(),
      overrides: Object.fromEntries(state.overrides), source: state.source,
    };
  }

  async function api(method, url, body, token) {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = 'Bearer ' + token;
    let res;
    try { res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined }); }
    catch (e) { throw new Error('Could not reach the server. Check your connection and try again.'); }
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-JSON error page */ }
    if (!res.ok) throw new Error((data && data.error) || `Server returned ${res.status}.`);
    return data;
  }
  function setStatus(node, text, kind) { node.textContent = text; node.className = 'small status-line' + (kind ? ' ' + kind : ''); }

  $('#shareForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (!state.result || state.shared) return;
    const btn = $('#shareBtn'), status = $('#shareStatus');
    const title = $('#shareName').value.trim();
    if (title.length > 80) { setStatus(status, 'Keep the title to 80 characters.', 'err'); return; }
    btn.disabled = true; setStatus(status, 'Saving…');
    try {
      const snapshot = CL.toSnapshot(state.result);
      const data = await api('POST', '/api/reports', { snapshot, settings: Object.assign(currentSettings(), { title }) });
      const mine = readMine();
      mine[data.id] = { token: data.editToken, title: title || 'Untitled crawler report', created: data.created };
      writeMine(mine);
      $('#shareUrl').value = data.url; $('#shareOpen').href = '/r/' + data.id;
      $('#shareResult').hidden = false;
      setStatus(status, 'Saved. Anyone with this link can view the report; only this browser can change or delete it.', 'ok');
      renderMine();
    } catch (err) { setStatus(status, err.message, 'err'); }
    finally { btn.disabled = false; }
  });
  async function copyText(text, btn) {
    const old = btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
    catch (e) { btn.textContent = 'Copy failed, select the link'; }
    setTimeout(() => { btn.textContent = old; }, 1600);
  }
  $('#shareCopy').addEventListener('click', e => copyText($('#shareUrl').value, e.currentTarget));
  $('#copyLinkBtn').addEventListener('click', e => copyText(location.href, e.currentTarget));

  // ---------- shared report view ----------
  function sharedMeta() {
    const sh = state.shared, r = state.result;
    const d = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const period = r.firstDay === r.lastDay ? fmtDay(r.firstDay) : `${fmtDay(r.firstDay)} to ${fmtDay(r.lastDay)} ${r.lastDay.slice(0, 4)}`;
    $('#sharedMeta').textContent = `Logs from ${period} · saved ${d(sh.created)}${sh.updated !== sh.created ? ', updated ' + d(sh.updated) : ''} · ${CL.POLICIES[sh.settings.policy].label} policy at ${sh.settings.rateLimit}/min`;
  }
  function openShared(payload) {
    $('#hero').hidden = true; $('#sourceCard').hidden = true; $('#shareCard').hidden = true;
    if (!payload.report) {
      $('#sharedMissing').hidden = false;
      if (payload.failed) {
        $('#missingTitle').textContent = 'This report could not be loaded';
        $('#missingText').textContent = 'Storage did not respond. Reload the page in a minute.';
      }
      return;
    }
    const rep = payload.report;
    state.shared = { id: rep.id, created: rep.created, updated: rep.updated, settings: rep.settings };
    state.source = rep.settings.source;
    let result;
    try { CL.validateSnapshot(rep.snapshot); result = CL.fromSnapshot(rep.snapshot); } catch (err) {
      $('#sharedMissing').hidden = false; $('#missingTitle').textContent = 'This report is damaged';
      $('#missingText').textContent = err.message;
      return;
    }
    $('#sharedBanner').hidden = false;
    $('#sharedTitle').textContent = rep.settings.title;
    show(result, rep.settings);
    sharedMeta();
    $('#ownerActions').hidden = !readMine()[rep.id];
  }
  $('#saveChangesBtn').addEventListener('click', async e => {
    const mine = readMine()[state.shared.id], btn = e.currentTarget, status = $('#sharedStatus');
    if (!mine) return;
    btn.disabled = true; setStatus(status, 'Saving…');
    try {
      const s = currentSettings();
      const data = await api('PUT', '/api/reports/' + state.shared.id, { policy: s.policy, rateLimit: s.rateLimit, overrides: s.overrides }, mine.token);
      state.shared.settings = data.settings; state.shared.updated = data.updated; sharedMeta();
      setStatus(status, 'Saved. Everyone opening the link now sees these rules.', 'ok');
    } catch (err) { setStatus(status, err.message, 'err'); }
    finally { btn.disabled = false; }
  });
  $('#deleteBtn').addEventListener('click', async e => {
    const mine = readMine()[state.shared.id], btn = e.currentTarget, status = $('#sharedStatus');
    if (!mine || !confirm('Delete this report for everyone? The link will stop working.')) return;
    btn.disabled = true; setStatus(status, 'Deleting…');
    try {
      await api('DELETE', '/api/reports/' + state.shared.id, null, mine.token);
      const m = readMine(); delete m[state.shared.id]; writeMine(m);
      location.href = '/';
    } catch (err) { setStatus(status, err.message, 'err'); btn.disabled = false; }
  });

  // ---------- go ----------
  const embedded = document.getElementById('report-data');
  if (embedded) {
    let payload;
    try { payload = JSON.parse(embedded.textContent); } catch (e) { payload = { failed: true }; }
    openShared(payload);
  } else {
    renderMine();
    loadSample();
  }
})();
