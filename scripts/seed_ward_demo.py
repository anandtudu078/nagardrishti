"""Seed six fictional Patna Ward 14 tickets into the configured Supabase project."""

from __future__ import annotations

import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / "apps" / "api" / ".env")

DEMO_TICKETS = [
    {
        "tracking_code": "ND-W14-DEMO-001",
        "category": "pothole",
        "summary": "Deep pothole near the Ward 14 community clinic",
        "latitude": 25.60930,
        "longitude": 85.13760,
        "days_old": 9,
        "votes": 0,
    },
    {
        "tracking_code": "ND-W14-DEMO-002",
        "category": "pothole",
        "summary": "Road surface broken beside the community clinic",
        "latitude": 25.60946,
        "longitude": 85.13760,
        "days_old": 3,
        "votes": 12,
    },
    {
        "tracking_code": "ND-W14-DEMO-003",
        "category": "garbage",
        "summary": "Overflowing waste bin at the market entrance",
        "latitude": 25.61110,
        "longitude": 85.13920,
        "days_old": 2,
        "votes": 4,
    },
    {
        "tracking_code": "ND-W14-DEMO-004",
        "category": "streetlight",
        "summary": "Streetlight not working on the school lane",
        "latitude": 25.60780,
        "longitude": 85.13570,
        "days_old": 5,
        "votes": 6,
    },
    {
        "tracking_code": "ND-W14-DEMO-005",
        "category": "drainage",
        "summary": "Blocked roadside drain after recent rain",
        "latitude": 25.61230,
        "longitude": 85.13640,
        "days_old": 1,
        "votes": 3,
    },
    {
        "tracking_code": "ND-W14-DEMO-006",
        "category": "water",
        "summary": "Water pipe leak near the bus stop",
        "latitude": 25.60690,
        "longitude": 85.14010,
        "days_old": 4,
        "votes": 2,
    },
]


def main() -> int:
    url = os.getenv("SUPABASE_URL")
    service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not service_key:
        print("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in apps/api/.env before seeding.", file=sys.stderr)
        return 1

    client = create_client(url, service_key)
    tracking_codes = [ticket["tracking_code"] for ticket in DEMO_TICKETS]
    client.table("tickets").delete().in_("tracking_code", tracking_codes).execute()

    now = datetime.now(timezone.utc)
    rows = [
        {
            "tracking_code": ticket["tracking_code"],
            "category": ticket["category"],
            "summary": ticket["summary"],
            "ward": "Ward 14",
            "status": "pending",
            "latitude": ticket["latitude"],
            "longitude": ticket["longitude"],
            "photo_url": "https://placehold.co/800x600?text=Ward+14+civic+issue",
            "upvote_count": 0,
            "created_at": (now - timedelta(days=ticket["days_old"])).isoformat(),
        }
        for ticket in DEMO_TICKETS
    ]
    inserted = client.table("tickets").insert(rows).execute().data or []
    ids_by_tracking_code = {row["tracking_code"]: row["id"] for row in inserted}

    vote_rows = [
        {"ticket_id": ids_by_tracking_code[ticket["tracking_code"]], "voter_key": f"ward14-demo-neighbor-{index:02d}"}
        for ticket in DEMO_TICKETS
        for index in range(1, ticket["votes"] + 1)
    ]
    if vote_rows:
        client.table("ticket_upvotes").insert(vote_rows).execute()

    print(f"Seeded {len(inserted)} Ward 14 tickets and {len(vote_rows)} upvotes.")
    print("ND-W14-DEMO-001 is pending for 9 days; ND-W14-DEMO-002 is about 18m away with 12 upvotes.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())