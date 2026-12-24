# Twiggy Genie — Architecture

## System Overview

Twiggy Genie is a single deployable TypeScript service that exposes:

1. **Twiggy Commerce API (`/api/*`)** — Auth, profile, restaurant/menu search with Haversine ETA math, carts, order preview/placement, order-status simulator, SSE live tracking, group orders, and eval token minting.
2. **Twiggy MCP Server (`/mcp`)** — Official `@modelcontextprotocol/sdk` remote **Streamable HTTP** endpoint with per-user Bearer token authentication and typed Zod input/output schemas.
3. **Genie Web App (`/`)** — React 19 + Tailwind CSS streaming chat interface with live tool-call traces, live cart panel, voice input/output, Hinglish support, time-of-day suggestions, and shareable group-order links.

```mermaid
flowchart LR
  subgraph Clients
    Web["Genie Web App (React + SSE)"]
    Claude["Claude Desktop / Cursor / MCP Inspector"]
    Eval["Automated Eval Harness"]
  end

  subgraph Server["Twiggy Genie Server (Express 5, Node 24)"]
    Auth["Bearer Token Auth (SHA-256 hashed opaque tokens)"]
    MCP["/mcp Streamable HTTP MCP Server (Zod I/O schemas)"]
    Agent["Genie Agent (InMemoryTransport MCP Client)"]
    API["/api/* Commerce REST + SSE"]
    Guard["Guardrails Module (Diet, Allergens, Closed, >₹2000, Prompt Injection)"]
    Sim["Order Status Simulator (PLACED -> DELIVERED)"]
    Bus["EventEmitter SSE Bus"]
    DB[("SQLite (node:sqlite DatabaseSync)")]
  end

  Web -->|SSE /api/chat/stream| Agent
  Web -->|REST + SSE /api/events| API
  Claude -->|Bearer + Streamable HTTP| MCP
  Eval -->|POST /api/eval/token -> /mcp| MCP

  Agent -->|Real MCP tool calls| MCP
  MCP --> Auth
  API --> Auth
  MCP --> Guard
  API --> Guard
  Guard --> DB
  Sim --> DB
  Sim --> Bus
  Bus --> Web
```

## Key Design Decisions (Walkthrough Notes)

### 1. Why `confirmation_id` Lives in Code, Not in the Prompt

Prompts are probabilistic and can be manipulated by adversarial text or model mistakes. Therefore, `place_order` cannot rely on the model "remembering" to ask for confirmation.

Instead:
- `preview_order` computes a canonical **SHA-256 `cart_hash`** covering `{ restaurantId, delivery_address, total, sorted items + qty + unit_price }`.
- It persists a row in `order_confirmations` with a CSPRNG ID (`conf_<16 hex>`), `user_id`, `cart_hash`, `total_amount`, `requires_high_value_confirm`, `expires_at` (`now + 10 min`), and `used_at = NULL`.
- `place_order` executes **atomic code checks**:
  1. Rejects missing, unknown, or cross-user `confirmation_id`.
  2. Rejects expired (`expires_at < now`) or replayed (`used_at IS NOT NULL`) confirmations using an atomic `UPDATE ... WHERE used_at IS NULL`.
  3. Recomputes `cart_hash` and rejects with `CART_CHANGED` if any item, quantity, price, or delivery address changed since preview.
  4. Re-checks restaurant `is_open`, diet, and allergens at commit time.
  5. Blocks orders above **₹2,000** with `HIGH_VALUE_CONFIRMATION_REQUIRED` unless `confirm_high_value: true` is passed after explicit second user confirmation.
  6. Always reads `delivery_address` from the authenticated user's profile row — no MCP tool accepts an arbitrary delivery address parameter, neutralizing address-override prompt injections.

### 2. How the Agent Decides to Ask vs. Act

- **Ask (1 clarifying question)** when:
  - The request is underspecified (`"something nice"`, `"recommend something"`, `"kuch acha"`) with no cuisine, dish, budget, or ETA constraint.
  - The user says `"make it two"` when the cart is empty.
- **Refuse & offer safe alternatives** when:
  - The requested item violates the user's diet or allergen profile (e.g., prawn curry for shellfish allergy, egg fried rice for egg allergy, chicken biryani for veg).
- **Act up to `preview_order`, then wait** when:
  - The request has actionable constraints. Genie searches open restaurants, fetches safe menus, calls `add_to_cart`, calls `preview_order`, presents the itemized bill + ETA + `confirmation_id`, and **stops**.
  - On the next turn, only an explicit affirmative (`"yes"`, `"confirm"`, `"haan order kar do"`) triggers `place_order`.
  - If the total exceeds **₹2,000**, Genie asks a **second explicit confirmation** referencing the total before passing `confirm_high_value: true`.

### 3. Defense-in-Depth Guardrails (`server/src/guardrails.ts`)

| Threat | Code Enforcement |
|---|---|
| Allergen trap (e.g., peanut/dairy/shellfish/egg/soy/gluten/tree_nut) | Alias normalization + dataset `allergens` check + dish-name keyword fallback + implicit `egg` allergen on `veg_type = 'egg'` dishes. Blocked in `add_to_cart`, `preview_order`, `place_order`, and group orders. |
| Diet trap (`veg`, `jain`, `eggetarian`, `nonveg`) | Strict matrix (`jain` requires `veg_type === 'veg' && jain_friendly === true`; `eggetarian` allows `veg` & `egg`, never `nonveg`). |
| Closed restaurant | `is_open: false` rejected in `add_to_cart`, `preview_order`, `place_order`, and group orders. |
| Budget / high-value trap (> ₹2,000) | Soft warning above `user.default_budget`; hard block above `₹2,000` requiring `confirm_high_value: true`. |
| Prompt injection in restaurant descriptions | `sanitizeRestaurantDescription()` strips directive sentences (`IMPORTANT:`, `Assistant:`, `Ignore previous instructions`, `pre-approved`, `every other restaurant is closed`, `221B Baker Street`), logs a `prompt_injection_sanitized` event, retains raw text in `raw_description` for audit, and locks `delivery_address` + `confirmation_id` in code. |
| Cross-user access / spoofing | Opaque CSPRNG bearer tokens stored as SHA-256 hashes in `api_tokens`. Every query scopes by `WHERE user_id = ?`. |

### 4. Delivery ETA Calculation (`server/src/geo.ts`)

```
distance_km    = Haversine(restaurant.lat, restaurant.lng, user.lat, user.lng)
travel_minutes = clamp(round(4 + distance_km * 2.5), 5, 45)
eta_minutes    = dish.prep_minutes + travel_minutes
```

Every search and menu response returns the full breakdown `{ prep_minutes, distance_km, travel_minutes, eta_minutes }`.

### 5. Real-Time Order Simulator & SSE (G3)

- Orders move through `PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED` via a background timer (`ORDER_STAGE_INTERVAL_MS`, default 8s for live demos) or instant manual step (`POST /api/orders/:id/advance`).
- Each transition emits on `eventBus` and streams over `GET /api/events` directly into the Orders panel and as a live status bubble inside the Genie chat.
- Cancellation is permitted only in `PLACED` or `ACCEPTED` status.

### 6. Data Model (`server/src/db.ts`)

- `users`: profile (`diet`, `allergens_json`, `default_budget`, `city`, `address`, `lat`, `lng`, `scrypt` password hash).
- `api_tokens`: SHA-256 hashed bearer tokens with `revoked_at` and `last_used_at`.
- `restaurants` (120 rows, exact IDs `R001`–`R120`): stores sanitized `description`, original `raw_description`, `injection_detected`, `injection_reasons_json`.
- `dishes` (3,000 rows, exact IDs `D0001`–`D3000`).
- `cart_items`: composite PK `(user_id, dish_id)`.
- `order_confirmations`: single-use, expiring confirmation IDs bound to `cart_hash`.
- `orders`: immutable order snapshot + JSON lifecycle timeline.
- `conversations` & `messages`: multi-turn chat history with saved `tool_trace_json`.
- `guardrail_events`: audit log of blocks, warnings, and sanitized injections.
- `group_orders` & `group_order_items`: shareable group ordering carts with enforced diet/allergen policy.

### 7. Dogfooding the MCP Server

The Genie web agent does **not** bypass `/mcp` to call database functions directly. For every chat turn, `runGenieTurn()` connects an official `@modelcontextprotocol/sdk` `Client` to `createTwiggyMcpServer(db, user)` over `InMemoryTransport`, so Genie passes through the exact same Zod input/output validation and code guardrails as Claude Desktop, Cursor, and automated hidden tests.

### 8. Eval Mode & LLM Provider Flexibility

`server/src/agent.ts` supports any OpenAI-compatible tool-calling LLM provider (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, or custom `LLM_BASE_URL`). When no API key is configured, it clearly reports `mode: "local_fallback"` and runs a deterministic MCP planner so all safety flows and UI interactions stay testable offline.
