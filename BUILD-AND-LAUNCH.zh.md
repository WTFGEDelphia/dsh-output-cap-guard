# 构建与启动

[English](BUILD-AND-LAUNCH.md) | 中文

构建本仓库、启动 Web 与 Desktop 应用的命令参考，以及常驻启动进程会引出的两类故障。

## 构建

| 命令 | 展开为 | 作用 |
|---|---|---|
| `pnpm run build` | `tsx scripts/build.ts --stage-dsh-docs` | 并发跑 `build:artifacts` 与 `build:check`，外加 docs 阶段 |
| `pnpm run build:artifacts` | `tsx scripts/build.ts --scope artifacts` | 只产出构建物 |
| `pnpm run build:check` | `tsx scripts/build.ts --scope check` | 只做校验；须跑在最近一次 `build:artifacts` 之后 |
| `make build` | `pnpm run build` | Makefile 短名 |

开发期用 `build:artifacts`。在宣称完成之前，跑最近一次 `build:artifacts` 之后的 `build:check`，或者直接跑 `build`。

## 启动

### 产物平面

全局安装的 `dsh` 是指向本仓库 `apps/cli` 的软链，所以「已安装的命令」和「这个 checkout」是同一份代码：

```
/home/openclaw/.local/share/pnpm/global/v11/3c0edc-19ffedec074-e9fc434d6ce455bd/node_modules/@deepseek-ai/dsh
  -> ../../../../../../../../wtf_workspace/github/deepseek-harness/apps/cli
```

那条长路径等价于下面任意一条：

```sh
node apps/cli/lib/bin.js --profile web --host 172.20.66.24 --port 41314 --no-open
dsh --profile web --host 172.20.66.24 --port 41314 --no-open
```

### 源码平面

```sh
pnpm dsh web --port 5199
```

`pnpm dsh` 即 `node --heapsnapshot-near-heap-limit=1 --report-on-fatalerror --import tsx/esm apps/cli/src/bin.ts`。源码启动走 tsx 的 ESM-only hook，所以它触及的模块必须保持 ESM。

### script 与 Makefile 入口

| 命令 | 展开为 | 会先构建吗 |
|---|---|---|
| `pnpm run start:web`、`make web` | `node --import tsx/esm apps/cli/src/bin.ts web` | 否 |
| `pnpm run dev:web`、`make dev-web` | `tsx scripts/dev-web.ts --poll` | 会，并在源码改动时重建 |
| `pnpm run start:desktop`、`make desktop` | `pnpm --filter @deepseek-ai/dsh-desktop run start` | 否 |
| `pnpm run dev:desktop`、`make dev-desktop` | `pnpm --filter @deepseek-ai/dsh-desktop run dev` | 会 |

通过 `ARGS` 把参数转发给被启动的应用；Desktop 启动器不接受参数：

```sh
make web ARGS='--no-open --port 3081'
```

### PM2

守护进程配置在仓库之外，路径是 `/home/openclaw/dsh/ecosystem.config.cjs`：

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

`fork` 加单实例是硬性要求：Web server 持有内存态的 Session 状态、HMR watcher，以及那个监听端口。

```sh
cd /home/openclaw/dsh
pm2 start ecosystem.config.cjs
pm2 restart dsh-web  # 改配置后，以及每次构建之后
pm2 logs dsh-web
pm2 save             # 固化进程列表
pm2 startup          # 生成 systemd unit；本机在跑过之前没有
```

条目里写了 `out_file` 与 `error_file` 就落到那里；没写则回落到 `~/.pm2/logs/<name>-{out,error}-<id>.log`。

#### interpreter 那行不是可选项

`apps/cli/lib/bin.js` 把整个 CLI 包在 `if (import.meta.main)` 守卫里，而 PM2 的 fork 容器是 *import* 这个脚本、不是 exec 它。两种错法，静默的方式各不相同：

- `interpreter` 留在 PM2 默认的 `node`，就会执行 `node <shim>`，而这个 shim 是 POSIX shell 脚本。进程以 `SyntaxError: Invalid or unexpected token` 死掉，`max_restarts` 次之后被 PM2 置为 `errored`。
- 把 `script` 直接指向 `apps/cli/lib/bin.js` 倒是能启动，但那里的 `import.meta.main` 是 false，`runCli()` 永远不执行。应用保持 online、零重启、零输出、没有监听套接字。

让 shim 走 `/bin/sh`，它末尾那句 `exec node .../lib/bin.js "$@"` 才成为进程入口，守卫随之成立。

#### 两个管理者抢同一个端口

`dshmarket` 插件能从浏览器内部重启整个应用。它的 recovery helper 会 spawn 一个 **detached** 的 replacement 并 unref 掉，于是那个 replacement 占着端口，而 PM2 还在监督自己那一份。被监督的那份就这样死掉：

```
dsh: startup failed: 2 required plugins did not activate
  webserver (required)
    Error: listen EADDRINUSE: address already in use 172.20.66.24:41314
```

helper 永远不会察觉自己的 replacement 成功了：它探测的是 `127.0.0.1:<port>`，而服务绑的是 `--host` 给的那个具体网卡地址，所以 `listening()` 一直为 false，它会耗尽 240 秒预算才 hand off。

把端口收回给 PM2，要**先杀 helper 再杀它的 replacement**——反过来的话，helper 的 hand-off 会再 spawn 一个候选：

```sh
kill <helper-pid>       # dshmarket 的 recovery helper
kill <replacement-pid>  # 它 detached 出来的 dsh
pm2 restart dsh-web
```

`max_restarts` 限制的是**连续的快速重启**，不是生命周期总数，而 `pm2 restart` 会重置那个计数器；所以一个熬过崩溃风暴的条目，重启数完全可能高于 `max_restarts`。

## 启动进程混用了两个平面

一个运行中的 `dsh web` 进程持有两类生命周期不同的状态：

- **进程启动时缓存。** 从 `cordis.yml` 与 `cordis.patch.yml` 读出的 Loader 组合，以及所有已经解析进 Node ESM module map 的 `packages/*/lib/*.js`。
- **每次请求读磁盘。** `readClientBundle` 读各包的 `lib/client.js`，`resolveMeta` 读各 `package.json`。

`start:web`、`make web`、以及产物平面的 `bin.js` 命令都只 serve、不构建。`pnpm run build` 之后，一个没被重启的 server 就会拿旧 host 代码去配新的 client bundle。只有 `dev:web` 会自己重建；在 PM2 下，解法是 `pm2 restart dsh-web`。

### 症状

浏览器启动页报 `Failed to load plugins`，client 行失败于：

```
client-modules: require("react") missed the module table — not a materialized module,
and no registered package factory (a build-time externals drift, or a dynamic dependency
that did not arrive)
```

这段文案出自 `packages/client/modules/src/client/system.ts`。缺失的 specifier 指向一个模块 id：既没有哪个 registration `provides` 它，也没有哪个包工厂注册过它。

### 排查规则

构建之后紧接着出现 "missed the module table" 时，**先看 server 的年龄，再读代码**：

```sh
ps -o pid,lstart,etime -p <server-pid>
```

一个比引入该功能的提交还老的进程，就是全部原因。

把它和「激活失败区分开」的判据是：provider 行在成功清单和失败清单里**都不出现**。`packages/client/web/src/boot-client.ts` 里的 `assertEntriesActive` 会报告每一个非 active 的 Loader 条目，所以一行不在报告里，意味着它不在 boot graph 里，而不只是没激活。

### 事故记录

2026-12-17，`--port 41314` 那台 server 从 2026-11-20 一直跑着，所有依赖 React 的 client 行全部失败。`provides` 出 React 的 `ui-react` 行，是 2026-11-29 由 *provide React from the ui-react row instead of the Web shell*（#9466）加进 `packages/bundle/web-app/cordis.patch.yml` 的——比那个进程启动晚了九天，所以它内存里的 graph 根本没有这一行。2026-11-27 那次 *leave `<request>/client` to the module table at build time* 的改动，解释了 `dsh-client-ui-slots/client` 与 `dsh-client-ui-primitives/client` 的缺失。

重启进程并硬刷新浏览器即恢复。

## 未做：provided id 没有排序边

host 侧的 `immediately` 只做校验和透传——`packages/client/modules/src/index.ts` 在 graph-row 写出处、`resolveMeta` 处、以及 script 隔离检查处读它。它不参与到达顺序。

`react` 这类 provided id 同样没有排序边。在 `arriveGraphRow` 里，`resolveModuleId('react')` 在什么都还没注册时返回 `'react'`，`graphRows.get('react')` 是 `undefined`，依赖边被跳过。没有任何包把 `react` 写进 `dsh.client.external`；声明了 `external` 的包一共只有十个，且都不是 React 消费者。

于是 provider 能否先于消费者注册，取决于它是否与消费者落在同一个 combo 里；而 `partitionComboRecords` 纯粹按生成后的 URL 长度、对照 `MAX_COMBO_URL_BYTES`（3 KiB）、依 graph 顺序切分 combo。插件集一变，这条边界就移动，同一个错误就可能偶发复现。

修法是在 `arriveGraphRow` 里为 provided id 补一条真正的排序边，等待它的 provider 行到达。**未开始。**
