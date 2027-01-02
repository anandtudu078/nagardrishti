# NagarDrishti

**See it. Report it. Solve it.**

## Overview & Live Demo

NagarDrishti is an India-first, zero-login civic issue reporting and dispatch platform for towns and cities across all Indian states. Citizens can report an issue with a photo and location, follow it with a shareable tracking code, and send a formal grievance to the relevant Indian civic body; administrators can review and update tickets from a map-based dashboard.

**Live demo:** [nagardrishti-blond.vercel.app](https://nagardrishti-blond.vercel.app)

<p align="center">
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=next.js&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white">
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white">
  <img alt="Leaflet" src="https://img.shields.io/badge/Leaflet-199900?style=for-the-badge&logo=leaflet&logoColor=white">
  <img alt="Framer Motion" src="https://img.shields.io/badge/Framer_Motion-0055FF?style=for-the-badge&logo=framer&logoColor=white">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white">
  <img alt="Python" src="https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white">
  <img alt="Supabase" src="https://img.shields.io/badge/Supabase-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white">
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white">
  <img alt="PostGIS" src="https://img.shields.io/badge/PostGIS-4169E1?style=for-the-badge&logo=postgresql&logoColor=white">
  <img alt="Google Gemini" src="https://img.shields.io/badge/Google_Gemini-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white">
  <img alt="OpenStreetMap Nominatim" src="https://img.shields.io/badge/OpenStreetMap_Nominatim-7EBC6F?style=for-the-badge&logo=openstreetmap&logoColor=white">
  <img alt="Resend" src="https://img.shields.io/badge/Resend-000000?style=for-the-badge&logo=resend&logoColor=white">
  <img alt="Vercel" src="https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white">
  <img alt="Render" src="https://img.shields.io/badge/Render-46E3B7?style=for-the-badge&logo=render&logoColor=white">
</p>

The app is designed for localities across India rather than one municipality or state. Ticket operations require a configured Supabase project; department email dispatch additionally requires matching office contacts and Resend credentials.

## Key Features

- **Zero-login citizen reporting:** a focused Photo → GPS/Pin → Submit flow. Camera capture requests high-accuracy GPS in parallel; gallery uploads prefer embedded EXIF GPS and otherwise request device location. Canvas compresses images to a maximum 1,600-pixel edge before classification or upload. Manual location search, draggable map pins, and optional Web Speech API voice notes are available.
- **AI-assisted Indian civic triage:** Google Gemini returns structured category, canonical department, summary, and severity. Category-based routing is preselected and citizens can override it before submission: pothole → PWD / Road Construction Department; garbage → Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads); streetlight → Electricity Board / DISCOM (Streetlights & Power); water → Water Supply / PHED / Jal Board; drainage → Drainage & Sewerage Board; traffic and transport → Traffic Police / Transport Department; other → District Collectorate / DC Office (General Grievance). A local classification fallback is available when Gemini is not configured or reachable.
- **India-locality routing:** OpenStreetMap Nominatim reverse geocoding pre-fills editable Ward / Locality, District, State, and PIN fields and provides a live `jurisdiction_label`. The base ticket schema stores optional district/state/PIN details in a compact marker in `summary`; API responses restore them as structured fields without requiring extra database columns. No city or state is hardcoded.
- **Interactive map:** Leaflet supports street and satellite layers, draggable pins, ticket markers, nearby ticket refresh, and desktop-safe page scrolling.
- **Duplicate prevention and community input:** PostGIS checks for nearby reports using `ST_DWithin`, with a default 50 m radius; citizens can add a rate-limited `+1 · I see this too` vote from map pins or duplicate warnings, with per-browser repeat-vote prevention.
- **Status email updates:** Citizens may optionally provide an email when reviewing a report; when an admin resolves it, a best-effort Resend message includes the tracking code, status, resolution note, and proof link.
- **Tracking and complaint dispatch:** shareable `/?track=<code>` links open the Track drawer. Confirmation and tracking views include an Indian formal grievance letter addressed to the concerned officer and department, with tracking ID, category, location, Google Maps link, evidence photo URL, and shareable tracking link; an email-draft fallback is included.
- **Optional department email:** after a ticket is stored, the API looks up an exact case-insensitive jurisdiction/department match in `department_contacts` and queues delivery through Resend with FastAPI `BackgroundTasks`. Email failure does not invalidate ticket creation; `email_dispatched` indicates that a matching dispatch was queued.
- **Admin dashboard:** the interface has an `X-Admin-Passcode` passcode gate, department, jurisdiction, State, District, and Status filters, status updates, escalation review, and resolution-proof upload. The API requires the passcode for status mutations and escalation runs. A proof photo is required before a ticket can be marked resolved.
- **API hardening:** SlowAPI limits ticket creation to 5 requests/minute and tracking/upvote requests to 30 requests/minute per client IP. The web client silently pings `/health` on load to wake a sleeping API. Base64 image uploads accept JPEG, PNG, or WebP and are capped at 5 MB.

## Screenshots

Add the screenshots below to `docs/screenshots/` using these filenames:

| Preview | Description |
| --- | --- |
| ![Citizen report map](docs/screenshots/report-map.png) | Citizen report form with map and location selection. |
| ![Confirmation and department dispatch](docs/screenshots/confirmation-dispatch.png) | Submission confirmation with routing and dispatch status. |
| ![Complaint tracking drawer](docs/screenshots/track-drawer.png) | Track drawer showing a complaint's current status and evidence. |
| ![Admin dashboard](docs/screenshots/admin-dashboard.png) | Admin GIS dashboard with ticket filters and map. |

## Tech Stack

| Area | Technology |
| --- | --- |
| Web application | Next.js App Router, React, TypeScript, Tailwind CSS |
| Interactive maps | Leaflet and React-Leaflet; OpenStreetMap, Esri World Imagery, and CARTO label tiles |
| API | FastAPI, Pydantic, Uvicorn |
| Rate limiting and HTTP | SlowAPI and HTTPX (including Resend API requests) |
| Database | Supabase PostgreSQL with PostGIS |
| Image storage | Supabase Storage is available in the platform; the current app accepts image data URLs or HTTPS photo references and does not implement a Storage upload flow |
| Image classification | Google Gemini API via the Google GenAI SDK |
| Geocoding | OpenStreetMap Nominatim; reverse lookup via FastAPI and forward search from the browser |
| Department email | Resend |
| Web hosting | Vercel (`apps/web`) |
| API hosting | Render (`apps/api`) |

## End-to-End Architecture & Workflow

```text
Citizen browser
  |-- Take Photo + GPS in parallel
  |-- OR gallery photo -> EXIF GPS (when present) -> device GPS fallback
  v
Canvas resize (max 1,600px) + adaptive JPEG compression
  |-- photo + note -------------------------------> FastAPI -> Gemini structured classification
  |-- selected pin -------------------------------> FastAPI -> Nominatim reverse geocoding
  |                                                  Ward/Locality, District, State, PIN
  |-- nearby viewport (default 5 km) ------------> Supabase PostGIS
  |-- pre-submit duplicate check (default 50 m) --> ST_DWithin on GEOGRAPHY(POINT, 4326)
  v
Submit ticket -> category-based Indian department route -> Supabase tickets
  |                                                |
  |                                                +--> exact office lookup
  |                                                     -> FastAPI BackgroundTasks -> Resend
  |                                                     -> optional reporter resolution email
  v
Shareable tracking link + Track drawer <---------- status, evidence, proof photo
  ^
  +-- Passcode-gated Admin GIS -> status update + required resolution proof -> Supabase
```

The browser also loads map tiles directly from Esri and CARTO labels. Department dispatch is best-effort: ticket creation performs the exact contact lookup and queues Resend in a FastAPI background task, so provider failure does not invalidate a saved report.

## Project Structure

```text
apps/
  api/
    main.py                       FastAPI routes and integrations
    requirements.txt              Runtime Python dependencies
    requirements-dev.txt          Test dependencies
    test_main.py                  API tests
    .env.example                  API configuration template
  web/
    app/
      layout.tsx                  Root layout and metadata
      page.tsx                    Citizen/Admin shell and navigation
      globals.css                 Global styles
    components/
      AdminDashboard.tsx          Passcode-gated ticket review
      CitizenIntake.tsx           Citizen report flow
      ComplaintDispatch.tsx       Formal letter and email draft actions
      LocationControls.tsx        Geolocation and locality search
      MapView.tsx                 Leaflet map and layer switcher
      TrackComplaint.tsx          Complaint tracking drawer
    lib/
      api.ts                      API types and client
      location.ts                 Geolocation and Nominatim helpers
    package.json
    package-lock.json
    .env.example
    next.config.ts
    postcss.config.mjs
    tailwind.config.ts
    tsconfig.json
scripts/
  seed_ward_demo.py               Retired; exits without inserting fixtures
supabase/
  migrations/
    001_init_nagardrishti.sql
    002_ticket_tracking_updated_at.sql
    003_ticket_department_jurisdiction.sql
    004_department_contacts.sql
    005_india_departments_and_traffic.sql
    006_ticket_indian_address.sql
    007_ticket_reporter_upvotes.sql
```

## Environment Variables

Copy the templates to local environment files and provide secrets only in local ignored files or the hosting provider's secret settings. Never put API or admin secrets in the web app's `NEXT_PUBLIC_*` environment.

### API (`apps/api/.env.example`)

| Variable | Required | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | For ticket operations | Supabase project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | For ticket operations | Server-only Supabase service-role key; never expose it to the browser. |
| `GEMINI_API_KEY` | Optional | Enables Gemini photo and note classification; otherwise local keyword fallback is used. |
| `GEMINI_MODEL` | Optional | Gemini model name; defaults in code to `gemini-2.0-flash`. |
| `ADMIN_PASSCODE` | For admin mutations | Shared passcode verified by the API for protected status and escalation actions. |
| `WEB_ORIGIN` | Optional | Comma-separated additional CORS origins; built-in defaults include the production Vercel URL, `nagardrishti-*.vercel.app` preview deployments, and localhost/127.0.0.1 ports 3000–3001. Also a fallback base URL for email links. |
| `FRONTEND_URL` | Optional | Frontend base URL used when constructing tracking links in department email; falls back to `WEB_ORIGIN`. |
| `RESEND_API_KEY` | Optional | Resend API credential. |
| `RESEND_FROM_EMAIL` | Optional | Verified Resend sender address. |
| `APP_ENV` | Optional | Environment label used when deciding whether API errors may include development diagnostics. |
| `ENVIRONMENT` | Optional | Fallback environment label when `APP_ENV` is unset. |
| `STRICT_PROD` | Optional | Set to `1`, `true`, `yes`, or `on` to force production-safe error details. |
| `API_PORT` | Template only | Present in `.env.example` for convenience; `main.py` does not read it. Uvicorn/Render controls the listening port. |

`APP_ENV`, `GEMINI_MODEL`, and `API_PORT` are included in the provided API template; `ENVIRONMENT` and `STRICT_PROD` are also recognized by the code if set.

### Web (`apps/web/.env.example`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Public base URL of the FastAPI service. Set it to the deployed API URL for the Vercel build. |
| `NEXT_PUBLIC_BUILD_TAG` | `local` | Optional status-strip label for the current deploy or commit. |

## Database Schema

Apply the SQL files in `supabase/migrations` in numeric order through `007_ticket_reporter_upvotes.sql`. `006_ticket_indian_address.sql` remains optional: the current API deliberately avoids those columns for compatibility and round-trips district/state/PIN in the existing `summary` column. Migration `007` adds `tickets.upvotes` and nullable `tickets.reporter_email`, synchronizes the new count with the legacy `upvote_count`, and adds the atomic tracking-code upvote RPC. The reverse-geocode endpoint returns Nominatim's locality, district, state, and postcode alongside `jurisdiction_label`; the citizen can edit these values before they are stored with a ticket. The API requires the configured Supabase database for ticket operations and does not substitute hardcoded ticket fixtures.

Before a demo against an existing database, confirm these migration `007` columns exist (apply the full migration, not just this column check, to enable atomic voting):

```sql
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS upvotes integer NOT NULL DEFAULT 0 CHECK (upvotes >= 0),
  ADD COLUMN IF NOT EXISTS reporter_email text;
```

- **`public.tickets`** stores `id`, unique `tracking_code`, `category`, `summary`, `ward`/locality, `department`, `jurisdiction_label`, `status`, latitude/longitude, PostGIS `location` as `GEOGRAPHY(POINT, 4326)`, evidence and resolution photo references, `upvote_count`, `upvotes`, optional `reporter_email`, and created/updated/escalated/resolved timestamps. District, State, and PIN are carried in `summary` by the current API (migration `006` can add dedicated columns if desired). A GIST index supports spatial queries. A database constraint prevents `resolved` status without `resolution_photo_url`.
- **`public.ticket_upvotes`** stores a ticket and voter key, with a unique ticket/voter constraint and a trigger that maintains both `tickets.upvote_count` and `tickets.upvotes`. The public `+1` route uses the atomic `increment_ticket_upvotes` RPC.
- **`public.department_contacts`** maps `jurisdiction_label` and `department` to `contact_email`. A unique index on lowercase jurisdiction and department supports case-insensitive matching for email dispatch.
- **`public.find_nearby_tickets`** is the PostGIS RPC used for nearby and duplicate queries. The duplicate-check API defaults to 50 m and accepts a bounded configurable radius.

## Local Development

Prerequisites: Python 3.11+, Node.js 20+, npm, and (for ticket operations) a Supabase project with the migrations applied. The commands below use Windows PowerShell.

### API

From the repository root:

```powershell
cd apps\api
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Fill in `apps/api/.env` as needed, then start the service:

```powershell
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

The health endpoint is `http://127.0.0.1:8000/health`; interactive API docs are at `http://127.0.0.1:8000/docs`. Without Supabase, ticket operations return an unavailable response; classification can still use the local fallback if Gemini is not configured.

### Web app

In a second PowerShell window, from the repository root:

```powershell
cd apps\web
Copy-Item .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`. Browser geolocation requires permission; if unavailable or denied, search for a locality or select a location on the map. Nominatim and map tiles require network access.

### Run API tests

With the API virtual environment active, from the repository root:

```powershell
python -m pip install -r apps\api\requirements-dev.txt
python -m pytest apps\api\test_main.py
```

## Deployment

- **Vercel:** set the project root directory to `apps/web`, use the standard Next.js build, and configure `NEXT_PUBLIC_API_URL` with the public HTTPS URL of the API before deployment.
- **Render:** set the service root directory to `apps/api`, install with `pip install -r requirements.txt`, and start with `uvicorn main:app --host 0.0.0.0 --port $PORT`. Configure Supabase credentials and `ADMIN_PASSCODE`; add Gemini and Resend settings if those integrations are enabled. Set `WEB_ORIGIN` to the deployed web origin and `FRONTEND_URL` to the public frontend URL.
- Keep `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_PASSCODE`, and `RESEND_API_KEY` server-side in hosting secrets. Do not copy them into Vercel's public web environment.

## Roadmap & Author

- Magic-link resolution workflows for no-login complaint handling.
- Scoped multi-admin role-based access control.
- Civic issue and service-level analytics.

Created by **Anand Tudu**.
