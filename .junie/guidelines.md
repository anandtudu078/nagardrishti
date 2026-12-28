# NagarDrishti Monorepo Guidelines

- `apps/web` is a Next.js App Router application using TypeScript and Tailwind CSS. Components that render Leaflet maps must be client-side only and loaded with `next/dynamic` using `ssr: false` to avoid server-side rendering errors.
- `apps/api` is a FastAPI application. Keep Python dependencies isolated in an `apps/api/.venv`; do not install API dependencies globally.
- Use Supabase Postgres with PostGIS and store ticket coordinates as `GEOGRAPHY(POINT, 4326)`. Detect duplicate reports within 50 meters using `ST_DWithin`; the application may request configurable radii for demo/testing but the default is 50m.
- Use the Google GenAI SDK for photo classification and request structured JSON output. When credentials or remote services are unavailable, provide an explicit, safe local demo fallback without exposing secrets.
- Voice input in the web client uses the browser Web Speech API and must degrade gracefully when unsupported or denied.
- A ticket cannot transition to `resolved` without a proof photo. Keep this invariant in both API validation and the admin UI.
- Provide `.env.example` files for each app's required configuration. Never commit secrets, real credentials, or populated environment files.
- Keep demo seed data fictional, reproducible, and limited to the designated Patna Ward 14 demo scenario.