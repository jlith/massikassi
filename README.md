# Massikassi

Share costs with a group. Write down who paid what, and Massikassi works out who owes whom. There are no accounts: an event is reached through its link.

This is a rebuild of the original massikassi app (kept for reference in [`legacy/`](legacy/)) on a modern stack that will run on Azure:

| Part | Technology | Azure target (later) |
| --- | --- | --- |
| Web app | React 19 + TypeScript + Vite (`web/`) | Static Web Apps, Free plan |
| API | Azure Functions, Node.js 22, TypeScript (`api/`) | Managed functions in the same Static Web App |
| Database | Azure Cosmos DB for NoSQL, one document per event | Cosmos DB free tier |
| Email | Azure Communication Services (optional) | ACS Email |
| Cost-sharing logic | Shared TypeScript module (`shared/`) | Used by both the API and the web app |

## Run it locally

### What you need

- [Node.js 22](https://nodejs.org/) (LTS)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or another Docker engine) for the Cosmos DB emulator
- [Azure Functions Core Tools v4](https://learn.microsoft.com/azure/azure-functions/functions-run-local), which gives you the `func` command:
  - macOS: `brew tap azure/functions && brew install azure-functions-core-tools@4`
  - Windows: `winget install Microsoft.Azure.FunctionsCoreTools`
  - Any OS: `npm install -g azure-functions-core-tools@4`

The Static Web Apps CLI is installed with the project, so you don't need to install it globally.

### First time

```bash
npm run install:all                                       # installs the root, api/ and web/ packages
cp api/local.settings.example.json api/local.settings.json  # local settings for the API
npm run cosmos                                            # starts the Cosmos DB emulator in Docker
```

The emulator takes a few seconds to start. It's ready when <http://localhost:8080/ready> answers. Its Data Explorer is at <http://localhost:1234>.

The settings file points the API at the emulator with the emulator's well-known public key, which isn't a secret. The API creates the `massikassi` database and `events` container on first use.

### Every time

```bash
npm run cosmos   # if the emulator isn't already running
npm run dev
```

Then open **<http://localhost:4280>**.

`npm run dev` starts four things side by side:

- esbuild, which rebuilds the API into `api/dist` when you change it
- the Functions host (`func start`) on port 7071
- the Vite dev server on port 5173, with hot reload
- the Static Web Apps CLI on port 4280, which serves both under one address, the same way Azure will

Stop everything with Ctrl+C. Stop the emulator with `docker compose stop`. Your data is kept in a Docker volume between restarts, and `docker compose down -v` deletes it.

### Without Docker or Core Tools

To try the app quickly, run the API on a small stand-in for the Functions host that keeps data in memory:

```bash
STORAGE=memory npm run dev:lite      # macOS / Linux
```

On Windows PowerShell, run `$env:STORAGE="memory"; npm run dev:lite`. Then open <http://localhost:5173>. Data is lost when you stop it.

## Tests

```bash
npm test                                         # all unit and API tests
COSMOS_ENDPOINT=http://localhost:8081 npm test   # also runs the Cosmos DB tests against the emulator
npm run typecheck
```

## The cost-sharing algorithms

The way payments are divided and debts are settled has been fine-tuned over time. **Don't change the results without the product owner's approval.**

- [`shared/src/costSharing.ts`](shared/src/costSharing.ts) is a line-by-line port of `dividePayment` from `legacy/server/db.js` and `resolve` from `legacy/public/js/utils.js`.
- [`shared/test/legacyParity.test.ts`](shared/test/legacyParity.test.ts) runs the original legacy JavaScript, unmodified, side by side with the port on tens of thousands of generated events and requires identical results.
- [`shared/test/costSharing.test.ts`](shared/test/costSharing.test.ts) pins concrete examples.

Approved changes from the legacy behaviour:

- **2026-12-08:** amounts are rounded to whole cents instead of truncated. The old code split 19.99 as 19.98, because 19.99 × 100 is 1998.9999… in floating point.

How it works:

1. **Dividing a payment.** The amount is rounded to whole cents and divided evenly between the payers (each gets a positive due) and between the people sharing it (each gets a negative due). Leftover cents go one at a time to the first people in the event's participant order.
2. **Settling up.** All dues are added up per person. Then the person who owes the most pays the person who is owed the most, and so on, until everyone is even.

## How it's built

```
shared/   cost-sharing algorithms and the event model (used by api/ and web/)
api/      Azure Functions HTTP API
web/      React single-page app
legacy/   the original app, for reference only (it is not run)
```

### Data

Each event is a single Cosmos DB document whose `id`, and partition key, is the event code. The document holds the event's people and payments. Each payment keeps the dues it was divided into when it was saved, like the original app did. Updates use the document's ETag, so two people saving at the same moment don't overwrite each other.

### API

All routes are under `/api` and return the whole updated event as JSON.

| Method | Route | Does |
| --- | --- | --- |
| POST | `/events` | Create an event `{ name, creatorName, email? }` |
| GET | `/events/{code}` | Get an event |
| PATCH | `/events/{code}` | Rename it `{ name }` |
| POST | `/events/{code}/participants` | Add a person `{ name }` |
| PATCH / DELETE | `/events/{code}/participants/{id}` | Rename a person, or remove one who isn't in any payment |
| POST | `/events/{code}/payments` | Add a payment `{ description, amount, payerIds, sharerIds, created? }` |
| PUT / DELETE | `/events/{code}/payments/{id}` | Edit or delete a payment |

### Security choices

- Event codes are 128-bit random values (22 characters), so links can't be guessed. The original codes were 3–4 characters.
- The web app gets its data as JSON from the API and React escapes everything it renders, so event data is never inlined into HTML.
- There are no cookies or sessions, so there is no cookie secret.
- In Azure, `web/staticwebapp.config.json` adds a strict Content Security Policy and `Referrer-Policy: no-referrer`, which keeps event links out of other sites' logs.
- Anyone with an event's link can view and edit it. That is the product's access model.

### Settings (`api/local.settings.json`)

| Setting | Purpose |
| --- | --- |
| `STORAGE` | `cosmos` (default) or `memory` |
| `COSMOS_ENDPOINT`, `COSMOS_KEY` | Cosmos DB account |
| `COSMOS_DATABASE`, `COSMOS_CONTAINER` | Defaults `massikassi` and `events` |
| `COSMOS_CREATE_IF_MISSING` | `true` creates the database and container on first use (for local development) |
| `ACS_CONNECTION_STRING`, `EMAIL_SENDER` | Azure Communication Services Email. If they are empty, emails are written to the API log instead of being sent |
| `APP_BASE_URL` | Base address used in links in emails |
