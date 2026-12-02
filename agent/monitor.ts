// Grand Filament — the Token Radar live agent.
//
// The radar's batch tool (main.ts) reads one sealed snapshot and writes one
// board. This agent is the live half: it polls DefiLlama for the protocol
// universe as it stands now, re-scores it with the radar's own model, and
// publishes a signal feed — the decisions it makes from what changed.
//
// Run it (Node 22+, standard library only; fetch is built in):
//   node agent/monitor.ts [--output <dir>] [--top <n>]
//
// It writes signals.json and signals.html to the output directory
// (default agent-out/) and keeps its previous board in state.json there,
// so the next run can diff against this one. It only reads data and
// publishes signals: no private keys, no signing, no transactions.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, liveRows, MODEL, type BoardRow, type Snapshot, type SnapshotProtocol } from '../lib/model.ts';
import { AGENT_IDENTITY, resolveEns, resolveMany, type EnsLookup } from './ens.ts';
import { fetchUniswapMarket, fetchUniswapPairs, type UniswapMarket } from './uniswap.ts';
import { diffSignals, signalsHtml, signalsJson, type LiveTokenEntry, type PrevBoard, type SignalFeed } from './signals.ts';

const LLAMA_PROTOCOLS = 'https://api.llama.fi/protocols';

/** The sealed snapshot's floor, in USD: the board's early-find line. */
const FLOOR_USD = 50_000_000;
/** The live universe's inclusion line, in USD: the sealed snapshot carried
 *  protocols at or above this TVL, so the live board stays comparable. */
const UNIVERSE_FLOOR_USD = 5_000_000;
/** The sealed snapshot's watchlist: the 40 slugs the board's floor covers. */
const WATCHLIST: string[] = [
  'steakhouse-financial', 'gauntlet', 'veda', 'usdd', 'upshift', 'nonce-capital',
  'rockawayx', 'onre', 'bittensor-dtao', 'opentrade', 'symbiotic', 'hyperithm',
  'plume-vaults', 'k3-capital', 'hive-protocol', 'lightning-network', 'lagoon',
  'r25', 'clearstar', 'b14g', 'saturn', 'galaxy-curation', 'curvance', 'lofty',
  'tydro', 'ember', 'armitage-by-wintermute', 'valos', 'doppler-finance', 'noble',
  'infinifi', 'keyrock', 'gami-labs', 'tori-finance', 'reti-pooling', 'axis',
  'tulipa-capital', 'yuzu-money', 'mezo-earn', 'firelight',
];

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function listedAtToDate(listedAt: unknown): string | null {
  if (typeof listedAt !== 'number' || !Number.isFinite(listedAt) || listedAt <= 0) return null;
  const d = new Date(listedAt * 1000);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/** One DefiLlama protocol, mapped onto the snapshot's protocol shape.
 *  The live API always carries a `symbol`, but a lone "-" is its placeholder
 *  for "no token", while a real ticker (MORPHO, ENA, SKY) means a token
 *  trades even when the protocol entry links no market cap or CoinGecko id.
 *  So "-" maps to a null symbol and a real ticker is kept — that is what
 *  makes the model's pre-token rule match live data. */
function toSnapshotProtocol(p: Record<string, unknown>): SnapshotProtocol | null {
  if (typeof p.slug !== 'string' || typeof p.name !== 'string') return null;
  if (typeof p.tvl !== 'number' || !Number.isFinite(p.tvl)) return null;
  if (p.tvl < UNIVERSE_FLOOR_USD) return null;
  const mcap = typeof p.mcap === 'number' && Number.isFinite(p.mcap) ? p.mcap : null;
  const geckoId = typeof p.gecko_id === 'string' ? p.gecko_id : null;
  const liveSymbol = typeof p.symbol === 'string' ? p.symbol : null;
  return {
    slug: p.slug,
    name: p.name,
    category: typeof p.category === 'string' ? p.category : null,
    chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
    tvl_usd: p.tvl,
    change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
    mcap_usd: mcap,
    listed_at: listedAtToDate(p.listedAt),
    gecko_id: geckoId,
    symbol: liveSymbol === null || liveSymbol === '-' ? null : liveSymbol,
  };
}

/** The previous run's board, or null on the first run. */
function loadPrevBoard(statePath: string): PrevBoard | null {
  if (!existsSync(statePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(statePath, 'utf8')) as { board?: PrevBoard };
    if (typeof raw.board !== 'object' || raw.board === null) return null;
    return raw.board;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const outDir = arg('output', join(repoRoot, 'agent-out'));
  const topN = Math.max(1, Math.min(50, Number.parseInt(arg('top', '10'), 10) || 10));
  mkdirSync(outDir, { recursive: true });
  const statePath = join(outDir, 'state.json');
  const startedAt = new Date().toISOString();

  // 1. Live protocol universe from DefiLlama (free, no key).
  const res = await fetch(LLAMA_PROTOCOLS, {
    signal: AbortSignal.timeout(90_000),
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`DefiLlama /protocols -> HTTP ${res.status}`);
  const raw = (await res.json()) as Record<string, unknown>[];
  const addresses = new Map<string, string>();
  const protocols: SnapshotProtocol[] = [];
  for (const p of raw) {
    const sp = toSnapshotProtocol(p);
    if (sp === null) continue;
    protocols.push(sp);
    if (typeof p.address === 'string' && p.address.length > 0) addresses.set(sp.slug, p.address);
  }
  const snapshot: Snapshot = {
    as_of: todayUtc(),
    source: `DefiLlama https://api.llama.fi/protocols, fetched ${startedAt}`,
    floor_usd: FLOOR_USD,
    protocols,
    watchlist: WATCHLIST,
  };

  // 2. Re-score with the radar's own model.
  const board: BoardRow[] = buildBoard(snapshot, MODEL);
  const live = liveRows(snapshot);

  // 3. Diff against the previous run.
  const prev = loadPrevBoard(statePath);
  const signals = diffSignals(board, prev, topN);

  // 4. Enrich: Uniswap market context, live-token Uniswap pairs, ENS names.
  const market: UniswapMarket = await fetchUniswapMarket();
  const liveEntries: LiveTokenEntry[] = [];
  for (const row of live.slice(0, 3)) {
    const address = addresses.get(row.slug);
    const pairs = address === undefined ? [] : await fetchUniswapPairs(address, 3);
    liveEntries.push({
      slug: row.slug,
      name: row.name,
      mcap_usd: row.mcap_usd,
      tvl_usd: row.tvl_usd,
      uniswap_pairs: pairs,
    });
  }
  const ensNames = board.slice(0, 10).map((r) => `${r.slug}.eth`);
  const ensByName = new Map<string, EnsLookup>();
  for (const lookup of await resolveMany(ensNames)) ensByName.set(lookup.name, lookup);
  for (const s of signals) {
    const lookup = ensByName.get(`${s.slug}.eth`);
    if (lookup !== undefined && lookup.registered) s.ens = lookup;
  }
  const identity = await resolveEns(AGENT_IDENTITY.ens);

  // 5. Publish the feed.
  const onBoard = new Set(board.map((r) => r.slug));
  const feed: SignalFeed = {
    agent: {
      name: AGENT_IDENTITY.name,
      ens: AGENT_IDENTITY.ens,
      ens_registered: identity.registered,
      ens_address: identity.address,
    },
    generated_at: new Date().toISOString(),
    source: snapshot.source,
    board_size: board.length,
    watchlist_size: WATCHLIST.length,
    watchlist_no_tvl: WATCHLIST.filter((s) => !onBoard.has(s)),
    top_n: topN,
    baseline: prev === null,
    uniswap_market: market,
    uniswap_source: 'DefiLlama DEX summary (api.llama.fi/summary/dexs/uniswap) + Dexscreener pairs (api.dexscreener.com); the official Uniswap Labs API needs a key, so the agent uses these public endpoints.',
    ens_source: 'ENSldeas (api.ensideas.com/ens/resolve); the ENS subgraph on The Graph hosted service is dead.',
    signals,
    live_tokens: liveEntries,
  };
  writeFileSync(join(outDir, 'signals.json'), signalsJson(feed));
  writeFileSync(join(outDir, 'signals.html'), signalsHtml(feed));

  // 6. Save this run's board for the next diff.
  const nextBoard: PrevBoard = {};
  for (const row of board) {
    nextBoard[row.slug] = { rank: row.rank, tvl_usd: row.tvl_usd, implied_value_usd: row.implied_value_usd };
  }
  writeFileSync(statePath, `${JSON.stringify({ generated_at: feed.generated_at, board: nextBoard }, null, 2)}\n`);

  const ensHits = signals.filter((s) => s.ens !== undefined).length;
  const withPairs = liveEntries.filter((t) => t.uniswap_pairs.length > 0).length;
  process.stdout.write(
    `agent: ${protocols.length} protocols live, board ${board.length} rows, ` +
      `${signals.length} signals (${feed.baseline ? 'baseline run' : 'diff run'}), ` +
      `Uniswap TVL ${market.tvl_usd === null ? 'n/a' : `$${Math.round(market.tvl_usd / 1e9)}B`}, ` +
      `ENS resolved ${ensHits} signal(s), Uniswap pairs for ${withPairs}/${liveEntries.length} live tokens.\n` +
      `feed: ${join(outDir, 'signals.json')}\n` +
      `page: ${join(outDir, 'signals.html')}\n`,
  );
}

main().catch((e: unknown) => {
  process.stderr.write(`agent: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
