# Payment Classifier

A personal finance tool that uses an AI agent to attribute American Express transactions to an owner — **Alex**, **Sam**, or **Shared** — based on historical patterns and spending rules.

> **Status: demo / portfolio project.** It is designed to run locally. There is no authentication on the agent API, and `uv run start` binds the agent to all interfaces with auto-reload (the Docker Compose ports are published on `127.0.0.1` only), so do not deploy it to the public internet as-is. It is not affiliated with or endorsed by American Express; it only reads statement files you export yourself. "Alex" and "Sam" are placeholder names, and the spending rules in the agent's system prompt (`apps/agent/src/agent/agent.py`) are examples to adapt to your own household.

![Classifier view: uploaded statement with an owner badge on each row](docs/screenshots/classifier.png)

![Report view: settlement table, per-owner totals, and itemized spend](docs/screenshots/report.png)

*Screenshots use the synthetic data in [`samples/`](samples/); the owner assignments shown are illustrative.*

## What it does

1. **Upload** a CSV or XLSX statement exported from American Express
2. **Classify** — a LangGraph agent backed by Claude queries a Postgres database of past transactions, applies spending rules, and attributes each row to an owner
3. **Review** the results in a table with confidence indicators and agent reasoning
4. **Report** — a settlement tab calculates how much each person owes based on their individual spend plus a proportional share of shared expenses, with editable income fields for dynamic recalculation
5. **Download** a formatted XLSX workbook with classified rows and a settlement summary
6. **Save** classified rows back to the database to improve future classifications

## Architecture

```
payment-classifier/
├── apps/
│   ├── agent/          # FastAPI + LangGraph agent (Python)
│   └── web/            # React + Vite frontend (JavaScript)
├── db/
│   └── init.sql        # Postgres schema and indexes
├── docker-compose.yml  # Full stack: db + agent + web + Phoenix
└── .pre-commit-config.yaml
```

### System overview

```mermaid
flowchart LR
    user([User's browser])

    subgraph web["web · React + Vite · nginx"]
        ui["Upload, review,<br/>report and XLSX export"]
    end

    subgraph agent["agent · FastAPI + LangGraph"]
        api["POST /classify<br/>POST /insert"]
        classifier["Classifier agent<br/>(max 5 rows in parallel)"]
    end

    db[("Postgres 16<br/>payments history")]
    claude["Anthropic API<br/>Claude"]
    phoenix["Arize Phoenix<br/>traces"]

    user -->|"CSV / XLSX"| ui
    ui -->|"/api proxy"| api
    api --> classifier
    classifier -->|"reasoning + tool calls"| claude
    classifier -->|"history lookups"| db
    api -->|"upsert classified rows"| db
    classifier -.->|"OTLP :4317"| phoenix
    user -.->|"UI :6006"| phoenix
```

### How the agent classifies a row

Each row runs through a small LangGraph loop. Claude decides which history lookups to make, the tools query Postgres, and the loop ends with a structured answer.

```mermaid
flowchart TD
    start([Transaction row]) --> analyse["analyse_row<br/>Claude decides what to check"]
    analyse --> cond{"Tool call<br/>requested?"}
    cond -->|yes| tools["tools<br/>lookup_by_description<br/>lookup_by_statement_name<br/>lookup_by_address<br/>explore_owners_by_category<br/>get_day_of_week"]
    tools --> analyse
    cond -->|no| format["format_response<br/>owner + confidence + reasoning"]
    format --> done([Alex / Sam / Shared])
```

| Service | Tech | Port |
|---|---|---|
| Web app | React + Vite | `3000` (Docker) / `5173` (dev) |
| Agent API | FastAPI + LangGraph | `8000` |
| Database | Postgres 16 | `5432` |
| Tracing | Arize Phoenix | `6006` (UI) / `4317` (OTLP) |

The agent uses five tools to research each transaction before making a classification: `lookup_by_description`, `lookup_by_statement_name`, `lookup_by_address`, `explore_owners_by_category`, and `get_day_of_week`. See [apps/agent/README.md](apps/agent/README.md) for details.

---

## Quick start (Docker)

The fastest way to run the full stack:

```bash
# 1. Copy and fill in your Anthropic API key
cp .env.example .env
# Edit .env and set ANTHROPIC_API_KEY=sk-ant-...

# 2. Start all services
docker compose up --build

# 3. Open the app
open http://localhost:3000

# Phoenix tracing UI (optional)
open http://localhost:6006
```

All four services start together. The database is initialised automatically from `db/init.sql` on first run. Data persists in a named Docker volume (`postgres_data`).

---

## Local development

Run the agent and web app directly on your machine, with only the database and Phoenix in Docker.

### Prerequisites

- [uv](https://docs.astral.sh/uv/) — Python package manager
- Node.js 18+ and npm

### 1. Start backing services

```bash
docker compose up db phoenix
```

### 2. Agent service

```bash
cd apps/agent
cp .env.example .env    # add ANTHROPIC_API_KEY and DATABASE_URL
uv sync
uv run start            # http://localhost:8000
```

### 3. Web app

```bash
cd apps/web
npm install
npm run dev             # http://localhost:5173 (proxies /api to the agent on :8000)
```

---

## How to use the app

### Try it with sample data

No statement handy? [`samples/sample_statement.csv`](samples/sample_statement.csv) is a small synthetic Amex-style export. To give the agent some history to learn from, load the matching synthetic transactions after the stack is up:

```bash
docker compose exec -T db psql -U payments -d payments < samples/seed_history.sql
```

Then upload `samples/sample_statement.csv` in the app.

### Classify a statement

1. Export a statement from American Express as CSV or XLSX
2. Open the app and drag the file onto the upload area (or click to browse)
3. The app validates the file and streams rows to the agent for classification
4. Each row shows a badge — **Alex**, **Sam**, or **Shared** — with a confidence level and the agent's reasoning on hover

### Review and correct

- Rows that failed to classify are shown in a collapsible error panel
- Re-upload the same file after fixing issues — duplicate References are updated, not duplicated

### Report tab

- Switch to **Report** once classification is complete
- The settlement table shows each person's total spend, income, percentage share, and amount owed
- Click the pencil icon next to any income value to edit it — the percentages and owed amounts recalculate immediately
- Click **Download Results** to export an XLSX workbook with two sheets: classified rows and the settlement summary

### Save to database

- Click **Insert to DB** on the classifier page to persist the classified rows
- Rows are upserted by `Reference` — re-inserting a corrected classification updates the existing row rather than creating a duplicate
- Saved rows are used by the agent as historical evidence for future classifications

---

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | Yes | API key for Claude (get one at console.anthropic.com) |
| `DATABASE_URL` | Agent only | Postgres connection string — set automatically in Docker |
| `CORS_ORIGINS` | Agent only | Allowed origins (default: `http://localhost:5173`) |
| `PHOENIX_COLLECTOR_ENDPOINT` | Agent only | OTLP endpoint for tracing (default: `http://localhost:4317`) |

---

## Pre-commit hooks

Quality checks run automatically on every `git commit`. Install once after cloning:

```bash
uv tool install pre-commit
pre-commit install
```

Hooks run only for the files that are staged:

| Hook | Scope | Check |
|---|---|---|
| `agent: ruff lint` | `apps/agent/**` | Python linting |
| `agent: black format check` | `apps/agent/**` | Python formatting |
| `agent: bandit security scan` | `apps/agent/**` | Python security scan |
| `agent: pytest (unit + trajectory)` | `apps/agent/**` | fast unit and trajectory tests |
| `web: eslint` | `apps/web/**` | JS linting |
| `web: prettier format check` | `apps/web/**` | JS formatting |
| `web: vitest` | `apps/web/**` | fast unit tests |
| `web: npm audit` | `apps/web/package*.json` | Dependency CVE scan |

### Running hooks without committing

```bash
pre-commit run --all-files          # run every hook against every file
pre-commit run                      # run only against currently staged files
pre-commit run pytest-agent         # run a single hook by ID
pre-commit run --files apps/agent/src/agent/main.py   # run against a specific file
```

To skip hooks for a work-in-progress commit:

```bash
git commit --no-verify -m "wip"
```

> **Note:** If `pre-commit` isn't on your PATH after installing, either use the full path (`~/.local/bin/pre-commit run --all-files`) or add `$HOME/.local/bin` to your shell permanently:
> ```bash
> echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc
> ```

---

## Testing

### Agent (Python)

```bash
cd apps/agent

# Unit tests + trajectory evals (no LLM calls, ~1s)
uv run pytest -m "not eval"

# Accuracy evals against real Claude (reads ANTHROPIC_API_KEY from .env)
uv run pytest -m eval evals/test_accuracy.py -v
```

### Web (JavaScript)

```bash
cd apps/web

npm run test:run    # single pass
npm test            # watch mode
```

---

## Known issues

- `npm audit` reports six moderate advisories, all transitive dependencies of `exceljs` (used to write the XLSX download). They are not exploitable here because the app only writes workbooks in the browser and never extracts archives, but the cleanest fix is to replace `exceljs`. CI fails only on high-severity findings.

## Migrating existing data

If you ran an earlier version of this project with different owner names, update the saved history so the agent's evidence matches the current owners:

```sql
UPDATE payments SET "Owner" = CASE "Owner"
  WHEN '<old name for Alex>' THEN 'Alex'
  WHEN '<old name for Sam>' THEN 'Sam'
  ELSE "Owner" END;
```

## License

[MIT](LICENSE)

## Further reading

- [apps/agent/README.md](apps/agent/README.md) — API reference, agent tools, eval suite details
- [apps/web/README.md](apps/web/README.md) — frontend scripts, test coverage, code structure
