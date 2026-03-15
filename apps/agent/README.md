# Payment Classifier — Agent Service

FastAPI service hosting a LangGraph agent that attributes payment transactions to an owner: **Alex**, **Sam**, or **Shared**.

## How it works

Each payment row is processed by a LangGraph agent that queries a Postgres database of past transactions to find historical ownership patterns, then uses Claude to make a final attribution decision.

The `/classify` endpoint accepts a batch of rows and classifies all of them concurrently (up to 5 at a time to stay within API rate limits), returning the full list of results when all rows are done.

### Agent tools

| Tool | Description |
|---|---|
| `lookup_by_description` | Find past rows with a similar transaction description |
| `lookup_by_statement_name` | Find past rows by the name on the statement |
| `lookup_by_address` | Find past rows by merchant address |
| `explore_owners_by_category` | Summarise owner distribution for a spending category |
| `get_day_of_week` | Return the day of the week for a date — used to distinguish weekday (individual) from weekend (shared) expenses |

## Setup

```bash
cp .env.example .env   # add ANTHROPIC_API_KEY and DATABASE_URL
uv sync
uv run start           # starts on http://localhost:8000
```

## API

### `GET /health`
Returns `{ "status": "ok" }`.

### `POST /classify`
Classifies all rows concurrently and returns the full result list. At most 5 rows run simultaneously.

**Request**
```json
{
  "rows": [
    {
      "Date": "2024-01-15",
      "Description": "GITHUB",
      "Amount": 4.0,
      "Category": "Subscriptions & Software"
    }
  ]
}
```

**Response** — `200 OK`, array of classification results (one per input row):
```json
[
  {
    "row_index": 0,
    "original_category": "Subscriptions & Software",
    "suggested_category": "Sam",
    "confidence": "high",
    "reasoning": "GitHub is consistently attributed to Sam in past transactions."
  }
]
```

If a single row fails to classify, it is returned with `suggested_category: "Shared"`, `confidence: "low"`, and a `reasoning` string describing the error — the rest of the batch is unaffected.

### `POST /insert`
Inserts classified rows into the database. On a duplicate `Reference`, updates `Owner` and `updated_ts` in place.

**Request**
```json
{
  "rows": [
    {
      "row": { "Date": "2024-01-15", "Description": "GITHUB", "Reference": "REF-001", ... },
      "owner": "Sam"
    }
  ]
}
```

**Response** — `200 OK`:
```json
{ "inserted": 1, "skipped": 0 }
```

## Development

### Install dev dependencies

```bash
uv sync --dev
```

### Tests

The test suite has two layers:

**Unit tests** (`tests/`) — deterministic, no LLM or DB calls. Always run in CI.

```bash
uv run pytest tests/                 # unit tests only
```

| File | What it covers |
|---|---|
| `tests/test_models.py` | Pydantic model validation (23 tests) |
| `tests/test_tools.py` | Agent tool functions with mocked DB (22 tests) |
| `tests/test_db.py` | DB functions with mocked asyncpg pool (9 tests) |
| `tests/test_api.py` | FastAPI endpoints with mocked classify_row / insert_payments (14 tests) |

**Eval suite** (`evals/`) — two tiers for testing agent classification behavior end-to-end.

*Tier 1 — Trajectory tests* (`evals/test_trajectory.py`): LLM mocked with scripted tool call sequences, DB functions return controlled history. Verifies the agent reaches the correct owner and calls the expected tools. Fast, no API calls, always run in CI.

```bash
uv run pytest evals/test_trajectory.py -v
```

*Tier 2 — Accuracy evals* (`evals/test_accuracy.py`): Real Claude API calls against a 20-case golden dataset (`evals/fixtures/golden.json`). DB functions are mocked to return controlled history. Target ≥ 85% accuracy. Run manually or in a separate slow CI job.

```bash
uv run pytest -m eval evals/test_accuracy.py -v   # uses ANTHROPIC_API_KEY from .env
```

**Run everything except accuracy evals (default CI):**

```bash
uv run pytest -m "not eval"          # 81 tests, ~1s, no API calls
```

### Linting & formatting

```bash
uv run ruff check src/               # lint
uv run ruff check --fix src/         # lint + auto-fix
uv run black src/                    # format
uv run black --check src/            # format check (no writes, safe for CI)
```

### Security scanning

```bash
uv run bandit -r src/                # scan source for security issues
uv run pip-audit                     # scan dependencies for known CVEs
```

**Other scanners worth adding later:**

| Tool | What it scans |
|---|---|
| [semgrep](https://semgrep.dev) | Source code — broader OWASP ruleset |
| [trivy](https://trivy.dev) | Docker image + OS packages — good to add in CI |

## Environment variables

| Variable | Description |
|---|---|
| `ANTHROPIC_API_KEY` | Anthropic API key for Claude |
| `DATABASE_URL` | Postgres connection string, e.g. `postgresql://user:pass@localhost:5432/payments` |
| `CORS_ORIGINS` | Comma-separated allowed origins (default: `http://localhost:5173`) |
