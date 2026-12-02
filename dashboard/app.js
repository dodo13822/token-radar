// Token Radar's page: the board, the detail view and the model sandbox, no network.
//
// It reads window.RADAR from ../data.js (written by main.ts from the sealed snapshot) and
// renders the ranked board, a detail view for every protocol and the live-token table. Every
// control — search, category, chain, status, sort and the model sandbox — re-renders in place.
// The page's state lives in the URL hash, so the three screenshots are three hashes of it:
//   # (the board)  #detail=<slug> (a protocol's detail view)  #cat=<category> (a filtered view)

const R = window.RADAR;
if (!R || !Array.isArray(R.rows)) {
  document.getElementById('board-body').innerHTML =
    '<tr><td colspan="8">No radar data loaded. Run main.ts to write data.js beside this page.</td></tr>';
  throw new Error('token radar: window.RADAR is missing');
}

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const fmtMoney = (n) => {
  if (n === null || n === undefined) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
};
const fmtMoneyFull = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const fmtPct = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
const fmtAge = (d) => (d === null || d === undefined ? '—' : d === 0 ? '<1d' : `${d}d`);
const fmtChains = (cs) => (cs && cs.length ? cs.slice(0, 3).join(', ') + (cs.length > 3 ? ` +${cs.length - 3}` : '') : '—');
const SIGNAL_LABEL = { watchlist: 'Watchlist', 'early-find': 'Early find', 'heating-up': 'Heating up', cooling: 'Cooling', 'long-wait': 'Long wait', new: 'New', 'multi-chain': 'Multi-chain' };

/** The model's constants, live-editable through the sandbox. */
let model = { ...R.model };
/** The board as the model currently scores it: recomputed whenever the sandbox moves. */
let scored = [];
/** The UI's filter and sort state. */
const state = { q: '', cat: 'all', chain: 'all', status: 'all', sort: 'implied', detail: null };

/** A protocol's age in days, from the snapshot's as-of date and its listed_at. */
function ageDays(listedAt) {
  if (!listedAt) return null;
  const a = Date.parse(`${R.as_of}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / 86_400_000));
}

/** The implied value of one row under the current sandbox constants (the model's own math). */
function impliedOf(row) {
  const g = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d ?? 0));
  const growthMult = 1 + (g / 100) * model.growth_weight;
  const age = row.age_days ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const chainMult = 1 + model.chain_step * Math.min(Math.max((row.chains || []).length - 1, 0), model.chain_max_extra);
  const implied = Math.max(1, Math.round(row.tvl_usd * model.base_multiple * growthMult * maturityMult * chainMult));
  return { implied, growthMult, maturityMult, chainMult };
}

/** Re-score every row under the current constants and re-rank it, strongest first. */
function rescore() {
  scored = R.rows.map((row) => ({ ...row, ...impliedOf(row) }));
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  scored.forEach((row, i) => (row.rank = i + 1));
}

/** The snapshot line under the title, and the source note at the foot of the page. */
$('snapshot-line').textContent = `Snapshot ${R.as_of} · ${R.rows.length} ranked protocols · ${R.watchlist_size} on the watchlist`;
$('source-line').textContent = R.source;
$('model-version').textContent = `(${R.model_version})`;

/** The stats strip: the board at a glance. */
function renderStats() {
  const total = scored.reduce((n, r) => n + r.implied_value_usd, 0);
  const sorted = [...scored].sort((a, b) => a.implied_value_usd - b.implied_value_usd);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)].implied_value_usd : 0;
  const cats = new Set(scored.map((r) => r.category).filter(Boolean)).size;
  const chains = new Set(scored.flatMap((r) => r.chains || [])).size;
  const heating = scored.filter((r) => (r.change_7d ?? 0) >= 25).length;
  $('stats').innerHTML = [
    ['Rows ranked', scored.length, `${R.watchlist_size} watchlist · ${R.early_size} early`],
    ['Total implied', fmtMoney(total), 'across the whole board'],
    ['Median implied', fmtMoney(median), 'the middle protocol'],
    ['Categories', cats, 'of the snapshot'],
    ['Chains', chains, 'counted in TVL'],
    ['Heating up', heating, '7-day growth +25% or more'],
  ]
    .map(([label, value, sub]) => `<div class="stat"><div class="label">${label}</div><div class="value">${esc(value)}</div><div class="sub">${esc(sub)}</div></div>`)
    .join('');
}

/** The model card: the formula and the sandbox sliders. */
function renderModel() {
  $('formula').textContent =
    `implied = TVL × ${model.base_multiple.toFixed(2)}` +
    ` × (1 + ${model.growth_weight.toFixed(2)} × clamp(7d change, ${model.growth_floor}%, ${model.growth_cap}%))` +
    ` × (${model.maturity_floor.toFixed(2)} + ${model.maturity_range.toFixed(2)} × min(age, ${model.maturity_days}d) / ${model.maturity_days}d)` +
    ` × (1 + ${model.chain_step.toFixed(2)} × min(chains − 1, ${model.chain_max_extra}))`;
  const defs = [
    ['base', 'Base multiple (FDV/TVL)', 0.1, 0.6, 0.05, model.base_multiple, (v) => v.toFixed(2)],
    ['growth', 'Growth weight', 0, 1.5, 0.05, model.growth_weight, (v) => v.toFixed(2)],
    ['chain', 'Chain step per extra chain', 0, 0.08, 0.01, model.chain_step, (v) => v.toFixed(2)],
  ];
  $('sliders').innerHTML = defs
    .map(
      ([key, label, min, max, step, value, fmt]) =>
        `<div class="slider"><label for="sb-${key}">${label}: <b id="sb-${key}-v">${fmt(value)}</b></label>` +
        `<input id="sb-${key}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-key="${key}"></div>`,
    )
    .join('');
  $('sliders').querySelectorAll('input[type="range"]').forEach((input) => {
    input.addEventListener('input', () => {
      const key = input.dataset.key;
      const v = Number(input.value);
      if (key === 'base') model.base_multiple = v;
      if (key === 'growth') model.growth_weight = v;
      if (key === 'chain') model.chain_step = v;
      $(`sb-${key}-v`).textContent = v.toFixed(2);
      rescore();
      renderAll();
    });
  });
  const changed =
    model.base_multiple !== R.model.base_multiple || model.growth_weight !== R.model.growth_weight || model.chain_step !== R.model.chain_step;
  $('sandbox-note').textContent = changed
    ? 'Sandbox active: the board below is re-ranked under your constants. Reset the page to return to the submitted model.'
    : 'The sliders start at the submitted model. Move one and the whole board re-ranks in front of you.';
}

/** The filter controls: category and chain options drawn from the board itself. */
function renderControls() {
  const catSel = $('cat');
  const cats = [...new Set(R.rows.map((r) => r.category).filter(Boolean))].sort();
  catSel.innerHTML = '<option value="all">All categories</option>' + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  const chainSel = $('chain');
  const chains = [...new Set(R.rows.flatMap((r) => r.chains || []))].sort();
  chainSel.innerHTML = '<option value="all">All chains</option>' + chains.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  catSel.value = state.cat;
  chainSel.value = state.chain;
  $('status').value = state.status;
  $('sort').value = state.sort;
  $('q').value = state.q;
}

/** The rows the current filter and sort keep, in the order the board shows them. */
function visibleRows() {
  const q = state.q.trim().toLowerCase();
  let rows = scored.filter((r) => {
    if (q && !(r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q))) return false;
    if (state.cat !== 'all' && r.category !== state.cat) return false;
    if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
    if (state.status === 'watchlist' && !r.signals.includes('watchlist')) return false;
    if (state.status === 'early' && !r.signals.includes('early-find')) return false;
    if (state.status === 'heating' && !r.signals.includes('heating-up')) return false;
    return true;
  });
  const by = {
    implied: (a, b) => b.implied_value_usd - a.implied_value_usd,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -1e9) - (a.change_7d ?? -1e9),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    name: (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  }[state.sort];
  rows = [...rows].sort((a, b) => by(a, b) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return rows;
}

/** The board table: one row per visible protocol, with its signals and a farm button. */
function renderBoard() {
  const rows = visibleRows();
  const maxImplied = scored.length ? scored[0].implied_value_usd : 1;
  $('board-sub').textContent = `— ${rows.length} of ${scored.length} rows`;
  $('count').textContent =
    rows.length === scored.length
      ? `${scored.length} protocols ranked by implied value. Click a row for its detail and farm plan.`
      : `${rows.length} of ${scored.length} protocols match this filter. Click a row for its detail and farm plan.`;
  $('empty').hidden = rows.length > 0;
  $('board-body').innerHTML = rows
    .map((r) => {
      const g = r.change_7d;
      const gCls = g === null ? '' : g >= 0 ? 'pos' : 'neg';
      const pct = Math.min(100, Math.max(2, (r.implied_value_usd / maxImplied) * 100));
      const chips = (r.signals || [])
        .map((s) => `<span class="chip${s === 'watchlist' ? ' watch' : ''}">${esc(SIGNAL_LABEL[s] || s)}</span>`)
        .join('');
      return `<tr data-slug="${esc(r.slug)}" class="${state.detail === r.slug ? 'selected' : ''}">
        <td class="num"><span class="rank${r.rank <= 3 ? ' top3' : ''}">${r.rank}</span></td>
        <td><div class="proto-name">${esc(r.name)}</div><div class="proto-sub">${esc(r.slug)} · ${esc(r.category || 'No category')} · ${esc(fmtChains(r.chains))}</div></td>
        <td class="num">${fmtMoney(r.tvl_usd)}</td>
        <td class="num ${gCls}">${fmtPct(g)}</td>
        <td class="num">${fmtAge(r.age_days)}</td>
        <td class="num"><div class="implied">${fmtMoney(r.implied_value_usd)}</div><div class="bar"><span style="width:${pct.toFixed(1)}%"></span></div></td>
        <td>${chips}</td>
        <td><button class="farm-btn" type="button" data-slug="${esc(r.slug)}">Farm plan</button></td>
      </tr>`;
    })
    .join('');
  document.querySelectorAll('#board-table th[data-sort]').forEach((th) => {
    const key = { rank: 'implied', name: 'name', tvl: 'tvl', growth: 'growth', age: 'age', implied: 'implied' }[th.dataset.sort];
    th.classList.toggle('sorted', state.sort === key);
  });
}

/** The detail view: one protocol's model breakdown, signals and farm plan. */
function renderDetail() {
  const panel = $('detail');
  const row = state.detail ? scored.find((r) => r.slug === state.detail) : null;
  if (!row) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  $('detail-title').textContent = `#${row.rank} ${row.name} — implied ${fmtMoneyFull(row.implied_value_usd)}`;
  const base = row.tvl_usd * model.base_multiple;
  const why = [
    row.signals.includes('heating-up') ? 'It is heating up: its TVL grew 25% or more in seven days.' : null,
    row.signals.includes('long-wait') ? 'It has run two years or more with no token recorded, so the wait is long.' : null,
    row.signals.includes('early-find') ? 'It sits below the $50M watchlist floor, so the radar found it early.' : null,
    row.signals.includes('multi-chain') ? 'It runs on four or more chains, so its reach is wide.' : null,
    row.signals.includes('watchlist') ? 'It is on the snapshot watchlist: $50M or more of TVL with no token recorded.' : null,
  ].filter(Boolean);
  $('detail-body').innerHTML = `
    <p class="detail-meta">${esc(row.category || 'No category')} · ${esc(fmtChains(row.chains))} · TVL ${fmtMoneyFull(row.tvl_usd)} · 7-day ${fmtPct(row.change_7d)} · listed ${esc(row.listed_at || 'unknown')} (${fmtAge(row.age_days)}) · records no token.</p>
    <div class="breakdown">
      <div class="break"><div class="label">Base (TVL × ${model.base_multiple.toFixed(2)})</div><div class="value">${fmtMoney(base)}</div><div class="sub">the launch multiple</div></div>
      <div class="break"><div class="label">Growth ×</div><div class="value">${row.growth_multiplier.toFixed(2)}</div><div class="sub">7-day ${fmtPct(row.change_7d)}</div></div>
      <div class="break"><div class="label">Maturity ×</div><div class="value">${row.maturity_multiplier.toFixed(2)}</div><div class="sub">${fmtAge(row.age_days)} with no token</div></div>
      <div class="break"><div class="label">Chains ×</div><div class="value">${row.chain_multiplier.toFixed(2)}</div><div class="sub">${(row.chains || []).length} chain${(row.chains || []).length === 1 ? '' : 's'}</div></div>
    </div>
    ${why.length ? `<p class="why"><strong>Why it ranks here:</strong> ${esc(why.join(' '))}</p>` : ''}
    <h3>Farm plan — seven steps</h3>
    <ol class="steps">${row.farm_steps.map((s) => {
      const m = s.match(/^(.*?) Cost: (.*?)\. Time: (.*?)\.?$/);
      const text = m ? m[1] : s;
      const cost = m ? m[2] : '';
      const time = m ? m[3] : '';
      return `<li>${esc(text)}<div class="cost">Cost: ${esc(cost)} · Time: ${esc(time)}</div></li>`;
    }).join('')}</ol>`;
}

/** The live-token table: protocols whose token already trades, by market cap. */
function renderLive() {
  $('live-body').innerHTML = R.live
    .map((r) => {
      const g = r.change_7d;
      const gCls = g === null ? '' : g >= 0 ? 'pos' : 'neg';
      return `<tr><td><div class="proto-name">${esc(r.name)}</div><div class="proto-sub">${esc(r.slug)} · ${esc(r.category || 'No category')} · ${esc(fmtChains(r.chains))}</div></td>
        <td class="num">${fmtMoney(r.tvl_usd)}</td><td class="num">${r.mcap_usd === null ? '—' : fmtMoney(r.mcap_usd)}</td><td class="num ${gCls}">${fmtPct(g)}</td></tr>`;
    })
    .join('');
}

/** Write the UI state into the hash, so the three screenshots are three hashes of this page. */
function syncHash() {
  const parts = [];
  if (state.q) parts.push(`q=${encodeURIComponent(state.q)}`);
  if (state.cat !== 'all') parts.push(`cat=${encodeURIComponent(state.cat)}`);
  if (state.chain !== 'all') parts.push(`chain=${encodeURIComponent(state.chain)}`);
  if (state.status !== 'all') parts.push(`status=${state.status}`);
  if (state.sort !== 'implied') parts.push(`sort=${state.sort}`);
  if (state.detail) parts.push(`detail=${encodeURIComponent(state.detail)}`);
  history.replaceState(null, '', parts.length ? `#${parts.join('&')}` : '#');
}

/** Read the hash back into the UI state (the screenshots load the page with a hash). */
function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  state.q = h.get('q') || '';
  state.cat = h.get('cat') || 'all';
  state.chain = h.get('chain') || 'all';
  state.status = h.get('status') || 'all';
  state.sort = h.get('sort') || 'implied';
  state.detail = h.get('detail') || null;
}

function renderAll() {
  renderStats();
  renderModel();
  renderBoard();
  renderDetail();
}

function openDetail(slug) {
  state.detail = slug;
  renderBoard();
  renderDetail();
  syncHash();
  $('detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('q').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); syncHash(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; renderBoard(); syncHash(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); syncHash(); });
$('status').addEventListener('change', (e) => { state.status = e.target.value; renderBoard(); syncHash(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); syncHash(); });
$('reset').addEventListener('click', () => {
  state.q = ''; state.cat = 'all'; state.chain = 'all'; state.status = 'all'; state.sort = 'implied'; state.detail = null;
  model = { ...R.model };
  rescore();
  renderControls();
  renderAll();
  syncHash();
});
$('board-body').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-slug]');
  if (tr) openDetail(tr.dataset.slug);
});
$('detail-close').addEventListener('click', () => {
  state.detail = null;
  renderBoard();
  renderDetail();
  syncHash();
});
document.querySelectorAll('#board-table th[data-sort]').forEach((th) => {
  th.addEventListener('click', () => {
    const key = { rank: 'implied', name: 'name', tvl: 'tvl', growth: 'growth', age: 'age', implied: 'implied' }[th.dataset.sort];
    state.sort = key;
    $('sort').value = key;
    renderBoard();
    syncHash();
  });
});

readHash();
rescore();
renderControls();
renderAll();
renderLive();

// When the page loads with a detail hash (the detail screenshot), bring the panel into view.
// Deferred a tick so the layout is final before the scroll is computed.
setTimeout(() => {
  if (state.detail) {
    const panel = $('detail');
    if (panel && !panel.hidden) panel.scrollIntoView({ behavior: 'auto', block: 'start' });
  }
  // When the page loads with scroll=board (the board screenshot), bring the board into view.
  if (new URLSearchParams(location.hash.slice(1)).get('scroll') === 'board') {
    document.querySelector('.board-card').scrollIntoView({ behavior: 'auto', block: 'start' });
  }
}, 50);
