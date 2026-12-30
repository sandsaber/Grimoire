# Changelog

User-facing changes by release.

## 2.0.21 - 2026-12-30

### Fixed

- Keep Claude sessions compatible with Obsidian's browser timers when shutting down the CLI process (#330).

### Improved

- Update the Claude Agent SDK to 0.3.353, the OpenCode client to 2.6.6, and the MCP SDK to 1.32.3 (#328, #329, #330).
- Patch security advisories in Hono and the development dependency `minimatch`.

## 2.0.20 - 2026-12-22

### Fixed

- Keep browser text selection, source filters, and settings controls compatible with Obsidian 1.16, including pop-out windows (#318, #325).

### Improved

- Update the Claude Agent SDK to 0.3.346 and the OpenCode client to 2.5.1 (#321, #323).
- Update development tooling and patch `semver` and `parse5` security advisories (#322, #324, #325).

## 2.0.19 - 2026-12-12

### Added

- In Safe mode, ask how to improve a Markdown note and review suggested edits directly in chat. Apply or reject each passage without interrupting the conversation. Grimoire applies a change only when the original text still matches exactly once.
- Suggestions show formatted Markdown with changed words highlighted. Under **General → Conversations**, you can show raw Markdown or turn off automatic suggestions. Both settings are available in all ten interface languages (#317).

### Fixed

- Prevent older or identical copies of execution records created by device sync from blocking chat startup. Grimoire checks each copy against the original and leaves both files untouched (#317).
- Stop before sending a message if the Claude SDK reports a different permission mode from the one requested (#314).

### Improved

- Update the Claude Agent SDK to 0.3.332 and the OpenCode client to 2.4.3 (#314, #316).

## 2.0.18 - 2026-12-05

### Fixed

- Replace four CommonJS imports flagged by Obsidian's plugin review. The release check now catches this import style before publication (#310).

## 2.0.17 - 2026-12-05

### Fixed

- Recover a missing Claude reply when the session history confirms which message it answers. If part of the reply is already visible, Grimoire adds only the missing text (#303, #308).
- Update `cross-spawn` to address Windows command and argument handling vulnerabilities (#307).

### Improved

- Update the Claude Agent SDK to 0.3.330 and the OpenCode client to 2.4.0 (#305, #306).

## 2.0.16 - 2026-11-28

### Fixed

- Refresh the Antigravity model catalog on demand. The picker uses native model IDs and preserves saved model selections and aliases when upgrading from display names (#301, #302).
- Explain ACP launch failures when Windows blocks the executable or macOS and Linux deny execute permission (#295).

### Improved

- Update the Claude Agent SDK to 0.3.325 and the OpenCode client to 2.3.0.

## 2.0.15 - 2026-11-19

### Fixed

- Explain when an ACP provider disconnects before a chat message is sent (#295).
- Update Hono dependencies to address security advisories (#296).

### Improved

- With debug logging enabled, Grok Build on Windows now records when its process wrapper starts, becomes ready, and exits. Chat and metadata launches are labeled separately, and the log records when Grok answers the chat's ACP handshake (#295).
- Update the Claude Agent SDK to 0.3.319 and the OpenCode client to 2.2.6 (#293, #294).

## 2.0.14 - 2026-11-12

### Added

- Attach files and folders by dragging them from Obsidian's file explorer, Finder or Windows File Explorer onto chat. Vault folders expand into their files, overlapping selections are deduplicated, and external paths use the chat's context selector (#286, #288).

### Fixed

- Open exact vault-relative file paths written in inline code in chat, including paths with spaces. Missing files and fenced code examples remain plain text (#286, #288).
- Prevent late or duplicate Claude results from a previous turn from clearing the current response or restarting its inactivity timer (#285, #287).
- Restore Safe mode for Command Code 1.88.5 and update its setup guidance. Native subagents and codemode batches remain unavailable in Safe because their nested tool calls cannot receive individual Grimoire approvals (#290).

### Improved

- Update the Claude Agent SDK to 0.3.316, tslib to 2.9.1, and development dependencies (#280–#284, #289).

## 2.0.13 - 2026-11-08

### Added

- Antigravity now uses native ACP chat when the installed CLI supports `agy acp`. You can review tool requests in Safe mode, use Plan mode, attach images directly, and resume the same conversation after restarting Obsidian. Older CLIs still use print mode with Auto-approve (#275, #278).

### Fixed

- On Windows, Grimoire preserves the bytes sent to a CLI’s standard input. This fixes Antigravity rejecting the first JSON message because of an extra byte-order mark. Grimoire also launches `agy.exe` directly when it cannot detect the full path (#276, #277).
- Restored Antigravity vault skills in the slash-command menu (#262).
- Claude Code now keeps follow-up instructions sent during a response attached to the running turn. Cancelling the turn also withdraws queued instructions (#274).
- CLI discovery now checks your configured paths and `PATH` before common installation directories, so an older Homebrew copy no longer takes precedence over a CLI selected through `PATH` (#279).

### Improved

- Updated provider setup and troubleshooting guidance across all ten supported languages, including Antigravity ACP, Reasonix 2.58, OpenCode V2 and image support (#279).
- Updated the Claude Agent SDK to 0.3.310, the OpenCode client to 2.1.4 and the MCP SDK to 1.32.2 (#269, #270, #271).

## 2.0.12 - 2026-10-30

### Fixed

- Use the native Node launcher for Command Code Safe mode on Windows.
- Deliver stdin EOF to Windows CLI processes and preserve their exit codes.
- Update the transitive Hono server dependency to fix a static-path middleware bypass.

### Improved

- Update the Claude Agent SDK to 0.3.303 and the OpenCode client to 2.0.32 (#263, #264).

## 2.0.11 - 2026-10-24

### Fixed

- Prevent IME candidate keys from triggering composer actions, and defer context updates and resize measurements until composition ends (#260, #261).
- Keep slash-command filtering and selection consistent while provider commands load, and prevent dismissed menus from reopening (#260, #261).
- Preserve MCP server selection updates when the mention menu is dismissed (#261).
- Update vulnerable transitive dependencies (#261).

### Improved

- Update the Claude Agent SDK to 0.3.300 and the OpenCode client to 2.0.29 (#257, #258).

## 2.0.10 - 2026-10-18

### Fixed

- OpenCode V2 model discovery uses saved Console credentials, restoring eligible OpenCode Go and paid OpenCode models without creating metadata chat sessions. Restart Grimoire after updating, then click **Refresh all models** in its OpenCode settings (#253, #254).
- Keep OpenCode native question replies and cancellation compatible with client 2.0.24 (#252).
- Update dependencies to resolve security advisories (#250).

### Improved

- Update the Claude Agent SDK to 0.3.291 and the MCP SDK to 1.31.0 (#239, #248, #250).

## 2.0.9 - 2026-10-03

### Fixed

- Completed reasoning blocks with zero or unknown duration show "Thought" without seconds, both live and in reopened chats. Positive durations keep their existing labels (#237, #238).
- Update the vulnerable transitive Hono dependency to 4.13.9 (#238).

## 2.0.8 - 2026-09-30

### Fixed

- Claude Code discovers all models from custom Anthropic-compatible endpoints, uses endpoint display names, and keeps configured defaults and custom IDs available. Refresh falls back to native discovery when model listing is unavailable (#235, #236).
- Claude Code rereads user, project, and local settings when refreshing models. Changing profiles, removing stale selections, and switching back to an earlier configuration update the picker without restarting Obsidian (#235, #236).
- Update vulnerable transitive dependencies (`fast-uri`, `ip-address`, and `brace-expansion`) and use a patched Moment version for the development-only Obsidian SDK (#236).

### Improved

- Update the Claude Agent SDK to 0.3.278 (#234).

## 2.0.6 - 2026-09-26

### Fixed

- Claude has a separate 60-second startup and configuration budget, avoiding premature turn rejection while the CLI initializes. Startup failures include sanitized diagnostics; cancellation remains bounded (#225, #226).
- Command Code Safe mode supports the verified 1.66.0 npm release alongside 1.53.0, including tool approval, denial and cancellation (#227).
- Pi displays context occupancy reported by pi-acp 0.0.34 or newer, preserving the model's reported window size across turns and restored sessions (#228, #229).

## 2.0.5 - 2026-09-24

### Added

- OpenCode V2 support alongside V1, with persistent sessions, native history, permission prompts, question cards, model controls, and cancellation. Verified with OpenCode 2.0.15 and 2.0.16 (#220, #223).

### Fixed

- Codex model refresh discovers the current CLI catalog and updates existing chat tabs while preserving their selected model and turn options. Failed refreshes no longer show a success notice (#219).
- Qwen session configuration has its own 30-second budget for model, mode, and effort changes, avoiding premature turn rejection without extending cancellation deadlines (#218, #221).
- Claude loads user settings, including `apiKeyHelper`, in Safe and Plan as well as Auto-approve. Authentication no longer depends on the selected work mode (#222, #224).
- OpenCode V2 waits for managed permission modes to load instead of retaining an incomplete ACP catalog. V2 history and spend use its native storage format (#220, #223).
- OpenCode and MiMoCode use the new model's reasoning options after a model switch instead of applying options from the previous model (#223).

### Known limitations

- OpenCode V2 external and conditional forms and SSE MCP transports are not supported. See the [OpenCode V2 setup and compatibility guide](https://github.com/sandsaber/Grimoire/blob/main/docs/opencode-v2-compatibility.md) for setup steps and verification boundaries.

## 2.0.4 - 2026-09-21

### Fixed

- Idle provider processes are released when the last tab leaves a conversation. An admitted turn continues in the background and releases its process after its result is saved; native background tasks remain protected. Adapter-owned sessions also force cleanup when cancellation outlasts the bounded wait (#216).

### Added

- Advanced → "Idle process timeout": a conversation with no turn running lets its provider process go after this many minutes (default 30) and resumes it on the next turn. Set 0 to keep processes for as long as their tab is open (#216).

## 2.0.3 - 2026-09-21

### Added

- Pi provider through separately installed Pi and pi-acp, with model selection, native images and session resume (#207). pi-acp 0.0.33 does not support `max` effort; see the README.

### Fixed

- Reasonix image attachments can be sent as vault file references when enabled in provider settings (#206).

## 2.0.2 - 2026-09-19

### Fixed

- Reasonix restores the saved conversation when a successful native session load returns an empty history after a restart.
- Restored chats keep readable model names when their provider is disabled in the model picker.
- Reasonix no longer displays per-turn token totals as context occupancy. The header shows an unknown reading instead of a percentage when the CLI reports no occupancy, including for saved readings from older builds (#201, #203).
- Custom context limits refresh and persist remembered non-authoritative usage in open and restored chats (#203).
- Repeated approval events no longer reopen resolved interactions. Startup recovers stale interaction-create transactions without overwriting answers, and unexpected startup failures show their cause (#202).

## 2.0.1 - 2026-09-18

### Added

- Command Code image attachments through vault file references, enabled in provider settings for models that can read images (#198).
- A searchable Command Code model selection in settings. The CLI catalog stays dynamic; refresh preserves the models chosen for the chat picker (#114).
- One model selection design for OpenCode, MiMoCode, Kimi Code, Grok Build and Command Code: selected rows with aliases, a searchable catalog, and Refresh all models. Command Code aliases are shown in chat and survive refresh (#114).

### Improved

- Load full transcripts only for restored or opened chats and initialize provider workspaces on first use, reducing startup work in larger vaults (#196).
- Batch Markdown updates during long streamed responses while preserving immediate first output and the final answer (#196).

### Fixed

- Missing saved images now stop a send with a visible explanation and preserve the draft. Queued sends and steering hydrate their own attachments before provider dispatch (#198).
- Queued text messages no longer borrow image attachments from a newer composer draft. Grok Build no longer advertises image input unsupported by its current ACP handshake; saved image requests receive an explicit error (#198).
- Reasonix 1.38.10 can start turns with its new permission presets while older CLI versions remain supported. Configuration failures now show their actual cause instead of suggesting a missing session (#197).
- Reasonix keeps the current session model when none was explicitly selected and avoids reapplying an unchanged model or thinking level, which could discard conversation context between turns.

### Known limitations

- Devin CLI 3000.10.31 with `swe-1-6-slow` can report image attachments as unavailable despite advertising image support. This was reproduced both through Grimoire and directly through the CLI; text, tools, session resume and cancellation passed live checks.

## 2.0.0 - 2026-09-17

A redesigned workspace that follows your Obsidian theme, with more reliable agent runs and easier context management. Existing conversations, settings, and provider files carry over without migration.

### Added

- Devin and Reasonix as opt-in providers, with live model discovery, permission controls, native resume, and managed MCP servers. Reasonix also reports turn usage and model-specific reasoning effort (#108).
- Command Code as an opt-in provider, with streamed answers and tools, live models, reasoning effort, native resume, context estimates, and host-specific CLI settings. Safe mode requires the verified 1.53.0 npm installation and disables native subagents; Auto-approve retains the CLI's native rules. Images, Plan mode, slash commands, auxiliary tasks, fork, and rewind are not exposed.
- One searchable context manager for notes, mentions, and external files, with multi-select removal and estimated token costs. Missing files and context overflows remain visible; the Add picker supports attaching several notes in one visit.
- Recovery records for interrupted runs and agent work after a restart. Stored locally in `.grimoire/control/`, they contain no prompts, transcripts, secrets, or raw provider payloads.
- A configurable turn duration limit: 30 minutes by default, or 0 for no ceiling, separate from the 10-minute inactivity timeout (#145).
- Optional labels for all Chat, Sources, and Context panels, plus title-origin markers and a Regenerate title action in history (#161).

### Improved

- The Nordic interface follows the vault's theme and accent throughout: quieter message cards, compact tool steps, underlined tabs, provider marks, and native settings controls.
- Chat history opens beside its button. Two-line rows keep titles clear of hover actions; conversation navigation lives in the panel rail.
- Plans, questions, and permissions share numbered decision cards. Tab actions and previously mouse-only controls are keyboard accessible.
- Every turn records one outcome. Dropped connections, rejected starts, and unconfirmed results are shown explicitly; cancellation waits for provider confirmation before its outcome is saved.
- Session updates preserve changes made by other views of the same conversation. Earlier metadata remains readable and is updated in place on the next save.
- The bundled changelog is compressed to help keep the plugin within Obsidian Sync Standard's 5 MB asset limit.

### Fixed

- Stop is available for ordinary turns, and active output resets the inactivity timer instead of healthy runs timing out (#145).
- Multi-choice permissions no longer select the first answer through generic approval shortcuts. Command Code blocked tools settle correctly, and work-mode menus retain provider-specific labels.
- Restored readable code-block sizing and current-turn context usage for Grok Build, Kimi Code, and Qwen Code.
- OpenCode resumes saved sessions correctly. Cancelling title generation affects only its own tab, and history no longer leaves completed, failed, or interrupted title jobs spinning (#161).

## 1.3.2 - 2026-09-06

### Added

- Image attachments for Antigravity, passed as temporary files and removed after the turn. Reattach an image for follow-up questions because print-mode history does not retain it.
- Auto-rename from tab controls, with generated titles in the interface language (#120, #123).
- Refresh models in Codex, Gemini CLI, and Qwen Code settings (#129, #131).

### Improved

- Images are resized to at most 2000 px and stored once by content in `.grimoire/attachments/`. Existing attachments remain readable; closing the viewer with Escape leaves the running turn intact (#126).
- More distinctive fallback titles, no leaked context wrappers, and consistent 100-character limits that preserve emoji (#118, #124).

### Fixed

- Reopening Claude chats no longer duplicates messages; existing duplicates are repaired on open (#127, #128).
- Restored ACP session resume when providers omit the session ID from their reply, and preserved image attachments when rebuilding native history.
- Codex retains attachment names and thumbnails without exposing internal image wrappers.
- Model catalogs refresh after in-place CLI upgrades, and model labels containing bracketed slashes remain intact (#129, #131, #132).
- Grok Build respects locally configured models in both chat and auxiliary tasks (#121, #122).
- Unsupported Claude question dialogs remain unanswered instead of being reported as dismissed (#109).
- Updated Claude Agent SDK to 0.3.241 and resolved production `fast-uri` and `qs` advisories.

## 1.3.1 - 2026-08-31

### Fixed

- Restored Codex questions in Safe and Auto modes without breaking older CLIs (#110).
- Rendered Claude's native user-dialog questions in the shared question UI, preserving denied permissions and explicit dismissal outcomes (#109).

## 1.3.0 - 2026-08-29

### Added

- Editable follow-up queues with remove, clear, steer, and resume controls.
- A visible notice when a saved session cannot resume and its replacement starts without earlier context.
- Manual refresh for Claude models and slash commands.

### Improved

- Antigravity streams answers and tool activity as they arrive.
- Grok Build offers the selected model's native effort levels, including `xhigh` where supported.
- Cached catalogs and Claude commands avoid repeated discovery sessions; they refresh when configuration changes or on request.

### Fixed

- Failed resumes no longer resend the entire transcript or mistake authentication errors for missing sessions (#99).
- Queued messages stay in their conversation and original order, and remain recoverable after a failed or cancelled turn.
- Rendered LaTeX-delimited math correctly (#81).
- Model caches remain scoped to their CLI configuration and populate when CLI paths resolve after startup (#98).
- Removed redundant Claude command-cache writes and completed localized Grok subagent labels.


## 1.1.10 - 2026-08-25

### Improved

- Stopped the Gemini and Qwen model pickers from launching their CLI every time the dropdown opens. Discovery booted the real CLI over ACP and created a session on each open, which stalled the menu for seconds and flashed a console window on Windows; both providers now reuse the cached catalog like Codex and OpenCode already did, and rediscover immediately when the resolved CLI path or environment changes.

### Fixed

- Stopped Claude from starting a billable Claude Code session on every plugin load just to list models. The ten-minute throttle lived only in memory and nothing seeded it from the catalog already on disk, so each start probed again even with no Claude tab open (#84).
- Restored the plan panel in Claude chats. Claude Code 2.1.233 retired the TodoWrite tool in favour of incremental task tracking, so plans silently stopped appearing - nothing errored, the panel simply never filled. Grimoire now follows the task calls and rebuilds the plan from them.
- Updated the Claude Agent SDK to 0.3.233.

## 1.1.9 - 2026-08-22

### Fixed

- Fixed Antigravity turns failing with `spawn ENAMETOOLONG` on Windows once the conversation grew past roughly 32k characters: when `agy` supports it, the prompt now travels over stdin as stream-json instead of one oversized command-line argument (#69).
- Stopped Antigravity from killing healthy turns at the five-minute mark: the print run now follows a 10-minute inactivity timer refreshed by CLI output and `agy` log-file growth, with a 30-minute absolute ceiling and `--print-timeout 29m` so the CLI self-terminates with a structured result first (#70).
- Kept a fully streamed Antigravity answer even when `agy` flags a run-level error after the agent has already responded — refused tool arguments, stale task kills, scheduler conflicts, and cancellations now surface as a trailing warning note instead of discarding the reply.
- Fixed OpenCode, MiMoCode, and Kimi Code being fully broken on Windows (empty model list, no chat turns): a file-based `OPENCODE_CONFIG`-style env var makes the CLIs' ACP mode hang or crash, so the managed config now travels as config content only and the system prompt is inlined into the config.

## 1.1.8 - 2026-08-20

### Fixed

- Fixed Antigravity on Windows hanging until timeout with no output when the CLI resolves to a `.cmd`/`.bat` wrapper or a bare command name: the multi-line print prompt now reaches `agy` intact through an explicitly quoted `cmd.exe` invocation instead of Node's unquoted `shell: true`.
- Added the vault root to the Antigravity agent workspace: Grimoire probes `agy --help` once for `--add-dir` support and passes `--add-dir <vault>` to `agy --print`, so the agent works directly on your notes and `.cmd` wrapper workarounds are no longer needed.
- Honored Stop while Antigravity is still starting up: a cancelled turn now ends immediately instead of launching the CLI anyway and running to completion.
- Made Antigravity vault skills appear in the slash menu and expand reliably when invoked, instead of silently passing the raw `/skill` text to the model.
- Serialized concurrent Grok Build runtime restarts so rapidly opening chats no longer races the agent startup and interrupts the first turn.

## 1.1.7 - 2026-08-15

### Improved

- Refresh Grok Build models from the live `grok models` list when chat opens or you open the model picker, so new models appear without disabling and re-enabling the provider.

### Fixed

- Stopped OpenCode, MiMoCode, and Kimi Code from flipping Auto-approve to Safe when the first message creates a session.
- Stopped Grok Build from aborting later turns with a raw `Invalid params` error, leaking MCP stderr into the chat, and dropping the question when you reopen the conversation.
- Surfaced Grok 4.6 from the live CLI catalog (with the on-disk cache as fallback) instead of staying stuck on a previously seeded Grok 4.5 default.
- Hid Grok Build's injected workspace `<rules>` dump (AGENTS.md / user rules) when reopening a conversation, so it no longer appears as the first chat message.

## 1.1.6 - 2026-08-14

### Fixed

- Kept non-Latin CLI output intact when a multibyte character is split across process output chunks, so Chinese and other non-ASCII text no longer shows replacement characters in Antigravity responses and model names or in ACP provider error details.
- Recovered Grok Build answers from Grok's own session log when a finished turn never delivered its final message, instead of failing the turn with a misleading "no response" error.

## 1.1.5 - 2026-08-10

### Improved

- Kept recently used provider runtimes warm in a bounded cache so switching tabs avoids unnecessary restarts while older inactive runtimes are reclaimed predictably.
- Made model catalog refreshes responsive with stale-while-revalidate caching keyed to provider configuration, so menus stay usable while updated models load.
- Moved OpenCode, MiMoCode, and Kimi Code history, usage, and session-error reads to shared asynchronous SQLite access to avoid blocking the Obsidian UI.
- Respected custom Claude Code configuration directories across agents, plugins, history, and sidecar data, and safely discovered relocated SDK sessions without scanning outside the configured roots.

### Fixed

- Restored Grok Build responses that arrived through alternate session notifications and deduplicated mirrored events, fixing turns that could appear to return no answer.
- Recovered Codex turns when the app server reports completion before the expected terminal stream event, while preserving genuine empty-response failures.
- Treated missing saved sessions consistently for OpenCode, MiMoCode, and Kimi Code so stale session IDs fall back to a fresh session without surfacing misleading errors.
- Kept provider usage details in the compact accessible tooltip and removed the oversized duplicate message that could overflow narrow chat panes.

## 1.1.4 - 2026-08-09

### Improved

- Improved Obsidian community-review compatibility by allowing scanner dependency installation across npm versions, replacing the flagged YAML parser, and avoiding partially supported CSS features.
- Kept recoverable ACP session-resume failures in debug logs instead of showing alarming notices when Grimoire can safely start a fresh provider session.

### Fixed

- Restored Antigravity model selection by parsing the tab-separated `agy models` output correctly and repairing affected saved model entries automatically.
- Prevented the compact composer toolbar from overflowing when the input is resized to its minimum height, including when themes change the wrapped toolbar size.
- Hid Grok Build's internal `user_info` and `user_query` wrappers when importing or hydrating conversation history.
- Prevented ACP session loading from crashing when a provider reports a tool call without an optional location path.

## 1.1.3 - 2026-08-08

### Added

- Redesigned Settings into four stable top-level tabs (General, Providers, Advanced, About) with a compact provider card grid, inline enable toggles, and a full-width provider details panel instead of one top-level tab per provider.
- Added Advanced hub management for provider skills, subagents/agents, MCP servers, environment variables, and commands, including vault skill catalog entries and Gemini/Qwen agent and command editors.
- Added Grimoire-owned ACP MCP storage under `.grimoire/mcp/<provider>.json` and inject those servers into ACP provider sessions.

### Improved

- Report provider card status as CLI detected or not detected only, without starting model-catalog discovery just to fill the settings overview.
- Resolve Gemini, Qwen, Grok Build, OpenCode, MiMoCode, and Kimi Code CLIs from configured paths, provider `PATH`, the enhanced GUI process `PATH`, and provider-specific fallbacks so PATH-installed binaries are detected reliably.
- Rebuild the live Settings UI immediately when the language changes so tab labels and lazy content switch without reopening the settings window.
- Harden ACP session resume for OpenCode-family providers and Grok Build: failed `session/load` keeps native store paths for history hydrate, notifies the user, and starts a fresh session instead of wiping recoverable state.
- Split the large chat tab implementation into focused settings, DOM, scroll, context, and provider UI modules for clearer ownership and safer maintenance.
- Derive `TranslationKey` types from the English locale catalog so every UI string stays type-checked as translations grow.
- Refresh README settings screenshots to match the current settings hub.

### Fixed

- Close symlink-based workspace path escapes in ACP containment checks by resolving symlink ancestors and path segments with realpath-aware checks.
- Route Gemini ACP permission requests through the shared approval UI and keep write approvals consistent across ACP providers.
- Prefer built-in/default model ownership when several providers claim the same model id, and set Codex as the product default chat provider.
- Invalidate in-flight tab and stream work on teardown so abandoned turns cannot write into the wrong surface.
- Scope bang-bash to the active tab provider and tighten related safety and accessibility edge cases.
- Prevent `path` unit tests from leaking a `realpathSync` mock into later suites.

## 1.1.2 - 2026-08-04

### Added

- Added Grok Build subagent lifecycle rendering from native spawn, wait, completion, failure, and asynchronous activity.

### Improved

- Migrated the primary compiler and typecheck path to native TypeScript 7.0.2 while retaining the TypeScript 6 compatibility API required by current ESLint and Jest tooling.
- Synced the English and localized README documentation with the 1.1.0 tab, history, navigation, completion-time, Parallel workers, settings, and composer experience; added Korean and Portuguese variants.
- Clarified all provider account, network, storage, and dependency-review boundaries, including the current MCP SDK and patched dependency targets used by the release gate.
- Updated direct and transitive dependencies to their latest compatible releases, refreshed tracked advisory floors, and kept the Obsidian-pinned CodeMirror packages on their required peer-compatible versions.
- Refined chat history, navigation, tool-call, tab, composer, context-usage, and subagent surfaces for more consistent responsive behavior and accessibility; kept the plugin version in Settings instead of the chat header.
- Redesigned permission requests with a clear full action or target, readable long-command previews, separate project and user persistence choices, compact vertical actions, keyboard shortcuts, and accessible labeling while preserving provider-native decision values.
- Showed the Stop control while a parent turn has detected subagent activity and kept Escape available as the general active-turn interrupt without presenting the control as individual background-agent cancellation.

### Fixed

- Completed localization for plugin commands, the ribbon, resume and instruction surfaces, What's New, inline editing, storage, and common file/context notices across all ten UI languages; registered command and ribbon labels now refresh immediately when the language changes.
- Kept every permission decision reachable in short panes, preserved full requested-action labels, and prevented long permission content from clipping the dialog.
- Kept TODO and progress summaries from appearing complete while work remains, and normalized Grok subagent labels and lifecycle states from native tool activity.
- Prevented Qwen child-agent streams from leaking into the parent response and restored parent-session context-window reporting for turns that use subagents.

## 1.1.1 - 2026-08-03

### Improved

- Shortened Qwen Token Plan model names in the compact composer toolbar while preserving the full account-plan label in the model menu, search, accessibility name, and tooltip.
- Updated GitHub release automation and shared MCP dependencies to their current compatible releases.

### Fixed

- Loaded every model reported by the signed-in Qwen Code account, including Token Plan and DeepSeek models, instead of keeping an older GLM-only visibility cache.
- Applied the same authoritative live-catalog reconciliation to Gemini CLI (Legacy) and Antigravity so newly reported models cannot remain hidden behind stale saved model lists.

## 1.1.0 - 2026-08-03

### Added

- Completed the Grimoire interface translation catalog across all ten supported languages, covering chat controls, tool activity, plans, permissions, background tasks, history, settings, provider configuration, notices, and accessibility labels.
- Added browser-style tab management with right-click actions to close, close others, close tabs to the right, rename, or duplicate a tab; middle-click closing; and a timed Undo action that restores closed tabs with their drafts and position.
- Added direct open-in-new-tab actions to chat history, including modifier-click and middle-click workflows, while keeping renamed conversations synchronized across open Grimoire views.
- Added a five-way floating navigator for long conversations with top, previous prompt, conversation directory, next prompt, and bottom controls.
- Added localized completion timestamps beside message copy actions, with compact same-day formatting and full date/time tooltips.
- Added a redesigned **Parallel workers** approval card that shows the inherited model, lets users choose which proposed tasks to run, and launches only the selected worker tabs.

### Improved

- Rebuilt Settings on Obsidian's declarative Setting API with native settings search, theme-aware sections, consistent control sizing, accessible provider-tab overflow, and a permanent What's new entry.
- Unified provider settings across Claude Code, Codex, OpenCode, Grok Build, MiMoCode, Kimi Code, Antigravity, Gemini CLI (Legacy), and Qwen Code, including provider-local enable controls, model search and aliases, and consistent agent, command, environment, and CLI-path editors where supported.
- Reworked the composer into a compact responsive toolbar with consistent model, reasoning, permission, service-tier, MCP, external-context, workspace, usage, and Parallel workers controls.
- Kept model menus usable while live catalogs refresh or fail by preserving fallback choices, grouped provider search, account usage readouts, and provider branding.
- Unified spacing, typography, copy feedback, status treatment, and accessibility across messages, thinking, tool calls, diffs, questions, permissions, plans, progress, and subagent blocks.
- Used each provider's registered display name and color for model groups, tab activity, runtime-context activity, and diagnostics instead of falling back to Claude styling for newer providers.

### Fixed

- Kept long What's New cards compact with an independently scrollable release-notes body while leaving the title and actions visible.
- Reported missing or unlaunchable Codex and ACP provider CLIs immediately with the real command or working-directory error instead of hanging until the 30-second initialization timeout.
- Preserved terminal process failures for late transport subscribers, rejected requests against already-closed transports, and made Windows command-shim startup and shutdown handling more reliable.
- Prevented the same stored conversation from opening in multiple tabs or Grimoire views, avoiding competing saves and stale message overwrites.
- Localized common startup, runtime-readiness, session-creation, and request failures for Gemini CLI (Legacy), Qwen Code, OpenCode, MiMoCode, Kimi Code, and Grok Build; localized empty-response failures for OpenCode, MiMoCode, and Kimi Code; and localized provider-specific Claude and Antigravity failures across every supported language.
- Standardized the user-facing **MiMoCode** name in settings, commands, permissions, and diagnostics.
- Rejected unknown provider identifiers when loading stored sessions while preserving legacy sessions that predate provider metadata.

### Compatibility

- Grimoire now requires Obsidian 1.13.0 or newer.

## 1.0.40 - 2026-07-31

### Added

- Added the opt-in Qwen Code ACP provider with native persistent sessions and resume, live model and mode discovery, streaming activity, image input, commands, file approvals, and usage metadata when Qwen reports it.
- Added Qwen reasoning effort controls and structured Qwen questions in the shared inline question UI.

### Improved

- Made long provider waits visible after 10 seconds without output by showing the active provider and elapsed time; the indicator pauses for questions and permissions.
- Made horizontally scrolling provider settings tabs easier to use.

### Fixed

- Applied Qwen's selected effort with its native `/effort` command before the next normal turn and retained it for the active session.
- Rendered Qwen's actual structured questions and answer controls instead of showing a generic permission request.

## 1.0.39 - 2026-07-27

### Improved

- Loaded Claude models, context metadata, and supported effort levels from the authenticated Claude Code runtime, with saved, API, and built-in fallbacks when live discovery is unavailable.
- Recognized Claude Sonnet 5 as a native 1M-context model and removed the obsolete manual Opus and Sonnet 1M toggles.

### Fixed

- Preserved each conversation's selected model across tab switches, reloads, forks, and sends for every provider, including explicit conversation-model selection in Gemini and Antigravity.

## 1.0.37 - 2026-07-25

### Fixed

- Resolved the `@hono/node-server` dependency advisory reported by Obsidian community-plugin review by pinning its patched 2.0.11 release. The server adapter remains excluded from Grimoire's bundled plugin runtime.

## 1.0.36 - 2026-07-25

### Added

- Added a global **Excluded folders** setting next to excluded tags. Notes inside these folders are kept out of automatic context, search, linked-note loading, editor selection, Canvas context, and project workspaces unless the user explicitly includes a path with `@`.

### Improved

- Streamlined Grimoire's shared agent prompt to reduce context overhead, preserve provider-native project instructions, and clarify vault paths, turn context, excluded-folder boundaries, Obsidian conventions, and image handling.
- Updated compatible production and development dependencies, including Claude Agent SDK 0.3.220 and patched transitive releases for Hono, Fast URI, and Express body parsing.
- This update changes foundational agent guidance. If tasks start working worse or you notice a provider-specific regression, please [open an issue on GitHub](https://github.com/sandsaber/Grimoire/issues).

## 1.0.35 - 2026-07-20

### Improved

- Made Grimoire settings discoverable through Obsidian 1.13 settings search while preserving the existing settings UI on Obsidian 1.12.7.
- Refreshed compatible project dependencies and aligned the minimum supported Obsidian version with the tested 1.12.7 stable release.
- Updated localized Grok Build documentation for Grok 4.5 model discovery and unified weekly usage reporting.

### Fixed

- Aligned HTML and SVG creation with Obsidian's DOM helpers and removed the partially supported completed-task decoration color flagged by community-plugin review.

## 1.0.34 - 2026-07-19

### Added

- Added repository contribution guidelines and a pull request template covering architecture, security, testing, attribution, and release expectations.

### Improved

- Aligned Grok permission modes with native Grok Build launch behavior while keeping the user's saved Safe, Auto-approve, or Plan choice authoritative.

### Fixed

- Launched Grok Build with its native `--always-approve` flag in Auto-approve mode so approved write operations do not prompt again. (#10)
- Reconciled saved Grok models with the account's current ACP catalog and stopped sending retired model IDs through `session/set_model`.
- Restored Grok's unified weekly usage indicator, reset date, and extra-credit balance through the native billing contract with authenticated compatibility fallbacks.
- Kept Grok's synthetic skills reminders out of visible chat history, including reminders already imported into failed conversations.
- Loaded older Grok sessions whose ACP model records omit display names or the current model instead of failing during normalization.

## 1.0.33 - 2026-07-12

### Added

- Added task-level progress updates for Codex reasoning summaries and ACP plans from OpenCode, MiMoCode, and Kimi Code.
- Added shared provider-error classification for authentication, quota, rate-limit, unavailable-model, and transport failures.

### Improved

- Asked every main agent to communicate meaningful phase changes, recovery attempts, and completion outcomes without exposing private reasoning.
- Reworked permission requests with semantic command summaries, full-command tooltips, clearer shell copy, responsive actions, and readable multi-line commands.
- Reduced Codex tool noise by keeping typed tool activity while suppressing duplicate raw execution wrappers.

### Fixed

- Reconnected OpenCode, MiMoCode, and Kimi Code after early JSON-RPC transport closures without reviving stale turns during runtime cleanup.
- Recovered hidden MiMoCode API errors from native session metadata, preserved them in restored history, and switched unsupported Ultraspeed selections to an available base model.
- Replaced empty ACP turns with actionable errors and recorded successful prompt enqueue metadata consistently.
- Normalized Grok execute approvals as shell commands and prevented long permission titles from breaking the dialog layout.

## 1.0.32 - 2026-07-12

### Improved

- Documented Grimoire's composer keyboard shortcuts across every localized README.

### Fixed

- Made `Shift+Tab` cycle the complete Safe, Auto-approve, and Plan permission sequence instead of skipping Auto-approve. (#6)

## 1.0.31 - 2026-07-12

### Added

- Added a translated **Delete all** action to History, with a confirmation dialog before clearing every saved conversation.

### Improved

- Made the Codex plan-usage indicator explicitly show used quota and the time of its last successful refresh.

### Fixed

- Restored complete Grimoire chat history when a Codex replacement session persists only a replayed suffix.
- Kept Codex replay prompts, selected-file context, and injected plugin instructions out of visible user message bubbles.
- Correctly marked context files as loaded when a shell command reads the file successfully before a later command segment fails.

## 1.0.30 - 2026-07-11

### Fixed

- Preserved the visible Grimoire conversation when Codex or Gemini must create a replacement native session, while avoiding duplicate history during normal session continuation.
- Restored prior conversation context when OpenCode, MiMoCode, Kimi Code, or Grok retries a turn in a newly created ACP session after a transport failure.

## 1.0.29 - 2026-07-10

### Fixed

- Loaded Codex model options from the signed-in CLI account and kept the last successful catalog, so account-specific GPT-5.6 variants remain available in the picker after restarting Obsidian.
- Added diagnostic logging for Codex model catalog refreshes instead of silently falling back to the static model list when discovery fails.

## 1.0.28 - 2026-07-09

### Fixed

- Restored visible chat history after restarting Obsidian by keeping a Grimoire display fallback when provider-native transcripts are unavailable.
- Passed pinned vault `@` files into provider prompts so instructions selected with `@instructions.md` are available to Codex, OpenCode, Grok, MiMoCode, Kimi Code, Antigravity, and Gemini turns.
- Marked the current note chip as the default edit target when users ask to apply instructions without naming another target file.
- Aligned Codex turn context with Grimoire's shared XML context format and kept appended context out of restored user-message display text.

## 1.0.27 - 2026-07-07

### Fixed

- Fixed model picker search so multi-word queries such as `claude sonnet` match across provider names and model labels.
- Kept Claude Code's `Sonnet 5` alias discoverable when Antigravity also exposes older Claude Sonnet models.

## 1.0.26 - 2026-07-02

### Improved

- Redesigned the Plan complete approval surface with a collapsible card, rendered plan preview, permission summary, and keyboard-friendly approval rows.
- Kept plan approval in the current provider session so Claude Code exits Plan mode cleanly without starting a separate Grimoire session.
- Documented the new Plan complete approval behavior across the README set.

### Fixed

- Removed the unsupported Approve (new session) path from ExitPlanMode and the related pending new-session state.

## 1.0.25 - 2026-06-26

### Improved

- Added Plan mode to the shared permission control so supported providers can cycle through Safe, Auto-approve, and Plan from the composer.
- Documented both ways to enter or leave Plan mode: the permission control and the `Shift+Tab` shortcut.
- Documented how Claude Code `AskUserQuestion` and Codex `request_user_input` appear in Grimoire's shared inline question UI.

### Fixed

- Normalized the Plan permission label across Claude and Codex.
- Removed the Plan-only composer border so Plan mode uses the same inactive composer styling as Safe and Auto-approve.

## 1.0.24 - 2026-06-21

### Fixed

- Bundled What's New release notes into the plugin so Obsidian auto-updates can show them without downloading extra files.
- Removed the unsupported `CHANGELOG.md` release asset from the Obsidian release package.

### Improved

- Added a direct Full changelog link from What's New surfaces to the repository changelog.

## 1.0.23 - 2026-06-21

### Added

- Added a bundled changelog as the source of truth for Grimoire release notes.
- Added a one-time What's New card inside the Grimoire chat window after updates.
- Added a persistent What's new action in Settings for manually opening the current release notes.

### Improved

- Kept automatic release notes inside Grimoire's own window instead of showing a global Obsidian modal.

## 1.0.22 - 2026-06-20

### Added

- Added Antigravity CLI support with provider settings, launch handling, and model discovery.
- Added Gemini CLI (Legacy) as a provider option for users who still rely on the classic Gemini CLI.

### Improved

- Documented provider limitations and release tag expectations for safer Obsidian releases.

### Fixed

- Fixed Antigravity launch assertions and localized provider limitation copy.
