# web/CLAUDE.md

Next.js 16 App Router frontend (React 19, Turbopack builds, Tailwind CSS 4). Dark-theme
dashboard for the 12 manufacturing scenarios + 22-class object explorer +
competency-question / metric-store / rule pages + 8-area ops console + code
knowledge graph view + global "Manny" floating chatbot.

## Layout

```
web/
├── app/                       Next.js App Router
│   ├── page.tsx               Home (scenario register + ontology schema graph + classes by domain)
│   ├── layout.tsx             Server-side root layout — delegates chrome to LayoutShell
│   ├── globals.css            Tailwind 4 entry: @import + @source list + @theme (ink ramp, accent, ok/warn/bad, radius, easing) + component classes (.btn, .field, .card, .tag, .part-tag, …) + .chat-markdown
│   ├── tailwind-v3-compat.css v3 look on v4: v3 palette, v3 text line-heights, Preflight border/placeholder/cursor
│   ├── manny/                 Chat-only popup surface (loaded into FloatingChat's popup/iframe)
│   ├── chat/                  B — Bedrock chat (SSE phase chips + markdown + PDF + follow-up chips)
│   ├── search/                A — hybrid search results + Cytoscape subgraph
│   ├── insights/              C — KPI strip + chart + summary markdown (JSON API, no LLM) + PDF export
│   ├── spec/                  D — natural-lang req → candidates + standards graph + PDF
│   ├── compliance/            E — REACH-SVHC/RoHS substance verdict (incl. 판정 불가)
│   ├── substitute/            F — 3-pane: req / candidates / common standards
│   ├── price/                 G — 3-pane: candidate / matrix / best-supplier highlight
│   ├── lane/                  H — SCM map + reroute banner with PDF export
│   ├── rfm/                   I — supplier RFM table
│   ├── eight-d/               J — 8D SSE generation + markdown + MD/PDF download
│   ├── esg/                   K — ESG / CBAM
│   ├── pdm/                   L — sensor list + threshold alarms (readings simulated → "시뮬레이션 값")
│   ├── objects/[type]/        22-class explorer with 1-hop subgraph
│   ├── ops/[area]/            ops console (architecture / resources / stores / ingest / guardrail / memory / eval / trace)
│   ├── codegraph/             graphify code knowledge graph (iframe + fullscreen)
│   ├── schema/                ontology schema, three tabs: graph + class panel (description, relationships, properties) + class register · every class with its property table · every relationship type
│   ├── cq/                    competency questions — define (question, query, expectation, ontology suggestion) → verify → review, register + coverage, the two cycle figures (closed `<details>`)
│   ├── metrics/               metric store — definition editor (params, validate, save / delete) + run panel
│   ├── rules/                 ontology rules — run, counts, register; each rule as openCypher / SPARQL / SHACL + sample violations
│   ├── standards/             standards mapping table
│   └── validation/            spec § 8.4 live validation against /api/ops/ingest
├── components/
│   ├── LayoutShell.tsx        Client chrome dispatcher — hides chrome on /manny path
│   ├── Sidebar.tsx            Navigation + persona awareness + AWS logo cycler
│   ├── SidebarAuth.tsx        whoami chip + logout button
│   ├── PersonaSwitch.tsx      Persona menu — floats over the right end of the page header row
│   ├── FloatingChat.tsx       "Manny" launcher — UA-branching popup window vs iframe modal
│   ├── CompanyLogo.tsx        4-preset logo cycler (localStorage-backed)
│   ├── PageHeader.tsx         The one 56px header row of every page (code tag · title · meta line · right slot)
│   ├── ScenarioHeader.tsx     Thin wrapper over PageHeader for scenario pages (letter + title + pipeline line)
│   ├── CytoscapeView.tsx      Hardened graph viewer (dedupe/dangling-edge guards) — domain colour + shape, layered layout around the anchors, hover focus, detail card; legend + zoom buttons in a strip under the canvas
│   ├── SchemaGraph.tsx        The 22 classes and their registry relationships as a graph (home, /schema)
│   ├── SchemaViews.tsx        /schema — FieldList (properties of one class), ClassTables (every class), RelationTable (every relationship type), from `GET /api/ontology/schema`
│   ├── DomainGlyph.tsx        A domain's graph mark (shape + colour) as a 12px glyph
│   ├── MarkdownView.tsx       react-markdown wrapper
│   ├── AgentSteps.tsx         Live chat turn: progress notes → tool cards → answer (ADR-013)
│   ├── KpiStrip.tsx           Row of figures (insights, rfm, esg, pdm, lane, rules, ops/resources) — one column per figure
│   ├── StoreNotice.tsx        "Nothing here is kept" notice — renders only for `store: "memory"` (/cq, /metrics, ops/stores)
│   ├── OpsParts.tsx           Parts the ops pages share: Section, Stat, StateBadge, ReasonNotice, RefreshButton, fmtLocal / fmtCount
│   ├── ArchitectureFlow.tsx   /ops/architecture — the component map as SVG, flow buttons, step playback, component table
│   ├── StoresView.tsx         /ops/stores — one card per data store, then what it holds as tables
│   ├── OntologyCheck.tsx      A saved query's link to the ontology (classes, relationships, names the registry lacks) + ProblemList (a 422's reasons)
│   ├── SCMMap.tsx             Lane map for /lane
│   └── GuidedTour.tsx         Optional onboarding tour
├── lib/
│   ├── api-base.ts            apiUrl() — single source of the `/api` prefix
│   ├── api-client.ts          fetch helpers + SSE streamers (chat, eight_d, sse_stream) + `ontologySchema` + `cqApi` / `metricsApi` / `rulesApi` (throw `ApiError`)
│   ├── definitions.ts         failureOf() / cypherParams() / fmtCell() / fmtTime() / splitList() — shared by /cq, /metrics, /rules
│   ├── agent-steps.ts         applyStepEvent() — folds a chat stream into text / tool steps (ADR-013)
│   ├── chat-history.ts        historyFrom() / isCompleteStop() — client-held chat context (ADR-012)
│   ├── sse-events.ts          TS mirror of api/schemas/sse.py event union
│   ├── manny-bridge.ts        /manny ↔ FloatingChat same-origin postMessage (ESC close)
│   ├── persona-context.tsx    useActivePersona() — drives 12 scenarios; follows `storage` events from other tabs / Manny
│   ├── use-latest-request.ts  useLatestRequest() — "latest request wins" guard for the form pages
│   ├── input-limits.ts        maxLength for free-text inputs — mirrors the API's Field(max_length) (contract-tested)
│   ├── architecture-flow.ts   /ops/architecture as data: 17 nodes, 19 lines, 7 flows with their copy + pure state functions (flowState / stepState / nodeState / liveValues)
│   ├── probe-reason.ts        REASON — the Korean text of each `ProbeError` (short + detail), shared by the ops pages and the map
│   ├── graph-layout.ts        layoutNeighbourhood() — pure geometry for an instance graph: anchors in the middle, incoming left / outgoing right; columns, stacked or outline by fit
│   ├── ontology-meta.ts       22 classes (Korean name, domain, icon, node count), 5 domains (colour + shape), class relationships — mirrors the registry (contract-tested)
│   ├── demo-plants.ts         Plant choices for K / L — real ids from data/synthetic/plants.py
│   ├── pdf-export.ts          Reusable A4 export pipeline (jsPDF + html2canvas)
│   └── types.ts               TradeLane, CytoscapeGraph, Persona, …
├── public/
│   ├── logos/                 AWS + 3 demo brand SVGs for CompanyLogo
│   ├── figures/               The two CQ figures `/cq` shows — copies of `docs/images/*-dark.png` (contract-tested)
│   └── codegraph/             graphify output (graph.html, graph.json, …)
├── __tests__/                 vitest (jsdom) suites — pages, SSE, PDF, api-base
├── Dockerfile                 Next standalone runtime; copies public/ explicitly
├── eslint.config.mjs          ESLint 9 flat config (eslint-config-next 16) — replaces `next lint`
├── vitest.config.mts          Vitest 4 / Vite 8 (Oxc JSX transform, `@/` alias)
├── postcss.config.js          `@tailwindcss/postcss` only (no autoprefixer — v4 prefixes itself)
└── next.config.js             output: "standalone", reactStrictMode (no webpack() hook)
```

## Conventions

- **Width tiers** — Two buckets used across all 12 scenarios:
  - `flex-1 mx-auto w-full max-w-4xl px-6 py-6` (form-narrow): eight-d,
    insights, rfm, esg, pdm, compliance
  - `flex-1 mx-auto w-full max-w-7xl px-6 py-6` (wide-grid): chat (answer +
    tool log), search, spec, substitute, price, cq, metrics, rules
  - Full-width by design: lane (map), objects/[type] (3-pane), codegraph
    (iframe), ops/[area]
  - Chrome-less by design: `/manny` (renders inside FloatingChat's popup/iframe)
- **Design tokens** (`app/globals.css`) — the chrome is one graphite ramp,
  one accent and three status colours:
  - surfaces `bg-ink-975` (sidebar, graph canvas) · `bg-ink-950` (page) ·
    `bg-ink-900` (card) · `bg-ink-800` (raised, hover, selected row);
    hairline `border-ink-700`
  - three text roles: `text-ink-100` primary, `text-ink-400` secondary,
    `text-ink-500` muted
  - `accent-*` marks selection, links and the focus ring — never a surface
    or a button fill (the primary button is off-white: `btn btn-primary`)
  - `ok` / `warn` / `bad` only where the colour is a state (`badge badge-ok`,
    `notice notice-bad`)
  - no Tailwind palette hues (`text-emerald-400`, `bg-violet-500/20`, …), no
    gradients, glows, coloured shadows, emoji, `uppercase` + tracking labels,
    `italic`, weights above `font-medium` (600 is for the wordmark and
    markdown headings). Hue belongs to the graph and the lane map
  - compose pages from the component classes: `btn btn-primary|secondary|
    ghost|danger` (+ `btn-sm`), `field`, `card`, `label`, `tag`, `badge`,
    `chip`, `notice`, `pop-in`. Sizes sit on the 4px grid; `text-2xs` (11px)
    is the smallest step; radius is by role (`rounded-sm` tag, `-md`
    control, `-lg` card, `-xl` panel)
  - fonts: IBM Plex Sans KR (`--font-ui`) and IBM Plex Mono (`--font-code`)
    via `next/font` in `layout.tsx`; ids, counts and pipeline lines are mono
  - motion: `transition-colors` / `transition-opacity` only (never
    `transition-all`), one easing (set in `@theme`); `animate-pulse-soft`
    only on something live (a stream in progress). The one other moving
    thing is the line of the step being shown on the architecture map
    (`flow-fwd` / `flow-back`, off under `prefers-reduced-motion`)
- **The part tag** — `part-tag` (mono chip with a punched hole) is worn by
  entity ids and standard codes, and by nothing else. It is the one
  signature detail of this UI. A CQ id, a metric id and a rule id name a
  definition, not an entity: plain mono text or `tag`
- **One header row** — every page starts with `PageHeader` (or
  `ScenarioHeader`); don't repeat the title as an in-page `<h1>`.
  `LayoutShell` floats the guide button and the persona switch over the
  right end of that row (`PageHeader` reserves `pr-72` for them), so there
  is no separate global top bar
- **Ontology metadata** — class names, descriptions, icons, counts and the
  class relationships come from `lib/ontology-meta.ts`; don't keep per-page
  copies. `tests/integration/test_web_ontology_meta.py` ties it to
  `ontology/registry.py` and the generated dataset
- **Schema page (`/schema`)** — three tabs over one request. 「그래프」
  renders from `lib/ontology-meta.ts` alone, so the canvas, the class
  register and a class's relationships stay when the API fails; only the
  「속성」 block shows the failure and 「다시 시도」. 「클래스와 속성」 and
  「관계」 are `GET /api/ontology/schema` as tables. A property's type,
  whether it is required, how it is stored and the relationship it becomes
  are the API's (the registry joined with `data/schemas.py`): never type
  them into the web. Direction is an arrow icon plus the button's
  accessible name (「도착 클래스」 / 「출발 클래스」). Class cards are one
  column with fixed column widths so the columns line up down the page;
  the relationship table must fit a 1440 px screen without scrolling
  sideways (edge properties wrap, nothing else does)
- **Graph encoding** — a node's colour and shape are its domain (5 domains:
  BOM, supply chain, standards, quality, operations), from
  `lib/ontology-meta.ts`. Colour alone never carries the class: the legend
  lists the classes in the graph with counts, labels are always on, and
  shape separates the two hues that deuteranopia merges (magenta / aqua).
  Edge labels show only on the edges in focus (hover, tap, legend row).
  Pass `detail={false}` where the page has its own inspector, `anchorIds`
  for the object the graph is about, `height="100%"` to fill a sized parent
- **Graph layout** — an instance graph is laid out by
  `lib/graph-layout.ts`, not on a ring: the anchors in the middle, what
  points at them on the left, what they point at on the right, one hop per
  layer, so every label has a line of its own and reads at the canvas
  scale ("columns"; a long layer wraps into several lines). Where that is
  too wide (the price / substitute side pane) a tree becomes an indented
  list, one node per row ("outline"), and any other graph gets its labels
  under the nodes ("stacked"). Every plan is laid out and the one that fits
  at the largest scale wins; columns win a near tie. An edge never runs
  through a node it doesn't belong to: an edge to a node behind another
  line of its layer, and every outline edge, is drawn at right angles
  (cytoscape `taxi`) along a lane the layout keeps free. The plan is
  recomputed when the canvas resizes, until the user pans, zooms or drags —
  then the view is theirs. Only the schema graph (`SchemaGraph`, every node
  carries `_ring`) is concentric. Nothing sits on the canvas but the detail
  card: the legend, the hint and the zoom buttons are a strip under it
- **`taxi-turn` is measured from the edge of the node** — and if the turn
  does not fall between the two nodes (with `taxi-turn-min-distance` to
  spare) cytoscape silently draws an L through the target's column instead.
  Derive the turn from the node sizes (`OUTLINE_STUB - NODE_HALF`), don't
  type a centre-to-centre distance
- **Cytoscape owns its container's `position`** — it adds an unlayered
  `position: relative` rule to the container, which beats Tailwind's
  layered `absolute`. Size the container with `h-full w-full` inside a
  wrapper you position yourself (a zero-height canvas is the symptom)
- **The chat launcher owns the bottom-right corner** — `FloatingChat` is
  `fixed bottom-6 right-6` on every page. Wide pages end with `pb-20`;
  viewport-height pages (objects, price, substitute) pad the pane that
  holds that corner. Don't put a control or the last line of content there
- **Persona context** — single `useActivePersona()` provides `active` +
  `setActive` + `ownSwitches`. Per-persona route variants were removed in
  v0.5.2 — persona is a runtime concern, not a routing one. `/manny`
  re-implements the persona chip row inline because the popup has no global
  PersonaSwitch. `active` follows a switch made in another same-origin
  document (`storage` event); `ownSwitches` counts only the switches made in
  this document (incl. the stored value applied on mount).
- **Chat context** — `/chat` and `/manny` pass `historyFrom(messages)` as
  `chatStream`'s 5th argument. Mark an answer `complete` only on
  `stop(end_turn)` (`isCompleteStop`) — blocked / failed / cancelled turns
  must never be replayed. A persona switch made in that document or
  「새 대화」/「새로」 starts a new session with empty history. The reset effect
  is keyed on `ownSwitches`, never on `active`: a switch made elsewhere (the
  page behind the Manny modal, Manny's chips, another tab) must keep the
  conversation and an answer still streaming — the hidden Manny iframe stays
  mounted, and an effect keyed on `active` would run its cleanup
  (`abortStream`) on every remote switch.
- **SSE consumption** — Use the helpers in `lib/api-client.ts`
  (`chatStream`, `eightDStream`, internal `sseStream`). Don't reimplement
  EventSource parsing. The chat stream now includes `suggested_followups`
  events; consumers should render them as clickable chips (see `chat/page.tsx`
  and `manny/page.tsx` for the pattern). Every stream ends with exactly one
  `stop` (`sseStream` drops any later one), also on failure (`error:<status>`,
  `fetch_error:…`), on cancel (`aborted`) and when the body closes early
  (`stream_end` — `stopReasonNotice` has a message for it).
  Consumers guard callbacks with a stream token (drop late events after a
  cancel / persona switch), cancel on unmount, and render `error` events.
- **Chat turns are steps** — `/chat` and Manny fold `delta` / `tool_call` /
  `tool_result` / `stop` through `applyStepEvent` (`lib/agent-steps.ts`) and
  render `<AgentSteps>`; text before a tool is a progress note, text after
  the last tool is the answer. The message `text` (history, MD/PDF export) is
  `answerText(steps)`. Don't reintroduce a bare "…" placeholder. ADR-013.
- **Stop button** — `/chat`, Manny and `/eight-d` swap the submit button for
  「중단」 while streaming. It cancels the stream, bumps the stream token (late
  events are dropped), keeps what arrived and marks the turn `stopped` —
  never `complete`, so it is not replayed as context. The two buttons carry
  distinct `key`s on purpose: without them React reuses the one `<button>`,
  its `type` becomes `submit` inside the click and the browser submits the
  form (on `/eight-d` that restarted the run; jsdom does not reproduce it —
  the tests pin `stopButton.isConnected === false`).
- **Forms keep to the API's input bounds** — free-text inputs set
  `maxLength` from `lib/input-limits.ts` (chat / Manny 4,000, search 500,
  insights 1,000, spec 2,000; CQ question 500, comment 1,000, status note
  300; metric name 80, description 500, unit 40; saved Cypher 4,000) and
  `/spec` does not send an empty requirement; otherwise the API's 422 shows
  up raw in the page.
  `tests/integration/test_web_input_limits.py` ties the constants to the
  request models.
- **Form pages guard request order** — compliance, spec, rfm, esg and pdm
  take a token from `useLatestRequest()` and check it before every state
  update after an `await`; an older, slower response must not overwrite a
  newer one. `/cq`, `/metrics` and `/rules` keep one token for the list
  load and one for actions, so an action never strands a load.
- **Definition pages (`/cq`, `/metrics`, `/rules`)** — call `cqApi` /
  `metricsApi` / `rulesApi`; a failure is an `ApiError` (`status`,
  `problems` from a 422's `detail.problems`, `currentVersion` from a 409).
  Turn it into page state with `failureOf()` and render it with
  `ProblemList`: the API's own reasons, next to the control that caused
  them; a 409 offers 「다시 불러오기」. `StoreNotice` says when the API
  answered from memory (`store: "memory"`) — never hide it. A save sends
  the `version` it loaded. A query's link to the ontology is the `check`
  the API returns (`OntologyCheck`), never typed in. States that are not a
  result stay their own state: a metric run `graph_unavailable`, a CQ run
  `skipped`, a rule run on the generated dataset (`_synthetic`) — never an
  empty table, a zero or a pass. A count cut at the cap reads `50+`.
  Applying a CQ suggestion fills the editor and saves nothing; delete takes
  a second click (「삭제 확인」) and is not offered on a seeded definition
  (`builtin`) — the API refuses it. Someone else's definition answers 403
  with the reason, shown like any other failure
- **Figures on a page** — a figure built under `docs/images/` reaches the
  web only as a copy in `public/figures/` (the docker context leaves
  `docs/` out). Serve the dark 2x PNG, not the SVG: the SVG's text was
  measured for fonts the viewer may not have. Keep it in a closed
  `<details>` with `loading="lazy"` (nothing is fetched until it opens)
  and link the image to the file itself, since a 1920-wide figure is not
  readable at half a page. `tests/integration/test_web_figures.py` ties
  each copy to its source and the page to the files
- **Sample ids must exist in the graph** — sample chips, placeholders and
  `GuidedTour` use ids from `data/output/*.ndjson` (`AMZN-CMP-<TYPE>-<n>`,
  `AMZN-PLANT-0NN`, `INC-2026-NNNN`) whose data matches the label. An id
  that matches no node silently demos the synthetic fallback. Labels and
  page copy name only what the API does (e.g. compliance evaluates
  REACH-SVHC + RoHS; `/insights` has no LLM; PdM readings are simulated).
- **API URLs** — build them with `apiUrl()` from `lib/api-base.ts`
  (`NEXT_PUBLIC_API_BASE` is the full prefix incl. `/api`); never hardcode
  `/api/...` in pages or components.
- **Dynamic route params are Promises** (Next 15+, sync access removed in
  16). Client pages unwrap them with React `use()`:
  `function Page({ params }: { params: Promise<{ type: string }> }) { const { type } = use(params); … }`
  (see `objects/[type]`, `ops/[area]`). Type the props inline — don't use the
  generated global `PageProps<'/route'>` helper: CI runs `tsc` before
  `next build`, when `.next/types` doesn't exist yet. Tests pass
  `Promise.resolve({...})` inside `<Suspense>` + `await act(...)`.
- **Infra status (`/ops/resources`)** — one card per resource group of
  `GET /api/ops/resources`. A group with `error` is that state: the card
  shows the reason (「권한 없음」, 「설정 없음」, 「찾을 수 없음」, 「응답 없음」,
  「조회 실패」) and its figure is a dash with the reason under it — never
  `0 / 0` or `0 NCU`. A cluster or collection that answered while its
  metric or count did not keeps its state badge and marks only that row
  (`current_capacity_error`, `doc_count_error`). AWS state names are shown
  as sent; the badge tone is ok for the steady state, bad for a failed
  one, warn in between. The Bedrock card is configuration and says so.
  Times are the viewer's zone (`fmtLocal`); the API keeps a result 30 s, so
  a refresh inside that shows the same `checked_at`
- **Architecture map (`/ops/architecture`)** — the map is data, not a
  drawing: nodes, lines (explicit right-angle corner points), flows and
  every sentence live in `lib/architecture-flow.ts`; `ArchitectureFlow.tsx`
  only turns the state the pure functions return into classes. What is
  shown is, in this order, the picked node, the picked step, else the
  flow as a whole. A new component is a node, its lines and at least one
  step that uses them: `__tests__/architecture-flow.test.ts` fails on a
  node or line no flow uses, a line that does not run at right angles
  from outline to outline, a line through a node, and overlapping nodes.
  Direction is the arrowhead (it moves to the other end for an answer)
  plus marching dashes; reduced motion keeps the arrowhead only. The
  controls and the name of the step sit above the map, so a step is
  picked and seen on one screen. The copy states what the code does and
  quotes its limits (rounds, timeouts, row caps): change it with the
  code. Node values come from `opsResources()`; the map renders without
  them
- **Stores (`/ops/stores`)** — one card per store of
  `GET /api/ops/stores` (what it is in one sentence, four figures, the
  screens that read it), then what it holds as tables. The infra status
  rule applies: a store or one of its secondary reads with `error` shows
  the reason and dashes, never zero. `source: "dataset"` (Neptune could
  not be asked, the generated dataset was counted) wears the
  「생성 데이터셋 기준」 badge and a notice; `store: "memory"` wears
  「메모리로 동작 중」 and `StoreNotice`. Sample ids wear `part-tag`; a
  vector is never shown
- **Nullable API metrics** — Neptune-backed rows can omit fields or carry
  `null` (e.g. real SUPPLIED_BY rows have no stock / defect ppm / price delta;
  price, lead time, OTD, MOQ may be null). Never call `.toFixed()` /
  `.toLocaleString()` on raw response fields; format through guards (see
  `num` / `fmt*` in `price/page.tsx`) and render `—` / `정보 없음`, not 0.
  Respect `summary.price_available` / `leadtime_available` (0 placeholders).
- **Compliance verdicts** — `/api/compliance` returns
  `status: compliant | non_compliant | insufficient_data | invalid_input`;
  `insufficient_data` (`compliant: null`, no substance declaration) must
  render as its own "판정 불가" state — no data ≠ compliant. Violations use
  `{regulation, substance, severity, message?}`.
- **PDF export** — Always go through `lib/pdf-export.ts`. Pass section
  arrays with `accentColor` for category color-coding. Don't inline jsPDF
- **Chrome dispatch** — `LayoutShell` is the single source of truth for
  whether sidebar / global controls / FloatingChat render. New chrome-less routes
  go in its `isPopup` branch.
- **Sidebar IA**:
  - 시나리오 (Scenarios) — A–L
  - 온톨로지 (Ontology) — schema · 역량 질문 (CQ) · 지표 저장소 · 규칙 검증 ·
    standards · validation · 코드 지식 그래프
  - 객체 탐색 (Knowledge Graph) — 22 classes, generated from `lib/ontology-meta.ts`
  - 파이프라인 (Ops) — 아키텍처와 동작 방식 · 인프라 자원 상태 · 데이터 저장소,
    then the 5 pipeline areas

## Gotchas

- **Runtime image runs as `node` (uid 1000)** — the standalone tree is
  copied `--chown=node:node` (Next writes `.next/cache`); keep new COPY lines
  in the runtime stage owned the same way.
- **Runtime image has no npm** — the Dockerfile's runtime stage deletes the
  base image's bundled npm/npx (`node server.js` is all it runs); they carried
  the image's fixable HIGH scan findings. Use the build stage for npm work.
- **Next.js standalone needs explicit `public/` copy** — Dockerfile must
  `COPY --from=build /app/public ./public`. Without it, `/codegraph/*`,
  `/logos/*`, favicon all 404.
- **Stale `web/.next/` poisons builds** — `.dockerignore` excludes it; if
  you see "old className still in bundle" symptoms, wipe `web/.next/` and
  rebuild.
- **Cytoscape edge endpoints** — `CytoscapeView` filters dangling edges
  (source/target not in node set), dedupes node ids, and try/catches
  `cytoscape()` itself. Don't bypass these guards.
- **PDF export images are rasterized** — text in the resulting PDF isn't
  selectable. Acceptable for PoC; upgrade to pdf-lib + Korean TTF embedding
  if selectability becomes a requirement.
- **FloatingChat UA branching is intentional** — Chromium-family browsers
  (Chrome / Edge / Brave / Opera) skip `window.open` because Site Engagement
  Score can downgrade the popup to a new tab unpredictably. They get the
  in-page iframe modal instead. Firefox / Safari respect popup features and
  open a real window. Both target `/manny` (same-origin → Cognito cookies +
  SSE just work). See ADR-010.
- **Turbopack is the default bundler** (`next dev` and `next build`).
  `next build` fails if `next.config.js` gains a `webpack()` hook — migrate
  it to `turbopack` options or switch the build script to `next build --webpack`.
  `next dev` writes to `.next/dev`, so dev and build can run concurrently.
- **Next owns `tsconfig.json` `jsx` and `next-env.d.ts`** — Next 16 forces
  `"jsx": "react-jsx"` and rewrites `next-env.d.ts` (it imports
  `.next/types/routes.d.ts` after a build, `.next/dev/types/…` after `next dev`).
  Don't hand-edit; commit the post-`next build` variant. Vitest sets its own
  JSX runtime (`oxc.jsx` in `vitest.config.mts`) so it doesn't depend on it.
- **Vitest 4 runs on Vite 8 (Oxc, not esbuild)** — the `esbuild` config key
  is deprecated/ignored for JSX; use `oxc` options.
- **`react-simple-maps` 3.0.0 + `overrides`** — 3.0.0 declares React ≤ 18
  peers but only uses `forwardRef` + `propTypes` (ignored by React 19), so
  `package.json` `overrides` maps its `react`/`react-dom` peers to ours. This
  keeps plain `npm ci` (CI and Dockerfile) working without
  `--legacy-peer-deps`. It still pulls d3 v2 / d3-color 1.0.1 transitively;
  `react-simple-maps` 5.x (React 19 peers, d3 v3) is the upgrade path.
- **ESLint** — `npm run lint` (`eslint .`). React-Compiler readiness rules
  from eslint-plugin-react-hooks v7 (`set-state-in-effect`, `refs`,
  `immutability`) are downgraded to warnings until the fetch-in-effect code is
  refactored. Stay on ESLint 9 — several bundled plugins don't list ESLint 10
  as a peer yet, which would break plain `npm ci`.
- **Tailwind 4 is configured in CSS, not JS** — there is no
  `tailwind.config.*`. Theme tokens live in `@theme` in `app/globals.css`
  (custom colors → `--color-ink-800` etc.; font → `--font-sans`; animation →
  `--animate-pulse-soft` + `@keyframes`). The import is
  `@import 'tailwindcss' source(none)` plus explicit `@source` lines for
  `app/`, `components/`, `lib/`. Automatic detection would otherwise scan all
  of `web/` (incl. `public/codegraph/graph.html`). Add an `@source` line if
  class names move to a new directory. Class names must stay complete static
  strings (maps of full class strings are fine; `` `bg-${tone}` `` is not).
- **`tailwind-v3-compat.css` keeps the v3 look** — it pins the v3 hex
  palette (v4's OKLCH palette renders differently), the v3 absolute `text-*`
  line-heights (v4's unitless ratios change the line box of children that
  only set a font size, e.g. `text-[10px]` inside `text-xs`), and the v3
  Preflight defaults: border `gray-200`, placeholder `gray-400`,
  `cursor: pointer` on buttons. Remove a block only when deliberately adopting
  the v4 default. `globals.css` `@layer base` overrides two of them on
  purpose: a bare `border` is the `ink-700` hairline and a placeholder is
  `ink-500`.
- **v4 class-name gotchas** — gradients use `bg-linear-to-*/srgb` (bare
  `bg-linear-to-*` interpolates in OKLab, unlike v3). v3's `rounded` /
  `shadow` / `blur` / `outline-none` / `ring` are spelled `rounded-sm` /
  `shadow-sm` / `blur-sm` / `outline-hidden` / `ring-3` in v4, and each old
  `-sm` step is now `-xs`. A bare v4 `ring` is 1px and `currentColor`, so
  always pair a ring width with a ring color. `space-y-*` now puts
  `margin-bottom` on all but the last child with zero specificity, so a child's
  own `mb-*` / `mt-*` overrides the spacing. v3 did the opposite. Don't put
  vertical margins on direct children of `space-y-*`. v4 Preflight makes
  `input` / `select` / `textarea` backgrounds transparent (v3: UA white). Every
  control here sets a `bg-ink-*` class, and new ones should too. `hover:` only applies on
  devices that support hover (`@media (hover: hover)`). `@tailwindcss/upgrade`
  also rewrites matching words in prose strings (it changed "ring buffer" to
  "ring-3 buffer" in `GuidedTour.tsx`), so review its diff if you re-run it.
- **`/manny` must stay chrome-less** — `LayoutShell` recognizes the path
  and renders only `{children}`. If you add a sidebar to it, the iframe
  modal will show a nested sidebar inside the modal frame.

## Commands

```bash
cd web && npm ci                              # plain npm ci — no --legacy-peer-deps needed
cd web && ./node_modules/.bin/tsc --noEmit   # strict, must be clean
cd web && npm test                            # vitest 4 (jsdom) — __tests__/*.test.ts(x)
cd web && npm run lint                        # eslint . (flat config; `next lint` is gone in Next 16)
cd web && npm run build                       # next build (Turbopack; also runs tsc + route type validation)
cd web && npm run dev                         # next dev (Turbopack) → http://localhost:3000
```

Standalone smoke (mirrors the Dockerfile): after `npm run build`, copy
`public/` → `.next/standalone/public` and `.next/static` →
`.next/standalone/.next/static`, then `PORT=3000 node .next/standalone/server.js`.
ALB health check: `GET /api/health-web` → `{"status":"ok"}`.
