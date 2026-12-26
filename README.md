# MASSIKASSI

Share costs with a group. Write down who paid what, and MASSIKASSI works out who owes whom. There are no accounts: an event is reached through its link.

This is a rebuild of the original massikassi app (kept for reference in [`legacy/`](legacy/)) on a modern stack that will run on Azure:

| Part | Technology | Azure target (later) |
| --- | --- | --- |
| Web app | React 19 + TypeScript + Vite (`web/`) | Static Web Apps, Free plan |
| API | Azure Functions, Node.js 22, TypeScript (`api/`) | Managed functions in the same Static Web App |
| Database | Azure Cosmos DB for NoSQL, one document per event | Cosmos DB free tier |
| Email | Invite email to the event's creator (written to the API log locally) | Azure Communication Services Email |
| Cost-sharing logic | Shared TypeScript module (`shared/`) | Used by both the API and the web app |

## Run it locally

### What you need

- [Node.js 22](https://nodejs.org/) (LTS)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or another Docker engine) for the Cosmos DB emulator
- [Azure Functions Core Tools v4](https://learn.microsoft.com/azure/azure-functions/functions-run-local), which gives you the `func` command:
  - macOS: `brew tap azure/functions && brew install azure-functions-core-tools@4`
  - Windows: `winget install Microsoft.Azure.FunctionsCoreTools`
  - Any OS: `npm install -g azure-functions-core-tools@4`

### First time

```bash
npm run install:all   # installs the root, api/ and web/ packages and creates api/local.settings.json
npm run cosmos        # starts the Cosmos DB emulator in Docker
```

The emulator takes a few seconds to start. It's ready when <http://localhost:8080/ready> answers. Its Data Explorer is at <http://localhost:1234>.

`api/local.settings.json` is the Functions host's local settings file. It isn't committed, so it's created from `api/local.settings.example.json` the first time you run `install:all` or `dev`, and your own edits to it are kept. It points the API at the emulator with the emulator's well-known public key, which isn't a secret. The API creates the `massikassi` database and `events` container on first use.

### Every time

```bash
npm run cosmos   # if the emulator isn't already running
npm run dev
```

Then open **<http://localhost:5173>**.

`npm run dev` starts three things side by side:

- the TypeScript compiler in watch mode, which rebuilds the API into `api/dist` when you change it
- the Functions host (`func start`) on port 7071
- the Vite dev server on port 5173, which serves the web app and forwards `/api` calls to the Functions host

Stop everything with Ctrl+C. Stop the emulator with `docker compose stop`. Your data is kept in a Docker volume between restarts, and `docker compose down -v` deletes it.

### Without Docker or Core Tools

To try the app quickly, run the API on a small stand-in for the Functions host that keeps data in memory:

```bash
npm run dev:lite
```

Then open <http://localhost:5173>. Data is lost when you stop it.

### Optional: the Static Web Apps emulator

Azure Static Web Apps serves the web app and the API under one address. To try that routing locally, keep `npm run dev` running and run `npm run dev:swa` in a second terminal, then open <http://localhost:4280>. It downloads the SWA CLI on first use. The SWA CLI isn't a project dependency, because it pulls in hundreds of packages, some of them deprecated.

## Tests

```bash
npm test                                         # all unit and API tests
COSMOS_ENDPOINT=http://localhost:8081 npm test   # also runs the Cosmos DB tests against the emulator
npm run typecheck
```

GitHub Actions runs `npm test` before every deployment, both for pull request previews and for `master`. If a test fails, nothing is deployed. The Cosmos DB tests are skipped there, because they need the emulator.

## The cost-sharing algorithms

The way payments are divided and debts are settled has been fine-tuned over time. **Don't change the results without the product owner's approval.**

- [`shared/src/costSharing.ts`](shared/src/costSharing.ts) is a line-by-line port of `dividePayment` from `legacy/server/db.js` and `resolve` from `legacy/public/js/utils.js`.
- [`shared/test/legacyParity.test.ts`](shared/test/legacyParity.test.ts) runs the original legacy JavaScript, unmodified, side by side with the port on tens of thousands of generated events and requires identical results.
- [`shared/test/costSharing.test.ts`](shared/test/costSharing.test.ts) pins concrete examples.

Approved changes from the legacy behaviour:

- **2026-12-08:** amounts are rounded to whole cents instead of truncated. The old code split 19.99 as 19.98, because 19.99 × 100 is 1998.9999… in floating point.
- **2026-12-09:** per-person balances are rounded to whole cents instead of truncated, so a balance always matches the "who pays whom" lines. The old code could show 0.29 as 0.28.
- **2026-12-09:** shares can be set by hand per person (custom split).
- **2026-12-09:** amounts can be negative, for money received such as a refund or a loan from the group. A negative amount is divided like the same positive amount with every sign flipped, so −10 between three is 3.34 + 3.33 + 3.33. The old division, never used with negative amounts, would have given 3.34 to everyone. Positive amounts are divided exactly as before.

How it works:

1. **Dividing a payment.** The amount is rounded to whole cents and divided evenly between the payers (each gets a positive due) and between the people sharing it (each gets a negative due). Leftover cents go one at a time to the first people in the event's participant order. (That is the order people were added. The UI lists people alphabetically, but only for display: the algorithms always get the stored order.)
   If the user adjusts the shares by hand, those exact amounts are stored instead. They must add up to the amount, and payers still split what they paid as above.
   A negative amount (a refund, or a loan from the group) works the same way with the signs reversed: whoever received it gets a negative due and the people sharing it get positive dues. Custom shares of a negative amount must all be negative or zero. In the form, the +/− button in front of the amount switches its sign, because phone number pads have no minus key. Shares are typed without a sign.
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

Cosmos DB documents can be at most 2 MB. An event can have at most 50 people, and a change that would make the document bigger than 1.8 MB is refused with "This event is full". Each person in an expense takes about 86 bytes, so an event of 20 people who share every expense fits about 900 expenses.

### API

All routes are under `/api` and return the whole updated event as JSON.

| Method | Route | Does |
| --- | --- | --- |
| POST | `/events` | Create an event `{ name, creatorName, email? }` |
| GET | `/events/{code}` | Get an event |
| PATCH | `/events/{code}` | Rename it `{ name }` |
| POST | `/events/{code}/participants` | Add a person `{ name }` |
| PATCH / DELETE | `/events/{code}/participants/{id}` | Rename a person, or remove one who isn't in any payment as payer or sharer (an event keeps at least one person) |
| POST | `/events/{code}/payments` | Add a payment `{ description, amount, payerIds, sharerIds, created? }`, or with `shares: { participantId: amount }` instead of `sharerIds` for a custom split |
| PUT / DELETE | `/events/{code}/payments/{id}` | Edit or delete a payment |
| POST | `/mcp` | MCP endpoint for AI tools, all events (see below) |
| POST | `/mcp/{code}` | MCP endpoint for one event |

### AI tools (MCP)

An AI assistant can read events and add expenses, people and payments, for example from a photo of a receipt after asking who had what. The robot button next to "Share link" shows how:

1. Add MASSIKASSI to the AI tool once, as a custom connector with the address `https://<app>/api/mcp` (in Claude: Settings → Connectors → Add custom connector).
2. Give the assistant an event's link in the chat. Every tool takes an `event` parameter: the event's link (`…/e/<code>`) or its bare code. The server's instructions tell the assistant to ask which event the user means, and that it may remember event names and links, so one connector serves all of the user's events.

The event code is the key, exactly as in the event link. `https://<app>/api/mcp/{code}` still works as a connector for one event; there the `event` parameter is optional.

| Tool | Does (every tool also takes `event`) |
| --- | --- |
| `get_event` | People, balances (everyone, also those at 0), settle-up payments, totals and the newest 200 expenses |
| `add_expense` | `description`, `amount`, `paid_by` (names), and either `shared_by` (names, equal split) or `shares` (`{ name: amount }`, custom split), optional `date` (YYYY-MM-DD) |
| `add_person` | `name` |
| `mark_paid` | `from`, `to`, optional `amount` (defaults to the settle-up amount) and `date`. The same payment as the app's "Mark paid" |

- People are named, not referred to by id. A name matches exactly, or ignoring case and extra spaces when that is unambiguous.
- The tools call the same domain functions as the web app's API, so all division and settling is done by the existing algorithms, and the same checks apply: name and size limits, 50 people, "event is full", the change history and ETag retries. A failed check goes back to the assistant as a tool error it can read and fix.
- A bare date is stored at 12:00 UTC (plus the current minutes and seconds, to keep the order expenses were added in), which shows as that date in every time zone from UTC−11 to UTC+11.
- Custom shares of a negative amount (money received) can be given without a sign, as in the app.
- Transport: Streamable HTTP, answering every POST with a single JSON response, without sessions or server-sent events. That is what Static Web Apps managed functions can serve, and all four tools need. GET and DELETE answer 405.
- Protocol versions: the stateless 2026-07-28 revision (no handshake, version and `Mcp-Method`/`Mcp-Name` headers on every request, `server/discover`) and the `initialize`-based 2025-03-26, 2025-06-18 and 2025-11-25 revisions, on the same address.
- A request with an `Origin` header from another site is refused (403), as the spec requires. AI services call from their servers, without one.
- `/.well-known/*` is kept out of the web app's fallback, so OAuth discovery by MCP clients gets a 404 instead of the app's HTML.
- There is no extra rate limit for MCP: requests from hosted AI tools come from a few shared addresses, so a per-IP limit would block everyone using the same assistant.

### Security choices

- Event codes are 128-bit random values (22 characters), so links can't be guessed. The original codes were 3–4 characters.
- The web app gets its data as JSON from the API and React escapes everything it renders, so event data is never inlined into HTML.
- There are no cookies or sessions, so there is no cookie secret.
- In Azure, `web/staticwebapp.config.json` adds a strict Content Security Policy and `Referrer-Policy: no-referrer`, which keeps event links out of other sites' logs.
- Anyone with an event's link can view and edit it. That is the product's access model.
- Creating events and sending invite emails are limited per IP address (see below), so a script can't fill the database or use the app to send spam.

### Rate limits

Static Web Apps has no built-in rate limiting, so the API counts requests itself. Counters are kept in a second Cosmos container, `ratelimits`, so all Function instances share them. Each counter is one small document per IP address, action and time window, and Cosmos deletes it by TTL when the window ends. IP addresses are stored only as a keyed hash (`RATE_LIMIT_SALT`). An IPv6 address counts as its /64 network, which is what one household or phone usually gets.

| Action | Default limit | When it's reached |
| --- | --- | --- |
| Create an event | 10 per hour and 30 per day per IP | `429 Too Many Requests` with `Retry-After` |
| Send an invite email | 3 per day per IP, and 200 per day in total | The event is created, but the email is skipped |
| Front page status check (Settled on favorites) | 120 per hour per IP, at most 50 events per request | `429`; the front page keeps the stored values |

Invite emails are sent from the Azure-managed domain (`DoNotReply@<id>.azurecomm.net`, shown as "Massikassi") until a custom domain such as massikassi.fi is set up. Azure allows a managed domain only 5 emails a minute and 10 an hour per subscription, and that can't be raised. Beyond it the event is still created, and the failed email is logged. A verified custom domain starts at 30 a minute and 100 an hour and can be raised.

The client IP comes from the first address in `x-forwarded-for`, which Static Web Apps sets. Locally every request comes from the same "unknown" address, so `local.settings.example.json` raises the event limits.

### Number and date format

Amounts and dates are formatted with the browser's language (`navigator.language`). The button next to "Share link" shows the current format (for example `fi` or `en-gb`; a tag whose region is the language's default, like `fi-FI`, is shortened to `fi`). It lists the browser's other languages (`navigator.languages`) to switch to. The choice is kept for a year in a `massikassi_locale` cookie, which holds nothing but the language tag. Amounts can always be typed with a comma or a period.

### Settings (`api/local.settings.json`)

| Setting | Purpose |
| --- | --- |
| `STORAGE` | `cosmos` (default) or `memory` |
| `COSMOS_ENDPOINT`, `COSMOS_KEY` | Cosmos DB account |
| `COSMOS_DATABASE`, `COSMOS_CONTAINER` | Defaults `massikassi` and `events` |
| `COSMOS_CREATE_IF_MISSING` | `true` creates the database and container on first use (for local development) |
| `APP_BASE_URL` | Base address used in links in emails |
| `ACS_CONNECTION_STRING`, `EMAIL_SENDER` | Azure Communication Services connection string and sender address. Without both, invite emails are written to the log instead of sent |
| `RATE_LIMIT_CREATE_PER_HOUR`, `RATE_LIMIT_CREATE_PER_DAY` | Event creation limits per IP (defaults 10 and 30) |
| `RATE_LIMIT_EMAIL_PER_DAY`, `RATE_LIMIT_EMAIL_GLOBAL_PER_DAY` | Invite email limits per IP and in total (defaults 3 and 200) |
| `RATE_LIMIT_STATUS_PER_HOUR` | Front page status checks per IP (default 120; each reads up to 50 favorite events) |
| `RATE_LIMIT_SALT` | Secret used to hash IP addresses. Set a long random value in Azure |

### Themes

The button left of the format button picks the look. **Glass** is the default (frosted panels over drifting pastel light, follows the system's light and dark mode, Outfit font). Others are **Standard** (teal, follows light and dark mode) and **Comic** (greyscale ink drawing with halftone dots and wobbly hand-drawn outlines). The choice is kept for a year in a `massikassi_theme` cookie and applied as `<html data-theme="comic">` (Standard has no attribute). A cookie naming a theme that no longer exists, such as the removed Blueberry, falls back to Glass. Glass is the default, so its stylesheet (`web/src/themes/glass.css`) is imported in `main.tsx` and ships in the main CSS file, which means first-time visitors never see Standard flash first; its font downloads only while Glass is on. All Comic styles live in `web/src/theme-comic.css` and apply only under that attribute, so the standard look is untouched. The shaky outlines come from a small SVG filter (`#rough`) in `web/index.html`. In the Comic theme, a balance's direction is shown by its sign and bar pattern (solid ink for "gets back", hatched for "owes") instead of green and red.

The Comic theme uses two fonts, self-hosted in `web/src/fonts` (latin and latin-ext subsets, about 85 KB together): Bangers for headings and buttons, Patrick Hand for text. Both are under the SIL Open Font License (license files next to them). The browser downloads them only when the Comic theme is on. They are not npm packages.

Two more themes are loaded on demand: **Wizard's tome** (night sky, spellbook pages, potion-bottle balances and small pixel-art props) and **Roguelike** (ASCII frames, `[####....]` balance gauges and monster glyphs). Each has its own stylesheet in `web/src/themes/`, with its pictures next to it (tiny hand-made SVGs, no packages). `theme.ts` imports a stylesheet with a dynamic `import()` only when that theme is chosen, so Vite builds it as a separate file and an unused theme costs no download. The page switches once the stylesheet has arrived; if the download fails it falls back to Glass. None of them puts filters or shadows on list rows, which made long lists slow in Safari before.

## Dependencies

The project keeps its packages to a minimum. These are the direct dependencies and why each one is there.

**Web app (`web/`)**

| Package | Why |
| --- | --- |
| `react`, `react-dom` | The UI framework we agreed on. |
| `vite` | Dev server and production build. It compiles TypeScript and JSX itself, so no React plugin is needed. |
| `typescript`, `@types/react`, `@types/react-dom` | Type checking only. Not shipped to the browser. |

There is no router, UI kit or state library. The app has two pages, and plain React and CSS cover it.

**API (`api/`)**

| Package | Why |
| --- | --- |
| `@azure/functions` | Required to write Azure Functions in Node.js. |
| `@azure/cosmos` | The official Cosmos DB client. It handles authentication, retries and ETag concurrency. |
| `@azure/communication-email` | The official Azure Communication Services Email client, for invite emails. The REST API needs HMAC request signing, which the client does for us. |
| `typescript`, `@types/node` | Compiles the API, including the shared cost-sharing code, into `api/dist`. Azure builds it with the same command. |

**Repository root (tests and tooling only)**

| Package | Why |
| --- | --- |
| `vitest` | Runs the TypeScript tests. |
| `underscore` | Used only by the test that runs the original legacy code, which needs it. |
| `typescript`, `@types/node` | Type checking for `shared/` and the tests. |

Azure Functions Core Tools and Docker are installed on the machine, not through npm.

The MCP endpoint (`api/src/mcp.ts`) is written by hand rather than with `@modelcontextprotocol/sdk`. The protocol part is five JSON-RPC methods, and the SDK would bring a dozen packages with it. The SDK's client was used once, outside the project, to check the handshake.
