# Payment Classifier — Agent Service

FastAPI service hosting a LangGraph agent that attributes payment transactions to an owner: **Alex**, **Sam**, or **Shared**.

## How it works

Each payment row is processed by a LangGraph agent that queries a Postgres database of past transactions to find historical ownership patterns, then uses Claude to make a final attribution decision.

The `/classify` endpoint accepts a batch of rows and streams results back as Server-Sent Events — one result per row as it completes, rather than waiting for the full batch.

### Agent tools

| Tool | Description |
|---|---|
| `lookup_by_description` | Find past rows with a similar transaction description |
| `lookup_by_statement_name` | Find past rows by the name on the statement |
| `lookup_by_address` | Find past rows by merchant address |
| `explore_owners_by_category` | Summarise owner distribution for a spending category |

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
Accepts a JSON body and streams classification results as SSE.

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

**SSE events**

`event: result` — emitted for each row as it is classified:
```json
{
  "row_index": 0,
  "original_category": "Subscriptions & Software",
  "suggested_category": "Sam",
  "confidence": "high",
  "reasoning": "GitHub is consistently attributed to Sam in past transactions."
}
```

`event: error` — emitted if a single row fails:
```json
{ "row_index": 1, "error": "..." }
```

`event: done` — emitted once all rows are processed:
```json
{ "done": true }
```

## Environment variables

| Variable | Description |
|---|---|
| `ANTHROPIC_API_KEY` | Anthropic API key for Claude |
| `DATABASE_URL` | Postgres connection string, e.g. `postgresql://user:pass@localhost:5432/payments` |
| `CORS_ORIGINS` | Comma-separated allowed origins (default: `http://localhost:5173`) |
