// Live view for the Token Radar dashboard: renders the agent's latest
// signal feed from ../agent-out/signals.json. Opened from disk (file://),
// fetch is blocked, so the page says so and points at the standalone
// agent-out/signals.html page, which embeds its data and always opens.

const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function render(feed) {
  const snap = document.getElementById('snapshot-line');
  snap.textContent = `Feed from ${feed.generated_at} · board ${feed.board_size} rows · ${feed.signals.length} signals${feed.baseline ? ' · first run (baseline)' : ''}`;
  const agent = document.getElementById('agent-line');
  agent.textContent =
    `Agent ${feed.agent.name}` +
    (feed.agent.ens_registered
      ? ` (${feed.agent.ens} → ${feed.agent.ens_address})`
      : ` (ENS identity ${feed.agent.ens}, not registered)`) +
    ` · source: ${feed.source}. It reads data and publishes decisions only — no funds move, nothing is signed.`;
  const m = feed.uniswap_market;
  document.getElementById('market-line').textContent =
    `Uniswap TVL ${m.tvl_usd === null ? '—' : money(m.tvl_usd)}, 24h volume ${m.volume_24h_usd === null ? '—' : money(m.volume_24h_usd)}, 7d volume ${m.volume_7d_usd === null ? '—' : money(m.volume_7d_usd)}` +
    (m.chains.length > 0 ? ` · chains: ${m.chains.slice(0, 8).join(', ')}` : '');
  document.getElementById('signals-sub').textContent = `(${feed.signals.length})`;
  document.getElementById('signals-body').innerHTML = feed.signals
    .map(
      (s) => `<tr>
  <td class="num">${s.rank}</td>
  <td><strong>${esc(s.name)}</strong><br><span class="muted">${esc(s.slug)}</span></td>
  <td>${esc(s.type)}</td>
  <td class="num">${esc(money(s.implied_value_usd))}</td>
  <td class="num">${esc(money(s.tvl_usd))}</td>
  <td>${esc(s.reason)}${s.ens ? `<br><span class="muted">ENS ${esc(s.ens.name)} → ${esc(s.ens.address)}</span>` : ''}</td>
  <td>${esc(s.action)}</td>
</tr>`,
    )
    .join('\n');
  document.getElementById('signals-count').textContent =
    feed.signals.length === 0 ? 'No signals this run.' : `${feed.signals.length} signals from the latest run.`;
  document.getElementById('live-body').innerHTML = feed.live_tokens
    .map(
      (t) => `<tr>
  <td><strong>${esc(t.name)}</strong><br><span class="muted">${esc(t.slug)}</span></td>
  <td class="num">${t.mcap_usd === null ? '—' : esc(money(t.mcap_usd))}</td>
  <td>${t.uniswap_pairs
    .map(
      (p) =>
        `${esc(p.dex)} ${esc(p.chain)} — ${p.price_usd === null ? 'no price' : '$' + p.price_usd} · liq ${p.liquidity_usd === null ? '—' : esc(money(p.liquidity_usd))} · <a href="${esc(p.url)}">pair</a>`,
    )
    .join('<br>') || 'No Uniswap pair found'}</td>
</tr>`,
    )
    .join('\n');
}

fetch('../agent-out/signals.json')
  .then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  })
  .then(render)
  .catch(() => {
    document.getElementById('snapshot-line').textContent = 'No feed found yet.';
    document.getElementById('signals-body').innerHTML =
      '<tr><td colspan="7">The agent has not published a feed yet, or this page was opened from disk where fetch is blocked. Run <code>node agent/monitor.ts</code> to publish one, then serve this folder over HTTP — or open <code>agent-out/signals.html</code>, which embeds its data and always opens.</td></tr>';
  });
