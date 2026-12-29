import sys
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from apps.api import main

client = TestClient(main.app)


class NearbySupabase:
    def __init__(self):
        self.rpc_name = None
        self.rpc_args = None

    def rpc(self, name, args):
        self.rpc_name = name
        self.rpc_args = args
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=[]))


class TableQuery:
    def __init__(self, rows):
        self.rows = rows

    def select(self, fields):
        return self

    def order(self, field, desc=False):
        return self

    def execute(self):
        return SimpleNamespace(data=self.rows)


class RpcUnavailableSupabase:
    def __init__(self, rows):
        self.rows = rows
        self.table_name = None

    def rpc(self, name, args):
        raise RuntimeError("find_nearby_tickets function is unavailable")

    def table(self, name):
        self.table_name = name
        return TableQuery(self.rows)


class BrokenSupabase:
    def table(self, name):
        return self

    def select(self, fields):
        return self

    def order(self, field, desc=False):
        return self

    def execute(self):
        raise RuntimeError("database connection failed")


class TrackingTable:
    def __init__(self, row):
        self.row = row
        self.fields = None
        self.lookup = None

    def select(self, fields):
        self.fields = fields
        return self

    def ilike(self, field, value):
        self.lookup = (field, value)
        return self

    def maybe_single(self):
        return self

    def execute(self):
        row = self.row
        if row and row["tracking_code"].casefold() != self.lookup[1].casefold():
            row = None
        return SimpleNamespace(data=row)


class TrackingSupabase:
    def __init__(self, row):
        self.query = TrackingTable(row)

    def table(self, name):
        assert name == "tickets"
        return self.query


class InsertTable:
    def __init__(self):
        self.values = None

    def insert(self, values):
        self.values = values
        return self

    def execute(self):
        return SimpleNamespace(data=[self.values])


class InsertSupabase:
    def __init__(self):
        self.query = InsertTable()

    def table(self, name):
        assert name == "tickets"
        return self.query


def test_ticket_endpoints_require_supabase(monkeypatch):
    monkeypatch.setattr(main, "supabase", None)

    assert client.get("/health").json()["mode"] == "unavailable"
    assert client.get("/api/tickets").status_code == 503
    assert client.post("/api/tickets/check-duplicates", json={
        "latitude": 25.0, "longitude": 85.0, "radius_m": 50,
    }).status_code == 503
    assert client.post("/api/tickets", json={
        "category": "other", "summary": "Broken public bench", "ward": "Central",
        "latitude": 25.0, "longitude": 85.0, "photo_url": "data:image/jpeg;base64,abc",
    }).status_code == 503
    assert client.post("/api/tickets/unknown/upvote", json={"voter_key": "device"}).status_code == 503
    assert client.patch("/api/tickets/unknown/status", json={"status": "in_progress"}).status_code == 503
    assert client.post("/api/escalations/run").status_code == 503


def test_nearby_ticket_list_forwards_center_and_radius(monkeypatch):
    database = NearbySupabase()
    monkeypatch.setattr(main, "supabase", database)
    response = client.get("/api/tickets?lat=25.6&lng=85.1&radius_m=8000")

    assert response.status_code == 200
    assert response.json() == []
    assert database.rpc_name == "find_nearby_tickets"
    assert database.rpc_args == {
        "lat": 25.6, "lng": 85.1, "radius_m": 8000, "p_category": None,
    }


def test_track_ticket_lookup_is_case_insensitive_and_returns_tracking_fields(monkeypatch):
    ticket = {
        "tracking_code": "ND-A1B2C3D4", "category": "pothole", "summary": "Road damage",
        "ward": "Central", "status": "resolved", "photo_url": "issue.jpg",
        "resolution_photo_url": "proof.jpg", "latitude": 25.6, "longitude": 85.1,
        "department": "Roads & Infrastructure", "jurisdiction_label": "Central, Bihar, India",
        "created_at": "2026-01-01T10:00:00+00:00", "updated_at": "2026-01-02T10:00:00+00:00",
    }
    database = TrackingSupabase(ticket)
    monkeypatch.setattr(main, "supabase", database)

    response = client.get("/api/tickets/track/nd-a1b2c3d4")

    assert response.status_code == 200
    assert response.json() == ticket
    assert database.query.lookup == ("tracking_code", "nd-a1b2c3d4")
    assert "updated_at" in database.query.fields
    assert "department" in database.query.fields
    assert "jurisdiction_label" in database.query.fields


@pytest.mark.parametrize(("category", "department"), [
    ("pothole", "Roads & Infrastructure"),
    ("garbage", "Sanitation & Waste Management"),
    ("streetlight", "Street Lighting & Electrical"),
    ("water", "Water Supply & Utilities"),
    ("drainage", "Drainage & Stormwater"),
    ("other", "General Civic Desk"),
])
def test_create_ticket_defaults_department_from_category_and_stores_jurisdiction(monkeypatch, category, department):
    database = InsertSupabase()
    monkeypatch.setattr(main, "supabase", database)

    response = client.post("/api/tickets", json={
        "category": category, "summary": "A civic issue to inspect", "ward": "Local area",
        "latitude": 10.0, "longitude": 20.0, "photo_url": "issue.jpg",
        "jurisdiction_label": "City, Region, Country",
    })

    assert response.status_code == 201
    assert database.query.values["department"] == department
    assert database.query.values["jurisdiction_label"] == "City, Region, Country"


def test_create_ticket_accepts_department_override(monkeypatch):
    database = InsertSupabase()
    monkeypatch.setattr(main, "supabase", database)

    response = client.post("/api/tickets", json={
        "category": "pothole", "summary": "A civic issue to inspect", "ward": "Local area",
        "latitude": 10.0, "longitude": 20.0, "photo_url": "issue.jpg",
        "department": "General Civic Desk",
    })

    assert response.status_code == 201
    assert database.query.values["department"] == "General Civic Desk"


def test_ticket_list_filters_by_department_and_jurisdiction(monkeypatch):
    rows = [
        {"id": "match", "department": "Water Supply & Utilities", "jurisdiction_label": "Springfield, Illinois, United States"},
        {"id": "other-department", "department": "Roads & Infrastructure", "jurisdiction_label": "Springfield, Illinois, United States"},
        {"id": "other-area", "department": "Water Supply & Utilities", "jurisdiction_label": "Springfield, Oregon, United States"},
    ]
    monkeypatch.setattr(main, "supabase", RpcUnavailableSupabase(rows))

    response = client.get("/api/tickets?department=Water%20Supply%20%26%20Utilities&jurisdiction=Illinois")

    assert response.status_code == 200
    assert [ticket["id"] for ticket in response.json()] == ["match"]


def test_track_ticket_lookup_returns_404_when_missing(monkeypatch):
    monkeypatch.setattr(main, "supabase", TrackingSupabase(None))

    response = client.get("/api/tickets/track/ND-FFFFFFFF")

    assert response.status_code == 404


def test_supabase_client_strips_url_slashes_and_accepts_legacy_and_new_keys(monkeypatch):
    received = []

    def create_client(url, key):
        received.append((url, key))
        return object()

    monkeypatch.setitem(sys.modules, "supabase", SimpleNamespace(create_client=create_client))
    monkeypatch.setenv("SUPABASE_URL", " https://example.supabase.co/// ")
    for key in ("legacy-jwt-key", "sb_secret_server-key", "sb_publishable_client-key"):
        monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", f" {key} ")
        assert main._create_supabase_client() is not None

    assert received == [
        ("https://example.supabase.co", "legacy-jwt-key"),
        ("https://example.supabase.co", "sb_secret_server-key"),
        ("https://example.supabase.co", "sb_publishable_client-key"),
    ]


def test_nearby_ticket_list_falls_back_to_direct_table_select(monkeypatch):
    rows = [
        {"id": "near", "latitude": 25.6, "longitude": 85.1, "ward": "Ward 1"},
        {"id": "far", "latitude": 25.6, "longitude": 85.3, "ward": "Ward 1"},
    ]
    database = RpcUnavailableSupabase(rows)
    monkeypatch.setattr(main, "supabase", database)

    response = client.get("/api/tickets?lat=25.6&lng=85.1&radius_m=1000")

    assert response.status_code == 200
    assert [ticket["id"] for ticket in response.json()] == ["near"]
    assert database.table_name == "tickets"


def test_ticket_list_logs_and_returns_diagnostic_detail_outside_strict_prod(monkeypatch, caplog):
    monkeypatch.setattr(main, "supabase", BrokenSupabase())
    monkeypatch.setenv("APP_ENV", "development")

    with caplog.at_level("ERROR"):
        response = client.get("/api/tickets")

    assert response.status_code == 503
    assert response.json()["detail"] == "Ticket service error: database connection failed"
    assert any(record.exc_info for record in caplog.records)


def test_ticket_list_hides_diagnostic_detail_in_strict_prod(monkeypatch):
    monkeypatch.setattr(main, "supabase", BrokenSupabase())
    monkeypatch.setenv("APP_ENV", "production")

    response = client.get("/api/tickets")

    assert response.status_code == 503
    assert response.json()["detail"] == "Ticket service is temporarily unavailable"


def test_nearby_ticket_list_returns_empty_when_rpc_and_table_have_no_rows(monkeypatch):
    monkeypatch.setattr(main, "supabase", RpcUnavailableSupabase([]))

    response = client.get("/api/tickets?lat=25.6&lng=85.1&radius_m=1000")

    assert response.status_code == 200
    assert response.json() == []


def test_ticket_list_hides_diagnostics_when_environment_is_unset(monkeypatch):
    monkeypatch.setattr(main, "supabase", BrokenSupabase())
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    monkeypatch.delenv("STRICT_PROD", raising=False)

    response = client.get("/api/tickets")

    assert response.status_code == 503
    assert response.json()["detail"] == "Ticket service is temporarily unavailable"


def test_nearby_ticket_list_requires_coordinate_pair(monkeypatch):
    monkeypatch.setattr(main, "supabase", NearbySupabase())

    assert client.get("/api/tickets?lat=25.6").status_code == 422


def test_resolving_ticket_requires_proof_photo(monkeypatch):
    monkeypatch.setattr(main, "supabase", None)
    response = client.patch("/api/tickets/unknown/status", json={"status": "resolved"})

    assert response.status_code == 422
    assert "proof photo" in response.json()["detail"]


def test_classification_has_safe_local_fallback(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    response = client.post("/api/ai/classify", json={"description": "There is a large pothole in the road"})

    assert response.status_code == 200
    assert response.json()["category"] == "pothole"
    assert response.json()["source"] == "local"