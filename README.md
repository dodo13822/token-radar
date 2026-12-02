# Token Radar — Grand Filament

A token launch radar: it ranks new token launches by implied value.

It reads a sealed DeFiLlama snapshot (758 protocols, $5M+ TVL, 40 on a watchlist),
scores every pre-token protocol with a power-law model fitted at runtime, and writes
a ranked board, an interactive dashboard, and a dossier.

## Run it

Node 22, standard library only. No network access, no clock, no randomness —
the same snapshot bytes in give the same bytes out.

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Outputs: `board.json` (ranked board), `data.js` (dashboard data), the `dashboard/`
page, `screenshots/`, and `dossier.json`.

## Layout

- `main.ts` — entrypoint: read snapshot, score, write outputs.
- `lib/model.ts` — the scoring model (implied value, power-law).
- `dashboard/` — interactive dashboard (index.html, app.css, app.js).
- `vendor/makefun-board.ts` — vendored board library.
- `screenshots/` — board screenshots.

## Origin

Built for the make.fun Token Radar bounty (entry "Grand Filament", @tom-hawkin).
Now being extended with a live agent layer for ETHGlobal Agentic Markets
(Continuity Track): an agent that monitors onchain market conditions and acts on
radar signals.

## Agent layer (ETHGlobal Agentic Markets, Continuity Track)

The batch tool above reads one sealed snapshot and writes one board. The agent
in `agent/` is the live half: it polls DefiLlama for the protocol universe as
it stands now, re-scores it with the radar's own model, and publishes a
signal feed — the decisions it makes from what changed.

```sh
node agent/monitor.ts [--output <dir>] [--top <n>]
```

It writes `signals.json` and `signals.html` to the output directory
(default `agent-out/`) and keeps its previous board in `state.json` there,
so the next run diffs against this one. It only reads data and publishes
signals: no private keys, no signing, no transactions.

- **Live data:** DefiLlama `api.llama.fi/protocols` (free, no key), filtered
  to the sealed snapshot's universe (TVL ≥ $5M) and scored with `lib/model.ts`.
- **Uniswap:** the official Uniswap Labs API needs a key, so the agent reads
  Uniswap's public market data instead — DefiLlama's Uniswap DEX summary and
  TVL (`api.llama.fi/summary/dexs/uniswap`, `api.llama.fi/tvl/uniswap`) plus
  live Uniswap pairs from Dexscreener (`api.dexscreener.com`, free, no key).
- **ENS:** names resolve through the free ENSIdeas API
  (`api.ensideas.com/ens/resolve`). The agent presents itself as
  `grand-filament.eth` (not registered — the feed says so) and resolves
  `{slug}.eth` for top board protocols; resolved names carry their address
  in the signal.
- **Live dashboard:** `dashboard/live.html` renders the latest feed from
  `../agent-out/signals.json`; `agent-out/signals.html` is the standalone
  page with its data embedded, so it opens from disk too.

## License

MIT — see `LICENSE`.
