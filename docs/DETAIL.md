# Output cap guard

Prevents the truncation class of failures where a provider auto-fills a model's
output cap with (nearly) the whole context window: compaction-basic reserves
that cap on every request, so `window − cap − headroom ≤ 0` leaves no pressure
budget, automatic compaction is skipped, and replies truncate once the context
fills. The plugin declares sane caps, projects them into the routes that own
them, and warns about any route still left tight.

## Configuration

- `caps` — a list of `{ provider, model, maxTokens }`. `provider` is the route
  key inside a provider row's `providers` record (for example `qwen4-6530`);
  `model` is the exact model id; `maxTokens` is a positive integer output cap.
- `headroomTokens` — the compaction headroom reserved beside the output cap
  when checking routes (default `65536`, matching compaction-basic).

## Projection

At activation the plugin finds the profile row whose written layer declares
each cap's route, then writes the cap there through the config editor: the
`models[]` entry when the route lists the model, otherwise `modelOverrides`,
creating the override entry when absent. Caps that already match are skipped,
so unchanged activations never rewrite the row. The written value persists in
the profile patch and updates the running route in place, which is why the
provider row's own comment may be replaced once a cap changes — keep the
rationale here instead.

## Startup scan

After projecting, every registered provider route is resolved and checked:
`contextWindow − effective output cap − headroomTokens ≤ 0` produces a warning
naming the route and the numbers, and compaction-basic degrades that route to
window-ratio budgets. Routes without a declared context window are skipped.
The scan runs again whenever the row config changes.

## Compaction span scale

The plugin restores the pressure budget; compaction-basic decides what a compaction
can shadow. Once repeated compaction pushes the surface near the retained floor, the
selected span prices below any framed summary, and `compaction-span-scale` (harness
`v0.3.0-rc.3`) applies instead of failing every turn: the retained floor yields toward
half the priced surface, and a span that is still degenerate is skipped with one
warning. `minShadowedSpanTokens` (default `2048`) is the minimum priced span worth
summarizing.

## Limitations

- Caps apply only to routes declared by a profile row; an unknown provider
  warns and is skipped rather than failing the boot.
- The scan covers boot-time and config-change state; runtime model discovery
  does not retrigger it.
