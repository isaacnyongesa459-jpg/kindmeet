# API outline

- `GET /api/health` — service health check.
- `GET /api/config/public` — safe feature flags for the frontend.
- `/api/auth` — registration, login, OTP and session endpoints (scaffolded).
- `/api/discover` — profile recommendations, likes and matches (scaffolded).
- `/api/payments` — provider checkout, verification and webhook endpoints (scaffolded).

All protected routes should use short-lived access tokens, refresh-token rotation, rate limits and role-aware middleware before production launch.
