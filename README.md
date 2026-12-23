# AI Model Frontier

Interactive charts built from the [Artificial Analysis](https://artificialanalysis.ai) data.

**Live site: https://cornishandy.github.io/ai-model-frontier/**

- **Deploys**: a GitHub Actions workflow (`.github/workflows/deploy.yml`) re-scrapes all the data and deploys the site
  on every push to `main` and every 30 minutes (:17 and :47 past each hour UTC). GitHub's schedule is best effort:
  scheduled runs have been starting 4–8 hours late, and under load some may be dropped. The fresh data goes into the
  deployed site only, nothing is committed. If the scrape fails on a scheduled or manual run, the run fails and the previous
  deployment stays up. A push also retains the existing deployment if the previous subscription snapshot cannot be verified.
  Run it by hand from the repo's Actions tab ("Deploy site" → Run workflow).
  GitHub pauses scheduled workflows after 60 days without repo activity; re-enable it in the Actions tab if that happens.
- **Update data** button (top right) pulls the latest numbers straight from artificialanalysis.ai
  in the browser and saves them locally. It only runs when you press it (the deployed site refreshes on its own schedule).
  Their HTML pages are usually served without the `access-control-allow-origin` header, so a browser isn't allowed to
  read them directly; the button then reads them through the Jina Reader service (`r.jina.ai`), which adds the header.
  That copy only supplies the names and keys of the encrypted data files: the files themselves come straight from
  artificialanalysis.ai (they always allow cross-origin reads), and AES-GCM rejects any key that doesn't belong to them,
  so the relay can't alter the numbers. The keys change every 10–20 minutes, so the relay is asked for a fresh copy
  (`X-No-Cache`). If that fails too (relay down or rate-limited, an ad blocker, a VPN), the button falls back to the
  site's own copy, if that's newer, and says so. The deploy's scraper runs in Node, which has no CORS rule,
  so it reads the pages directly.
- `node scrape.mjs` refreshes the built-in data (`data/models.js`, `data/external.js`) and builds `AI Model Frontier.html`,
  a single self-contained copy that works offline (via `scripts/build-standalone.mjs`, which can also be run directly offline).
  The Artificial Analysis scraper lives in `aa-data.js` (shared with the page), the independent benchmarks in `external.mjs`.
- **Publishing**: commit and push to `main`. `node publish.mjs` does it in one step, with fresh built-in data.
- To preview locally, open `index.html` directly or run `python3 -m http.server` here.
- `?celebrate` on the URL previews the celebration toast and confetti (the latest feed entries and benchmark updates).

- **Scraper**: the site ships its data as encrypted "manifests" in the Next.js payload
  (AES-256-GCM, key in the page, IV = sha256(key)[:12], gzipped JSON). `scrape.mjs`
  pulls `/`, `/models` and the Intelligence Index evaluation page (the only one with CritPt v2, the Cyber Index's parts,
  Global-MMLU-Lite, MMLU-Pro, MATH-500 and a few models; if it can't be read the data is marked `partial`, and Update data
  keeps those results from the copy on show), decrypts every manifest, and merges model records (including FrontierCode
  1.1 and 2.0, HLE-Diamond, CritPt v2, HealthBench, Code2Video-AA, AA-3D, the Cyber and Decision indexes and domain
  capability scores, plus auto-discovery of any new benchmark fields Artificial Analysis adds), the site's changelog and its
  Coding Agent Index. Models without an Intelligence Index score are kept when they have any benchmark result (a new
  index version is first run on the newest models only: v5.0 scored 78 of about 270 current models at launch).
- **The index's makeup is read from the data, not written into the page.** The evaluations come from each model's
  cost breakdown by evaluation, and each one's benchmark from matching its score against the model's own fields (or, as
  the scores stopped coming in November 2026, its name). Each weight (`indexWeights`) came from weighted cost ÷ cost
  until Artificial Analysis stopped sending each evaluation's own cost (13–14 Nov 2026); now the deploy takes the
  weights the methodology page states, or the live copy's while the makeup is unchanged, and the Update data button
  keeps the ones on show. Every evaluation's own cost is then weighted cost ÷ weight. The version comes from the site's
  changelog and its methodology page, which the deploy also reads for every evaluation's name, status ("Included … at
  15% weighting", "Removed … in v5.0") and description (`methodology` in the data). So when
  Artificial Analysis changes the index (v5.0 on 27 Oct 2026: 9 evaluations; FrontierCode 2.0, HLE-Diamond and
  CritPt v2's hard subset in, GDPval-AA, SciCode, AA-LCR, HLE and CritPt out), the page's index description, the
  "AA's index" choice, its weights and the in/out note on each benchmark follow on the next refresh.
- **Data check**: `scrape.mjs` stops before writing anything when the result looks broken (fewer than 20 current models
  with an index score, cost per task missing for most of them, or no index weights), so the deploy fails, GitHub emails
  the failure, and the last good deployment stays up instead of a quietly emptied one. It warns about an index
  evaluation it can't match to a benchmark.
- **Opening an old copy refreshes it**: GitHub starts the 30-minute deploy hours late, so when the page's data is more
  than 2 hours old it runs Update data on its own (`?noAutoUpdate` skips that).
- **Axes**: any metric on either axis: the Intelligence Index, every per-model benchmark Artificial Analysis publishes
  (knowledge & reasoning, coding & terminal, agents & tool use, work & documents, plus dynamically discovered evaluations),
  the independent benchmarks below, cost, price, tokens per task, speed, latency. Scales: linear, square root (spreads out
  the cheap end without log's distortion), log, and logit for percentage benchmarks (stretches the top end, where frontier
  models bunch up near 100%; greyed out on an axis showing anything else).
- **Independent benchmarks** (`external.mjs`, matched to Artificial Analysis models by name; where an external benchmark
  tests an effort level that Artificial Analysis hasn't published on its own chart — such as Gemini 4 Argon Low and Medium —
  that effort variant is synthesized dynamically so it can be selected and charted):
  [WeirdML v3 and v2](https://htihle.github.io/weirdml.html) (Håvard Tveit Ihle),
  [LLM Chess](https://maxim-saplin.github.io/llm_chess/) (Maxim Saplin),
  [Kaggle Game Arena chess](https://www.kaggle.com/benchmarks/kaggle/chess-text) and [Werewolf](https://www.kaggle.com/benchmarks/kaggle/werewolf) (Google DeepMind & Kaggle),
  [dubesor chess](https://dubesor.de/chess/chess-leaderboard),
  [ARC-AGI-3 and ARC-AGI-2](https://arcprize.org/leaderboard) (score and cost per task; ARC Prize Foundation),
  [SimpleBench](https://simple-bench.com),
  [LMArena Text, WebDev, Vision and Search](https://lmarena.ai/leaderboard).
- **Topic sections**: hand-picked benchmarks listed under the Intelligence Index. Each row says which of the top five models can be
  compared at several effort levels (hover, or the line under the name on a phone, gives the levels). They stay listed when
  old benchmarks are hidden, greyed while the leading model's generation has no result, and are graded but left out of the lab ranking and the
  grade-based averages (`role: 'specialist'` in `scoring.js`). A benchmark's own cost per task is offered on the other axis while
  that benchmark is charted. A source joins a section by naming it in `group` (`external.mjs`).
  - *Spreadsheets & data*: ATLAS-Finance-AA (from Artificial Analysis), [Argo-Bench](https://argo-bench.com),
    [Vals Excel Modeling](https://www.vals.ai/benchmarks/emb-v1-1), [SpreadsheetBench 2 Verified](https://spreadsheetbench.github.io/leaderboard/),
    [GDP.xlsx](https://surgehq.ai/benchmarks/gdp-xlsx).
  - *Controls & automation*: [AutomationBench](https://zapier.com/benchmarks) (Zapier's own board: right in all 5 runs),
    [HANDBOOK.md](https://surgehq.ai/benchmarks/handbook), [DAYJOB: Accounting](https://surgehq.ai/benchmarks/dayjob-accounting).
  - Also hand-picked: [Vals Finance Agent](https://www.vals.ai/benchmarks/fabv2-1) (Work & documents),
    [ALE-Bench](https://sakanaai.github.io/ALE-Bench-Leaderboard/) (Coding & terminal).
- **What's new**: the Artificial Analysis changelog (models added, articles), with "+ Chart" to plot a new model.
  When the data (on opening the page, or after "Update data") brings entries you haven't seen, or an active benchmark's
  "last updated" date has moved on since you last looked, a toast and confetti announce them (no confetti with reduced
  motion). Updated benchmarks are tagged NEW in the metric lists for the visit. The first visit on a device just
  records what's there.
- **Coding agents**: the Artificial Analysis Coding Agent Index as a sortable table: the same model scores differently
  depending on the harness driving it (Claude Code, Codex, …).
- **Pareto frontier**: step or line, computed on what's visible. Styles: **Shade** (the default: tints the region the
  frontier beats), **Fade** (dims everything off the frontier), **Rings** (circles frontier points).
  Tick **all models** to compute the true frontier over every model; frontier models you haven't selected show as faint dots (click one to add it).
- **Labels**: Auto (model names + effort tags where they fit, the default), Auto+ (each model's top dot also gets its effort
  tag, placed like the other effort tags),
  **Ladder** (names in a column to the right of the plot, each joined to its line by a thin leader, like slopalytics.com;
  effort tags stay by the dots), Models, Every dot, None. Tick **L, M, H, X, MX** to abbreviate effort labels on the chart
  (`Low` → `L`, `Medium` → `M`, `High` → `H`, `XHigh` → `X`, `Max` → `MX`). When nothing fits beside a dot, Auto looks
  further out and draws a leader line to the label instead of overlapping another one. The halo that keeps labels readable
  over lines is thinner and translucent on dark themes (thick dark halos made light text look bloated on phones);
  `?halo=thick|thin|none` on the URL tries the alternatives.
- **Values** (X / Y / Both) writes each dot's axis values beside it at `XX` (two-digit / `xx/100`) precision (e.g. `72` or
  `72%` for scores/percentages, `0.72×` for relative ratios), placed to avoid other labels (with a leader line when it has
  to move). Tick **frontier only** to write them only on the Pareto frontier's dots (with Pareto Off, the frontier of the
  models shown; never on faint unselected frontier dots).
- **Lines** through each model's effort levels: Off, Solid, Dashed or Dotted; older versions step one style lighter
  (dashed, dotted, thin dashes). **Mark** puts a Hash, Ring or Square on one effort level of every line (or None).
- **1.0 =** (beside each axis' scale): shows that axis relative to a reference, with ticks like 0.5×, 1×, 2×.
  **Sweet spot** is the frontier's knee on the current scales: the shown frontier model farthest toward better-on-both
  from the straight line joining the frontier's two ends (past it, each step buys less). If the frontier doesn't bend,
  the chart says so instead of picking one, and it warns when the bend is slight. **Best** is the best shown value, **Median** the middle one, **Pinned** the first
  pinned model still on the chart. Under **A model on the chart**, any dot's model and effort can be 1.0 on its own,
  whatever you pin (saved as `model:<family>:<effort>`, so `?xRel=model:claude-opus-5-5:xhigh` works too); right-click a
  dot for **Use as 1.0 on both axes / on X / on Y**, or a model in the list to use any of its efforts on both axes. If that
  model later leaves the chart, 1.0 keeps using its own value (the note says so, and says when 1.0 is beyond the
  chart's edge). The note above the chart names the reference model and its values; hover cards keep the
  raw values and add the ratio.
- **Pin and compare**: click a dot to pin it, then hover another: the hover card compares the two (the axes,
  Intelligence Index, cost, tokens and time per task, with the ratio in green when the hovered model is better).
- **Right-click** a dot, a Ladder name, or a model or lab in the list: show or hide that family or its lab, only it, all
  but it, highlight it, reset or clear the selection. In **Ladder** labels, clicking a name highlights its line.
  `/` jumps to the model search (Esc leaves it).
- **Spotlight** (Pinned): the models you've pinned (click a dot) stay at full strength and every other model, line and
  label dims. Saved with sets.
- **Always in view**: the axis pickers, and in the header your **saved set** with **Save**, which writes over the chosen set and sends it
  to your other devices. A dot on it says that something isn't saved, or hasn't reached the other devices. The **…** button holds
  Save as, Delete, Sync now, Export, Import and Send to phone.
- **Options** (in the header) shows or hides everything else: the price and cost row, and the sections below. They start hidden; a
  computer remembers your choice (`?opts=1` shows them).
- **Grid** (normal / faint / off), **Axis text** (normal / faint) and **Glow** (a soft halo around dots and lines in each model's color).
- **Options layout**: four sections (Frontier, Labels, Guides, Look). Click a filter's name to fold it down to its
  current choice, and click that choice (or the name) to open it again; a section's name folds all its filters, and
  Alt-click folds or opens every one. Folds are remembered per device; Grid, Axis text, Glow and Shape start folded.
  `?tb=b` shows the sections as cards instead. In the sidebar, **Efforts shown** and **Models** fold
  from their headings, leaving a one-line summary.
- **Full width** (the ⤢ button in the header, or `?wide=1`): the chart takes the whole window and the models list opens
  as a drawer from the **Models** button. Remembered per device.
- **Theme**: Auto (follows the device), light (Paper, White, Sepia, Solarized Light, Catppuccin Latte, Gruvbox Light, Rosé Pine Dawn,
  Sage, Mint, Lavender, Lilac, Colorblind-safe, High contrast) or dark (Graphite, Midnight, Black, Solarized Dark, Nord, Dracula, Gruvbox Dark, Catppuccin Mocha,
  Tokyo Night, One Dark, Rosé Pine, Monokai, Everforest, High contrast). Paper/White/Sepia and Graphite/Midnight/Black only change
  the surfaces; the others also recolor the labs (keeping each lab's hue) and the effort ramp. `?theme=nord` previews one.
- **Models list**: Anthropic, OpenAI, Google and xAI (Grok) first and open; every other lab is in a collapsed
  "Other labs" group, each lab collapsible. Click a heading to open or close it, its count (e.g. 3/18) to select or clear
  the whole lab. Open/closed is remembered per device; searching opens everything.
- `mockups/` holds the HTML mock-ups used in design workshops (open them in a browser); the screenshots they
  reference aren't committed.
- **Lab colors**: Anthropic orange, OpenAI black (white on dark themes), Google blue, xAI green, then Alibaba, Meta, Z AI,
  DeepSeek, Xiaomi; other labs grey. Within a lab, each model line gets its own color from a band around the lab's hue,
  stepped apart in lightness and hue for each theme (with a color-blind check), so Claude Opus, Sonnet, Fable and Haiku are
  easy to tell apart; older versions share their line's color and draw dashed. `?famColors=shades` shows the old
  lightness-only shades, `?famColors=wide` a wider hue band.
- **Size picks** (Small / Medium / Large, beside the Models heading) add or remove the current small, mid-size or flagship
  models of the big labs, leaving the rest of the selection alone.
- **Hide older versions** (under the models list): leaves out a model once a newer version of it is out (Claude Opus 5
  once Opus 5.5 is; GPT-6 Sol once GPT-6.1 Sol is), a line that's a generation behind its brand (GPT-5.6 Terra, GPT-5.3
  Codex and GPT-5.5 Instant once GPT-6 is out; Claude 4.5 Haiku after Claude 5), and a line the lab has left behind for
  6 months (o3, gpt-oss, Llama 4). A model released in the last 60 days is never counted as a generation behind, and a
  brand that's still shipping keeps its recent models. Google's Gemma models (small, open weights, far behind
  Gemini) always count as older. Hover a model's name for the
  reason; the same models draw dashed. They stay selected, so unticking brings them back. Saved with sets.
- **Other labs**: only labs with a model on Artificial Analysis' own Intelligence Index chart that rank at or above
  DeepSeek by their best current model are listed (Meta, Xiaomi, Alibaba, Z AI, StepFun, Kimi, DeepSeek), plus any lab
  you have something selected from; **All labs** (next to Hide older versions, or the "show all labs" link at the end of
  the list) brings in the rest (MiniMax, NVIDIA, Mistral and the long tail). Searching finds everyone.
- **Axis pickers**: searchable lists; hover a metric to see what it measures (from Artificial Analysis' evaluation pages,
  or the independent source's own page), how many models have it, and its current top 3. The chosen benchmark's
  description also sits under the chart title. On touch screens the description shows under each entry.
- **Last updated**: each metric in the pickers, Who leads what, the hover cards and the chart description shows when
  it last changed. Artificial Analysis doesn't date its evaluations, so for its metrics it's the newest model with a
  result (the day AA added it, from its changelog, or else the model's release date); retired benchmarks like AIME 2025
  stop moving. Independent benchmarks use their source's date (its own "updated" field, the newest result, the last
  commit to its data on GitHub, or the data file's date). The lists sort newest first within each section by default;
  **Default order** switches back to the usual grouping (remembered per device).
- **The Y menu has two tabs**, and the pressed one is what Y shows. **One benchmark** charts whatever you click. **Average of my picks** is a
  checklist: a tick means "counts in my average", and the chart follows every tick. What's in the average comes first; the rest is
  grouped by topic, with each benchmark's grade. On the right, small dots stand for the dots on your chart, in their models' colours,
  solid where that benchmark has a score ("all 9" when it has every one). A tick that leaves a model without enough scores says how
  many dots it hides. **Undo** goes back one change at a time. **Start from** loads a ready-made choice: AA's own index or a grade (A only, B or better, C or
  better). Those follow the data by themselves until you change a tick, which makes the list yours.
- **Benchmark groups**: **Save as group**, beside *Start from* while your ticks have no name yet, names them. Your groups come first in
  *Start from* and work in every saved set. A group holds the whole recipe: which benchmarks, how much each counts, and what happens when
  a score is missing, so it gives the same numbers and dots everywhere. While the view is exactly that, the chart says "Office average";
  change a tick, a weight or that rule and it's "Average of 8 picks" again. Saving under a name you already use replaces the group **and
  changes every saved set that uses it**; the menu names those sets before you press, and **Undo** right after puts all of it back
  (not once one of them has changed again, here or on another device). *Delete* is last in the list; your ticks and your sets keep their benchmarks. Groups are kept, synced and exported with the saved sets,
  as "Benchmarks: name".
- **Cost follows Y**: X shows what one task of the charted benchmark costs, or the average cost over your picks. The X button says
  "matches Y". Artificial Analysis publishes a cost for each evaluation in its index, and some outside benchmarks publish their own; for
  the rest X shows Artificial Analysis' overall cost per task and says so. Picking anything else for X keeps it there; **Cost of what's
  on Y** (first in the X menu, or **Match Y** in the options) turns following back on. Saved sets keep the choice (`costAuto`); a
  set saved before 22 Dec 2026 with the overall cost follows Y, and a link that names its axes is taken as written.
- **Hide old / odd** (in the menus and Who leads what). *Old*, on by default: benchmarks no longer run on the current frontier, i.e.
  without a result for today's top model on the Intelligence Index or for at least 3 of the top 5 families (a family released in the 14
  days before the data counts as having every result, since it hasn't been run on most yet). *Odd*: a model outside the overall top
  15 (by its best Intelligence Index) is in the benchmark's top three. Odd ones are always tagged. A set
  saved with the switch on turns it on again; other sets leave it as it is. You can also hide a single benchmark from its details in the Benchmarks list. "Show them" at the end of a menu lists
  everything until it closes, searching always finds everything, and what's in your average or on the chart is never hidden.
- **Benchmarks** (under the effort chart) is one list with two views. *In your average* says how much each pick counts (equally, by
  AA's weights, or set by hand) and what happens when a score is missing: how much of the average a model needs to be drawn (75% unless
  you change it), and whether to estimate from the same model's other effort levels. *All* lists every benchmark by topic.
  Each row says in plain words what the benchmark asks for and how far to trust it (`PLAIN` in `index.html`), with its grade.
  Open a row for its six checks, limits and evidence: headroom and spread (25),
  exposure resistance (20), grading objectivity (20), lab independence (15), frontier and efforts (10),
  and sample size and currency (10). Grades use the data's scrape date. A starts at 80, B at 65, C at 50,
  and D at 35. An em dash marks unaudited benchmarks or boards with fewer than three measured model families.
  Grade presets use eligible active atomic benchmarks. CritPt v2 can qualify. Its hard subset stays in AA v5's
  published mix and is excluded from the Grade presets. The underlying benchmark and audit facts are in `scoring.js`.
  The reference material includes
  [BetterBench](https://betterbench.stanford.edu/) (Stanford; 46 quality criteria on 24 benchmarks),
  [Epoch AI's Benchmarking Hub](https://epoch.ai/benchmarks) (independent re-runs; retires saturated benchmarks),
  [When AI Benchmarks Plateau](https://arxiv.org/abs/2602.16763) (EvalEval; a saturation index for 60 benchmarks),
  [Stanford AI Index 2026, ch. 2](https://hai.stanford.edu/assets/files/ai_index_report_2026_chapter_2_technical.pdf),
  [Measuring what Matters](https://arxiv.org/abs/2511.04703) (construct validity of 445 benchmarks),
  [The Leaderboard Illusion](https://arxiv.org/abs/2504.20879) (an audit of LMArena),
  expert re-grading of [HLE and CritPt physics](https://arxiv.org/abs/2609.13009) and
  [SciCode-Verified](https://arxiv.org/abs/2608.04975), FutureHouse's [HLE audit](https://www.futurehouse.org/research/hle-exam),
  and Artificial Analysis' own index changelogs
  ([v4.1](https://artificialanalysis.ai/articles/artificial-analysis-intelligence-index-v4-1),
  [v4.2](https://artificialanalysis.ai/articles/artificial-analysis-intelligence-index-v4-2),
  [v4.3](https://artificialanalysis.ai/articles/artificial-analysis-intelligence-index-v4-3)), which say which
  benchmarks were dropped as saturated.
- **Who leads what**: every benchmark grouped by the model (or lab) that leads it among current models, with the top
  score and the lead over #2; hover for the top 3, click to chart it. Respects "Open weights only".
- **Good zone**: shades one reading of "good" for the trade-off. **Quadrant** (better than the median model shown on
  both axes), **Near frontier** (within 3 points, or 5%, of the best score at that cost or less), **Top tier** (within
  10% of the best score; the cheapest one is ringed), **Sweet spot** (the frontier's knee: the frontier model furthest
  above the straight line between its two ends; past it, extra spend buys less), **Beats pinned** (everything better
  than your pinned model on both axes), **Diagonal** (bands toward the better-on-both corner). Styles: Tint, Hatch,
  Outline, Gradient. The legend says how many models are in the zone.
- **Shape: Diamond** turns the chart 45° (like dunksandthrees' EPM charts): better on both is straight up, the left
  corner is best on X, the right corner best on Y. Ticks and axis titles run along the two lower edges.
- **By effort level** (under the chart) ranks the selected models by your average, cost, tokens, time, or a chart axis.
  **Grouped** shows the spread across each model family's efforts. **Each effort** gives each variant its own row.
  Linear bars start at zero, signed metrics retain a visible zero line, and log position marks distinguish missing
  data from non-positive values.
- **Match my own ranking** (under the benchmarks) looks for the benchmarks and weights whose average comes closest to an order you give
  it, and previews the result before you use it as your average. It scores exactly like the average does, including the share of
  scores a model needs (75% by default) and optional estimates, which never count toward that share. Weights use integer hundredths for
  scoring, saved sets and links (**Copy link** in the benchmarks list).
  The slider mapping and ranking-fit approach are adapted from [adamholter/priors](https://github.com/adamholter/priors)
  (MIT License).
- **How the average is worked out**: on 0–100, percentages count as they are, GDPval and Briefcase
  Elo are scaled the way AA scales GDPval, AA-Omniscience from −100…100, other Elo boards from lowest to highest. Your picks count
  equally unless you set weights, and a benchmark you add later counts as much as the average one already in. Grade averages use AA's weight
  where it has one, 10% otherwise. Artificial Analysis publishes
  what each index evaluation costs per task (kept in the data as `evals`, with the index weights as `indexWeights`;
  tokens per task were in `evals` too until AA stopped sending them in November 2026), so **Cost per task (…)** averages those, and
  the costs outside benchmarks publish, over the picks that have one, under the same rule as the scores (a model needs 75% of them unless you
  change it). Outside costs count at API prices only: a plan's share of a token price doesn't fit other people's measurements. Most benchmarks
  outside the index are run at only one or two effort levels, so a missing result can be estimated
  from the same model at the nearest effort level, scaled by their Intelligence Index, and those dots are drawn faded.
  Terminal-Bench 4.1 stands in for 4.0 (the same tasks) once more current models have it, and a
  benchmark nobody has a score for is left out until scores come back; a line above the chart says when either happens.
  The average and its cost go on either axis (`myIndex`, `myCost`); Tasks per dollar, Index points per dollar,
  Tasks a month on your plan and the subscription table all use them.
  Older versions averaged "everything the axis picker lists". Such a list becomes your picks with the weights and dots it had (AA's
  weights, 10% for benchmarks outside its index). An untouched one was every benchmark there is, so AA's index takes over.
- **Subscription price lens (`Price: API $ · Plan $ · % of week`)**: sits above the chart (with the options) whenever a cost per task is on either axis. First visit opens on **Plan $** using Example entry plans
  (Claude Pro, ChatGPT Plus, Google AI Pro, SuperGrok) and the subscription catalog produced by `scripts/refresh-subscriptions.mjs`.
  The scheduled build reads seller terms, [Real API Pricing](https://github.com/Fei2411/real-api-pricing) and dated
  [Priors](https://mypriors.com) observations. Each run carries validated records forward from the previous Pages deployment.
  A dated plan-price ratio supports dollar estimates. Weekly comparisons require a matching quota pool and reset period. Monthly plan fees are allocated over four weeks per month
  at your chosen utilization. Measured and scaled allowances drive the Pareto frontier; low-confidence and proxy
  estimates show an outer bead ring (`≈`) and never move the frontier. **Your plans** edits per-lab plans, monthly fee
  overrides, utilization, the Claude Max Fable 5.2 meter (Shared limit vs. Fable-only 50% cap), and estimate visibility;
  changes stay strictly in this browser (`localStorage['aa-charts:plans-v1']`) and never sync or enter exported sets.
  **Tasks / week** compares fixed weekly plan capacity across selected models. Subscription SVG/PNG downloads always
  render reproducibly from Example entry plans and the default estimate setting; legacy `planCost` and `planTasks`
  axes keep API-fee math untouched under **Legacy API-fee math · Subscription math**.
- **Legacy API-fee math · Subscription math** (under that): pick the plan you pay for (ChatGPT, Claude, Google AI, SuperGrok, Copilot, Cursor,
  T3 Chat, Perplexity, or a custom fee) and see, model by model, how many tasks a month the same money buys at API list
  prices. A chart plots the score against tasks a month (log scale, with the frontier: the best score at each budget,
  and guides at 1, 10 and 100 a day), or shows ranked rows; models from your plan's provider are solid, the rest faded.
  The table sorts by any column; Labs and Effort chips filter both (alt-click or long-press to show only one), as does
  "Only on my plan", and **Models** switches between the models on the chart and every current model. The fee also drives
  the metric **Tasks a month on your plan** (Cost group, either axis), next to **Tasks per dollar** and **Index points
  per dollar**. Plans
  meter usage by session and week rather than by task, and measured API-equivalent use of a plan run to its caps is far
  above the fee (SemiAnalysis' June 2026 stress test; ccusage logs), so the table is a yardstick, not a bill. Prices are
  the providers' published monthly fees as of early October 2026 (openai.com/chatgpt/pricing, claude.com/pricing,
  gemini.google/subscriptions, x.ai, github.com/features/copilot/plans, cursor.com/pricing); edit the fee if yours differs.
- **Guides**: hover (or pin by clicking) draws the rectangle from the point to both axes
  with the exact values chipped on each axis. Modes: hover / pinned / frontier / all; **X & Y / X / Y** draws the lines
  to both axes or only one. **Pinned area** sets how the box between a pinned (or hovered) dot's guides and the axes is
  drawn: None (just the guide lines), Tint, Hatch or Gradient (fading from the dot), in the dot's colour or grey.
- **Good zone** styles: None (no area: only the zone's own guide lines, label and count; for Beats pinned, two lines from
  each pin toward the better edges), Tint, Hatch, Outline, Gradient; colour Theme, Grey, or Model (each pinned model's own
  colour for Beats pinned, the sweet spot's for Sweet spot).
- **Saved sets**: models, efforts, axes, your average and display options, stored in localStorage;
  export/import as JSON. Built-in presets included.
- Effort filter chips (alt/⌘-click to solo one effort), table view, SVG/PNG export.
- **Color**: **Lab** or **Effort** sets the identity color, and **X value**, **Y value** or **Both** can be toggled on
  additively on top of either (combining identity color and value coloring via **Ring**, **Lines**, **Field**, **Split**, or
  **Off** for value color alone). Value colors use the axis' own scale so colors match the distances you see. Palettes:
  Viridis, Cividis (the safest for color-blind readers), Magma, Plasma, One hue (the theme's accent) and Vs. median
  (diverging: one color on the better side of the median, another on the worse side, grey at it). The strongest color is
  always the better end, and a color bar runs along the axis.

## Your usage (T3 Code)

A card under Subscription math shows what your own use of each model in T3 Code would cost at API list prices: today, the
last 7 and 30 days, this month (with the month-end pace), all time, per model / provider (/ project, if you opt in), day
by day with spikes marked, what your subscriptions bought, an activity grid, and a relative index (1.0 = the period's
daily average, your plan budget, the previous period, the top or median model, or a model you pick). The site and this repo are public, so the numbers never appear here in plain text:

- `usage/collect.mjs` runs on the Mac (by hand, or hourly from the LaunchAgent template in `usage/`). It reads T3 Code's
  local usage records read-only and keeps only aggregates: per day × model × provider, tokens, request counts and
  API-equivalent cost, an all-time weekday × hour grid, and session counts. It never keeps prompts, messages, titles,
  file paths or IDs; project folder names only with `--projects`.
- It gzips and encrypts that (AES-256-GCM, a random key kept in `~/.config/ai-model-frontier/usage.json`, mode 0600) and
  uploads only the ciphertext to a secret GitHub gist. `--rotate` makes a new key and gist and deletes the old one.
- The page decrypts it in the browser. It learns the gist and key once, from an unlock link printed by
  `node usage/collect.mjs --link` (the part after `#` never reaches a server), and keeps them in this browser's storage
  only, not in saved sets or sync. **Forget on this device** removes them. Anyone with the link can read the numbers,
  so treat it like a password.
- Antigravity is read from its own conversation files, counting each call once (T3 Code's Tokens tab counts most calls
  three times, because Antigravity stores each one three times). A few models have no API price.
  Details and commands: `usage/README.md`.

## Syncing between devices

Saved sets and benchmark groups (not the current view or theme) sync through a private (secret) GitHub gist:
https://gist.github.com/cornishandy/a339af8bc76faf44020b123eed68f4f1 (its ID is `SYNC_GIST` in `index.html`).
GitHub Pages can't store anything, so the gist is the shared copy every device reads from and saves to. Anyone with its link can read
the names of your sets and groups.

- **Save** also syncs: it sends this device's changes and brings in the other devices'. So does naming, replacing or deleting a group,
  deleting a set, and an import. The page also reads the gist when it opens and when you come back to its tab after a minute or more;
  then nothing is asked, and changes of your own stay. **Sync now** in the **…** menu does it on demand.
- The button says how it went: "Saved"; "Updated" when another device's version came in; "Saved here, not synced" with a red dot when
  it couldn't be sent, which happens by itself once the connection is back or the page opens again; "Saved here" on a device that may not save to GitHub.
- Merging is per set and per group: one you changed on this device since its last sync keeps your version; everything else (including
  what was deleted elsewhere) follows the gist. If one changed in both places, or was deleted in one and changed in the other, Save asks
  which to keep, however often the page was reloaded in between. A group and the sets that changed with it are one question. A set
  that began to use a group on one device while the group was replaced on another gets the new version too. **Not now** (or Esc) decides
  nothing: both stay as they are and the dot stays. After an answer, or when the device slept in between, the page looks
  at the gist again before it writes, so what another device saved meanwhile stays. An imported file asks before it replaces a set or
  group that is different here. Tabs open in one browser share their saved sets at once. Models and benchmarks a device's numbers don't
  know yet stay in the view and in the sets you save there, and show once they do.
- When the set on show changed on another device, its new version appears here too. If your view has changes of its own they stay, marked
  "(edited)", and **Save** asks before writing over the other version; **Go back to saved** in the **…** menu shows it instead.
  A view with a group's picks takes the group's new ones all the same, and if that is all that changed, Save asks nothing.
- No saved change may be lost without a question. `tests/sync-orders.cjs` and `tests/group-orders.cjs` try every order of steps on two
  devices; `tests/two-devices.cjs` uses the page itself on two at random.
- Saving to GitHub needs a token with only the `gist` permission (https://github.com/settings/tokens/new?scopes=gist), entered once per
  device with **Turn on syncing…** in the **…** menu. Reading needs none; it is used for that only once GitHub's 60 free reads an hour are up.
- **Send to phone** (shown once a device has a token) shares a link carrying that token, e.g. by AirDrop or a message
  to yourself; opening it on the other device lets it save too. The token sits after `#`, so it never reaches a server.
