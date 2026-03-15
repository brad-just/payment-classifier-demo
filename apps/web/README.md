# Payment Classifier — Web App

React + Vite frontend for uploading, classifying, and reporting on payment transactions.

## Features

- Upload CSV or XLSX files exported from American Express
- Stream classification results from the agent service in real time
- Report tab with settlement table, editable income fields, and downloadable XLSX export
- Insert classified rows into the Postgres database

## Setup

```bash
npm install
npm run dev     # starts on http://localhost:5173
```

The app expects the agent service running at `http://localhost:8000`. See [apps/agent/README.md](../agent/README.md) for setup.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start dev server with HMR |
| `npm run build` | Production build |
| `npm run preview` | Preview production build locally |
| `npm test` | Run tests in watch mode |
| `npm run test:run` | Run tests once (CI mode) |
| `npm run lint` | Lint with ESLint |
| `npm run lint:fix` | Lint and auto-fix |
| `npm run format` | Format with Prettier |
| `npm run format:check` | Check formatting (no writes, safe for CI) |
| `npm audit` | Scan dependencies for known CVEs |

## Development

### Install dependencies

```bash
npm install
```

### Linting

ESLint is configured with `react-hooks`, `react-refresh`, and `eslint-plugin-security` rules.

```bash
npm run lint           # lint
npm run lint:fix       # lint + auto-fix
```

### Formatting

Prettier is configured in [.prettierrc](.prettierrc). ESLint formatting rules that conflict with Prettier are disabled via `eslint-config-prettier`.

```bash
npm run format         # format all files in src/
npm run format:check   # check only (no writes, safe for CI)
```

### Security scanning

```bash
npm audit              # scan dependencies for known CVEs (built-in npm)
npm run lint           # eslint-plugin-security catches unsafe patterns in source
                       # (eval use, object injection, unsafe regex, etc.)
```

**Other scanners worth adding later:**

| Tool | What it scans |
|---|---|
| [retire.js](https://retirejs.github.io/) | Known vulnerable JS libraries (alternative to npm audit) |
| [trivy](https://trivy.dev) | Docker image + OS packages — good to add in CI |
| [snyk](https://snyk.io) | Deps + source — more powerful, requires account |

## Tests

The test suite uses **Vitest** with **React Testing Library** and **jsdom**. All tests are fast and deterministic — no network calls, no real file I/O.

```bash
npm test           # watch mode
npm run test:run   # single pass (CI)
```

### Test files

| File | What it covers |
|---|---|
| `src/__tests__/utils.test.js` | Pure utility functions — `isValidDate`, `isValidAmount`, `normalizeKey`, `normalizeData`, `validateData`, `buildReport`, `computeSettlement`, `fmt`, `pct` (51 tests) |
| `src/__tests__/fetchWithRetry.test.js` | `fetchWithRetry` — success, retry on 500, exhausted retries, AbortError passthrough, exponential backoff (6 tests) |
| `src/__tests__/session.test.js` | `loadSession` / `saveSession` — localStorage serialisation, pending→error recovery on restore, corrupt JSON, quota errors (8 tests) |
| `src/__tests__/OwnerBadge.test.jsx` | `OwnerBadge` component — spinner, error badge, owner name with correct CSS class, confidence tooltip (8 tests) |
| `src/__tests__/RowErrorPanel.test.jsx` | `RowErrorPanel` component — empty state, error count, collapse/expand, row number and description, fallback text (8 tests) |
| `src/__tests__/Report.test.jsx` | `Report` component — empty state, pending notice, settlement table, editable income, download button (XLSX mocked), summary cards (16 tests) |

### Mocking strategy

- **`fetch`** — stubbed with `vi.stubGlobal` and fake timers for retry/backoff tests
- **`localStorage`** — used directly via jsdom; `vi.spyOn(Storage.prototype, 'setItem')` for quota error simulation
- **`xlsx`** — fully mocked with `vi.mock('xlsx', ...)` so `writeFile` never touches the filesystem

## Code structure

```
src/
  App.jsx          ← main app component; imports all pure functions from utils.js
  utils.js         ← pure functions and helpers (all named exports, fully testable)
  App.css
  __tests__/
    setup.js       ← imports @testing-library/jest-dom matchers
    utils.test.js
    fetchWithRetry.test.js
    session.test.js
    OwnerBadge.test.jsx
    RowErrorPanel.test.jsx
    Report.test.jsx
```
