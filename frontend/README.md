# Riskly Milestone 3 — Workspace navigation integration

This patch adds a responsive workspace navigation layer to the existing API-backed Riskly frontend. Existing authentication, refresh-token handling, reporting, message analysis, threat lookup, live feed and export logic are retained.

## Navigation
- Overview
- Threat intelligence
- Live threat feed
- Analytics
- Message scanner
- Report incident
- Settings
- Case management and Threat dossiers are visible as in-development placeholders; no unsupported API is invented.

## Configuration
Copy `.env.example` to `.env.local` and set `VITE_API_BASE_URL`. `VITE_WS_URL` is optional and defaults to the API host using the WebSocket scheme and `/ws/feed` path.

## Apply
Back up `frontend/src/App.jsx` and `frontend/src/main.jsx`, then extract the ZIP at the project root. The patch includes only frontend source and a placeholder environment example.

Run from `frontend`: `npm test`, `npm run build`, and `npm run lint`.
