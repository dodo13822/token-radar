// Uniswap market data for the Token Radar agent.
//
// Honest note on sources: the official Uniswap Labs API (api.uniswap.org)
// answers ACCESS_DENIED without an API key, and the Uniswap V3 subgraph on
// The Graph's hosted service is dead (it redirects). So the agent reads
// Uniswap's public market data through two free endpoints that do respond:
//
//   - DefiLlama DEX summary: GET https://api.llama.fi/summary/dexs/uniswap
//     (Uniswap's total TVL and volumes across all chains, no key)
//   - Dexscreener: GET https://api.dexscreener.com/latest/dex/tokens/<address>
//     (live pairs for a token, including its Uniswap V2/V3 pairs, no key)
//
// No key is needed for either. The agent says so in its feed instead of
// claiming an official Uniswap API integration it does not have.

const LLAMA_DEX = 'https://api.llama.fi/summary/dexs/uniswap';
const LLAMA_UNISWAP_TVL = 'https://api.llama.fi/tvl/uniswap';
const DEXSCREENER = 'https://api.dexscreener.com/latest/dex/tokens';

/** Uniswap's market context: TVL and volumes from DefiLlama's DEX data. */
export interface UniswapMarket {
  tvl_usd: number | null;
  volume_24h_usd: number | null;
  volume_7d_usd: number | null;
  change_1d_pct: number | null;
  chains: string[];
}

/** One live Uniswap pair for a token, from Dexscreener. */
export interface UniswapPair {
  dex: string;
  chain: string;
  pair_address: string;
  price_usd: number | null;
  liquidity_usd: number | null;
  volume_24h_usd: number | null;
  price_change_24h_pct: number | null;
  url: string;
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.json() as Promise<unknown>;
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  // Dexscreener answers prices as strings ("0.000004498"), not numbers.
  if (typeof v === 'string' && v.length > 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Uniswap's market context. Never throws: a failed fetch is an empty market.
 *  The DEX summary carries volumes but its totalTvl is null, so TVL comes
 *  from the /tvl/uniswap endpoint, which answers a plain number. */
export async function fetchUniswapMarket(): Promise<UniswapMarket> {
  const out: UniswapMarket = { tvl_usd: null, volume_24h_usd: null, volume_7d_usd: null, change_1d_pct: null, chains: [] };
  try {
    const d = (await getJson(LLAMA_DEX)) as Record<string, unknown>;
    // DefiLlama's DEX summary carries total24h, total7d and change_1d, plus chains.
    out.volume_24h_usd = num(d.total24h);
    out.volume_7d_usd = num(d.total7d);
    out.change_1d_pct = num(d.change_1d);
    if (Array.isArray(d.chains)) out.chains = d.chains.filter((c): c is string => typeof c === 'string');
  } catch {
    // Leave the market empty; the feed says the fetch failed.
  }
  try {
    const tvl = (await getJson(LLAMA_UNISWAP_TVL)) as unknown;
    out.tvl_usd = num(tvl);
  } catch {
    // TVL stays null.
  }
  return out;
}

/**
 * A token's live Uniswap pairs from Dexscreener, best liquidity first.
 * `address` is the token's contract address (any chain; Dexscreener matches
 * it across chains). Returns only pairs whose DEX is Uniswap.
 */
export async function fetchUniswapPairs(address: string, limit = 3): Promise<UniswapPair[]> {
  try {
    const d = (await getJson(`${DEXSCREENER}/${address}`)) as { pairs?: unknown };
    if (!Array.isArray(d.pairs)) return [];
    const rows: UniswapPair[] = [];
    for (const p of d.pairs as Record<string, unknown>[]) {
      const dexId = typeof p.dexId === 'string' ? p.dexId : '';
      if (!dexId.toLowerCase().includes('uniswap')) continue;
      const liq = p.liquidity as Record<string, unknown> | undefined;
      const vol = p.volume as Record<string, unknown> | undefined;
      const chg = p.priceChange as Record<string, unknown> | undefined;
      rows.push({
        dex: dexId,
        chain: typeof p.chainId === 'string' ? p.chainId : '',
        pair_address: typeof p.pairAddress === 'string' ? p.pairAddress : '',
        price_usd: num(p.priceUsd),
        liquidity_usd: num(liq?.usd),
        volume_24h_usd: num(vol?.h24),
        price_change_24h_pct: num(chg?.h24),
        url: typeof p.url === 'string' ? p.url : '',
      });
    }
    rows.sort((a, b) => (b.liquidity_usd ?? 0) - (a.liquidity_usd ?? 0));
    return rows.slice(0, limit);
  } catch {
    return [];
  }
}
