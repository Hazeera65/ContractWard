# SmartScribe

AI-assisted Solidity smart contract security analyzer. Combines deterministic
static analysis, AST-based vulnerability detectors, retrieval-augmented
generation over a knowledge base of known vulnerabilities, and LLM reasoning
into one hybrid audit pipeline — built to be benchmarked against each
technique alone, not just trusted.

[![CI](https://github.com/poornaganeshd/Smartscribe/actions/workflows/ci.yml/badge.svg)](https://github.com/poornaganeshd/Smartscribe/actions/workflows/ci.yml)

## Why hybrid

Pure LLM analysis hallucinates vulnerabilities that aren't in the code. Pure
linting is fast and deterministic but shallow. Neither is sufficient alone,
and this is measurable rather than rhetorical:

> **Solhint's `reentrancy` rule only tracks `.send()` and `.transfer()`.** A
> textbook checks-effects-interactions violation written with
> `.call{value: x}("")` — the dominant pattern since the 2019 gas repricing
> made `.transfer`'s 2300-gas stipend unsafe — is reported as completely
> clean. On `eval/contracts/reentrancy.sol`, Solhint finds zero security
> issues and two gas nits.

SmartScribe closes that gap with its own AST detectors, then uses the LLM as
an **orchestrator** over the combined evidence rather than as the detector of
record. The model's output is merged *over* the deterministic findings, so it
can enrich an explanation but cannot silently delete a proven bug.

## Measured results

From `npm run eval` on the 7-contract labeled corpus in `eval/`:

| Engine | TP | FP | FN | Precision | Recall | F1 |
|---|---|---|---|---|---|---|
| Static only (Solhint + AST detectors) | 7 | 0 | 0 | 1.00 | 1.00 | 1.00 |
| Solhint only (conventional linter) | 1 | 9 | 6 | 0.10 | 0.14 | 0.12 |

Solhint also produces 4 false positives on the clean control contract.

**Read this honestly.** This is an internal regression benchmark, not
independent validation. The detectors were written against these same
vulnerability categories, so a 1.00 is overfitting by construction. It proves
the detectors do what they claim and guards against regressions; it does
**not** establish real-world detection rates. For a defensible external
result, point the same harness at an independent labeled corpus
([SmartBugs-curated](https://github.com/smartbugs/smartbugs-curated) or
SolidiFI) and report those numbers. The AI arms (`hybrid`, `llm-only`) need
any one AI provider key and are skipped without one; the JSON output records
which provider and model produced each run, since a benchmark number is not
reproducible without it.

## Architecture

```
                    ┌────────────────────────────┐
                    │  User: contract address     │
                    │      or pasted source       │
                    └──────────────┬──────────────┘
                                   ▼
                    ┌────────────────────────────┐
                    │   Next.js 16 + TypeScript   │
                    │  /analyze  /chat  (App Router) │
                    └──────────────┬──────────────┘
                                   ▼
                    ┌────────────────────────────┐
                    │  API routes + hardening      │
                    │  zod · rate limit · /health  │
                    └──────────────┬──────────────┘
                                   ▼
        ┌──────────────────────────────────────────────┐
        │           HYBRID ANALYSIS ENGINE               │
        │              (lib/engines.ts)                  │
        └───┬──────────────┬──────────────┬──────────────┘
            ▼              ▼              ▼
    ┌──────────────┐┌──────────────┐┌──────────────┐
    │   SOLHINT     ││ solc-js AST   ││  EMBEDDING    │
    │ lint rules    ││ + 7 SECURITY  ││  pinned       │
    │               ││   DETECTORS   ││  provider     │
    └───────┬───────┘└──────┬────────┘└──────┬────────┘
            │               │                ▼
            │               │    ┌────────────────────────┐
            │               │    │  Supabase + pgvector    │
            │               │    │  known vulnerabilities  │
            │               │    │  top-K similarity       │
            │               │    └───────────┬─────────────┘
            └───────────────┴────────────────┘
                            ▼
              ┌──────────────────────────────┐
              │  Evidence package: code +     │
              │  lint + PROVEN detector       │
              │  findings + AST + precedents  │
              └──────────────┬────────────────┘
                             ▼
              ┌──────────────────────────────┐
              │  LLM reasoning (JSON) via the │
              │  provider waterfall:          │
              │  gemini → groq → nvidia → …   │
              └──────────────┬────────────────┘
                             ▼
              ┌──────────────────────────────┐
              │  merge: detector findings are │
              │  authoritative; model adds     │
              │  prose, gas tips, context      │
              └──────────────────────────────┘
```

### Detectors

`lib/detectors.ts` runs against the compiled AST — not regex over source, so
comments and string literals can't produce phantom matches. Each finding
carries a real line number and the exact source span as proof.

| SWC | Detector |
|---|---|
| SWC-107 | Reentrancy — state written after a value-bearing external call |
| SWC-104 | Unchecked low-level call return value |
| SWC-115 | Authorization via `tx.origin` |
| SWC-112 | `delegatecall` to a caller-supplied address |
| SWC-106 | Unprotected `selfdestruct` |
| SWC-105 | Unprotected withdrawal of the full balance |
| SWC-101 | State arithmetic inside an `unchecked` block |

Each has negative test cases: an owner-gated `selfdestruct`, a checked call, a
fixed `immutable` delegatecall target, and a per-caller `withdraw()` bounded
by the caller's own ledger all correctly produce **no** finding.

### AI providers — bring any key

SmartScribe is not tied to one vendor. Set **any one** of these and AI
reasoning works; set several and it runs a **waterfall** — the first provider
answers, and if it fails (rate limit, outage, bad key) the next takes over
automatically, mid-request.

| Provider | Env var | Chat | Embeddings |
|---|---|---|---|
| Google Gemini | `GEMINI_API_KEY` | ✅ | ✅ 768 dims |
| Groq | `GROQ_API_KEY` | ✅ | ❌ none |
| NVIDIA NIM | `NVIDIA_API_KEY` | ✅ | ✅ 1024 dims |
| OpenAI | `OPENAI_API_KEY` | ✅ | ✅ 1536 dims |
| Anything OpenAI-compatible | `CUSTOM_AI_API_KEY` + `CUSTOM_AI_BASE_URL` | ✅ | optional |

That last row is the general case: OpenRouter, Together, Fireworks, DeepSeek,
Anyscale, a local vLLM or Ollama server — anything speaking
`/chat/completions` works with **no code change**, because Groq, NVIDIA and
OpenAI are all served by one adapter already.

```bash
# Prefer Groq for speed, fall back to Gemini, then NVIDIA
AI_PROVIDER_ORDER=groq,gemini,nvidia
```

Providers you leave out of `AI_PROVIDER_ORDER` are appended rather than
disabled, so the setting can never silently drop a key you configured. Each
response records which provider actually answered (`meta.aiProvider`,
`meta.aiModel`) and which ones it fell through (`meta.aiFallbackFrom`) — a
silent fallback changes which model wrote the reasoning, and that shouldn't be
invisible in a security report.

> **Embeddings do not participate in the waterfall.** A pgvector column is
> fixed-width and every model embeds into its own geometry, so falling back
> would query a different vector space than the one that seeded the knowledge
> base — returning valid-looking but meaningless neighbours. One provider owns
> the index; pin it with `EMBEDDING_PROVIDER`. Changing it means updating
> `vector(N)` in `supabase/schema.sql` and re-seeding. The seed script and the
> retrieval path both detect a width mismatch and say exactly that.

### Graceful degradation

The deterministic layer has no external dependencies. With **no API keys at
all**, `POST /api/analyze` still returns real findings from Solhint and the
AST detectors; the UI shows a banner saying the AI pass was skipped. Supabase
unlocks RAG, `ETHERSCAN_API_KEY` unlocks analyze-by-address, and
`GET /api/health` reports exactly which capabilities are live and in what
order the providers will be tried.

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS |
| Backend | Next.js route handlers (Node runtime) |
| Static analysis | [Solhint](https://protofire.github.io/solhint/) |
| Structural analysis | [solc-js](https://github.com/ethereum/solc-js) AST + custom detectors |
| Vector knowledge base | Supabase Postgres + [pgvector](https://github.com/pgvector/pgvector) |
| AI providers | Gemini, Groq, NVIDIA NIM, OpenAI, or any OpenAI-compatible endpoint (waterfall fallback) |
| Contract fetching | Etherscan V2 unified API |
| Validation | zod |
| Testing | Vitest (148 tests) |

Everything runs in TypeScript — no Python, no Docker, no separate services.

## Getting started

```bash
npm install
cp .env.example .env.local
npm run dev            # http://localhost:3000
```

It works immediately with no keys (deterministic analysis only). Add keys to
unlock the rest:

### AI provider — reasoning, embeddings, chat

Set at least one. See the provider table above for all options and
`.env.example` for every tunable (model overrides, base URLs, waterfall order).

```bash
GEMINI_API_KEY=...     # aistudio.google.com/apikey
GROQ_API_KEY=...       # console.groq.com/keys        (chat only, very fast)
NVIDIA_API_KEY=...     # build.nvidia.com
OPENAI_API_KEY=...     # platform.openai.com/api-keys
```

### Supabase — RAG knowledge base

1. Create a free project at [supabase.com](https://supabase.com).
2. Run `supabase/schema.sql` in the SQL Editor (enables `pgvector`, creates
   `contract_vulnerabilities` and the `match_vulnerabilities` RPC).
3. Set `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
4. Seed it: `npm run seed:kb`

   The vector width must match your embedding provider — 768 (Gemini,
   default), 1024 (NVIDIA), 1536 (OpenAI). The seed script prints the active
   provider and its width before writing, and aborts with the exact fix if the
   table doesn't match.

   This embeds `scripts/data/swc-vulnerabilities.json` (12 classic SWC
   entries). Swap in a larger dataset — Hugging Face
   `darkknight25/Smart_Contract_Vulnerability_Dataset`, `smartbugs-curated`,
   or the SWC registry — by pointing `DATASET_PATH` at a JSON array of the
   same shape.

### Etherscan — analyze by address

Get a key at [etherscan.io/myapikey](https://etherscan.io/myapikey), set
`ETHERSCAN_API_KEY`. Supported chains: Ethereum, Optimism, BNB, Polygon,
Base, Arbitrum, Avalanche, Sepolia.

## Scripts

```bash
npm run dev              # dev server
npm run build            # production build
npm run lint             # ESLint 9 (flat config)
npm run typecheck        # tsc --noEmit
npm test                 # vitest (148 tests)
npm run test:coverage    # coverage report
npm run verify           # lint + typecheck + test + build
npm run seed:kb          # embed + upload the vulnerability dataset
npm run eval             # benchmark all engines
npm run eval -- --offline  # deterministic arms only, no API calls
```

## API

| Route | Method | Purpose | Rate limit |
|---|---|---|---|
| `/api/analyze` | POST | Full hybrid analysis | 10/min |
| `/api/fetch-contract` | POST | Verified source by address | 20/min |
| `/api/chat` | POST | Contract-grounded chat | 30/min |
| `/api/health` | GET | Provider/capability status | — |

Errors use a uniform envelope so clients branch on a stable code, not prose:

```json
{ "error": "GEMINI_API_KEY is not set.", "code": "provider_unconfigured" }
```

Codes: `invalid_request` (400), `payload_too_large` (413), `rate_limited`
(429), `internal` (500), `provider_failed` / `upstream_failed` (502),
`provider_unconfigured` (503), `timeout` (504).

> **Rate limiting is per-process.** On a single instance it's a real limit; on
> horizontally-scaled serverless the effective limit is `limit × instances`.
> It raises the cost of hammering the AI endpoints but is not a security
> boundary. Swap `hit()` in `lib/api/rate-limit.ts` for Redis/Upstash when
> running more than one instance — every caller goes through that one function.

## Project structure

```
app/
  page.tsx  analyze/  chat/       pages
  error.tsx  not-found.tsx         App Router error states
  api/analyze|chat|fetch-contract|health/route.ts
lib/
  ai/                 provider registry + waterfall (gemini · openai-compatible)
  engines.ts          hybrid / static-only / solhint-only / llm-only arms
  detectors.ts        7 AST-based SWC detectors
  ast-parser.ts       solc-js compile + structural summary
  source-map.ts       UTF-8 byte offset -> line number
  solhint-analysis.ts rag.ts  gemini.ts  etherscan.ts
  prompts.ts          grounded system prompts
  eval-scoring.ts     precision/recall/F1 (unit tested)
  severity.ts  json-utils.ts  supabase.ts
  api/                validation (zod) · rate-limit · respond
components/           ContractInput · AnalysisResults · SeverityBadge · Skeleton · ErrorBoundary
__tests__/            148 tests
eval/                 labeled contracts + ground truth + results
supabase/schema.sql   pgvector schema + match RPC
scripts/              seed-knowledge-base.ts · evaluate.ts
```

## Disclaimer

SmartScribe is an AI-assisted co-pilot for smart contract review, **not** a
substitute for a professional audit or formal verification. Published
benchmarks put best-in-class LLM agents in the mid-40% range on held-out
vulnerability detection, with substantial false-positive rates on complex DeFi
protocols. Treat its output as a fast first pass that a human reviewer then
verifies.

## License

MIT — see [LICENSE](LICENSE).
