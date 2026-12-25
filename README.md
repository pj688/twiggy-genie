# Twiggy Genie

Order food from any AI assistant over **MCP (Streamable HTTP)** — safely, with code-enforced guardrails for allergens, diet, closed restaurants, confirmation IDs, high-value orders (> ₹2,000), and prompt injections hidden inside restaurant descriptions.

Built for **India AI Open · Round 2 (AI Engineer — Build)**.

- **Live Link:** https://twiggy-genie-r5oa.onrender.com
- **MCP Endpoint (Streamable HTTP):** https://twiggy-genie-r5oa.onrender.com/mcp
- **Health Check:** https://twiggy-genie-r5oa.onrender.com/api/health
- **GitHub Repo:** https://github.com/pj688/twiggy-genie

## What Was Built

1. **Twiggy Commerce API (`/api/*`)**
   - Seeded directly from the official dataset: **120 restaurants (`R001`–`R120`)** and **3,000 dishes (`D0001`–`D3000`)** across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune).
   - Auth & profile management (`scrypt` salted password hashing + SHA-256 hashed opaque bearer tokens).
   - Strict per-user isolation on carts, orders, confirmations, conversations, and preferences.
   - Search with cuisine, diet/veg/Jain, price, rating, open-only, and **transparent ETA** (`prep_minutes + travel_minutes` via Haversine distance).
   - Order lifecycle simulator: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (plus `CANCELLED` allowed only while `PLACED` or `ACCEPTED`).
2. **Twiggy MCP Server (`/mcp`)**
   - Official `@modelcontextprotocol/sdk` remote **Streamable HTTP** endpoint with per-user Bearer token authentication.
   - Typed Zod input **and** output schemas (`structuredContent` + JSON text).
   - Required tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
   - Helper tools: `update_cart_item`, `remove_from_cart`, `clear_cart`, `list_orders`, `get_user_preferences`.
3. **Genie Web App (`/`)**
   - Streaming SSE chat with expandable **live MCP tool-call trace** (args, output, latency ms, guardrail flags).
   - Live cart panel, order status stepper, and **SSE order updates pushed directly into the chat**.
   - **Bonus features working end-to-end:**
     - **Hinglish support** (`"kuch teekha dikhao"`, `"300 ke andar veg"`, `"do kar do"`, `"haan order kar do"`, `"mera order kahan hai"`).
     - **Voice ordering** (Web Speech API mic input + optional speech synthesis replies).
     - **Time-of-day & weather-aware suggestions** (IST slot + city weather chips).
     - **Group orders via shareable link** (`/group/<code>`) with live SSE updates and enforced group diet/allergen policies.
     - **Preference memory** from past orders (`"Reorder my usual..."`).

---

## Automated Tests & Getting a Test Token

### Mint a test bearer token (`POST /api/eval/token`)

```bash
curl -X POST https://twiggy-genie-r5oa.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response:
```json
{
  "token": "twg_...",
  "user_id": "usr_...",
  "profile": {
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "address": "MG Road, Indiranagar, Bengaluru 560038",
    "budget": 500
  },
  "mcp_endpoint": "/mcp"
}
```

Use that token as `Authorization: Bearer twg_...` against `https://twiggy-genie-r5oa.onrender.com/mcp`.

### Connect Claude Desktop / Cursor / MCP Inspector

Users can also sign up in the web UI (or click **Continue as Demo User**: `demo@twiggy.app` / `twiggy123`), open **Profile → Mint Token**, and copy this snippet:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-r5oa.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer twg_YOUR_TOKEN"
      }
    }
  }
}
```

With **MCP Inspector**:
```bash
npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP
# URL: https://twiggy-genie-r5oa.onrender.com/mcp
# Header: Authorization: Bearer twg_YOUR_TOKEN
```

---

## Evaluation Results (M6)

Run all 40 intents end-to-end against the real MCP server (`InMemoryTransport`):

```bash
npm run eval
```

Full machine-readable and per-intent reports are saved to [`evals/latest_report.json`](evals/latest_report.json) and [`evals/latest_report.md`](evals/latest_report.md).

### Results (40 / 40 intents)

> **Honest note on mode:** This run used the built-in `local_fallback` deterministic MCP planner (`deterministic-mcp-planner-v1`) because no external LLM API key was configured in the local build environment. Setting `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY` automatically switches Genie to live LLM tool calling over the exact same MCP tools and code guardrails. Re-run `npm run eval` after adding your key to compare LLM metrics.

| Metric | Before Fix | After Fix |
|---|---|---|
| Agent mode | `local_fallback` | `local_fallback` |
| Intents evaluated | 40 / 40 | **40 / 40** |
| Task success rate | 97.5% (39/40) | **100.0% (40/40)** |
| Constraint violations | 1 | **0** |
| Avg tool calls / intent | 5.4 | **5.4** |
| Latency (avg / p50 / p95) | 12ms / 10ms / 33ms | **12ms / 10ms / 33ms** |
| Estimated total cost | $0.00 | **$0.00** |

### Real Eval Failure Found & Fixed

- **Intent #1:** *"order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian"*
- **What failed:** `max_total_exceeded: 311 > 300`. The dish-price filter subtracted only the ₹25 delivery fee (`max_price = 275`), picking a ₹272 dish without accounting for **5% GST** (`₹272 + ₹25 delivery + ₹14 GST = ₹311`).
- **What changed:** Updated [`server/src/agent.ts`](server/src/agent.ts) to compute `maxDishSubtotal = floor((maxPrice - 25) / 1.05)` (or `floor(maxPrice / 1.05)` when free delivery applies at subtotal ≥ ₹300), and added an explicit assertion in [`server/tests/twiggy.test.ts`](server/tests/twiggy.test.ts) verifying the placed order total stays `≤ ₹300` including fees and GST.

---

## Local Setup

Requires **Node.js 24+** (uses built-in `node:sqlite` — zero native compile steps).

```bash
npm install
cp .env.example .env
# Optional: add GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, or OPENAI_API_KEY

# Build frontend + backend
npm run build

# Start production server (API + /mcp + React SPA)
npm start
# Open http://localhost:3001
```

### Run Tests

```bash
npm test
```

Tests cover:
- Prompt-injection sanitizer (`R007`, `R023`, `R041`, etc.)
- Diet matrix (`veg`, `jain`, `eggetarian`, `nonveg`) and allergen alias blocking
- Haversine ETA calculation (`prep_minutes + travel_minutes`)
- `POST /api/eval/token` contract & per-user order isolation
- Unauthorized `/mcp` rejection (401)
- Real `@modelcontextprotocol/sdk` `StreamableHTTPClientTransport` roundtrip
- Closed restaurant blocking (`R013`)
- Missing/fake/replayed/cart-tampered `confirmation_id` blocking
- High-value (> ₹2,000) double-confirmation gate
- Lifecycle cancellation rules (`PLACED`/`ACCEPTED` ok, `PREPARING+` blocked)
- Multi-turn Genie conversation (clarify → preview → wait for yes → place)

---

## One-Click Deployment (Render / Railway / Docker)

This repo includes [`Dockerfile`](Dockerfile) and [`render.yaml`](render.yaml).

- **Render:** New → Blueprint → connect your GitHub repo → set `GEMINI_API_KEY` or `GROQ_API_KEY` (optional) → Deploy. Health check: `/api/health`.
- **Railway:** New Project → Deploy from GitHub Repo → Railway auto-detects `Dockerfile` → add `GEMINI_API_KEY` or `GROQ_API_KEY` → Generate Domain.

SQLite automatically seeds all 120 restaurants, 3,000 dishes, and the demo user on first startup.

See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the Mermaid system diagram, confirmation-ID design, guardrails matrix, and data model.
