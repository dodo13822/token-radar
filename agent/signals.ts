// The Token Radar agent's signal feed: what the agent decided, and why.
//
// The agent reads the live board, compares it with its previous run, and
// emits one signal per thing that changed or stands out. A signal is a
// decision: it names the protocol, the evidence, and the action the agent
// suggests. The feed is the agent acting — it reads onchain conditions and
// publishes decisions, it never moves funds or signs anything.

import type { BoardRow } from '../lib/model.ts';
import type { EnsLookup } from './ens.ts';
import type { UniswapMarket, UniswapPair } from './uniswap.ts';

/** One decision the agent published. */
export interface AgentSignal {
  id: string;
  type: 'top-pick' | 'rank-up' | 'rank-down' | 'tvl-surge' | 'tvl-drop' | 'heating-up' | 'cooling' | 'new-radar';
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  change_7d: number | null;
  reason: string;
  action: string;
  uniswap_pairs?: UniswapPair[];
  ens?: EnsLookup;
}

/** A live-token protocol with its Uniswap pairs, for the feed's market view. */
export interface LiveTokenEntry {
  slug: string;
  name: string;
  mcap_usd: number | null;
  tvl_usd: number;
  uniswap_pairs: UniswapPair[];
}

/** The whole feed one run publishes. */
export interface SignalFeed {
  agent: { name: string; ens: string; ens_registered: boolean; ens_address: string | null };
  generated_at: string;
  source: string;
  board_size: number;
  watchlist_size: number;
  watchlist_no_tvl: string[];
  top_n: number;
  baseline: boolean;
  uniswap_market: UniswapMarket;
  uniswap_source: string;
  ens_source: string;
  signals: AgentSignal[];
  live_tokens: LiveTokenEntry[];
}

/** The previous run's board, as the state file keeps it: slug -> row. */
export type PrevBoard = Record<string, { rank: number; tvl_usd: number; implied_value_usd: number }>;

const money = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;
const pct = (n: number): string => `${n >= 0 ? '+' : ''}${Math.round(n * 10) / 10}%`;

/** The action the agent suggests for a signal type. */
function actionFor(type: AgentSignal['type'], name: string): string {
  switch (type) {
    case 'top-pick':
      return `Top pick — follow the board's farm plan for ${name} and hold the position.`;
    case 'rank-up':
    case 'tvl-surge':
    case 'heating-up':
      return `Watch ${name} — momentum is building; add it to the watchlist and follow its farm plan.`;
    case 'rank-down':
    case 'tvl-drop':
    case 'cooling':
      return `Caution on ${name} — momentum is fading; do not chase it, re-check before farming.`;
    case 'new-radar':
      return `New on the radar — read ${name}'s own page and check for a points program before farming.`;
  }
}

/**
 * The signals one live board produces against the previous run.
 * `prev` is null on the first run: then the agent publishes baseline signals
 * (top picks plus heating/cooling from the live data) and says so.
 */
export function diffSignals(board: BoardRow[], prev: PrevBoard | null, topN = 10): AgentSignal[] {
  const out: AgentSignal[] = [];
  const seen = new Set<string>();
  const top = board.slice(0, topN);
  const baseline = prev === null;

  for (const row of top) {
    const p = prev?.[row.slug];
    const rank = row.rank;
    const push = (type: AgentSignal['type'], reason: string): void => {
      const key = `${type}:${row.slug}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        id: key,
        type,
        slug: row.slug,
        name: row.name,
        rank,
        implied_value_usd: row.implied_value_usd,
        tvl_usd: row.tvl_usd,
        change_7d: row.change_7d,
        reason,
        action: actionFor(type, row.name),
      });
    };

    if (rank <= 3) push('top-pick', `Rank #${rank} on the live board with implied value ${money(row.implied_value_usd)}.`);
    if (p === undefined) {
      if (!baseline) push('new-radar', `Not on the previous run's board; now rank #${rank} with TVL ${money(row.tvl_usd)}.`);
    } else {
      const rankMove = p.rank - rank;
      if (rankMove >= 5) push('rank-up', `Climbed ${rankMove} places, from #${p.rank} to #${rank}.`);
      if (rankMove <= -5) push('rank-down', `Fell ${-rankMove} places, from #${p.rank} to #${rank}.`);
      if (p.tvl_usd > 0) {
        const tvlMove = (row.tvl_usd - p.tvl_usd) / p.tvl_usd;
        if (tvlMove >= 0.2) push('tvl-surge', `TVL up ${pct(tvlMove * 100)} since the previous run, ${money(p.tvl_usd)} to ${money(row.tvl_usd)}.`);
        if (tvlMove <= -0.2) push('tvl-drop', `TVL down ${pct(tvlMove * 100)} since the previous run, ${money(p.tvl_usd)} to ${money(row.tvl_usd)}.`);
      }
    }
    if (row.change_7d !== null && row.change_7d >= 25) push('heating-up', `Seven-day growth ${pct(row.change_7d)} — heating up.`);
    if (row.change_7d !== null && row.change_7d <= -25) push('cooling', `Seven-day growth ${pct(row.change_7d)} — cooling.`);
  }
  return out;
}

/** The feed as JSON text. */
export function signalsJson(feed: SignalFeed): string {
  return `${JSON.stringify(feed, null, 2)}\n`;
}

/** The feed as a standalone HTML page with the data embedded, so it opens from disk. */
export function signalsHtml(feed: SignalFeed): string {
  const rows = feed.signals
    .map(
      (s) => `<tr>
  <td class="num">${s.rank}</td>
  <td><strong>${esc(s.name)}</strong><br><span class="muted">${esc(s.slug)}</span></td>
  <td><span class="tag">${esc(s.type)}</span></td>
  <td class="num">${esc(money(s.implied_value_usd))}</td>
  <td class="num">${esc(money(s.tvl_usd))}</td>
  <td>${esc(s.reason)}</td>
  <td>${esc(s.action)}</td>
</tr>`,
    )
    .join('\n');
  const live = feed.live_tokens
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
  const m = feed.uniswap_market;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Grand Filament — agent signal feed</title>
<style>
body{font-family:system-ui,sans-serif;margin:0 auto;max-width:1100px;padding:24px;color:#1a1a1a}
.muted{color:#666;font-size:.85em}.num{text-align:right;white-space:nowrap}
.tag{background:#eef;border-radius:4px;padding:2px 6px;font-size:.85em}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:8px;text-align:left;vertical-align:top}
th{background:#f6f6f6}h1{margin-bottom:0}p.sub{color:#555;margin-top:4px}
</style>
</head>
<body>
<h1>Grand Filament — agent signal feed</h1>
<p class="sub">Published by the ${esc(feed.agent.name)} agent${feed.agent.ens_registered ? ` (${esc(feed.agent.ens)} → ${esc(feed.agent.ens_address ?? '')})` : ` (ENS identity ${esc(feed.agent.ens)}, not registered)`} at ${esc(feed.generated_at)}. Source: ${esc(feed.source)}. Board: ${feed.board_size} rows, ${feed.watchlist_size} on the watchlist.${feed.baseline ? ' First run — baseline signals.' : ''}${feed.watchlist_no_tvl.length > 0 ? ` Watchlist protocols with no live TVL right now: ${feed.watchlist_no_tvl.map(esc).join(', ')}.` : ''}</p>
<p class="sub">Uniswap market (DefiLlama DEX data): TVL ${m.tvl_usd === null ? '—' : esc(money(m.tvl_usd))}, 24h volume ${m.volume_24h_usd === null ? '—' : esc(money(m.volume_24h_usd))}, 7d volume ${m.volume_7d_usd === null ? '—' : esc(money(m.volume_7d_usd))}. Chains: ${m.chains.length === 0 ? '—' : esc(m.chains.slice(0, 8).join(', '))}.</p>
<h2>Signals (${feed.signals.length})</h2>
<table><thead><tr><th class="num">#</th><th>Protocol</th><th>Signal</th><th class="num">Implied value</th><th class="num">TVL</th><th>Reason</th><th>Agent action</th></tr></thead>
<tbody>${rows || '<tr><td colspan="7">No signals this run.</td></tr>'}</tbody></table>
<h2>Live tokens on Uniswap</h2>
<table><thead><tr><th>Token</th><th class="num">Market cap</th><th>Uniswap pairs (Dexscreener)</th></tr></thead>
<tbody>${live || '<tr><td colspan="3">No live-token data this run.</td></tr>'}</tbody></table>
<script>window.SIGNALS=${JSON.stringify(feed)};</script>
</body>
</html>
`;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
