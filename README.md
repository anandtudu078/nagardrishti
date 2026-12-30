# NagarDrishti

Real-time civic issue reporting with a mobile-first citizen intake, admin GIS dashboard, 50-meter duplicate checks and upvoting, optional Gemini photo tagging, voice notes, and seven-day escalation packets. Maps center on the visitor's location and use OpenStreetMap Nominatim to resolve or search localities.

## Monorepo layout

- `apps/web` — Next.js App Router, TypeScript, Tailwind CSS, and client-only React-Leaflet maps.
- `apps/api` — FastAPI service with an isolated Python virtual environment.
- `supabase/migrations` — PostGIS schema, ticket/upvote tables, and nearby-ticket RPC.

## Requirements

- Python 3.11 or newer.
- Node.js 20 or newer and npm.
- Supabase project with PostGIS and a service-role key (required for ticket operations).
- Optional Google Gemini API key.

Without Supabase configuration, the API reports ticket services as unavailable and does not create or return local ticket fixtures. Photo classification still has a safe local fallback when Gemini is unavailable.

## Database setup

Apply all SQL files in `supabase/migrations` to your Supabase project's SQL Editor in numeric order. They enable PostGIS, store coordinates as `GEOGRAPHY(POINT, 4326)`, create the GIST index and nearby-ticket RPC, enforce proof photos on resolved tickets, and add department/jurisdiction metadata plus the department contact directory. API requests perform the default duplicate lookup within 50 meters.

No demo tickets are seeded. Use the citizen intake or the API to create real reports after configuring Supabase.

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

Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `apps/api/.env` for ticket storage, and set a private `ADMIN_PASSCODE` for the Admin dashboard and protected status/escalation actions; `GEMINI_API_KEY` is optional. Email dispatch is optional and requires `RESEND_API_KEY`, a verified `RESEND_FROM_EMAIL`, and `FRONTEND_URL`. Then start the API:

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

Open `http://localhost:3000`. To point the browser app at a deployed API, set `NEXT_PUBLIC_API_URL` in `apps/web/.env.local` and restart the web server. Location permission is requested on load; if GPS is unavailable or denied, use Locate Me to retry, search for a place, or tap and drag the map pin. OpenStreetMap tiles and Nominatim locality lookup require network access.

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

Create a Python web service with Root Directory `apps/api`, Build Command `pip install -r requirements.txt`, and Start Command `uvicorn main:app --host 0.0.0.0 --port $PORT`. Add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, a private `ADMIN_PASSCODE`, `GEMINI_API_KEY` (optional), and `WEB_ORIGIN` set to the deployed Vercel origin. For email dispatch, also set `RESEND_API_KEY`, `RESEND_FROM_EMAIL` to a sender verified by Resend, and `FRONTEND_URL` to the deployed web origin. Keep all service keys and passcodes only in Render's secret environment settings, never in the browser app or repository.

### Operational notes

- `POST /api/escalations/run` creates a JSON follow-up packet and marks pending tickets older than seven days as escalated. Schedule this endpoint with a trusted scheduler if automatic production runs are needed; it is also available from the admin workspace.
- Admin passcodes are verified by `POST /api/admin/verify`; protected status and escalation requests use `X-Admin-Passcode`. Ticket creation is limited to five requests per minute per client IP and tracking lookups to 30; image uploads must be JPEG, PNG, or WebP and no larger than 5 MB.
- Optional Resend dispatch looks up an exact case-insensitive jurisdiction/department match in `public.department_contacts`; populate that table with each office's `jurisdiction_label`, `department`, and `contact_email`. Ticket creation succeeds even when the contact is missing or Resend is unavailable, and returns `email_dispatched` so the citizen can use the formal-letter/email-draft fallback.
- `GET /api/tickets` accepts `lat`, `lng`, `radius_m`, `department`, and `jurisdiction` to scope reports by map area, department, or a substring of the reverse-geocoded area label; citizen view uses 5km and admin view uses 10km. Duplicate checks continue to use a 50m default radius.
- Browser geolocation requires permission and a secure context (localhost or HTTPS). Nominatim is a public community service; keep lookup traffic modest and follow the OpenStreetMap usage policy.
- Configure Supabase storage and access policies before using inline image data for sustained production traffic; data URLs are suitable for local testing, not long-term media storage.
- Voice input uses the browser Web Speech API when available. It degrades to a typed note if the browser lacks support or microphone permission.
- Do not commit `.env` / `.env.local` files or real credentials. Commit only the provided `.env.example` templates.
