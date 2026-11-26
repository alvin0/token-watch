# Change Log

All notable changes to the "token-watch" extension will be documented in this file.

## [0.2.15]

### Fixed

- Long-context rates now apply only to the turns whose prompt is over 272K
  tokens, the way the API bills each request. Previously, one turn crossing the
  threshold repriced every earlier turn of the session, so the cost could jump
  suddenly after a single prompt. Existing data is repriced on the next start.
- Codex continuation rollouts (`rollout-…-<parent>_<child>.jsonl`) are no longer
  charged for their parent's history. Their first line carries the parent's
  cumulative total, and all of it was counted again on that one turn.
- Claude cache writes to the 1-hour cache are now billed at 2x the input rate
  instead of the 5-minute cache's 1.25x.
- Codex and Claude logs are re-read once on the next start so stored history
  picks up both corrections.

## [0.2.14]

### Added

- Codex spend limit. A Codex cost alert can now also block: once its budget is
  spent, new Codex prompts are refused until the day, week, or month ends.
  Saving a blocking alert installs the Codex hook that enforces it (or run
  **Token Watch: Install Codex Guard**); trust it once with `/hooks` in Codex.
  **Uninstall Codex Guard** removes it again and leaves your other Codex hooks
  alone.

## [0.2.13]

### Added

- Standard API pricing for GPT-6.2 Astra and Sol, including long-context
  rates, and GPT-6.2 Astra for Law.

### Changed

- Updated GPT-6 Rosalind to OpenAI's current promotional API rate.

## [0.2.12]

### Added

- Claude Code usage limit resets. The Claude Code card now shows how many
  resets you have and when the first one expires, and the status bar tooltip
  lists them too. Expand the card to see each reset and activate it with the
  same confirmation dialog as Codex.
- A reset that only works once you reach a limit shows a disabled
  **Activate** button, with a tooltip explaining why, instead of failing after
  you confirm.
- A warning before a Claude Code reset expires, kept separately from the Codex
  warnings so neither repeats the other's.
- If Claude withholds resets because Claude Code is out of date, the card says
  so and tells you to update Claude Code.

### Changed

- Activating a reset (Codex or Claude Code) now closes the dialog as soon as the
  provider answers; the card refreshes on its own right after.
- After a reset is used, or might have been used (a timeout or an unreadable
  answer), the reset list is hidden until a fresh reading arrives. It used to
  stay on screen and could be clicked again, spending a second reset, when the
  refresh after activation was rate limited.
- If the provider refuses the activation, Token Watch no longer reloads usage.
  Repeated attempts no longer run into the provider's rate limit.

### Fixed

- A Codex reset activation that timed out could leave the old reset list in
  the cache and show it again.
- The panel could report a timeout for an activation the extension was still
  sending. It now waits long enough for the slowest case, and if it does give
  up it warns that the reset may still have been used.

## [0.2.11]

### Added

- Pricing for Claude Fable 5.2 and Mythos 5.2, including both model aliases.
- Pricing for GPT-6 Cyber, including long-context rates, GPT-6 Rosalind, and
  GPT-6 Astra for Law.
- Regression tests for the new models' session costs, cache pricing, and aliases.

### Changed

- Updated the GPT-5.6 Sol promotional pricing note to November 30, 2026.

## [0.2.10]

### Added

- Pricing for GPT-6.1 Terra and GPT-5.6 Cyber, including long-context rates.
- Pricing for OpenAI's `chat-latest` and Claude Mythos 5.

### Fixed

- Corrected Claude Sonnet 5.5 cache-read pricing to $0.10 per million tokens
  for both model aliases.

## [0.2.9]

### Added

- Pricing for Claude Haiku 5.5 (`claude-haiku-5.5` / `claude-haiku-5-5`), including
  the separate rates Anthropic uses for prompts up to and over 100K tokens.

## [0.2.8]

### Added

- Pricing for OpenAI's GPT-6.1 Sol (`gpt-6.1-sol`), including a
  `-long-context` entry for prompts over 272K tokens.

## [0.2.7]

### Added

- Pricing for Claude Sonnet 5.5 (`claude-sonnet-5.5` / `claude-sonnet-5-5`),
  priced the same as Sonnet 5 ($2 input / $10 output per MTok).

## [0.2.6]

### Added

- Pricing for Claude Opus 5.5 (`claude-opus-5.5` / `claude-opus-5-5`). Its cache
  reads are billed at 0.05x input ($0.20/MTok) instead of the usual 0.1x.
- Pricing for OpenAI's GPT-6 Sol (`gpt-6-sol`) and GPT-6 Luna (`gpt-6-luna`),
  each with a `-long-context` entry for prompts over 272K tokens.
- `-long-context` entries for GPT-5.6 Sol, Terra and Luna, so prompts over 272K
  tokens are no longer costed at the short-context rate.

### Changed

- Claude Sonnet 5 is now priced at $2/$10 per million input/output tokens, down
  from $3/$15. Anthropic made the launch price permanent.
- Claude Mythos 5.1 cache reads are now priced at $0.25/MTok, matching Fable 5.1,
  now that Anthropic has published the rate.
- GPT-5.6 Sol is now priced at $4/$20 per million input/output tokens, down from
  $5/$30. This is OpenAI's promotional price, which runs through at least
  November 21, 2026.
- Bundled prices are not versioned by date, so costs that Token Watch
  recalculates for earlier usage also use the new rates.

## [0.2.5]

### Fixed

- Activating a Codex usage limit reset now always fetches fresh usage after the
  reset completes. If another usage refresh was already in progress, Token
  Watch waits for it to finish and then starts a new uncached request instead
  of leaving the panel with the pre-reset quota.

## [0.2.4]

### Fixed

- Stopped Token Watch from occasionally signing Claude Code out. Anthropic's
  refresh tokens are single-use with no overlap window, so refreshing on our
  own schedule could rotate a grant Claude Code was about to present itself,
  forcing a re-login. Token Watch now leaves a token that expired less than
  two minutes ago for Claude Code to refresh on its own, re-reads the stored
  credentials immediately before refreshing so an already-rotated pair is
  reused instead of resubmitted, recovers by re-reading the store if the
  refresh call is refused as an expired grant, and takes a machine-wide lock
  before refreshing so two VS Code windows can't race each other for the same
  account.

## [0.2.3]

### Added

- Pricing for OpenAI's GPT-6 Astra (`gpt-6-astra`), so Codex sessions on it are
  costed instead of falling back to the GPT-5 rate.
- A `gpt-6-astra-long-context` entry for prompts over 272K tokens, which bill
  input and cache at 2x and output at 1.5x for the whole request.

## [0.2.2]

### Added

- Activate a Codex usage limit reset from the panel. Expand the Codex card and
  each reset under "Usage limit resets" has an **Activate** button.
- A confirmation dialog first: it shows which reset, its expiry, and how many
  you have left, and the button stays disabled until you tick that you
  understand it cannot be undone.
- The card refreshes right after, so you see what the reset restored.

## [0.2.1]

### Changed

- The status bar now shows your 5h limit, which is the one you actually run into
  while you work. It used to show whichever of the 5h and weekly limits had less
  left, so a roomy weekly number could sit where you expect to read how much of
  this session is left. If your weekly limit drops to 20% or below, it appears
  next to it, like `90%(W-15%)`. Hover for the full breakdown as before.
- The Codex and Claude Code icons in the status bar are 30% smaller, so they no
  longer dwarf the numbers beside them.
- The Marketplace icon is white on black, so it stays visible on dark
  backgrounds instead of disappearing into them.

## [0.2.0]

### Added

- Optional retention: `tokenWatch.retention.rawRecordDays` drops per-turn detail
  older than the days you set. Daily and per-session totals are always kept, so
  your history stays complete — a pruned day just loses its hourly and tool-call
  drill-down. Off by default.
- Codex limit resets that are about to expire are announced once, so a granted
  reset is not quietly lost.
- The Codex and Claude Code cards show your account plan next to the title, for
  example `Codex Usage (Pro Lite)`, and so does the status bar tooltip. It comes
  from your local sign-in, so it shows even when usage data cannot be loaded.
- A new Token Watch logo, used for the Marketplace listing, the activity bar,
  and the status bar; Codex and Claude Code have their own icons too.
- Bundled pricing for Claude Fable 5.1, Claude Mythos 5.1 and Codex Auto
  Review, and updated pricing for GPT-5.6 Terra and GPT-5.6 Luna.

### Changed

- Existing databases shrink by around 40% the first time this version opens
  them, with no setting to change. With retention on top, more.
- **Reload the window after upgrading.** The database format changed, and an
  older window left running would double-count turns it re-reads.
- Limit resets moved behind "show more" on the usage card. The card keeps the
  count and the soonest expiry, which is the part that is a deadline.
- Panel and chart colours now follow your editor theme.
- Top models no longer offers "View all models" when every model is listed.
- "Reset Database" leaves an empty file instead of one as large as the database
  it replaced.

### Fixed

- **Codex token counts were about 39% too high** when sessions were resumed.
  Totals correct themselves on the next scan — nothing to rescan by hand.
- Turns written on very long log lines were skipped entirely and are now
  counted, so totals no longer miss tokens from large file writes.
- The dashboard opens on real numbers instead of a spinner, and no longer times
  out during a first scan of a large log set.
- Switching period or source is instant: results already fetched are reused
  rather than queried again, and stale figures stay on screen while they
  refresh.
- Quota figures keep refreshing. They used to load once and then freeze until
  you pressed refresh or reopened the panel.
- Each provider is polled at its own pace, and reopening the sidebar no longer
  fires extra calls — which is what got Claude rate-limited. A refused request
  now backs off gently instead of waiting the full 15 minutes.
- Warnings that pointed at data that was never missing are gone — skipped long
  lines, unpriced models, and lines from a session still being written. What is
  genuinely missing is reported in "Token Watch: Show Diagnostics".
- Interrupted writes no longer leave copies of the database behind; one install
  had accumulated 1.5 GB of them.

## [0.1.3]

- Added bundled pricing for Claude Opus 5.

## [0.1.2]

- Added custom model pricing, with prices entered in USD per 1 million tokens.
- Custom prices can replace bundled prices and update usage costs across the dashboard.
- Cost alerts can now track all usage, Codex only, or Claude Code only.
- Improved language support across the status bar, alerts, and usage insights.

## [0.1.1]

- Added English, Vietnamese, and Japanese language options.
- Added daily, weekly, and monthly cost alerts.
- Added hourly usage charts for recent days.
- Improved usage charts with clearer summaries, comparisons, and token details.
- Made recent usage and top models easier to scan and explore.
- Usage limit information now refreshes more quickly.

## [0.1.0]

- View total tokens, estimated cost, usage count, and trends by day or week.
- Track usage limits for both Codex and Claude Code.
- See the most-used models, their token usage, and estimated costs.
- Track tool calls, with separate figures for Codex and Claude Code.
- Quickly view today's token usage and cost in the status bar.
- Improved cost accuracy and usage-data updates.
- Added diagnostic information to make data checks easier when needed.

## [0.0.8]

- Added bundled pricing for GPT-5.6 Sol, Terra, and Luna.
- Added bundled pricing for Claude Fable 5 and Claude Sonnet 5, including cache-hit rates.
- Added Cache writes pricing for the new GPT-5.6 and Claude models; Claude rates use 5-minute cache writes.

## [0.0.7]

- Added Codex usage to the Today view and status bar.
- Shows a clear fallback message when Codex usage is unavailable.
- Added regression coverage for the new Codex usage flow.

## [0.0.6]

- Updated bundled pricing for current GPT and Claude models, including GPT-5.4,
  GPT-5.5, GPT-4.1, o-series, Claude Opus/Sonnet/Haiku families, and snapshot
  aliases used by logs.
- Changed pricing overrides to custom-model additions only. Bundled pricing now
  wins for known models, and stale `$fallback` overrides are ignored.
- Added long-context pricing selection for GPT-5.4/GPT-5.5 sessions above the
  272K context threshold, including rebuild support so fresh ingest and aggregate
  rebuilds stay consistent.
- Added a `Show Diagnostics` command with a Markdown report for ignored pricing
  overrides, fallback models, long-context gaps, crossing-midnight sessions,
  event-day versus folder-day drift, and Codex reconciliation warnings.
- Added Codex reconciliation checks between cumulative `total_token_usage`
  snapshots and the deltas ingested from file cursor contributions.
- Improved append handling when a Codex session crosses into long-context pricing,
  forcing a safe reparse instead of mixing normal and long-context rates.
- Fixed the dashboard's initial empty state so it shows loading while the first
  query is pending and surfaces query errors instead of staying on
  `No usage data yet`.
- Added regression coverage for pricing merge policy, GPT/Claude rates,
  long-context pricing, diagnostics, reconciliation, and empty-query handling.

## [0.0.5]

- Improved Linux log discovery by falling back to per-directory watchers when
  recursive `fs.watch` is unavailable, so nested Codex and Claude logs are picked
  up more reliably.
- Broadened Codex discovery to include all `.jsonl` session files under the
  configured sessions root, not only `rollout-*.jsonl` files.
- Changed the default historical backfill cap to unlimited (`0`) so first-time
  collection does not silently skip older logs on new machines or servers.
- Added a `Reset Database` command and sidebar button. It clears stored token
  data, cursors, catalog state, runtime pricing rows, and stale metadata, then
  rebuilds from the available logs.
- Restored `Rescan Logs` as a full rebuild path for manual recovery while keeping
  background watch scans incremental.
- Hardened Codex resume parsing so incremental reads preserve session/model,
  effort, sandbox, approval, and pending tool context across file boundaries.
- Hardened Claude deduplication across repeated request IDs and append overlap,
  including recovery for legacy Claude dedup keys.
- Made reingest safer for active files by keeping the previous good contribution
  until a full reparse succeeds, and by yielding during large ingest batches to
  keep the worker responsive.
- Added regression coverage for Linux watcher fallback, broader discovery,
  parser resume behavior, append-overlap reingest, full reset, and command
  registration.

## [0.0.4]

- Added an hourly `Usage trend` chart to the `today` view, with Tokens, Cost,
  and Turns modes plus peak-hour and active-hour summaries.
- Improved the Tool Calls card so it shows the top tools first and can expand
  to the full tool list.
- Made live updates more reliable while Codex or Claude is writing logs,
  including nested folders and log folders that appear after VS Code starts.
- Made `Rescan logs` lighter by scanning incrementally instead of forcing a
  full rebuild every time.
- Fixed inaccurate Codex totals caused by shared session IDs across files,
  replaced files at the same path, or duplicate streamed records.
- Recalculated dashboard totals after ingest and pricing changes so totals and
  costs stay in sync.
- Hardened the status bar refresh so older or failed refreshes do not overwrite
  newer usage data.

## [0.0.3]

- Fixed live ingestion for active Codex/Claude logs when a JSONL line is still
  being written: incomplete EOF lines no longer advance the cursor past data
  that should be collected later.
- Added recovery for older installations with empty per-file cursors, so
  non-empty log files are reingested instead of being skipped forever.
- Added startup and periodic background collection: Token Watch now scans on
  extension activation, runs a short startup catch-up scan, and continues
  polling every 2 minutes.
- Improved stale-data signaling: the header now shows `Stale` instead of
  `Live` when the newest collected record is not from today.
- Updated current-period and summary cards with clearer token grouping, colored
  input/cache/output token metrics, and delta colors for zero, negative, and
  positive changes.
- Removed the "of this tab's cost" label from overview cards.
- Added regression coverage for partial JSONL EOF handling and empty-cursor
  reingestion.

## [0.0.2]

- Added a dedicated `today` period as the default dashboard view, with focused
  daily usage insights instead of one-bucket trend/recent-period cards.
- Updated period comparisons:
  - `day` compares the last 7 days.
  - `week` compares the last 7 weeks.
  - `month` compares the last 6 months.
  - `year` compares the last 2 years.
- Improved live refresh while Codex or Claude Code is actively writing logs:
  changed files are ingested first, directory watch events are expanded to the
  relevant JSONL files, and missed path events fall back to a full scan.
- Reduced the default watch debounce from 2000ms to 500ms for faster live
  updates.
- Added queueing for ingestion and pricing updates to avoid overlapping store
  mutations during rapid file changes.
- Improved Claude log discovery to include nested JSONL files such as subagent
  logs.
- Enhanced the status bar tooltip with today's input, output, reasoning, cache
  read, cache write, total tokens, turns, and cost.
- Removed the duplicate footer "Refresh data" action and clarified the header
  action as "Rescan logs".
- Added regression coverage for period windows and changed-path log discovery.

## [0.0.1]

- Initial release.
- Sidebar dashboard: daily series, per-variant breakdown, top models, session
  leaderboard, token composition, and trend charts, filterable by source/period.
- Status bar item showing today's tokens and cost.
- Local pricing engine with bundled defaults, user overrides, and a configurable
  `$fallback` rate; unknown models are flagged in the UI.
- Incremental ingestion of Codex and Claude session logs via a background worker,
  with a full "Rescan Logs" command.
