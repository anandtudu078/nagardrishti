# NagarDrishti

Real-time civic issue reporting for Patna Ward 14: a mobile-first citizen intake, admin GIS dashboard, 50-meter duplicate checks and upvoting, optional Gemini photo tagging, voice notes, and seven-day escalation packets.

## Monorepo layout

- `apps/web` — Next.js App Router, TypeScript, Tailwind CSS, and client-only React-Leaflet maps.
- `apps/api` — FastAPI service with an isolated Python virtual environment.
- `supabase/migrations` — PostGIS schema, ticket/upvote tables, and nearby-ticket RPC.
- `scripts/seed_ward_demo.py` — repeatable six-ticket Patna Ward 14 seed data.

## Requirements

- Python 3.11 or newer.
- Node.js 20 or newer and npm.
- Optional Supabase project with PostGIS and a service-role key.
- Optional Google Gemini API key.

The API starts in safe in-memory demo mode when Supabase or Gemini credentials are not configured. Demo mode includes six Ward 14 reports, a pothole pair about 18 meters apart, and one pending pothole report older than seven days.

## Database setup (optional for local demo)

Apply `supabase/migrations/001_init_nagardrishti.sql` to your Supabase project's SQL Editor. It enables PostGIS, stores coordinates as `GEOGRAPHY(POINT, 4326)`, creates the GIST index and `find_nearby_tickets` RPC, and enforces proof photos on resolved tickets. API requests perform the default duplicate lookup within 50 meters.

For seed data, configure the API environment first and run the seed script from the repository root:

```powershell
.\apps\api\.venv\Scripts\python.exe scripts\seed_ward_demo.py
```

The script replaces only its six fixed `ND-W14-DEMO-*` tracking codes and creates 12 unique upvotes on the nearby match.

## Run locally (Windows PowerShell)

### FastAPI

```powershell
cd apps\api
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Leave the Supabase and Gemini values blank to use demo mode, or populate `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `GEMINI_API_KEY` in `apps/api/.env`. Then start the API:

```powershell
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Health check: `http://127.0.0.1:8000/health`; interactive API docs: `http://127.0.0.1:8000/docs`.

### Next.js web app

In a second PowerShell window, from the repository root:

```powershell
cd apps\web
Copy-Item .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`. To point the browser app at a deployed API, set `NEXT_PUBLIC_API_URL` in `apps/web/.env.local` and restart the web server. The Leaflet map uses OpenStreetMap tiles and needs network access; if GPS is unavailable or denied, tap the map or drag its pin.

### API tests

With the API virtual environment active, from the repository root:

```powershell
python -m pip install -r apps\api\requirements-dev.txt
python -m pytest apps\api\test_main.py
```

## Deployment notes

### Vercel (web)

Import the repository into Vercel and set the project Root Directory to `apps/web`. Use the default Next.js build and output settings. Configure `NEXT_PUBLIC_API_URL` with the public HTTPS URL of the Render API before deploying; Vercel environment changes require a new deployment.

### Render (API)

Create a Python web service with Root Directory `apps/api`, Build Command `pip install -r requirements.txt`, and Start Command `uvicorn main:app --host 0.0.0.0 --port $PORT`. Add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY` (optional), and `WEB_ORIGIN` set to the deployed Vercel origin. Keep the Supabase service-role key only in Render's secret environment settings, never in the browser app or repository.

### Operational notes

- `POST /api/escalations/run` creates a JSON follow-up packet and marks pending tickets older than seven days as escalated. Schedule this endpoint with a trusted scheduler if automatic production runs are needed; it is also available as an admin demo action.
- Configure Supabase storage and access policies before using this demo's inline image data for sustained production traffic; inline data URLs are convenient for a short hackathon demo, not a long-term media store.
- Voice input uses the browser Web Speech API when available. It degrades to a typed note if the browser lacks support or microphone permission.
- Do not commit `.env` / `.env.local` files or real credentials. Commit only the provided `.env.example` templates.
