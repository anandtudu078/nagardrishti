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
from typing import Any, Literal
from urllib.parse import quote

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, Field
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
    "resolution_photo_url,upvote_count,created_at,escalated_at,resolved_at"
)
TRACKING_FIELDS = (
    "tracking_code,category,summary,ward,department,jurisdiction_label,status,photo_url,resolution_photo_url,"
    "latitude,longitude,created_at,updated_at"
)
logger = logging.getLogger(__name__)
NOMINATIM_USER_AGENT = "NagarDrishti/1.0 (+https://nagardrishti-blond.vercel.app)"
NOMINATIM_CACHE_TTL_SECONDS = 60
NOMINATIM_MIN_INTERVAL_SECONDS = 1.0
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
    supabase = None


class TicketCreate(BaseModel):
    category: Category
    summary: str = Field(min_length=5, max_length=500)
    ward: str = Field(min_length=1, max_length=80)
    district: str | None = Field(default=None, max_length=100)
    state: str | None = Field(default=None, max_length=100)
    pin_code: str | None = Field(default=None, max_length=20)
    department: Department | None = None
    jurisdiction_label: str | None = Field(default=None, max_length=200)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    photo_url: str = Field(min_length=1, max_length=MAX_IMAGE_DATA_URL_LENGTH)


class DuplicateCheck(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    category: Category | None = None
    radius_m: float = Field(default=50, gt=0, le=5000)


class UpvoteRequest(BaseModel):
    voter_key: str = Field(min_length=1, max_length=128)


class StatusUpdate(BaseModel):
    status: TicketStatus
    resolution_photo_url: str | None = Field(default=None, max_length=MAX_IMAGE_DATA_URL_LENGTH)


class ClassifyRequest(BaseModel):
    photo_url: str | None = Field(default=None, max_length=MAX_IMAGE_DATA_URL_LENGTH)
    description: str = Field(default="", max_length=1000)


class AdminVerifyRequest(BaseModel):
    passcode: str | None = None


class ClassificationResult(BaseModel):
    category: Category
    summary: str = Field(min_length=1, max_length=160)
    confidence: float = Field(ge=0, le=1)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


app = FastAPI(title="NagarDrishti API", version="1.0.0")
app.state.limiter = limiter
origins = [origin.strip() for origin in os.getenv("WEB_ORIGIN", "http://localhost:3000").split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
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
    return await request_validation_exception_handler(request, exc)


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
            result = database.table("tickets").select(TICKET_FIELDS).order("created_at", desc=True).execute()
            rows = result.data or []
            rows = [row for row in rows if _distance_m(latitude, longitude, row) <= radius_m]
    else:
        rows = database.table("tickets").select(TICKET_FIELDS).order("created_at", desc=True).execute().data or []
    return [row for row in rows if not ward or row.get("ward") == ward]


def _is_strict_prod() -> bool:
    strict_prod = os.getenv("STRICT_PROD", "").strip().lower() in {"1", "true", "yes", "on"}
    environment = (os.getenv("APP_ENV") or os.getenv("ENVIRONMENT") or "").strip().lower()
    return strict_prod or environment not in {"development", "dev", "local", "test"}


def _get_ticket(ticket_id: str) -> dict[str, Any] | None:
    database = _require_supabase()
    result = database.table("tickets").select(TICKET_FIELDS).eq("id", ticket_id).maybe_single().execute()
    return result.data


def _make_tracking_code() -> str:
    return f"ND-{secrets.token_hex(4).upper()}"


def _dispatch_ticket_email(ticket: dict[str, Any]) -> bool:
    api_key = os.getenv("RESEND_API_KEY", "").strip()
    from_email = os.getenv("RESEND_FROM_EMAIL", "").strip()
    jurisdiction = str(ticket.get("jurisdiction_label") or "").strip()
    department = str(ticket.get("department") or "").strip()
    if not api_key or not from_email or not jurisdiction or not department:
        return False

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
            return False

        latitude = ticket["latitude"]
        longitude = ticket["longitude"]
        tracking_code = str(ticket["tracking_code"])
        frontend_url = (os.getenv("FRONTEND_URL") or os.getenv("WEB_ORIGIN") or "http://localhost:3000").strip().rstrip("/")
        tracking_url = f"{frontend_url}/?track={quote(tracking_code)}"
        maps_query = quote(f"{latitude},{longitude}")
        maps_url = f"https://www.google.com/maps/search/?api=1&query={maps_query}"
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
            f"New civic complaint: {tracking_code}",
            f"Department: {department}",
            f"Jurisdiction: {jurisdiction}",
            f"Ward / Locality: {ward}",
            f"District: {district}",
            f"State: {state}",
            f"PIN Code: {pin_code}",
            f"AI category: {category}",
            f"AI summary: {summary}",
            f"Exact coordinates (latitude, longitude): {coordinates}",
            f"Google Maps: {maps_url}",
            f"Evidence photo: {photo_url}",
            f"Track complaint: {tracking_url}",
        ])
        html_body = "".join([
            f"<h2>New civic complaint: {html.escape(tracking_code)}</h2>",
            "<ul>",
            f"<li><strong>Department:</strong> {html.escape(department)}</li>",
            f"<li><strong>Jurisdiction:</strong> {html.escape(jurisdiction)}</li>",
            f"<li><strong>Ward / Locality:</strong> {html.escape(ward)}</li>",
            f"<li><strong>District:</strong> {html.escape(district)}</li>",
            f"<li><strong>State:</strong> {html.escape(state)}</li>",
            f"<li><strong>PIN Code:</strong> {html.escape(pin_code)}</li>",
            f"<li><strong>AI category:</strong> {html.escape(category)}</li>",
            f"<li><strong>AI summary:</strong> {html.escape(summary)}</li>",
            f"<li><strong>Exact coordinates (latitude, longitude):</strong> {html.escape(coordinates)}</li>",
            f'<li><strong>Google Maps:</strong> <a href="{html.escape(maps_url, quote=True)}">Open location</a></li>',
            f'<li><strong>Evidence photo:</strong> <a href="{html.escape(photo_url, quote=True)}">View evidence</a></li>',
            f'<li><strong>Track complaint:</strong> <a href="{html.escape(tracking_url, quote=True)}">{html.escape(tracking_url)}</a></li>',
            "</ul>",
        ])
        response = httpx.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "from": from_email,
                "to": [str(contact["contact_email"]).strip()],
                "subject": f"New civic complaint {tracking_code} — {department}",
                "html": html_body,
                "text": text,
            },
            timeout=8.0,
        )
        response.raise_for_status()
        return True
    except Exception:
        logger.exception("Department email dispatch failed for ticket %s", ticket.get("tracking_code", "unknown"))
        return False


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
    cache_key = (round(lat, 5), round(lng, 5))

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
        district = first_address_value("county", "state_district")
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
    jurisdiction: str | None = Query(default=None, min_length=1, max_length=200),
    lat: float | None = Query(default=None, ge=-90, le=90),
    lng: float | None = Query(default=None, ge=-180, le=180),
    radius_m: float = Query(default=5000, gt=0, le=50000),
) -> list[dict[str, Any]]:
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
    if category:
        rows = [row for row in rows if row["category"] == category]
    if status:
        rows = [row for row in rows if row["status"] == status]
    if department:
        rows = [row for row in rows if (row.get("department") or "").casefold() == department.casefold()]
    if jurisdiction:
        needle = jurisdiction.strip().casefold()
        rows = [row for row in rows if needle in (row.get("jurisdiction_label") or "").casefold()]
    return rows


@app.get("/api/tickets/track/{tracking_code}")
@limiter.limit("30/minute")
def track_ticket(request: Request, tracking_code: str) -> dict[str, Any]:
    normalized_code = tracking_code.strip()
    if not re.fullmatch(r"[A-Za-z0-9-]{1,40}", normalized_code):
        raise HTTPException(status_code=404, detail="Ticket not found")
    try:
        result = (
            _require_supabase()
            .table("tickets")
            .select(TRACKING_FIELDS)
            .ilike("tracking_code", normalized_code)
            .maybe_single()
            .execute()
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Ticket tracking is temporarily unavailable") from exc
    ticket = result.data
    if not ticket or ticket["tracking_code"].casefold() != normalized_code.casefold():
        raise HTTPException(status_code=404, detail="Ticket not found")
    return {field: ticket.get(field) for field in TRACKING_FIELDS.split(",")}


@app.post("/api/ai/classify")
def classify_issue(request: ClassifyRequest) -> dict[str, Any]:
    _validate_image_reference(request.photo_url)
    category: str = "other"
    summary = request.description.strip()[:160]
    confidence = 0.45
    used_ai = False
    api_key = os.getenv("GEMINI_API_KEY")
    if api_key:
        try:
            from google import genai
            from google.genai import types

            content: list[Any] = [
                "Inspect the civic issue photo and user note in India. Return only JSON with category (one of pothole, garbage, streetlight, water, drainage, traffic, other), summary (short plain text), and confidence (0 to 1). Classify road surface damage and potholes as pothole; uncollected waste as garbage; public street lighting or power faults as streetlight; water supply leaks or outages as water; blocked drains or sewer overflow as drainage; traffic signals, road signs, crossings, or traffic safety/transport issues as traffic; and other matters as other. Department routing is: pothole -> PWD / Road Construction Department; garbage -> Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads); streetlight -> Electricity Board / DISCOM (Streetlights & Power); water -> Water Supply / PHED / Jal Board; drainage -> Drainage & Sewerage Board; traffic -> Traffic Police / Transport Department; other -> District Collectorate / DC Office (General Grievance).",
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
            summary = str(payload.get("summary") or summary or "Civic issue reported")[:160]
            confidence = max(0.0, min(float(payload.get("confidence", 0.7)), 1.0))
            used_ai = True
        except Exception:
            # Do not leak provider response data or credentials; continue with local classification.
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
    return {"category": category, "summary": summary, "confidence": confidence, "source": "gemini" if used_ai else "local"}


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
        raise HTTPException(status_code=503, detail="Duplicate check is temporarily unavailable") from exc
    return {"radius_m": request.radius_m, "matches": nearby, "has_duplicate": bool(nearby)}


@app.post("/api/tickets", status_code=201)
@limiter.limit("5/minute")
def create_ticket(request: Request, ticket_request: TicketCreate) -> dict[str, Any]:
    _validate_image_reference(ticket_request.photo_url)
    tracking_code = _make_tracking_code()
    address_details: list[str] = []
    if ticket_request.district and ticket_request.district.strip():
        address_details.append(f"District: {ticket_request.district.strip()}")
    if ticket_request.state and ticket_request.state.strip():
        address_details.append(f"State: {ticket_request.state.strip()}")
    pin_code = (ticket_request.pin_code or "").strip()
    if pin_code:
        address_details.append(f"PIN: {pin_code}")
    summary = ticket_request.summary.strip()
    if address_details:
        summary = f"{summary} [Address: {'; '.join(address_details)}]"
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
        saved_ticket = dict(result.data[0])
        saved_ticket["district"] = (ticket_request.district or "").strip() or None
        saved_ticket["state"] = (ticket_request.state or "").strip() or None
        saved_ticket["pin_code"] = pin_code or None
        saved_ticket["email_dispatched"] = _dispatch_ticket_email(saved_ticket)
        return saved_ticket
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Ticket insert failed for tracking code %s", tracking_code)
        detail = "Could not save this ticket. Please retry."
        if not _is_strict_prod():
            detail = f"Could not save this ticket: {exc}"
        raise HTTPException(status_code=503, detail=detail) from exc


@app.post("/api/tickets/{ticket_id}/upvote")
def upvote_ticket(ticket_id: str, request: UpvoteRequest) -> dict[str, Any]:
    try:
        _require_supabase().table("ticket_upvotes").insert({"ticket_id": ticket_id, "voter_key": request.voter_key}).execute()
        row = _get_ticket(ticket_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Ticket not found")
        return row
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=409, detail="This device has already upvoted or the ticket was not found") from exc


@app.patch("/api/tickets/{ticket_id}/status")
def update_ticket_status(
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
        result = _require_supabase().table("tickets").update(values).eq("id", ticket_id).execute()
        if not result.data:
            raise HTTPException(status_code=404, detail="Ticket not found")
        return result.data[0]
    except HTTPException:
        raise
    except Exception as exc:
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
            updated = result.data[0] if result.data else {**ticket, **update}
            escalated.append({key: updated[key] for key in (
                "id", "tracking_code", "category", "summary", "ward", "status", "created_at", "escalated_at"
            )})
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Could not generate the escalation packet") from exc
    return {"generated_at": now_iso(), "threshold_days": 7, "count": len(escalated), "tickets": escalated}