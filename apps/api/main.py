from __future__ import annotations

import base64
import html
import json
import logging
import math
import os
import re
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Literal
from urllib.parse import quote, unquote

import httpx
from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, Field, field_validator
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address
from starlette.responses import JSONResponse

load_dotenv()

Category = Literal["pothole", "garbage", "streetlight", "water", "drainage", "traffic", "other"]
Department = Literal[
    "Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads)",
    "PWD / Road Construction Department",
    "Electricity Board / DISCOM (Streetlights & Power)",
    "Water Supply / PHED / Jal Board",
    "Drainage & Sewerage Board",
    "Traffic Police / Transport Department",
    "District Collectorate / DC Office (General Grievance)",
]
TicketStatus = Literal["pending", "in_progress", "escalated", "resolved"]
CATEGORIES = {"pothole", "garbage", "streetlight", "water", "drainage", "traffic", "other"}
DEPARTMENT_BY_CATEGORY: dict[Category, Department] = {
    "pothole": "PWD / Road Construction Department",
    "garbage": "Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads)",
    "streetlight": "Electricity Board / DISCOM (Streetlights & Power)",
    "water": "Water Supply / PHED / Jal Board",
    "drainage": "Drainage & Sewerage Board",
    "traffic": "Traffic Police / Transport Department",
    "other": "District Collectorate / DC Office (General Grievance)",
}
TICKET_FIELDS = (
    "id,tracking_code,category,summary,ward,department,jurisdiction_label,status,latitude,longitude,photo_url,"
    "resolution_photo_url,upvote_count,upvotes,created_at,escalated_at,resolved_at"
)
TRACKING_FIELDS = (
    "tracking_code,category,summary,ward,department,jurisdiction_label,status,photo_url,resolution_photo_url,"
    "latitude,longitude,upvotes,created_at,updated_at"
)
logger = logging.getLogger(__name__)
NOMINATIM_USER_AGENT = "NagarDrishti/1.0 (+https://nagardrishti-blond.vercel.app)"
NOMINATIM_CACHE_TTL_SECONDS = 60
NOMINATIM_MIN_INTERVAL_SECONDS = 1.0
ADDRESS_DETAILS_MARKER = " [nd-address:"
_reverse_geocode_cache: dict[tuple[float, float], tuple[float, dict[str, str]]] = {}
_nominatim_lock = threading.Lock()
_last_nominatim_request = 0.0
MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024
MAX_IMAGE_DATA_URL_LENGTH = 7_000_000
ALLOWED_IMAGE_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}


def _client_ip(request: Request) -> str:
    forwarded_for = request.headers.get("x-forwarded-for", "")
    forwarded_ip = forwarded_for.split(",", 1)[0].strip()
    return forwarded_ip or get_remote_address(request)


limiter = Limiter(key_func=_client_ip)


def _create_supabase_client():
    url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not key:
        return None
    from supabase import create_client

    return create_client(url, key)


try:
    supabase = _create_supabase_client()
except Exception:
    logger.exception("Could not initialize the Supabase client")
    supabase = None


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TicketCreate(StrictModel):
    category: Category
    summary: str = Field(min_length=5, max_length=500)
    ward: str = Field(min_length=1, max_length=80)
    district: str | None = Field(default=None, max_length=100)
    state: str | None = Field(default=None, max_length=100)
    pin_code: str | None = Field(default=None, max_length=20)
    department: Department | None = None
    jurisdiction_label: str | None = Field(default=None, max_length=200)
    reporter_email: str | None = Field(default=None, max_length=254)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    photo_url: str = Field(min_length=1, max_length=MAX_IMAGE_DATA_URL_LENGTH)

    @field_validator("ward")
    @classmethod
    def validate_ward(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Ward / locality cannot be empty")
        return normalized

    @field_validator("reporter_email")
    @classmethod
    def validate_reporter_email(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        normalized = value.strip()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", normalized):
            raise ValueError("Enter a valid email address")
        return normalized


class DuplicateCheck(StrictModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    category: Category | None = None
    radius_m: float = Field(default=50, gt=0, le=5000)


class UpvoteRequest(StrictModel):
    voter_key: str = Field(min_length=1, max_length=128)


class StatusUpdate(StrictModel):
    status: TicketStatus
    resolution_photo_url: str | None = Field(default=None, max_length=MAX_IMAGE_DATA_URL_LENGTH)
    resolution_note: str | None = Field(default=None, max_length=500)


class ClassifyRequest(StrictModel):
    photo_url: str | None = Field(default=None, max_length=MAX_IMAGE_DATA_URL_LENGTH)
    description: str = Field(default="", max_length=1000)


class AdminVerifyRequest(StrictModel):
    passcode: str | None = None


class ClassificationResult(StrictModel):
    category: Category
    department: Department
    summary: str = Field(min_length=1, max_length=160)
    severity: Literal["low", "medium", "high", "critical"]


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


app = FastAPI(title="NagarDrishti API", version="1.0.0")
app.state.limiter = limiter


def _cors_origins(configured: str | None = None) -> list[str]:
    defaults = (
        "https://nagardrishti-blond.vercel.app",
        "http://localhost:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:3001",
    )
    configured_value = os.getenv("WEB_ORIGIN", "") if configured is None else configured
    extras = tuple(origin.strip() for origin in configured_value.split(",") if origin.strip())
    return list(dict.fromkeys((*defaults, *extras)))


origins = _cors_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=r"https://nagardrishti(?:-[a-z0-9-]+)*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RateLimitExceeded)
async def rate_limit_handler(request: Request, exc: RateLimitExceeded) -> JSONResponse:
    return JSONResponse(status_code=429, content={"detail": "Rate limit exceeded. Please try again later."})


@app.exception_handler(RequestValidationError)
async def request_validation_handler(request: Request, exc: RequestValidationError):
    oversized_image = any(
        error.get("type") == "string_too_long"
        and error.get("loc", ())[-1:] in [("photo_url",), ("resolution_photo_url",)]
        for error in exc.errors()
    )
    if oversized_image:
        return JSONResponse(status_code=413, content={"detail": "Image uploads must be 5 MB or smaller."})
    details = [
        f"{'.'.join(str(part) for part in error.get('loc', ())[1:]) or 'request'}: {error.get('msg', 'invalid value')}"
        for error in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": "; ".join(details) or "Request validation failed."})


def _require_supabase():
    if supabase is None:
        raise HTTPException(status_code=503, detail="Ticket storage is unavailable; configure Supabase to use ticket services")
    return supabase


def _require_admin(passcode: str | None) -> None:
    expected = os.getenv("ADMIN_PASSCODE", "")
    if not expected or not passcode or not secrets.compare_digest(passcode, expected):
        raise HTTPException(status_code=401, detail="Admin passcode is missing or invalid")


def _validate_image_reference(image_reference: str | None) -> None:
    if image_reference is None:
        return
    if image_reference.startswith("https://"):
        return
    match = re.fullmatch(r"data:([^;,]+);base64,(.*)", image_reference, re.DOTALL)
    if not match or match.group(1).lower() not in ALLOWED_IMAGE_MIME_TYPES:
        raise HTTPException(status_code=400, detail="Upload must be a JPEG, PNG, or WebP image.")
    try:
        image_bytes = base64.b64decode(match.group(2), validate=True)
    except (ValueError, base64.binascii.Error) as exc:
        raise HTTPException(status_code=400, detail="The image upload is invalid or corrupted.") from exc
    if not image_bytes:
        raise HTTPException(status_code=400, detail="The image upload is empty.")
    if len(image_bytes) > MAX_IMAGE_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Image uploads must be 5 MB or smaller.")


def _distance_m(latitude: float, longitude: float, row: dict[str, Any]) -> float:
    try:
        row_latitude = math.radians(float(row["latitude"]))
        row_longitude = math.radians(float(row["longitude"]))
    except (KeyError, TypeError, ValueError):
        return math.inf
    latitude_radians = math.radians(latitude)
    longitude_radians = math.radians(longitude)
    delta_latitude = row_latitude - latitude_radians
    delta_longitude = row_longitude - longitude_radians
    haversine = (
        math.sin(delta_latitude / 2) ** 2
        + math.cos(latitude_radians) * math.cos(row_latitude) * math.sin(delta_longitude / 2) ** 2
    )
    return 6_371_000 * 2 * math.asin(min(1, math.sqrt(haversine)))


def _execute_ticket_select(
    fields: str,
    configure: Callable[[Any], Any] | None = None,
):
    def execute(selected_fields: str):
        query = _require_supabase().table("tickets").select(selected_fields)
        if configure:
            query = configure(query)
        return query.execute()

    try:
        return execute(fields)
    except Exception as exc:
        requested_fields = fields.split(",")
        error_text = str(exc).casefold()
        missing_upvotes = "upvotes" in requested_fields and "upvotes" in error_text and (
            "column" in error_text or "schema cache" in error_text or "42703" in error_text
        )
        if not missing_upvotes:
            raise

        legacy_fields = [field for field in requested_fields if field != "upvotes"]
        if "upvote_count" not in legacy_fields:
            legacy_fields.append("upvote_count")
        logger.warning("The optional tickets.upvotes column is missing; using upvote_count for reads")
        return execute(",".join(legacy_fields))


def _all_tickets(
    ward: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    radius_m: float = 5000,
) -> list[dict[str, Any]]:
    database = _require_supabase()
    if latitude is not None and longitude is not None:
        try:
            result = database.rpc(
                "find_nearby_tickets",
                {"lat": latitude, "lng": longitude, "radius_m": radius_m, "p_category": None},
            ).execute()
            rows = result.data or []
        except Exception:
            logger.warning("Nearby ticket RPC failed; falling back to public.tickets select", exc_info=True)
            result = _execute_ticket_select(TICKET_FIELDS, lambda query: query.order("created_at", desc=True))
            rows = result.data or []
            rows = [row for row in rows if _distance_m(latitude, longitude, row) <= radius_m]
    else:
        rows = _execute_ticket_select(
            TICKET_FIELDS,
            lambda query: query.order("created_at", desc=True),
        ).data or []
    return [row for row in rows if not ward or row.get("ward") == ward]


def _is_strict_prod() -> bool:
    strict_prod = os.getenv("STRICT_PROD", "").strip().lower() in {"1", "true", "yes", "on"}
    environment = (os.getenv("APP_ENV") or os.getenv("ENVIRONMENT") or "").strip().lower()
    return strict_prod or environment not in {"development", "dev", "local", "test"}


def _get_ticket(ticket_id: str) -> dict[str, Any] | None:
    result = _execute_ticket_select(
        TICKET_FIELDS,
        lambda query: query.eq("id", ticket_id).maybe_single(),
    )
    return _present_ticket(result.data) if result.data else None


def _make_tracking_code() -> str:
    return f"ND-{secrets.token_hex(4).upper()}"


def _summary_with_address(summary: str, details: dict[str, str | None]) -> str:
    stored_details = {key: value.strip() for key, value in details.items() if value and value.strip()}
    if not stored_details:
        return summary
    encoded = quote(json.dumps(stored_details, ensure_ascii=False, separators=(",", ":")))
    return f"{summary}{ADDRESS_DETAILS_MARKER}{encoded}]"


def _present_ticket(row: dict[str, Any]) -> dict[str, Any]:
    ticket = dict(row)
    summary = str(ticket.get("summary") or "")
    details: dict[str, str] = {}
    marker_index = summary.rfind(ADDRESS_DETAILS_MARKER)
    if marker_index >= 0 and summary.endswith("]"):
        encoded = summary[marker_index + len(ADDRESS_DETAILS_MARKER):-1]
        try:
            parsed = json.loads(unquote(encoded))
            if isinstance(parsed, dict):
                details = {key: str(parsed[key]) for key in ("district", "state", "pin_code") if parsed.get(key)}
                summary = summary[:marker_index]
        except (json.JSONDecodeError, TypeError, ValueError):
            details = {}
    else:
        legacy = re.search(r" \[Address: (.+)\]$", summary)
        if legacy:
            for item in legacy.group(1).split(";"):
                key, separator, value = item.partition(":")
                normalized_key = {"district": "district", "state": "state", "pin": "pin_code"}.get(key.strip().casefold())
                if separator and normalized_key and value.strip():
                    details[normalized_key] = value.strip()
            if details:
                summary = summary[:legacy.start()]
    ticket["summary"] = summary
    for key in ("district", "state", "pin_code"):
        if not ticket.get(key):
            ticket[key] = details.get(key)
    def normalized_count(value: Any) -> int:
        try:
            return max(int(value or 0), 0)
        except (TypeError, ValueError):
            return 0

    raw_upvotes = ticket.get("upvotes")
    raw_upvote_count = ticket.get("upvote_count")
    upvotes = max(normalized_count(raw_upvotes), normalized_count(raw_upvote_count))
    ticket["upvotes"] = upvotes
    ticket["upvote_count"] = upvotes
    return ticket


def _find_department_contact_email(ticket: dict[str, Any]) -> str | None:
    api_key = os.getenv("RESEND_API_KEY", "").strip()
    from_email = os.getenv("RESEND_FROM_EMAIL", "").strip()
    jurisdiction = str(ticket.get("jurisdiction_label") or "").strip()
    department = str(ticket.get("department") or "").strip()
    if not api_key or not from_email or not jurisdiction or not department:
        return None

    try:
        result = _require_supabase().table("department_contacts").select(
            "jurisdiction_label,department,contact_email"
        ).ilike("jurisdiction_label", jurisdiction).ilike("department", department).execute()
        contact = next((
            row for row in (result.data or [])
            if str(row.get("jurisdiction_label") or "").casefold() == jurisdiction.casefold()
            and str(row.get("department") or "").casefold() == department.casefold()
            and str(row.get("contact_email") or "").strip()
        ), None)
        if not contact:
            return None
        return str(contact["contact_email"]).strip()
    except Exception:
        logger.exception("Department contact lookup failed for ticket %s", ticket.get("tracking_code", "unknown"))
        return None


def _dispatch_ticket_email(ticket: dict[str, Any], recipient: str) -> None:
    api_key = os.getenv("RESEND_API_KEY", "").strip()
    from_email = os.getenv("RESEND_FROM_EMAIL", "").strip()
    if not api_key or not from_email:
        return

    try:
        latitude = ticket["latitude"]
        longitude = ticket["longitude"]
        tracking_code = str(ticket["tracking_code"])
        department = str(ticket.get("department") or "Not specified")
        frontend_url = (os.getenv("FRONTEND_URL") or os.getenv("WEB_ORIGIN") or "http://localhost:3000").strip().rstrip("/")
        tracking_url = f"{frontend_url}/?track={quote(tracking_code)}"
        maps_url = f"https://www.google.com/maps/search/?api=1&query={quote(f'{latitude},{longitude}')}"
        photo_url = str(ticket.get("photo_url") or "Not provided")
        summary = str(ticket.get("summary") or "Civic issue reported")
        category = str(ticket.get("category") or "other")
        jurisdiction = str(ticket.get("jurisdiction_label") or "Not specified")
        ward = str(ticket.get("ward") or "Not specified")
        district = str(ticket.get("district") or "Not specified")
        state = str(ticket.get("state") or "Not specified")
        pin_code = str(ticket.get("pin_code") or "Not specified")
        coordinates = f"{latitude}, {longitude}"
        text = "\n".join([
            f"New civic complaint: {tracking_code}", f"Department: {department}", f"Jurisdiction: {jurisdiction}",
            f"Ward / Locality: {ward}", f"District: {district}", f"State: {state}", f"PIN Code: {pin_code}",
            f"AI category: {category}", f"AI summary: {summary}", f"Exact coordinates (latitude, longitude): {coordinates}",
            f"Google Maps: {maps_url}", f"Evidence photo: {photo_url}", f"Track complaint: {tracking_url}",
        ])
        html_body = "".join([
            f"<h2>New civic complaint: {html.escape(tracking_code)}</h2><ul>",
            f"<li><strong>Department:</strong> {html.escape(department)}</li>",
            f"<li><strong>Jurisdiction:</strong> {html.escape(jurisdiction)}</li>",
            f"<li><strong>Ward / Locality:</strong> {html.escape(ward)}</li>",
            f"<li><strong>District:</strong> {html.escape(district)}</li>", f"<li><strong>State:</strong> {html.escape(state)}</li>",
            f"<li><strong>PIN Code:</strong> {html.escape(pin_code)}</li>",
            f"<li><strong>AI category:</strong> {html.escape(category)}</li>", f"<li><strong>AI summary:</strong> {html.escape(summary)}</li>",
            f"<li><strong>Exact coordinates (latitude, longitude):</strong> {html.escape(coordinates)}</li>",
            f'<li><strong>Google Maps:</strong> <a href="{html.escape(maps_url, quote=True)}">Open location</a></li>',
            f'<li><strong>Evidence photo:</strong> <a href="{html.escape(photo_url, quote=True)}">View evidence</a></li>',
            f'<li><strong>Track complaint:</strong> <a href="{html.escape(tracking_url, quote=True)}">{html.escape(tracking_url)}</a></li>',
            "</ul>",
        ])
        response = httpx.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={"from": from_email, "to": [recipient], "subject": f"New civic complaint {tracking_code} — {department}", "html": html_body, "text": text},
            timeout=8.0,
        )
        response.raise_for_status()
    except Exception:
        logger.exception("Department email dispatch failed for ticket %s", ticket.get("tracking_code", "unknown"))


def _reporter_email_for_ticket(ticket_id: str) -> tuple[str | None, str | None, str | None]:
    try:
        result = (
            _require_supabase().table("tickets").select("tracking_code,reporter_email,status")
            .eq("id", ticket_id).maybe_single().execute()
        )
        row = result.data or {}
        return (
            str(row.get("reporter_email") or "").strip() or None,
            str(row.get("tracking_code") or "").strip() or None,
            str(row.get("status") or "").strip() or None,
        )
    except Exception:
        logger.warning(
            "Reporter email lookup unavailable for ticket %s; apply migration 007_ticket_reporter_upvotes.sql",
            ticket_id,
            exc_info=True,
        )
        return None, None, None


def _dispatch_resolution_email(
    recipient: str,
    tracking_code: str,
    resolution_note: str | None,
    resolution_photo_url: str | None,
) -> None:
    api_key = os.getenv("RESEND_API_KEY", "").strip()
    from_email = os.getenv("RESEND_FROM_EMAIL", "").strip()
    if not api_key or not from_email:
        logger.warning(
            "Skipping reporter resolution email for ticket %s: RESEND_API_KEY or RESEND_FROM_EMAIL is not configured",
            tracking_code,
        )
        return
    note = (resolution_note or "").strip() or "No resolution note was provided."
    photo_url = (resolution_photo_url or "").strip()
    frontend_url = (os.getenv("FRONTEND_URL") or os.getenv("WEB_ORIGIN") or "http://localhost:3000").strip().rstrip("/")
    tracking_url = f"{frontend_url}/?track={quote(tracking_code)}"
    proof_url = photo_url if photo_url.startswith("https://") else tracking_url
    text_lines = [
        f"Your civic complaint {tracking_code} has been resolved.",
        "Status: Resolved",
        f"Resolution note: {note}",
        f"View resolution proof and current status: {proof_url}",
    ]
    html_body = (
        f"<h2>Your complaint {html.escape(tracking_code)} has been resolved</h2>"
        f"<p><strong>Status:</strong> Resolved</p>"
        f"<p><strong>Resolution note:</strong> {html.escape(note)}</p>"
    )
    escaped_url = html.escape(proof_url, quote=True)
    html_body += f'<p><strong>Resolution proof:</strong> <a href="{escaped_url}">View after photo and status</a></p>'
    try:
        response = httpx.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "from": from_email,
                "to": [recipient],
                "subject": f"Complaint {tracking_code} resolved",
                "html": html_body,
                "text": "\n".join(text_lines),
            },
            timeout=8.0,
        )
        response.raise_for_status()
    except Exception:
        logger.exception("Reporter resolution email dispatch failed for ticket %s", tracking_code)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "mode": "supabase" if supabase is not None else "unavailable",
        "gemini_enabled": bool(os.getenv("GEMINI_API_KEY")),
    }


@app.get("/api/location/reverse")
def reverse_geocode(
    lat: float = Query(ge=-90, le=90),
    lng: float = Query(ge=-180, le=180),
) -> dict[str, str]:
    global _last_nominatim_request
    cache_key = (round(lat, 3), round(lng, 3))

    with _nominatim_lock:
        now = time.monotonic()
        cached = _reverse_geocode_cache.get(cache_key)
        if cached and cached[0] > now:
            return dict(cached[1])
        if cached:
            _reverse_geocode_cache.pop(cache_key, None)

        wait_seconds = NOMINATIM_MIN_INTERVAL_SECONDS - (now - _last_nominatim_request)
        if wait_seconds > 0:
            time.sleep(wait_seconds)
        _last_nominatim_request = time.monotonic()

        try:
            response = httpx.get(
                "https://nominatim.openstreetmap.org/reverse",
                params={"format": "jsonv2", "addressdetails": 1, "lat": lat, "lon": lng},
                headers={"User-Agent": NOMINATIM_USER_AGENT, "Accept-Language": "en"},
                timeout=8.0,
            )
            response.raise_for_status()
            result = response.json()
        except Exception as exc:
            logger.exception("Nominatim reverse geocoding failed")
            raise HTTPException(status_code=502, detail="Location lookup is temporarily unavailable") from exc

        if not isinstance(result, dict):
            raise HTTPException(status_code=502, detail="Location lookup returned an invalid response")
        raw_address = result.get("address")
        address = raw_address if isinstance(raw_address, dict) else {}

        def first_address_value(*keys: str) -> str:
            return next((str(address[key]).strip() for key in keys if address.get(key)), "")

        locality = first_address_value(
            "suburb", "neighbourhood", "city_district", "quarter", "hamlet", "town", "village", "city", "municipality",
        )
        city = first_address_value("city", "town", "municipality", "village")
        district = first_address_value("county", "state_district", "city")
        state = first_address_value("state")
        pin_code = first_address_value("postcode")
        country = first_address_value("country")
        jurisdiction_parts: list[str] = []
        for part in (locality, city, district, state, country):
            if part and part.casefold() not in {existing.casefold() for existing in jurisdiction_parts}:
                jurisdiction_parts.append(part)
        jurisdiction_label = ", ".join(jurisdiction_parts) or str(result.get("display_name") or "")
        address_result = {
            "locality": locality,
            "ward": locality,
            "district": district,
            "state": state,
            "pin_code": pin_code,
            "jurisdiction_label": jurisdiction_label[:200],
        }

        now = time.monotonic()
        for expired_key, (expires_at, _) in list(_reverse_geocode_cache.items()):
            if expires_at <= now:
                _reverse_geocode_cache.pop(expired_key, None)
        if len(_reverse_geocode_cache) >= 512:
            _reverse_geocode_cache.pop(next(iter(_reverse_geocode_cache)))
        _reverse_geocode_cache[cache_key] = (now + NOMINATIM_CACHE_TTL_SECONDS, address_result)
        return dict(address_result)


@app.post("/api/admin/verify")
def verify_admin(request: AdminVerifyRequest) -> dict[str, bool]:
    _require_admin(request.passcode)
    return {"verified": True}


@app.get("/api/tickets")
def list_tickets(
    ward: str | None = Query(default=None),
    category: Category | None = Query(default=None),
    status: TicketStatus | None = Query(default=None),
    department: Department | None = Query(default=None),
    jurisdiction: str | None = Query(default=None, max_length=200),
    district: str | None = Query(default=None, max_length=100),
    state: str | None = Query(default=None, max_length=100),
    lat: float | None = Query(default=None, ge=-90, le=90),
    lng: float | None = Query(default=None, ge=-180, le=180),
    radius_m: float = Query(default=5000, gt=0, le=50000),
) -> list[dict[str, Any]]:
    jurisdiction = (jurisdiction or "").strip() or None
    district = (district or "").strip() or None
    state = (state or "").strip() or None
    if (lat is None) != (lng is None):
        raise HTTPException(status_code=422, detail="Both lat and lng are required for nearby ticket queries")
    try:
        rows = _all_tickets(ward, lat, lng, radius_m)
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Ticket listing failed")
        detail = "Ticket service is temporarily unavailable"
        if not _is_strict_prod():
            detail = f"Ticket service error: {exc}"
        raise HTTPException(status_code=503, detail=detail) from exc
    rows = [_present_ticket(row) for row in rows]
    if category:
        rows = [row for row in rows if row["category"] == category]
    if status:
        rows = [row for row in rows if row["status"] == status]
    if department:
        rows = [row for row in rows if (row.get("department") or "").casefold() == department.casefold()]
    if jurisdiction:
        needle = jurisdiction.strip().casefold()
        rows = [row for row in rows if needle in (row.get("jurisdiction_label") or "").casefold()]
    if district:
        needle = district.strip().casefold()
        rows = [row for row in rows if needle in (row.get("district") or "").casefold()]
    if state:
        needle = state.strip().casefold()
        rows = [row for row in rows if needle in (row.get("state") or "").casefold()]
    return rows


@app.get("/api/tickets/nearby")
def nearby_tickets(
    lat: float = Query(ge=-90, le=90),
    lng: float = Query(ge=-180, le=180),
    department: Department | None = Query(default=None),
    radius_m: float = Query(default=5000, gt=0, le=5000),
) -> list[dict[str, Any]]:
    try:
        rows = [_present_ticket(row) for row in _all_tickets(latitude=lat, longitude=lng, radius_m=radius_m)]
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Nearby ticket lookup failed")
        detail = "Nearby ticket lookup is temporarily unavailable"
        if not _is_strict_prod():
            detail = f"Nearby ticket lookup error: {exc}"
        raise HTTPException(status_code=503, detail=detail) from exc
    return [
        row for row in rows
        if row.get("status") != "resolved"
        and (department is None or str(row.get("department") or "").casefold() == department.casefold())
    ]


@app.get("/api/tickets/{tracking_code}")
@app.get("/api/tickets/track/{tracking_code}")
@limiter.limit("30/minute")
def track_ticket(request: Request, tracking_code: str) -> dict[str, Any]:
    normalized_code = tracking_code.strip()
    if not re.fullmatch(r"[A-Za-z0-9-]{1,40}", normalized_code):
        raise HTTPException(status_code=404, detail="Ticket not found")
    try:
        result = _execute_ticket_select(
            TRACKING_FIELDS,
            lambda query: query.ilike("tracking_code", normalized_code).maybe_single(),
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Ticket tracking lookup failed for code %s", normalized_code)
        raise HTTPException(status_code=503, detail="Ticket tracking is temporarily unavailable") from exc
    ticket = _present_ticket(result.data) if result.data else None
    if not ticket or ticket["tracking_code"].casefold() != normalized_code.casefold():
        raise HTTPException(status_code=404, detail="Ticket not found")
    response = {field: ticket.get(field) for field in TRACKING_FIELDS.split(",")}
    response.update({key: ticket.get(key) for key in ("district", "state", "pin_code")})
    return response


@app.post("/api/ai/classify")
def classify_issue(request: ClassifyRequest) -> dict[str, Any]:
    _validate_image_reference(request.photo_url)
    category: str = "other"
    summary = request.description.strip()[:160]
    severity: Literal["low", "medium", "high", "critical"] = "medium"
    used_ai = False
    department = DEPARTMENT_BY_CATEGORY[category]
    api_key = os.getenv("GEMINI_API_KEY")
    if api_key:
        try:
            from google import genai
            from google.genai import types

            content: list[Any] = [
                "Inspect the civic issue photo and user note in India. Return JSON with exactly category, department, summary, and severity. category must be one of pothole, garbage, streetlight, water, drainage, traffic, other. department must be one of the canonical departments listed here and must match the issue category: pothole -> PWD / Road Construction Department; garbage -> Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads); streetlight -> Electricity Board / DISCOM (Streetlights & Power); water -> Water Supply / PHED / Jal Board; drainage -> Drainage & Sewerage Board; traffic -> Traffic Police / Transport Department; other -> District Collectorate / DC Office (General Grievance). severity must be low, medium, high, or critical. Return a concise, factual summary without invented details.",
                f"User note: {request.description.strip() or 'No note supplied.'}",
            ]
            if request.photo_url:
                match = re.match(r"^data:(image/[\w.+-]+);base64,(.+)$", request.photo_url, re.DOTALL)
                if match:
                    content.append(types.Part.from_bytes(data=base64.b64decode(match.group(2)), mime_type=match.group(1)))
                elif request.photo_url.startswith("https://"):
                    content.append(types.Part.from_uri(file_uri=request.photo_url, mime_type="image/jpeg"))
            client = genai.Client(api_key=api_key)
            response = client.models.generate_content(
                model=os.getenv("GEMINI_MODEL", "gemini-2.0-flash"),
                contents=content,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=ClassificationResult,
                ),
            )
            payload = json.loads(response.text or "{}")
            if payload.get("category") in CATEGORIES:
                category = payload["category"]
            expected_department = DEPARTMENT_BY_CATEGORY[category]
            department = payload.get("department") if payload.get("department") == expected_department else expected_department
            summary = str(payload.get("summary") or summary or "Civic issue reported")[:160]
            if payload.get("severity") in {"low", "medium", "high", "critical"}:
                severity = payload["severity"]
            used_ai = True
        except Exception as exc:
            logger.warning("Gemini classification failed; using local classification (%s)", type(exc).__name__)
            used_ai = False
    if not used_ai:
        text = f"{request.description}".lower()
        keywords = {
            "traffic": ("traffic", "signal", "sign", "crossing", "transport"),
            "pothole": ("pothole", "road", "crater"),
            "garbage": ("garbage", "trash", "waste", "rubbish"),
            "streetlight": ("light", "lamp", "streetlight"),
            "water": ("water", "leak", "pipe"),
            "drainage": ("drain", "sewer", "flood"),
        }
        category = next((name for name, words in keywords.items() if any(word in text for word in words)), "other")
        summary = summary or "Civic issue reported from photo"
        department = DEPARTMENT_BY_CATEGORY[category]
    return {"category": category, "department": department, "summary": summary, "severity": severity, "source": "gemini" if used_ai else "local"}


@app.post("/api/tickets/check-duplicates")
def check_duplicates(request: DuplicateCheck) -> dict[str, Any]:
    try:
        result = _require_supabase().rpc(
            "find_nearby_tickets",
            {
                "lat": request.latitude,
                "lng": request.longitude,
                "radius_m": request.radius_m,
                "p_category": request.category,
            },
        ).execute()
        nearby = result.data or []
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Ticket duplicate check failed")
        raise HTTPException(status_code=503, detail="Duplicate check is temporarily unavailable") from exc
    return {"radius_m": request.radius_m, "matches": nearby, "has_duplicate": bool(nearby)}


@app.post("/api/tickets", status_code=201)
@limiter.limit("5/minute")
def create_ticket(request: Request, ticket_request: TicketCreate, background_tasks: BackgroundTasks) -> dict[str, Any]:
    _validate_image_reference(ticket_request.photo_url)
    tracking_code = _make_tracking_code()
    pin_code = (ticket_request.pin_code or "").strip() or None
    summary = _summary_with_address(ticket_request.summary.strip(), {
        "district": ticket_request.district,
        "state": ticket_request.state,
        "pin_code": pin_code,
    })
    values = {
        "tracking_code": tracking_code,
        "category": ticket_request.category,
        "summary": summary,
        "ward": ticket_request.ward.strip(),
        "department": ticket_request.department or DEPARTMENT_BY_CATEGORY[ticket_request.category],
        "jurisdiction_label": (ticket_request.jurisdiction_label.strip() or None) if ticket_request.jurisdiction_label else None,
        "status": "pending",
        "latitude": ticket_request.latitude,
        "longitude": ticket_request.longitude,
        "photo_url": ticket_request.photo_url,
    }
    try:
        result = _require_supabase().table("tickets").insert(values).execute()
        if not result.data:
            raise RuntimeError("Ticket insert returned no row")
        saved_ticket = _present_ticket(dict(result.data[0]))
        saved_ticket["district"] = (ticket_request.district or "").strip() or None
        saved_ticket["state"] = (ticket_request.state or "").strip() or None
        saved_ticket["pin_code"] = pin_code
        reporter_email = ticket_request.reporter_email
        if reporter_email:
            try:
                _require_supabase().table("tickets").update({"reporter_email": reporter_email}).eq(
                    "tracking_code", tracking_code
                ).execute()
            except Exception:
                logger.warning(
                    "Optional reporter email could not be stored for ticket %s; apply migration 007_ticket_reporter_upvotes.sql",
                    tracking_code,
                    exc_info=True,
                )
        recipient = _find_department_contact_email(saved_ticket)
        saved_ticket["email_dispatched"] = bool(recipient)
        if recipient:
            background_tasks.add_task(_dispatch_ticket_email, saved_ticket, recipient)
        return saved_ticket
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Ticket insert failed for tracking code %s", tracking_code)
        detail = "Could not save this ticket. Please retry."
        if not _is_strict_prod():
            detail = f"Could not save this ticket: {exc}"
        raise HTTPException(status_code=503, detail=detail) from exc


@app.post("/api/tickets/{tracking_code}/upvote")
@limiter.limit("30/minute")
def upvote_ticket(
    request: Request,
    tracking_code: str,
    legacy_request: UpvoteRequest | None = None,
) -> dict[str, Any]:
    try:
        database = _require_supabase()
        if legacy_request is not None:
            database.table("ticket_upvotes").insert({
                "ticket_id": tracking_code,
                "voter_key": legacy_request.voter_key,
            }).execute()
            ticket = _get_ticket(tracking_code)
            if ticket is None:
                raise HTTPException(status_code=404, detail="Ticket not found")
            return {"tracking_code": ticket["tracking_code"], "upvotes": ticket["upvotes"]}

        if not re.fullmatch(r"[A-Za-z0-9-]{1,40}", tracking_code.strip()):
            raise HTTPException(status_code=404, detail="Ticket not found")
        result = database.rpc(
            "increment_ticket_upvotes",
            {"p_tracking_code": tracking_code.strip()},
        ).execute()
        rows = result.data or []
        row = rows[0] if isinstance(rows, list) and rows else rows if isinstance(rows, dict) else None
        if not row:
            raise HTTPException(status_code=404, detail="Ticket not found")
        return {"tracking_code": str(row["tracking_code"]), "upvotes": int(row["upvotes"])}
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Ticket upvote failed for tracking code %s", tracking_code)
        if legacy_request is not None:
            raise HTTPException(status_code=409, detail="This device has already upvoted or the ticket was not found") from exc
        raise HTTPException(status_code=503, detail="Ticket upvote is temporarily unavailable") from exc


@app.patch("/api/tickets/{ticket_id}/status")
def update_ticket_status(
    background_tasks: BackgroundTasks,
    ticket_id: str,
    request: StatusUpdate,
    x_admin_passcode: str | None = Header(default=None, alias="X-Admin-Passcode"),
) -> dict[str, Any]:
    _require_admin(x_admin_passcode)
    if request.status == "resolved" and not request.resolution_photo_url:
        raise HTTPException(status_code=422, detail="A proof photo is required to resolve a ticket")
    _validate_image_reference(request.resolution_photo_url)
    values: dict[str, Any] = {"status": request.status}
    if request.status == "resolved":
        values["resolution_photo_url"] = request.resolution_photo_url
        values["resolved_at"] = now_iso()
    elif request.status == "escalated":
        values["escalated_at"] = now_iso()
    try:
        reporter_email = None
        tracking_code = None
        previous_status = None
        if request.status == "resolved":
            reporter_email, tracking_code, previous_status = _reporter_email_for_ticket(ticket_id)
        result = _require_supabase().table("tickets").update(values).eq("id", ticket_id).execute()
        if not result.data:
            raise HTTPException(status_code=404, detail="Ticket not found")
        ticket = _present_ticket(result.data[0])
        if request.status == "resolved" and reporter_email and previous_status != "resolved":
            background_tasks.add_task(
                _dispatch_resolution_email,
                reporter_email,
                tracking_code or str(ticket.get("tracking_code") or "Unknown"),
                request.resolution_note,
                request.resolution_photo_url,
            )
        elif request.status == "resolved" and previous_status != "resolved":
            logger.info(
                "Skipping reporter resolution email for ticket %s: no reporter_email is configured",
                tracking_code or ticket.get("tracking_code", ticket_id),
            )
        return ticket
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Ticket status update failed for ticket %s", ticket_id)
        raise HTTPException(status_code=503, detail="Could not update ticket status") from exc


@app.post("/api/escalations/run")
def run_escalations(
    x_admin_passcode: str | None = Header(default=None, alias="X-Admin-Passcode"),
) -> dict[str, Any]:
    _require_admin(x_admin_passcode)
    cutoff = datetime.now(timezone.utc) - timedelta(days=7)
    try:
        rows = _all_tickets()
        candidates = [
            row for row in rows
            if row["status"] == "pending" and datetime.fromisoformat(row["created_at"].replace("Z", "+00:00")) < cutoff
        ]
        escalated: list[dict[str, Any]] = []
        for ticket in candidates:
            update = {"status": "escalated", "escalated_at": now_iso()}
            result = _require_supabase().table("tickets").update(update).eq("id", ticket["id"]).execute()
            updated = _present_ticket(result.data[0]) if result.data else _present_ticket({**ticket, **update})
            escalated.append({key: updated[key] for key in (
                "id", "tracking_code", "category", "summary", "ward", "status", "created_at", "escalated_at"
            )})
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Escalation packet generation failed")
        raise HTTPException(status_code=503, detail="Could not generate the escalation packet") from exc
    return {"generated_at": now_iso(), "threshold_days": 7, "count": len(escalated), "tickets": escalated}