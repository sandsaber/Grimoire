# Grimoire disclosures

This document summarizes Grimoire's privacy, network, account, payment, and file-access behavior for Obsidian community plugin review.

## Short version

Grimoire is a local-first Obsidian desktop plugin. It has no hosted backend, no client-side telemetry, no ads, and no self-update mechanism. It wraps user-installed CLIs for Claude Code, Codex, Antigravity CLI, Gemini CLI (Legacy), OpenCode, MiMoCode, Kimi Code, Grok Build, and Qwen Code. An enabled provider may send selected prompts, context, files, images, tool output, and commands to its own services according to its own terms and privacy policies.

## Payments and accounts

Grimoire itself does not require payment and does not sell access to any hosted Grimoire service.

Full functionality requires at least one external CLI provider. Those providers may require an account, subscription, API key, or paid usage:

- Codex may require an OpenAI or ChatGPT account, plan access, or API key.
- Claude Code may require a Claude account, subscription, or API key.
- Antigravity CLI may require an eligible Google account and the model access available to that account.
- Gemini CLI (Legacy) may require a Google account, Gemini API key, or Vertex AI configuration.
- OpenCode may require provider credentials for the model vendors configured by the user.
- MiMoCode may require Xiaomi credentials and any model-provider credentials configured by the user.
- Kimi Code may require a Moonshot AI account or the credentials for a configured supported provider.
- Grok Build may require a Grok/xAI account, subscription, OAuth access, or API key.
- Qwen Code may require an Alibaba ModelStudio, third-party provider, or custom-provider account and configuration.
- Devin may require a Cognition account signed in through `devin auth login`; which models it offers is decided by that account.
- Reasonix requires a model provider configured through `reasonix setup`; the API key is named by `api_key_env` and read from the environment, and which models a session offers is decided by that configuration.

Provider billing, quotas, rate limits, retention, and account requirements are controlled by the provider, not by Grimoire.

## Network use

Grimoire does not send data to a Grimoire server and does not proxy provider traffic.

Network use can happen when the user enables or configures external tools:

- Provider CLIs may contact Anthropic, OpenAI, Google, Alibaba ModelStudio, xAI, Moonshot AI, Xiaomi, OpenCode-configured vendors, or other services required by that provider.
- User-configured MCP servers may contact remote services depending on the MCP server configuration.
- User-approved shell commands or provider tools may access the network if the command or tool does so.
- Installation and updates happen through Obsidian, BRAT, npm, or GitHub Releases, depending on the user's installation path.

### MCP server connectivity testing

When a user clicks "Test" on a configured HTTP or SSE MCP server, Grimoire verifies the connection using Node's `http`/`https` modules rather than Obsidian's `requestUrl`. This is required, not a stylistic choice: the Model Context Protocol SDK's streamable-HTTP and SSE transports need a streaming `fetch` implementation, and `requestUrl` buffers the entire response and cannot stream. Node's HTTP stack also avoids the renderer's CORS restrictions, which would otherwise block requests to remote MCP servers that do not send Obsidian-origin CORS headers. The request targets only the server URL the user entered, runs solely for the explicit test action, and is unrelated to normal turn traffic (which the provider CLIs handle themselves).

## System, shell, and filesystem access

Grimoire is desktop-only because it launches local CLI agents. To do that, it uses Node.js filesystem and process APIs.

Grimoire may inspect environment variables such as `PATH`, `HOME`, `APPDATA`, and provider-specific configuration variables to locate installed CLIs, Node.js, provider data directories, and user-configured runtime settings. Grimoire does not read `os.hostname()`, `os.userInfo()`, or `os.networkInterfaces()`.

Grimoire uses direct filesystem access for provider-owned files and runtime data that are outside the Obsidian vault API, including external context paths, provider history stores, CLI discovery, provider configuration, and Grimoire-owned `.grimoire/` data.

Grimoire launches subprocesses for provider CLIs, MCP transports, and user-approved shell commands. Shell execution is core to the plugin: provider CLIs and commands run locally with the permissions granted by the user's operating system and the selected provider permission mode.

## Data sent to providers

When a provider is enabled and the user sends a turn, the provider CLI may receive:

- the user's prompt;
- selected vault note content and mentioned files or folders;
- images or attachments included in the turn;
- tool call results and command output;
- provider settings needed to run the request.

Grimoire's role is to make that provider boundary visible inside Obsidian. The provider decides what is transmitted to its own services.

## File access

Grimoire reads and writes files in the user's vault to support chat sessions, settings, provider configuration, and user-requested edits.

Grimoire stores its own data under:

- `.grimoire/grimoire-settings.json`
- `.grimoire/sessions/*.meta.json`
- `.grimoire/logs/YYYY-MM-DD.jsonl` when debug logging is enabled
- `.grimoire/claude/statusline-usage.json` when Claude usage snapshots are configured

Grimoire also reads and preserves provider-native vault files such as `.claude/`, `.codex/`, `.opencode/`, and provider-owned `.grimoire/<provider>/` launch artifacts when the corresponding integration uses them. Provider credentials and account configuration remain provider-owned. For example, Qwen Code reads `~/.qwen/settings.json`; Grimoire does not parse, write, or reconcile that file or Qwen MCP configuration.

Users can add external context paths outside the vault. When they do, Grimoire may read those paths to surface files as selectable context for provider turns. Provider CLIs and user-approved shell commands may also access files outside the vault according to the provider's runtime and permission settings.

## Vault enumeration and clipboard access

Grimoire enumerates vault files to power note mentions, search, context selection, and vault text indexing. This gives the plugin access to vault file paths and, when selected or indexed, vault file contents.

Grimoire uses clipboard access only for explicit user actions such as copying code or markdown, importing MCP configuration from the clipboard, and accepting pasted images or text in the composer.

## Dynamic code in bundled dependencies

Grimoire's own source code does not call `eval()` or `new Function()`. The bundled release includes official provider and MCP SDK dependencies that contain runtime schema-validation code using generated functions, including AJV-based validators. Grimoire does not use this mechanism to execute user prompts, note contents, or downloaded plugin code.

## Logging

Debug logging is off by default.

When enabled, Grimoire writes sanitized JSONL logs to `.grimoire/logs/YYYY-MM-DD.jsonl`. These logs are intended for diagnosing provider and runtime issues. Grimoire redacts prompts, answers, note contents, paths, environment values, and secrets rather than storing a transcript.

## Telemetry, ads, and updates

Grimoire does not include:

- client-side telemetry;
- dynamic ads loaded over the internet;
- static ads inside or outside the plugin interface;
- a plugin self-update mechanism.

Updates are delivered through the normal Obsidian community plugin flow, BRAT, or GitHub Releases.

## Source, license, and bundled code

Grimoire is published under the MIT license. See [LICENSE](LICENSE).

Grimoire does not include closed-source Grimoire code. External provider CLIs, SDKs, MCP servers, and model vendors are separate projects with their own licenses and policies.

## Dependencies and known advisories

The Obsidian community plugin review may report dependency warnings for packages such as `hono`, `@hono/node-server`, `fast-uri`, `ip-address`, `qs`, `@anthropic-ai/sdk`, `ws`, and `brace-expansion`. They are resolved through the Model Context Protocol SDK (`@modelcontextprotocol/sdk`), provider SDKs, or development tooling. The table records the current lockfile graph; the audit and bundle checks are still rerun for every release.

Grimoire keeps patched versions selected by the current dependency graph. Server packages such as `hono` and `@hono/node-server` are dependency-review inputs and are not imported as a Grimoire HTTP server. Bundle inclusion must be checked from the actual release build rather than inferred from a package name.

The MCP SDK range is `^1.32.3`, whose dependency contract accepts `@hono/node-server` 2.x. Grimoire uses the npm lockfile plus a narrow override for `@hono/node-server` so a clean release graph can be verified without resolver bypasses or stale advisory assumptions. Vault YAML frontmatter uses the `yaml` package (not `js-yaml`).

The 2026-11-17 dependency refresh selects Hono 4.13.16 for GHSA-46wx-v44x-9hh2, GHSA-4m76-xfj5-7975, GHSA-3gg2-335m-rxc6, GHSA-4h7h-rv7c-7m2v, and GHSA-h7mg-cq63-vhpq, and `@hono/node-server` 2.1.6 for GHSA-qv5m-9pm6-hqp3 and GHSA-jpvv-r467-5p4w. Both releases already satisfy the seven-day release-age policy and require no quarantine exception. Their server-side exploitation conditions are not established by their presence in the dependency graph.

The development-only Obsidian SDK pins an older Moment version. A scoped `obsidian` → `moment` override selects 2.31.0 to resolve GHSA-4p3w-j4w9-5jqw without downgrading the SDK. Obsidian supplies the runtime module; this override applies to the development dependency graph.

The development-only NYC configuration loader uses `js-yaml.load()`. A scoped `@istanbuljs/load-nyc-config` → `js-yaml` override selects 4.3.2, removing the older `argparse` → `sprintf-js` chain affected by GHSA-hp3w-g68c-fv3c without downgrading Jest or ts-jest. The loader retains ordinary YAML configuration and inheritance; executable JavaScript YAML tags are rejected. This override does not affect vault frontmatter.

The development tooling uses `semver` 6.3.2 and 7.8.6 for [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6). The development-only jsdom and its type declarations still request `parse5` 7.x, for which there is no patched release for [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84). A version-scoped override selects `parse5` 8.1.1. Jest transpiles its ESM files and those of `entities` for the CommonJS release-bundle smoke test.

- Clean installation, the full unit suite, release-bundle verification, and `npm audit --omit=dev` are required release gates before publication.
- `npm run audit:deps` reports the full npm audit output. Until 2026-11-30 it accepts the reviewed development-only cases for `deepmerge` 4.3.1, legacy `minimatch` 3.1.5, and `picomatch` described below. Every reported node must remain development-only. Unreviewed paths, other advisories, severity changes, version changes, malformed reports and expiry fail the gate. npm peer-dependency cycles are accepted only when every node passes those checks and the cycle reaches the exact reviewed advisory. Production audit remains unmodified.
- On 2026-11-18, the lockfile resolved `picomatch` 4.0.5 for Jest and other development tools and 2.3.2 under `anymatch`. A crafted glob pattern can cause excessive CPU use in these tools. The repository supplies the test and lint patterns. Both copies remain affected, and no patched release is available for [GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf). Remove the exception once compatible fixes are available.
- No patched `deepmerge` release is published for [GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4). Jest uses it to merge trusted local test configuration; it is not a Grimoire runtime dependency. Remove this exception when a compatible upstream fix is available.
- The broad `<11.0.1` range in [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) also flags `minimatch` 3.1.5. That version does not contain the reported `firstPhasePreProcess` / `secondPhasePreProcess` algorithm or `optimizationLevel` behavior. Its callable CommonJS API is still required by the copies under `@eslint/eslintrc/node_modules/minimatch` and `eslint-plugin-obsidianmd/node_modules/minimatch`; substituting the modern object API would break those callers. Only those two exact paths and version 3.1.5 qualify for the temporary exception. Remove it when compatible upstream dependencies stop using them or the advisory range is corrected.
- The version-scoped overrides select `minimatch` 11.0.25 and `glob` 14.0.6 for ESLint and Jest. The lockfile uses the matching `@isaacs/nonrecursive-glob-match` 1.1.13 dependency.
- A clean audit is a verified release target, not a standing claim in this document.
- `.npmrc` sets `min-release-age=7`, so a freshly published release cannot enter the lockfile for a week. When a security fix lands inside that window, it is admitted through `lockfile-age-exceptions.json` with an `expiresAt` no later than the package's natural eligibility, never by lowering the quarantine itself.

| Package | Source | In `main.js` | Locked version | Advisory range | Status |
|---|---|---|---|---|---|
| `@modelcontextprotocol/sdk` | Direct dependency | Verify from release bundle | 1.32.3 | `>=1.12.0 <1.31.0` | Above [GHSA-6qxp-vccf-f47h](https://github.com/advisories/GHSA-6qxp-vccf-f47h); declared range excludes affected versions |
| `proxy-addr` | MCP SDK / Express | Verify from release bundle | 2.0.8 | `>=1.1.0 <2.0.8` | Patched for [GHSA-jqcg-44mw-7w3h](https://github.com/advisories/GHSA-jqcg-44mw-7w3h) |
| `smol-toml` | Direct dependency (provider TOML files) | Verify from release bundle | 1.9.0 | `<=1.8.0` | Patched for [GHSA-r4xh-jqrq-34v2](https://github.com/advisories/GHSA-r4xh-jqrq-34v2) |
| `handlebars` | ts-jest | Development dependency | 4.7.10 | `>=3.0.0 <=4.7.9` | Patched for GHSA-xw65-4hp5-5hc7, GHSA-8r5x-fm3f-whwj, and GHSA-p8wg-vrv2-v86f |
| `sprintf-js` | Former NYC YAML dependency | Absent | Not installed | `<=1.1.3` | Removed through the scoped YAML override; [GHSA-hp3w-g68c-fv3c](https://github.com/advisories/GHSA-hp3w-g68c-fv3c) has no patched release |
| `glob` | Jest / coverage tooling | Development dependency | 14.0.6 | `>=13.0.5 <=14.0.5` | Patched for [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c) |
| `minimatch` modern API | ESLint / Jest tooling | Development dependency | 11.0.25 | `>=11.0.0 <11.0.25` | Patched for [GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr) and [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w) and above the ranges for GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4 and GHSA-hqmv-qgp3-jx75 |
| `minimatch` legacy API | Two reviewed ESLint paths | Development dependency | 3.1.5 | Broad `<11.0.1` range | Exact temporary exception described above; reported preprocessing algorithm is absent |
| `hono` | MCP SDK | Verify from release bundle | 4.13.28 | `<4.13.26` | Patched for [GHSA-fchq-xxfc-3c5m](https://github.com/advisories/GHSA-fchq-xxfc-3c5m) and the five November advisories listed above, including [GHSA-46wx-v44x-9hh2](https://github.com/advisories/GHSA-46wx-v44x-9hh2) |
| `@hono/node-server` | MCP SDK | Verify from release bundle | 2.1.6 | `<2.0.5`; `>=1.19.10 <=2.1.2`; `>=2.0.0 <2.1.6` | Patched for tracked ranges, including [GHSA-qv5m-9pm6-hqp3](https://github.com/advisories/GHSA-qv5m-9pm6-hqp3) and [GHSA-jpvv-r467-5p4w](https://github.com/advisories/GHSA-jpvv-r467-5p4w) |
| `fast-uri` | MCP SDK / AJV | Verify from release bundle | 3.1.8 | `>=3.0.0 <=3.1.5`; `=2.4.5`, `=3.1.6`, `=4.1.3` | Above tracked ranges, including [GHSA-58mr-gqgx-xq4g](https://github.com/advisories/GHSA-58mr-gqgx-xq4g) |
| `ip-address` | MCP SDK / Express rate limit | Verify from release bundle | 10.7.2 | `<=10.1.0`; `>=10.2.0 <=10.5.0` | Above tracked ranges, including [GHSA-2vr4-cq9g-pvrc](https://github.com/advisories/GHSA-2vr4-cq9g-pvrc) |
| `qs` | MCP SDK / Express | Verify from release bundle | 6.16.0 | `>=2.2.5 <6.16.0` | Above tracked range; admitted before the 7-day quarantine through a `lockfile-age-exceptions.json` entry that expires at its natural eligibility |
| `@anthropic-ai/sdk` | Claude Agent SDK | Verify from release bundle | 0.115.0 | `>=0.79.0 <0.91.1` | Above tracked range |
| `ws` | jsdom | Development dependency | 8.23.1 | `>=8.0.0 <8.23.0` | Patched for [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) |
| `cross-spawn` | MCP SDK and development tooling | Verify from release bundle | 7.1.2 | `>=7.0.0 <7.1.1` | Patched for Windows command and argument injection. The release-age exception covers only 7.1.2 and expires on 2026-12-06. |
| `brace-expansion` 1.x | Nested tooling dependency | Development dependency | 1.1.21 | `<=1.1.20` | Development-only; patched |
| `brace-expansion` 2.x | Nested tooling dependency | Development dependency | 2.1.7 | `>=2.0.0 <=2.1.6` | Development-only; patched |
| `brace-expansion` 4.x / 5.x | Nested tooling dependency | Development dependency | 5.1.6 (no 4.x copy) | `>=4.0.0 <=5.0.11` | Development-only; patched |
| `moment` | Obsidian SDK | Development dependency | 2.31.0 | `>=2.29.2 <=2.30.1` | Scoped override; patched |
| `yaml` | Direct dependency (frontmatter) | Verify from release bundle | current lockfile | npm audit gate | Replaces `js-yaml` for skills/agents/command YAML |

The `npm run review:deps` check (run automatically by `npm run build:release`) enforces the resolved versions for tracked review advisories. The release workflow also runs the unmodified `npm audit --omit=dev` command and requires a clean result.

## Provider marks

Each provider is identified by its vendor's own mark, redrawn as a single path in
`src/shared/icons.ts` and filled with `currentColor` — Grimoire never paints a vendor's
colour. The marks are used to name whose CLI a session runs, which is nominative use of a
trademark; Grimoire is not affiliated with, endorsed by, or a product of any of them.

| Mark | Taken from |
|---|---|
| Grok Build | `Grok-icon.svg` on Wikimedia Commons, glyph only, without its black square |
| Kimi Code | Moonshot AI's [branding guide](https://moonshotai.github.io/Branding-Guide/), the icon-only "K" |
| MiMoCode | Xiaomi's 2021 wordmark on Wikimedia Commons, glyph only, without its squircle |
| Reasonix | `reasonix.io/favicon.svg`, the monogram only, without its rounded plate |

A vendor who would rather their mark were not carried here can ask, and it will be removed.
