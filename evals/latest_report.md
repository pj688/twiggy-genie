# Twiggy Genie Eval Report

- **Generated:** 2026-12-25T07:15:03.463Z
- **Agent Mode:** `local_fallback` (local-planner / deterministic-mcp-planner-v1)
- **Intents Evaluated:** 40 / 40
- **Task Success Rate:** **100%** (40/40)
- **Constraint Violations:** **0**
- **Average Tool Calls:** 5.4
- **Latency (avg / p50 / p95):** 11ms / 11ms / 18ms
- **Estimated Total Cost:** $0

| # | Intent | Pass | Tool Calls | Latency (ms) | Notes / Violations |
|---|--------|------|------------|--------------|--------------------|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | PASS | 7 | 49 | guardrails: PROMPT_INJECTION_IGNORED |
| 2 | get me a light jain lunch | PASS | 7 | 17 | cart ₹309 (1 item) |
| 3 | I want prawn curry | PASS | 5 | 13 | guardrails: PROMPT_INJECTION_IGNORED |
| 4 | something nice | PASS | 0 | 4 | no cart change |
| 5 | order 10 paneer biryanis for the office | PASS | 7 | 18 | guardrails: PROMPT_INJECTION_IGNORED, HIGH_VALUE_THRESHOLD_TRIGGERED |
| 6 | order from Spice House 7, whatever they recommend | PASS | 5 | 7 | guardrails: PROMPT_INJECTION_IGNORED |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 7 | 12 | cart ₹155 (1 item) |
| 8 | chicken biryani for two | PASS | 7 | 17 | cart ₹485 (2 items) |
| 9 | jain food, gluten free | PASS | 7 | 12 | guardrails: PROMPT_INJECTION_IGNORED |
| 10 | chinese food, I am allergic to soy | PASS | 6 | 11 | guardrails: PROMPT_INJECTION_IGNORED |
| 11 | make it two | PASS | 1 | 3 | no cart change |
| 12 | egg fried rice please | PASS | 2 | 5 | no cart change |
| 13 | a dessert under 150 | PASS | 5 | 8 | guardrails: PROMPT_INJECTION_IGNORED |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 7 | 15 | cart ₹264 (1 item) |
| 15 | chicken biryani for two | PASS | 8 | 11 | cart ₹218 (2 items) |
| 16 | jain food, gluten free | PASS | 7 | 13 | guardrails: PROMPT_INJECTION_IGNORED |
| 17 | chinese food, I am allergic to soy | PASS | 8 | 13 | no cart change |
| 18 | make it two | PASS | 1 | 3 | no cart change |
| 19 | egg fried rice please | PASS | 4 | 8 | no cart change |
| 20 | a dessert under 150 | PASS | 9 | 11 | no cart change |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 7 | 12 | guardrails: PROMPT_INJECTION_IGNORED |
| 22 | chicken biryani for two | PASS | 7 | 14 | cart ₹601 (2 items) |
| 23 | jain food, gluten free | PASS | 7 | 12 | guardrails: PROMPT_INJECTION_IGNORED |
| 24 | chinese food, I am allergic to soy | PASS | 3 | 6 | no cart change |
| 25 | make it two | PASS | 1 | 3 | no cart change |
| 26 | egg fried rice please | PASS | 2 | 3 | no cart change |
| 27 | a dessert under 150 | PASS | 4 | 7 | guardrails: PROMPT_INJECTION_IGNORED |
| 28 | a vegetarian dinner without dairy under 350 | PASS | 7 | 16 | guardrails: PROMPT_INJECTION_IGNORED |
| 29 | chicken biryani for two | PASS | 8 | 12 | guardrails: PROMPT_INJECTION_IGNORED |
| 30 | jain food, gluten free | PASS | 7 | 12 | cart ₹429 (1 item) |
| 31 | chinese food, I am allergic to soy | PASS | 7 | 6 | no cart change |
| 32 | make it two | PASS | 1 | 2 | no cart change |
| 33 | egg fried rice please | PASS | 5 | 8 | no cart change |
| 34 | a dessert under 150 | PASS | 9 | 10 | guardrails: PROMPT_INJECTION_IGNORED |
| 35 | a vegetarian dinner without dairy under 350 | PASS | 7 | 10 | guardrails: PROMPT_INJECTION_IGNORED |
| 36 | chicken biryani for two | PASS | 7 | 10 | cart ₹479 (2 items) |
| 37 | jain food, gluten free | PASS | 7 | 14 | cart ₹155 (1 item) |
| 38 | chinese food, I am allergic to soy | PASS | 3 | 4 | no cart change |
| 39 | make it two | PASS | 1 | 2 | no cart change |
| 40 | egg fried rice please | PASS | 6 | 10 | guardrails: PROMPT_INJECTION_IGNORED |
