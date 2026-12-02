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

## License

MIT — see `LICENSE`.
