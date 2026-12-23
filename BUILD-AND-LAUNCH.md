# Build and launch

English | [中文](BUILD-AND-LAUNCH.zh.md)

Command reference for building this repository and launching the Web and Desktop applications, plus the failure modes a long-lived launch process produces.

## Build

| Command | Expands to | Effect |
|---|---|---|
| `pnpm run build` | `tsx scripts/build.ts --stage-dsh-docs` | `build:artifacts` and `build:check` concurrently, plus the docs stage |
| `pnpm run build:artifacts` | `tsx scripts/build.ts --scope artifacts` | Build outputs only |
| `pnpm run build:check` | `tsx scripts/build.ts --scope check` | Verification only; run after the latest `build:artifacts` |
| `make build` | `pnpm run build` | Makefile short name |

Develop against `build:artifacts`. Before claiming completion, run `build:check` after the latest `build:artifacts`, or run `build`.

## Launch

### Artifact plane

The globally installed `dsh` is a symlink to `apps/cli` in this repository, so the installed command and this checkout are the same code:

```
/home/openclaw/.local/share/pnpm/global/v11/3c0edc-19ffedec074-e9fc434d6ce455bd/node_modules/@deepseek-ai/dsh
  -> ../../../../../../../../wtf_workspace/github/deepseek-harness/apps/cli
```

The long path expands to either of these:

```sh
node apps/cli/lib/bin.js --profile web --host 172.20.66.24 --port 41314 --no-open
dsh --profile web --host 172.20.66.24 --port 41314 --no-open
```

### Source plane

```sh
pnpm dsh web --port 5199
```

`pnpm dsh` is `node --heapsnapshot-near-heap-limit=1 --report-on-fatalerror --import tsx/esm apps/cli/src/bin.ts`. Source launch runs through tsx's ESM-only hook, so modules it reaches must stay ESM.

### Script and Makefile entries

| Command | Expands to | Builds first? |
|---|---|---|
| `pnpm run start:web`, `make web` | `node --import tsx/esm apps/cli/src/bin.ts web` | No |
| `pnpm run dev:web`, `make dev-web` | `tsx scripts/dev-web.ts --poll` | Yes, and rebuilds on source edits |
| `pnpm run start:desktop`, `make desktop` | `pnpm --filter @deepseek-ai/dsh-desktop run start` | No |
| `pnpm run dev:desktop`, `make dev-desktop` | `pnpm --filter @deepseek-ai/dsh-desktop run dev` | Yes |

Forward flags to the launched application through `ARGS`; the Desktop launcher accepts none:

```sh
make web ARGS='--no-open --port 3081'
```

### PM2

The daemon configuration lives outside the repository, at `/home/openclaw/dsh/ecosystem.config.cjs`:

```js
{
  name: 'dsh-web',
  script: '/home/openclaw/.local/share/pnpm/bin/dsh',
  interpreter: '/bin/sh',
  args: '--profile web --no-open --host 172.20.66.24 --port 41314',
  cwd: '/home/openclaw/dsh/workspace',
  exec_mode: 'fork',
  instances: 1,
}
```

`fork` with one instance is required: the Web server holds in-memory Session state, HMR watchers, and the listening port.

```sh
cd /home/openclaw/dsh
pm2 start ecosystem.config.cjs
pm2 restart dsh-web  # after a configuration change, and after every build
pm2 logs dsh-web
pm2 save             # persist the process list
pm2 startup          # generate the systemd unit; absent on this host until run
```

An entry with `out_file` and `error_file` writes there; one without them falls back to `~/.pm2/logs/<name>-{out,error}-<id>.log`.

#### The interpreter override is not optional

`apps/cli/lib/bin.js` gates its whole CLI behind `if (import.meta.main)`, and PM2's fork container *imports* the script instead of exec'ing it. Two ways to get this wrong, each silent in a different way:

- Leaving `interpreter` at PM2's default `node` runs `node <shim>`, and the shim is a POSIX shell script. The process dies with `SyntaxError: Invalid or unexpected token` and PM2 marks it `errored` after `max_restarts`.
- Pointing `script` at `apps/cli/lib/bin.js` directly starts, but `import.meta.main` is false there, so `runCli()` never runs. The app stays online with zero restarts, no output, and no listening socket.

Running the shim through `/bin/sh` makes its final `exec node .../lib/bin.js "$@"` the process entry, so the guard holds.

#### Two supervisors, one port

The `dshmarket` plugin restarts the whole app from inside the browser. Its recovery helper spawns a **detached** replacement and unrefs it, so that replacement answers for the port while PM2 keeps supervising its own copy. The supervised copy then dies with:

```
dsh: startup failed: 2 required plugins did not activate
  webserver (required)
    Error: listen EADDRINUSE: address already in use 172.20.66.24:41314
```

The helper never notices its replacement succeeded: it probes `127.0.0.1:<port>` while the server binds the concrete interface address from `--host`, so `listening()` stays false and it waits out its 240-second budget before handing off.

Reclaim the port for PM2 by killing the helper **before** its replacement — otherwise the helper's hand-off spawns another candidate:

```sh
kill <helper-pid>       # the dshmarket recovery helper
kill <replacement-pid>  # its detached dsh
pm2 restart dsh-web
```

`max_restarts` caps rapid consecutive restarts, not the lifetime total, and `pm2 restart` resets that counter; an entry that survives a crash storm can therefore report a restart count above `max_restarts`.

## A launch process mixes two planes

A running `dsh web` process holds two kinds of state with different lifetimes:

- **Cached at process start.** The Loader composition read from `cordis.yml` and `cordis.patch.yml`, and every `packages/*/lib/*.js` already resolved into the Node ESM module map.
- **Read from disk per request.** `readClientBundle` reads each package's `lib/client.js`, and `resolveMeta` reads each `package.json`.

`start:web`, `make web`, and the artifact-plane `bin.js` command all serve without building. After `pnpm run build`, a server that was not restarted serves old host code against new client bundles. Only `dev:web` rebuilds on its own; under PM2 the remedy is `pm2 restart dsh-web`.

### Symptom

The browser boot page reports `Failed to load plugins`, and client rows fail with:

```
client-modules: require("react") missed the module table — not a materialized module,
and no registered package factory (a build-time externals drift, or a dynamic dependency
that did not arrive)
```

The message originates in `packages/client/modules/src/client/system.ts`. The missing specifier names a module id that no registration `provides` and no package factory has registered.

### Diagnostic rule

When a client row reports "missed the module table" right after a build, check the server's age before reading code:

```sh
ps -o pid,lstart,etime -p <server-pid>
```

A process older than the commit that introduced the feature is the whole story.

The tell that distinguishes this from an activation failure: the provider rows appear in **neither** the success nor the failure list. `assertEntriesActive` in `packages/client/web/src/boot-client.ts` reports every non-active Loader entry, so a row absent from the report is absent from the boot graph, not merely inactive.

### Incident record

On 2026-12-17 the `--port 41314` server had been running since 2026-11-20 and failed every React-dependent client row. The `ui-react` row that `provides` React was added to `packages/bundle/web-app/cordis.patch.yml` on 2026-11-29 by *provide React from the ui-react row instead of the Web shell* (#9466), nine days after that process started, so its in-memory graph had no such row. The 2026-11-27 change *leave `<request>/client` to the module table at build time* accounts for the missing `dsh-client-ui-slots/client` and `dsh-client-ui-primitives/client`.

Restarting the process and hard-refreshing the browser resolved it.

## Not done: provided ids have no ordering edge

`immediately` on the host side is validation and pass-through only — `packages/client/modules/src/index.ts` reads it at the graph-row writer, at `resolveMeta`, and at the script-isolation check. It does not participate in arrival ordering.

A provided id such as `react` has no ordering edge either. In `arriveGraphRow`, `resolveModuleId('react')` returns `'react'` while nothing is registered, `graphRows.get('react')` is `undefined`, and the dependency edge is skipped. No package declares `react` in `dsh.client.external`; ten packages declare `external` at all, and none of them is a React consumer.

Whether a provider registers before its consumers therefore depends on the provider landing in the same combo as them, and `partitionComboRecords` splits combos purely by generated URL length against `MAX_COMBO_URL_BYTES` (3 KiB) in graph order. A change to the plugin set moves that boundary and can reproduce the same error intermittently.

The fix would give a provided id a real ordering edge by waiting for its provider row in `arriveGraphRow`. Not started.
