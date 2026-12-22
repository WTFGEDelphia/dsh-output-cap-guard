# dsh-output-cap-guard

Output-cap policy plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): declares per-model output-token caps, projects them into provider routes at startup, and warns about routes that leave no compaction pressure budget.

## Why

Some gateways auto-fill a model's output cap with nearly the whole context window. Compaction reserves that cap on every request, so `contextWindow − outputCap − headroom ≤ 0` leaves no pressure budget: automatic compaction is skipped, the context fills up, and replies truncate (`turn/end max-tokens`). Pinning a sane output cap restores the pressure budget, and compaction triggers at a healthy watermark instead.

## What it does

- **Projection** — at activation, each configured cap is written into the profile row that declares its route: the `models[]` entry when the route lists the model, otherwise `modelOverrides` (created when absent). Caps that already match are skipped, so unchanged activations never rewrite the row.
- **Startup scan** — every registered route is resolved and checked: `contextWindow − effective output cap − headroomTokens ≤ 0` produces a warning naming the route and the numbers. Compaction-basic degrades such routes to window-ratio budgets.

## Compaction span scale

Restoring the pressure budget is only half of the truncation fix. Once repeated compaction pushes the surface near the retained floor, the shadowed span can price below any framed summary, and compaction-basic would fail every turn. With the `compaction-span-scale` change (harness `v0.3.0-rc.3`), compaction-basic yields the retained floor toward half the priced surface and skips a still-degenerate span with one warning instead of failing every turn; `minShadowedSpanTokens` (default `2048`) is the minimum priced span worth summarizing.

## Configuration

```yaml
- id: output-cap-guard
  name: dsh-output-cap-guard
  config:
    caps:
      - provider: qwen4-6530
        model: qwen4-35b-a3b
        maxTokens: 32768
    headroomTokens: 65536
```

- `caps` — `{ provider, model, maxTokens }` entries. `provider` is the route key inside a provider row's `providers` record (for example `qwen4-6530`); `model` is the exact model id; `maxTokens` is a positive integer.
- `headroomTokens` — the compaction headroom reserved beside the output cap when checking routes (default `65536`).

The scan runs again whenever the row config changes. With the example above on a 262,144-token window: `262144 − 32768 − 65536 = 163840` pressure budget, so compaction triggers around the 62% watermark instead of degrading.

## Install

Install this directory through the plugin manager (Plugins → Add plugin → local directory), or clone it and add it to a DSH profile as a bundle. [docs/DETAIL.md](docs/DETAIL.md) carries the full behavior contract, including the projection priority and the limitations.

## License

MIT
