# Console logger

The app-boot diagnostic channel only collects boot logs, so warnings emitted
later by plugins and the loader — dead patch entries, failed step compaction,
missing skill registrations — used to disappear into the process log. This
bundle installs the console exporter that mirrors them to the console (and
therefore to the pm2 log files) as they happen.

## Configuration

- `levels.default` — the default level per logger namespace; `1` keeps ERROR
  and WARN visible, which is the recommended production setting.
- `colors` — `false` writes plain text, safe for log files.

## Source

The exporter package is the vendored `@cordisjs/plugin-logger-console`
(rescoped `@deepseek-ai/cordis-plugin-logger-console`) under `vendor/`, pinned
by the repository's vendoring policy. This bundle only installs and configures
it; the row replaces a hand-written profile patch row of the same id.
