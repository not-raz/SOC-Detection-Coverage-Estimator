# SOC Detection Coverage Estimator

A multi-agent web application for a SOC or MSSP. Upload a threat report as PDF,
and an AI agent pipeline extracts the adversary techniques it describes, maps
them to MITRE ATT&CK, compares them against the customer's detection rule
inventory, and produces:

- a **coverage score** over the techniques a SOC could realistically detect, and
- a **priced remediation quote** built from the customer's own unit rates.

The two sample advisories in `data/samples/` score very differently, which is
the point: the same SOC is well prepared for one adversary and badly exposed to
another.

| Sample report | Techniques cited | Coverage | Remediation quote |
| --- | --- | --- | --- |
| CISA AA24-131A — Black Basta ransomware | 11 | 72.7% | 6,500 ILS |
| CISA AA23-320A — Scattered Spider | 43 (35 scorable) | 47.1% | 34,900 ILS |

Figures from the seeded demo profile and rate card; reproduce them with
`node scripts/preview-coverage.js`.

![Coverage and kill chain](docs/coverage-hero.png)

The headline is a **kill chain matrix**: one cell per technique the report
describes, placed in the ATT&CK stage it belongs to and coloured by verdict. It
answers the only question that matters at a glance — *where in an attack can this
adversary operate without us seeing it.* In the screenshot above, Scattered
Spider is well covered at the perimeter and effectively invisible once it reaches
credential access, discovery, collection and impact.

Reconnaissance and resource-development rows are drawn as dashed outlines: those
techniques happen on infrastructure the customer does not own, so they are
context, not gaps, and they are not billed.

| Technique detail | Setup wizard | Light theme |
| --- | --- | --- |
| ![Techniques](docs/techniques.png) | ![Setup](docs/setup.png) | ![Light](docs/light-theme.png) |

**Interface.** Dark-first, because this is an operations console; light is an
explicit opt-in rather than an OS-driven surprise. Every figure is Cascadia Mono
with tabular numerals so columns scan vertically, verdict colour is never the
only signal (the label is always present), and the palette is a single electric
blue accent over deep navy with a three-stop verdict scale. Structure and
typography follow the Mobula report template so the two read as one family.

---

## How this maps to the assignment

The course brief (`JB_AI_Project_Agentic_AI_4600.docx`) specifies a **construction
cost estimator**: a contractor defines prices per task, uploads a building-plan
PDF, and a five-agent system detects the work required and returns a total cost.

This project keeps that architecture exactly and changes the domain to SOC
detection engineering. Every requirement has a direct counterpart.

| Requirement in the brief | Implementation here |
| --- | --- |
| Web-based pricing and estimation platform | React client: rate wizard + assessment report |
| User defines prices for common tasks | 5 rate steps: per rule, per log source, per tuning cycle, per hunt hour, fixed assessment fee |
| Upload PDF plans | Upload threat report / advisory / pentest report PDF |
| PDF parsing integrated | `server/src/lib/pdf.js` (unpdf); scans are detected and, with `OCR_PROVIDER=tesseract`, read via OCR |
| Extract elements from the PDF | Document identity, then stated + inferred ATT&CK techniques |
| Match detected tasks to user pricing | Verdicts drive work items; work items carry a rate key |
| Generate total project estimation | Coverage % + itemised quote + total |
| **Input Agent** | `agents/inputAgent.js` — profile validation, natural-language rate setup, and answering questions about the profile |
| **PDF Analysis Agent** | `agents/pdfAnalysisAgent.js` — text extraction + document metadata |
| **Task Detection Agent** | `agents/taskDetectionAgent.js` — techniques from the report |
| **Pricing Agent** | `agents/pricingAgent.js` — coverage verdicts and rate application |
| **Estimation Agent** | `agents/estimationAgent.js` — totals and the written report |
| Frontend: React | React 19 + TypeScript + Vite |
| Backend: Node.js or Python | Node.js 24 + Express 5 |
| AI tools: OpenAI / LangChain / custom agents | LangChain.js + LangGraph, via OpenRouter |
| Database: MongoDB / PostgreSQL / Vector DB | PostgreSQL 17 (full-text search for rule retrieval) |
| Working web application | `docker compose up --build` |
| Multi-agent implementation | Five agents orchestrated by a LangGraph state graph |
| Accuracy of estimation | Deterministic pricing, confidence-scored detection, undetectable techniques excluded from the bill |
| Creativity and UX | Kill chain matrix, coverage gauge, per-technique analyst-confirmation gate, natural-language rate setup, re-openable assessment history |

---

## Architecture

```
                    ┌──────────────────┐
   rate wizard ───► │   Input Agent    │ ──► validated profile (rates, log sources)
   chatbot     ───► └──────────────────┘              │
                                                      ▼
  PDF upload ──►┌────────────────────┐   ┌────────────────────────┐
                │ PDF Analysis Agent │──►│  Task Detection Agent  │
                └────────────────────┘   └────────────────────────┘
                   text + doc identity      stated ids (regex)
                                            inferred (LLM + confidence)
                                                      │
                                    ┌─────────────────┴─────────────────┐
                        low confidence?                          otherwise
                                    │                                   │
                                    ▼                                   ▼
                        ┌──────────────────────┐          ┌────────────────────┐
                        │ awaitConfirmation    │          │   Pricing Agent    │
                        │ (analyst decides)    │          └────────────────────┘
                        └──────────────────────┘                     │
                                                                     ▼
                                                          ┌────────────────────┐
                                                          │  Estimation Agent  │
                                                          └────────────────────┘
                                                                     │
                                                              coverage + quote
```

### Design decisions worth knowing

**Money is never computed by a language model.** Coverage classification
(`lib/coverage.js`) and pricing (`lib/pricing.js`) are pure, deterministic
functions. Every figure in a quote traces back to a rule id and a rate key. The
model is used for reading documents and writing prose, not arithmetic.

**The confirmation gate resumes; it does not start over.** When an inference
lands below the threshold the run is stored as `needs-confirmation` and the UI
shows the pending techniques with checkboxes. Ticking them posts back to
`/api/assessments/:id/confirm`, which picks the stored run up at the Pricing
Agent. Detection does not run twice. That is the whole point: inference is a
model judgement and varies between runs, so re-inferring would price a
different technique set than the one the analyst actually approved — and would
pay for a second set of LLM calls to do it. Anything left unticked is dropped
from the assessment rather than billed.

**The pricing assistant answers as well as acts.** It is handed the whole
profile, so classifying every non-instruction as "no changes made" was just
refusing to read back something it was already holding. It now picks an
`intent`: `update` applies a vetted patch, `question` answers from the profile
and writes nothing, `unclear` asks. The patch is applied only on `update`, so a
value smuggled into a `question` response is ignored. The client sends the last
few turns, which is what lets *"do we collect DNS logs?" → "No. Would you like
me to add it?" → "yes please"* actually add it.

**Two detection paths, with confidence.** Advisories usually print technique ids
in their tables, so a regex finds those exactly at zero cost and full
confidence. Techniques described only in prose are inferred by the model, which
must choose from the bundled technique list and supply supporting evidence.
Inferences below 0.6 confidence stop the pipeline and ask an analyst instead of
quietly appearing on an invoice.

**Coverage requires three things, not one.** A technique counts as covered only
if a rule is tagged with it, that rule is in production, *and* the log source it
needs is actually collected. "You have a rule but it is disabled" and "you have
nothing" are different problems with different prices, so they are different
verdicts.

**Undetectable techniques are excluded.** Reconnaissance and
resource-development techniques — an adversary browsing LinkedIn, buying leaked
credentials, registering lookalike domains — happen outside the customer's
estate. No SOC telemetry can see them, so they are reported as context and left
out of both the score and the quote. In the Scattered Spider sample this is 8 of
43 techniques; counting them would have understated coverage and billed for work
nobody can do.

**Log-source onboarding is deduplicated.** Sixteen gaps that all need DNS logs
are one onboarding charge, not sixteen.

**The gap adjudication pass can only reduce the bill.** A rule can genuinely
detect a technique nobody tagged it with, so shortlisted candidate rules are put
to the model for a second opinion. A confident yes downgrades a gap to partial.
It can never invent work.

---

## Quick start

```bash
cp .env.example .env          # then add your OPENROUTER_API_KEY
docker compose up --build
```

- Client: <http://localhost:8081>
- API health: <http://localhost:8080/api/health>
- Sign in with `demo` / `demo`
- Upload a PDF from `data/samples/`

The API applies the schema and seeds reference data on every start, so a fresh
volume comes up ready to use. Seeding is idempotent.

### Environment

Every variable is documented in [`.env.example`](.env.example). The only one you
must set is `OPENROUTER_API_KEY`. `OPENROUTER_MODEL` defaults to
`openai/gpt-4o-mini`; any model id your key can reach will work.

### Running without Docker

```bash
# 1. a database
docker run -d --name soc-db -p 5432:5432 \
  -e POSTGRES_USER=soc -e POSTGRES_PASSWORD=soc -e POSTGRES_DB=soc_estimator \
  postgres:17-alpine

# 2. the API
cd server
npm install
DATABASE_URL=postgresql://soc:soc@localhost:5432/soc_estimator npm run seed
DATABASE_URL=postgresql://soc:soc@localhost:5432/soc_estimator npm start

# 3. the client
cd ../client
npm install
npm run dev        # http://localhost:5173
```

---

## Verification scripts

These run the deterministic half of the pipeline with no API key and no
database, which makes the numbers in this README reproducible.

```bash
cd server
npm test                              # 72 tests, no key and no database
OPENROUTER_API_KEY= npm test          # same, with a configured key masked out
node scripts/smoke-pdf.js             # PDF text extraction on both samples
node scripts/check-mitre-coverage.js  # technique subset vs advisory citations
node scripts/preview-coverage.js      # full coverage + pricing dry run
node scripts/smoke-ocr.js             # scanned-PDF handling (rejects by default)
node scripts/smoke-embeddings.js      # optional semantic pass (off by default)
```

One route test asserts the "no key configured" response and therefore skips
itself when a key *is* present in `.env` — hence the second form above, which
masks the key so the full 72 run. Everything else is independent of the key.

The suite covers the deterministic core (coverage, pricing, PDF, catalogue),
the agent guarantees that are enforced in code rather than in a prompt — a
deliberately misbehaving model stands in for the real one — the graph's
branch decision and resume path, and the HTTP contract, including that every
bad upload is a 4xx with an actionable message rather than a 500.

```bash
cd client
npm test                              # 21 tests: API contract, wizard progress
```

```bash
OCR_PROVIDER=tesseract node scripts/smoke-ocr.js   # real OCR, ~10s per page
node scripts/make-scan-fixture.js                  # rebuild the scan fixture
```

These need a key, and run the real agents:

```bash
node scripts/smoke-llm.js             # is the key valid and the model reachable
node scripts/smoke-graph.js           # whole graph on a sample, no DB or HTTP

# Force the analyst-confirmation branch by demanding impossible confidence:
CONFIRMATION_THRESHOLD=0.99 node scripts/smoke-graph.js
```

Inside the running stack:

```bash
docker compose exec api node scripts/smoke-graph.js
docker compose exec -e CONFIRMATION_THRESHOLD=0.99 api node scripts/smoke-graph.js
```

---

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness, model id, whether the LLM key is configured |
| `POST` | `/api/auth/login` | Returns a JWT |
| `GET` | `/api/catalog/log-sources` | Available log sources |
| `GET` | `/api/catalog/rules?q=` | Rule catalogue, full-text searchable |
| `GET` / `PUT` | `/api/profile` | Rate card and collected log sources |
| `POST` | `/api/profile/chat` | Natural-language rate changes **and questions** (Input Agent) |
| `POST` | `/api/estimate` | Upload a PDF, run the pipeline, store the result |
| `GET` | `/api/assessments` | Past assessments |
| `GET` | `/api/assessments/:id` | One stored assessment, rendered in full by the history page |
| `POST` | `/api/assessments/:id/confirm` | An analyst's ruling on a pending run |

`POST /api/estimate` accepts flags for running the pipeline in reduced modes:
`?infer=false` (stated techniques only, no LLM inference), `?adjudicate=false`,
`?narrate=false`, `?autoConfirm=true`.

`POST /api/assessments/:id/confirm` takes `{ "confirmedTechniqueIds": [...] }`
and **resumes** the stored run: it prices the techniques the analyst ticked,
drops the ones they did not, and never re-uploads the PDF or re-runs detection.
Only ids that run actually asked about are accepted, so a stale or hand-made
request cannot inject a technique into a quote. Confirming a run that is not
pending is a `409`.

Upload failures are reported as client errors with an actionable message, never
as a 500:

| Condition | Status | Code |
| --- | --- | --- |
| Not a PDF | 400 | — |
| Larger than `UPLOAD_MAX_MB` | 400 | — |
| Corrupt, truncated or encrypted PDF | 422 | `UNREADABLE_PDF` |
| Scan with no text layer | 422 | `IMAGE_ONLY_PDF` |
| Rate card incomplete | 400 | — |
| `OPENROUTER_API_KEY` not set | 503 | — |

---

## Data

| Path | Contents |
| --- | --- |
| `data/mitre/techniques.json` | 115 ATT&CK techniques (id, name, tactics, description) |
| `data/rules/rule-catalog.json` | 45 synthetic Sigma-style detection rules, 15 log sources |
| `data/samples/` | Two public CISA advisories used as test input |

**The rule catalogue is synthetic.** It contains no customer content, by design:
this repository is shared, and a real detection inventory is sensitive. The
shape mirrors Sigma — technique tags, a required log source, a status — so
pointing the system at a real inventory is a data-loading change, not a code
change.

---

## Model choice affects accuracy

The default `openai/gpt-4o-mini` is cheap and fast, and the constrained-candidate
design stops it inventing technique ids — it may only choose from the bundled
115. But it is a weak ATT&CK mapper on its own: asked in isolation which
technique covers deleting volume shadow copies before encryption, it answered
`T1561.001` (Disk Content Wipe) rather than `T1490` (Inhibit System Recovery).
Inside the pipeline that class of error is filtered, because an id outside the
candidate list is dropped.

Because inference is a model judgement, the inferred set varies slightly between
runs even at temperature 0.1. Observed on the Black Basta sample: 7–10 inferred
techniques, coverage between 68.4% and 71.9%. The **stated**-technique path is
fully deterministic, which is why the figures in the table at the top of this
file come from `scripts/preview-coverage.js` rather than from a live run. Set
`?infer=false` for a reproducible, stated-only assessment.

For better mapping quality, point `OPENROUTER_MODEL` at a stronger model.
`CONFIRMATION_THRESHOLD` controls how much inference is allowed through without
a human agreeing to it.

## Known limitations

- **OCR is off by default.** `OCR_PROVIDER=none` rejects an image-only PDF with
  an explanatory 422 rather than silently estimating from nothing. Both sample
  advisories carry a proper text layer (~2,300 characters per page), so OCR is
  not on the critical path, and it costs roughly ten seconds a page plus a
  language-data download. `OCR_PROVIDER=tesseract` turns it on: measured on
  `test/fixtures/scanned-advisory.pdf` — a real advisory page flattened to a
  JPEG with no text layer at all — it recovers about 3,000 characters from a
  page that otherwise yields zero. Its dependencies are optional and the
  published image omits them, so enabling OCR in a container means rebuilding
  without `--omit=optional`; an install without them behaves exactly as it did
  before, and says so rather than failing obscurely.
- **The semantic coverage pass is off by default.** `EMBEDDINGS_PROVIDER=none`.
  The local sentence-transformer provider needs the Visual C++ runtime on
  Windows; the lexical fallback was measured and does not reliably separate
  related from unrelated rule text, so it is not trusted silently. Partial
  coverage is decided by technique-tag matching plus LLM adjudication instead.
- **The technique list is a curated 115-technique subset**, not all of ATT&CK.
  It covers 49 of 49 technique ids cited by the two sample advisories, but an
  unusual report may cite something outside it. Unmapped ids are surfaced rather
  than dropped.
- Rule status and log-source coverage are configured, not discovered. A
  production deployment would sync them from the SIEM.

---

## Deployment

Both images are published on Docker Hub, so the stack runs without building
anything locally:

| Image | Size |
| --- | --- |
| [`captainraz/soc-coverage-estimator-api:1.1.0`](https://hub.docker.com/r/captainraz/soc-coverage-estimator-api) | 363 MB |
| [`captainraz/soc-coverage-estimator-client:1.1.0`](https://hub.docker.com/r/captainraz/soc-coverage-estimator-client) | 74 MB |

```bash
cp .env.example .env          # add your OPENROUTER_API_KEY
docker compose pull
docker compose up -d          # no --build needed
```

Verified from a clean machine state: local images deleted, pulled from the
registry, seeded and served a full assessment.

To publish under a different namespace:

```bash
export DOCKERHUB_USER=<your-dockerhub-username>
docker compose build
docker compose push
```

## Repository layout

```
data/          reference data and sample reports
server/
  src/
    agents/    the five agents
    graph/     LangGraph orchestration, full run and resume
    lib/       deterministic coverage, pricing, PDF, OCR, catalogue
    llm/       OpenRouter model access, optional embeddings
    db/        schema, pool, seed
    routes/    HTTP API
  scripts/     verification scripts
  test/        unit and HTTP tests, plus the scanned-PDF fixture
client/        React + TypeScript + Vite front end
```
