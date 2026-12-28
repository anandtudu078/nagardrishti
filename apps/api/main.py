from __future__ import annotations

import base64
import json
import math
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from uuid import uuid4

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

load_dotenv()

Category = Literal["pothole", "garbage", "streetlight", "water", "drainage", "other"]
TicketStatus = Literal["pending", "in_progress", "escalated", "resolved"]
CATEGORIES = {"pothole", "garbage", "streetlight", "water", "drainage", "other"}
TICKET_FIELDS = (
    "id,tracking_code,category,summary,ward,status,latitude,longitude,photo_url,"
    "resolution_photo_url,upvote_count,created_at,escalated_at,resolved_at"
)

supabase = None
supabase_configured = bool(os.getenv("SUPABASE_URL") and os.getenv("SUPABASE_SERVICE_ROLE_KEY"))
if supabase_configured:
    try:
        from supabase import create_client

        supabase = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    except Exception:
        # A local demo remains available if service initialization fails.
        supabase = None
        supabase_configured = False


class TicketCreate(BaseModel):
    category: Category
    summary: str = Field(min_length=5, max_length=500)
    ward: str = Field(default="Ward 14", min_length=1, max_length=80)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    photo_url: str = Field(min_length=1, max_length=2_000_000)


class DuplicateCheck(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    category: Category | None = None
    radius_m: float = Field(default=50, gt=0, le=5000)


class UpvoteRequest(BaseModel):
    voter_key: str = Field(min_length=1, max_length=128)


class StatusUpdate(BaseModel):
    status: TicketStatus
    resolution_photo_url: str | None = Field(default=None, max_length=2_000_000)


class ClassifyRequest(BaseModel):
    photo_url: str | None = Field(default=None, max_length=2_000_000)
    description: str = Field(default="", max_length=1000)


class ClassificationResult(BaseModel):
    category: Category
    summary: str = Field(min_length=1, max_length=160)
    confidence: float = Field(ge=0, le=1)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _fallback_tickets() -> dict[str, dict[str, Any]]:
    now = datetime.now(timezone.utc)
    samples = [
        ("ND-W14-DEMO-001", "pothole", "Deep pothole near the Ward 14 community clinic", 25.60930, 85.13760, 9, 0),
        ("ND-W14-DEMO-002", "pothole", "Road surface broken beside the community clinic", 25.60946, 85.13760, 3, 12),
        ("ND-W14-DEMO-003", "garbage", "Overflowing waste bin at the market entrance", 25.61110, 85.13920, 2, 4),
        ("ND-W14-DEMO-004", "streetlight", "Streetlight not working on the school lane", 25.60780, 85.13570, 5, 6),
        ("ND-W14-DEMO-005", "drainage", "Blocked roadside drain after recent rain", 25.61230, 85.13640, 1, 3),
        ("ND-W14-DEMO-006", "water", "Water pipe leak near the bus stop", 25.60690, 85.14010, 4, 2),
    ]
    result: dict[str, dict[str, Any]] = {}
    for tracking, category, summary, lat, lng, days_old, votes in samples:
        ticket_id = str(uuid4())
        created = (now - timedelta(days=days_old)).isoformat()
        result[ticket_id] = {
            "id": ticket_id,
            "tracking_code": tracking,
            "category": category,
            "summary": summary,
            "ward": "Ward 14",
            "status": "pending",
            "latitude": lat,
            "longitude": lng,
            "photo_url": "https://placehold.co/800x600?text=Civic+issue+photo",
            "resolution_photo_url": None,
            "upvote_count": votes,
            "created_at": created,
            "escalated_at": None,
            "resolved_at": None,
            "_voters": set(),
        }
    return result


demo_tickets = _fallback_tickets()

app = FastAPI(title="NagarDrishti API", version="1.0.0")
origins = [origin.strip() for origin in os.getenv("WEB_ORIGIN", "http://localhost:3000").split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _clean_ticket(row: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in row.items() if not key.startswith("_")}


def _all_tickets(ward: str | None = None) -> list[dict[str, Any]]:
    if supabase is not None:
        query = supabase.table("tickets").select(TICKET_FIELDS).order("created_at", desc=True)
        if ward:
            query = query.eq("ward", ward)
        return query.execute().data or []
    rows = [_clean_ticket(row) for row in demo_tickets.values()]
    if ward:
        rows = [row for row in rows if row["ward"] == ward]
    return sorted(rows, key=lambda row: row["created_at"], reverse=True)


def _get_ticket(ticket_id: str) -> dict[str, Any] | None:
    if supabase is not None:
        result = supabase.table("tickets").select(TICKET_FIELDS).eq("id", ticket_id).maybe_single().execute()
        return result.data
    row = demo_tickets.get(ticket_id)
    return _clean_ticket(row) if row else None


def _distance_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_radius_m = 6_371_000
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lng2 - lng1)
    value = math.sin(delta_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2) ** 2
    return 2 * earth_radius_m * math.atan2(math.sqrt(value), math.sqrt(1 - value))


def _make_tracking_code() -> str:
    return f"ND-{secrets.token_hex(4).upper()}"


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "mode": "supabase" if supabase is not None else "demo",
        "gemini_enabled": bool(os.getenv("GEMINI_API_KEY")),
    }


@app.get("/api/tickets")
def list_tickets(
    ward: str | None = Query(default=None),
    category: Category | None = Query(default=None),
    status: TicketStatus | None = Query(default=None),
) -> list[dict[str, Any]]:
    try:
        rows = _all_tickets(ward)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Ticket service is temporarily unavailable") from exc
    if category:
        rows = [row for row in rows if row["category"] == category]
    if status:
        rows = [row for row in rows if row["status"] == status]
    return rows


@app.post("/api/ai/classify")
def classify_issue(request: ClassifyRequest) -> dict[str, Any]:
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
                "Inspect the civic issue photo and user note. Return only JSON with category (one of pothole, garbage, streetlight, water, drainage, other), summary (short plain text), and confidence (0 to 1).",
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
            # Do not leak provider response data or credentials; continue with local demo classification.
            used_ai = False
    if not used_ai:
        text = f"{request.description}".lower()
        keywords = {
            "pothole": ("pothole", "road", "crater"),
            "garbage": ("garbage", "trash", "waste", "rubbish"),
            "streetlight": ("light", "lamp", "streetlight"),
            "water": ("water", "leak", "pipe"),
            "drainage": ("drain", "sewer", "flood"),
        }
        category = next((name for name, words in keywords.items() if any(word in text for word in words)), "other")
        summary = summary or "Civic issue reported from photo"
    return {"category": category, "summary": summary, "confidence": confidence, "source": "gemini" if used_ai else "demo"}


@app.post("/api/tickets/check-duplicates")
def check_duplicates(request: DuplicateCheck) -> dict[str, Any]:
    try:
        if supabase is not None:
            result = supabase.rpc(
                "find_nearby_tickets",
                {
                    "lat": request.latitude,
                    "lng": request.longitude,
                    "radius_m": request.radius_m,
                    "p_category": request.category,
                },
            ).execute()
            nearby = result.data or []
        else:
            nearby = []
            for ticket in _all_tickets():
                if request.category and ticket["category"] != request.category:
                    continue
                distance = _distance_m(request.latitude, request.longitude, ticket["latitude"], ticket["longitude"])
                if distance <= request.radius_m:
                    nearby.append({**ticket, "distance_m": round(distance, 1)})
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Duplicate check is temporarily unavailable") from exc
    return {"radius_m": request.radius_m, "matches": nearby, "has_duplicate": bool(nearby)}


@app.post("/api/tickets", status_code=201)
def create_ticket(request: TicketCreate) -> dict[str, Any]:
    tracking_code = _make_tracking_code()
    values = {
        "tracking_code": tracking_code,
        "category": request.category,
        "summary": request.summary.strip(),
        "ward": request.ward.strip(),
        "status": "pending",
        "latitude": request.latitude,
        "longitude": request.longitude,
        "photo_url": request.photo_url,
    }
    try:
        if supabase is not None:
            result = supabase.table("tickets").insert(values).execute()
            if not result.data:
                raise RuntimeError("Ticket insert returned no row")
            return result.data[0]
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Could not save this ticket") from exc
    ticket = {"id": str(uuid4()), **values, "resolution_photo_url": None, "upvote_count": 0,
              "created_at": now_iso(), "escalated_at": None, "resolved_at": None, "_voters": set()}
    demo_tickets[ticket["id"]] = ticket
    return _clean_ticket(ticket)


@app.post("/api/tickets/{ticket_id}/upvote")
def upvote_ticket(ticket_id: str, request: UpvoteRequest) -> dict[str, Any]:
    try:
        if supabase is not None:
            supabase.table("ticket_upvotes").insert({"ticket_id": ticket_id, "voter_key": request.voter_key}).execute()
            row = _get_ticket(ticket_id)
            if row is None:
                raise HTTPException(status_code=404, detail="Ticket not found")
            return row
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=409, detail="This device has already upvoted or the ticket was not found") from exc
    ticket = demo_tickets.get(ticket_id)
    if ticket is None:
        raise HTTPException(status_code=404, detail="Ticket not found")
    if request.voter_key in ticket["_voters"]:
        raise HTTPException(status_code=409, detail="This device has already upvoted this ticket")
    ticket["_voters"].add(request.voter_key)
    ticket["upvote_count"] += 1
    return _clean_ticket(ticket)


@app.patch("/api/tickets/{ticket_id}/status")
def update_ticket_status(ticket_id: str, request: StatusUpdate) -> dict[str, Any]:
    if request.status == "resolved" and not request.resolution_photo_url:
        raise HTTPException(status_code=422, detail="A proof photo is required to resolve a ticket")
    values: dict[str, Any] = {"status": request.status}
    if request.status == "resolved":
        values["resolution_photo_url"] = request.resolution_photo_url
        values["resolved_at"] = now_iso()
    elif request.status == "escalated":
        values["escalated_at"] = now_iso()
    try:
        if supabase is not None:
            result = supabase.table("tickets").update(values).eq("id", ticket_id).execute()
            if not result.data:
                raise HTTPException(status_code=404, detail="Ticket not found")
            return result.data[0]
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Could not update ticket status") from exc
    ticket = demo_tickets.get(ticket_id)
    if ticket is None:
        raise HTTPException(status_code=404, detail="Ticket not found")
    ticket.update(values)
    return _clean_ticket(ticket)


@app.post("/api/escalations/run")
def run_escalations() -> dict[str, Any]:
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
            if supabase is not None:
                result = supabase.table("tickets").update(update).eq("id", ticket["id"]).execute()
                updated = result.data[0] if result.data else {**ticket, **update}
            else:
                demo_tickets[ticket["id"]].update(update)
                updated = _clean_ticket(demo_tickets[ticket["id"]])
            escalated.append({key: updated[key] for key in (
                "id", "tracking_code", "category", "summary", "ward", "status", "created_at", "escalated_at"
            )})
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Could not generate the escalation packet") from exc
    return {"generated_at": now_iso(), "threshold_days": 7, "count": len(escalated), "tickets": escalated}