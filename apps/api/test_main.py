import base64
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


class AtomicUpvoteSupabase:
    def __init__(self):
        self.rpc_name = None
        self.rpc_args = None

    def rpc(self, name, args):
        self.rpc_name = name
        self.rpc_args = args
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=[{"tracking_code": "ND-A1B2C3D4", "upvotes": 8}]))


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


class DepartmentContactTable:
    def __init__(self, rows):
        self.rows = rows
        self.filters = {}

    def select(self, fields):
        return self

    def ilike(self, field, value):
        self.filters[field] = value
        return self

    def execute(self):
        rows = [
            row for row in self.rows
            if all(str(row.get(field, "")).casefold() == value.casefold() for field, value in self.filters.items())
        ]
        return SimpleNamespace(data=rows)


class DispatchSupabase:
    def __init__(self, contacts):
        self.ticket_query = InsertTable()
        self.contact_query = DepartmentContactTable(contacts)

    def table(self, name):
        if name == "tickets":
            return self.ticket_query
        assert name == "department_contacts"
        return self.contact_query


def test_ticket_endpoints_require_supabase(monkeypatch):
    monkeypatch.setattr(main, "supabase", None)

    assert client.get("/health").json()["mode"] == "unavailable"
    assert client.get("/api/tickets").status_code == 503
    assert client.post("/api/tickets/check-duplicates", json={
        "latitude": 25.0, "longitude": 85.0, "radius_m": 50,
    }).status_code == 503
    assert client.post("/api/tickets", json={
        "category": "other", "summary": "Broken public bench", "ward": "Central",
        "latitude": 25.0, "longitude": 85.0, "photo_url": "https://example.test/issue.jpg",
    }).status_code == 503
    assert client.post("/api/tickets/unknown/upvote", json={"voter_key": "device"}).status_code == 503
    monkeypatch.setenv("ADMIN_PASSCODE", "test-admin-passcode")
    admin_headers = {"X-Admin-Passcode": "test-admin-passcode"}
    assert client.patch("/api/tickets/unknown/status", json={"status": "in_progress"}, headers=admin_headers).status_code == 503
    assert client.post("/api/escalations/run", headers=admin_headers).status_code == 503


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


def test_empty_admin_filter_params_are_treated_as_unset(monkeypatch):
    requested = []

    def all_tickets(ward=None, latitude=None, longitude=None, radius_m=5000):
        requested.append(ward)
        return []

    monkeypatch.setattr(main, "_all_tickets", all_tickets)
    response = client.get("/api/tickets?jurisdiction=&district=&state=")

    assert response.status_code == 200
    assert response.json() == []
    assert requested == [None]


def test_nearby_endpoint_filters_open_tickets_by_department(monkeypatch):
    rows = [
        {"id": "roads", "department": "PWD / Road Construction Department", "status": "pending", "distance_m": 42, "upvote_count": 6},
        {"id": "water", "department": "Water Supply / PHED / Jal Board", "status": "pending", "distance_m": 28},
        {"id": "resolved", "department": "PWD / Road Construction Department", "status": "resolved", "distance_m": 12},
    ]
    requested = []

    def nearby_rows(ward=None, latitude=None, longitude=None, radius_m=5000):
        requested.append((latitude, longitude, radius_m))
        return rows

    monkeypatch.setattr(main, "_all_tickets", nearby_rows)

    response = client.get(
        "/api/tickets/nearby?lat=23.7&lng=86.4&department=PWD%20%2F%20Road%20Construction%20Department"
    )

    assert response.status_code == 200
    assert [ticket["id"] for ticket in response.json()] == ["roads"]
    assert response.json()[0]["distance_m"] == 42
    assert response.json()[0]["upvotes"] == 6
    assert requested == [(23.7, 86.4, 5000)]


def test_track_ticket_lookup_is_case_insensitive_and_returns_tracking_fields(monkeypatch):
    ticket = {
        "tracking_code": "ND-A1B2C3D4", "category": "pothole", "summary": "Road damage",
        "ward": "Central",
        "status": "resolved", "photo_url": "https://example.test/issue.jpg",
        "resolution_photo_url": "proof.jpg", "latitude": 25.6, "longitude": 85.1,
        "department": "PWD / Road Construction Department", "jurisdiction_label": "Central, Bihar, India",
        "upvotes": 8,
        "district": None, "state": None, "pin_code": None,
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
    assert "upvotes" in database.query.fields
    assert not {"district", "state", "pin_code"}.intersection(database.query.fields)


def test_tracking_code_short_alias_returns_same_tracking_response(monkeypatch):
    ticket = {
        "tracking_code": "ND-A1B2C3D4", "category": "pothole", "summary": "Road damage",
        "ward": "Central", "status": "pending", "photo_url": "https://example.test/issue.jpg",
        "resolution_photo_url": None, "latitude": 25.6, "longitude": 85.1,
        "department": "PWD / Road Construction Department", "jurisdiction_label": "Central, Bihar",
        "upvotes": 2, "created_at": "2026-01-01T10:00:00+00:00", "updated_at": "2026-01-01T10:00:00+00:00",
    }
    monkeypatch.setattr(main, "supabase", TrackingSupabase(ticket))

    response = client.get("/api/tickets/nd-a1b2c3d4")

    assert response.status_code == 200
    assert response.json()["tracking_code"] == "ND-A1B2C3D4"
    assert response.json()["upvotes"] == 2


def test_tracking_lookup_falls_back_when_optional_upvotes_column_is_missing(monkeypatch, caplog):
    class OptionalColumnQuery(TrackingTable):
        def execute(self):
            if "upvotes" in self.fields.split(","):
                raise RuntimeError("column tickets.upvotes does not exist")
            self.fallback_fields = self.fields
            row = {key: value for key, value in self.row.items() if key != "upvotes"}
            return SimpleNamespace(data=row)

    class OptionalColumnSupabase:
        def __init__(self):
            self.query = OptionalColumnQuery({
                "tracking_code": "ND-A1B2C3D4", "category": "pothole", "summary": "Road damage",
                "ward": "Central", "status": "pending", "photo_url": "https://example.test/issue.jpg",
                "resolution_photo_url": None, "latitude": 25.6, "longitude": 85.1,
                "department": "PWD / Road Construction Department", "jurisdiction_label": "Central, Bihar",
                "upvote_count": 4, "created_at": "2026-01-01T10:00:00+00:00", "updated_at": "2026-01-01T10:00:00+00:00",
            })

        def table(self, name):
            assert name == "tickets"
            return self.query

    database = OptionalColumnSupabase()
    monkeypatch.setattr(main, "supabase", database)

    with caplog.at_level("WARNING"):
        response = client.get("/api/tickets/track/ND-A1B2C3D4")

    assert response.status_code == 200
    assert response.json()["upvotes"] == 4
    assert "upvotes" not in database.query.fallback_fields.split(",")
    assert "optional tickets.upvotes column is missing" in caplog.text


def test_tracking_code_upvote_uses_atomic_rpc_and_returns_count(monkeypatch):
    database = AtomicUpvoteSupabase()
    monkeypatch.setattr(main, "supabase", database)

    response = client.post("/api/tickets/nd-a1b2c3d4/upvote")

    assert response.status_code == 200
    assert response.json() == {"tracking_code": "ND-A1B2C3D4", "upvotes": 8}
    assert database.rpc_name == "increment_ticket_upvotes"
    assert database.rpc_args == {"p_tracking_code": "nd-a1b2c3d4"}


@pytest.mark.parametrize(
    ("upvotes", "upvote_count", "expected"),
    [(None, 4, 4), (None, None, 0), (3, None, 3)],
)
def test_present_ticket_normalizes_missing_upvote_counts(upvotes, upvote_count, expected):
    ticket = main._present_ticket({"upvotes": upvotes, "upvote_count": upvote_count})

    assert ticket["upvotes"] == expected
    assert ticket["upvote_count"] == expected


def test_default_cors_origins_include_deployed_web_and_local_dev_ports():
    origins = main._cors_origins("")

    assert "https://nagardrishti-blond.vercel.app" in origins
    assert "http://localhost:3000" in origins
    assert "http://localhost:3001" in origins
    assert "http://127.0.0.1:3000" in origins


def test_configured_cors_origins_are_added_without_duplicates():
    origins = main._cors_origins("https://preview.example.test,http://localhost:3000")

    assert origins.count("http://localhost:3000") == 1
    assert "https://preview.example.test" in origins


@pytest.mark.parametrize("origin", [
    "https://nagardrishti-blond.vercel.app",
    "https://nagardrishti-git-demo-anand.vercel.app",
    "http://localhost:3000",
    "http://localhost:3001",
])
def test_cors_preflight_allows_web_origins(origin):
    response = client.options(
        "/health",
        headers={"Origin": origin, "Access-Control-Request-Method": "GET"},
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin


def test_tracking_code_upvote_is_limited_to_thirty_requests_per_minute(monkeypatch):
    monkeypatch.setattr(main, "supabase", AtomicUpvoteSupabase())
    headers = {"X-Forwarded-For": "198.51.100.77"}

    responses = [client.post("/api/tickets/ND-A1B2C3D4/upvote", headers=headers) for _ in range(31)]

    assert all(response.status_code == 200 for response in responses[:30])
    assert responses[-1].status_code == 429


def test_reverse_geocode_returns_indian_address_parts_and_jurisdiction(monkeypatch):
    requested = []

    class NominatimResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {
                "display_name": "Boring Road, Patna, Bihar, India",
                "address": {
                    "neighbourhood": "Boring Road",
                    "county": "Patna",
                    "state_district": "Patna district",
                    "state": "Bihar",
                    "postcode": "800001",
                    "country": "India",
                },
            }

    def reverse_request(url, *, params, headers, timeout):
        requested.append((url, params, headers, timeout))
        return NominatimResponse()

    monkeypatch.setattr(main, "_reverse_geocode_cache", {})
    monkeypatch.setattr(main, "_last_nominatim_request", 0.0)
    monkeypatch.setattr(main.httpx, "get", reverse_request)
    response = client.get("/api/location/reverse?lat=25.6123&lng=85.1234")

    assert response.status_code == 200
    assert response.json() == {
        "locality": "Boring Road",
        "ward": "Boring Road",
        "district": "Patna",
        "state": "Bihar",
        "pin_code": "800001",
        "jurisdiction_label": "Boring Road, Patna, Bihar, India",
    }
    assert requested[0][0] == "https://nominatim.openstreetmap.org/reverse"
    assert requested[0][1] == {
        "format": "jsonv2", "addressdetails": 1, "lat": 25.6123, "lon": 85.1234,
    }
    assert requested[0][2]["User-Agent"] == main.NOMINATIM_USER_AGENT
    assert "https://" in requested[0][2]["User-Agent"]


def test_reverse_geocode_returns_empty_optional_address_parts_when_missing(monkeypatch):
    class NominatimResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {"display_name": "India", "address": {"country": "India"}}

    monkeypatch.setattr(main, "_reverse_geocode_cache", {})
    monkeypatch.setattr(main, "_last_nominatim_request", 0.0)
    monkeypatch.setattr(main.httpx, "get", lambda *args, **kwargs: NominatimResponse())
    response = client.get("/api/location/reverse?lat=25.6123&lng=85.1234")

    assert response.status_code == 200
    assert response.json() == {
        "locality": "", "ward": "", "district": "", "state": "", "pin_code": "", "jurisdiction_label": "India",
    }


def test_reverse_geocode_builds_jurisdiction_from_city_district_and_state(monkeypatch):
    class NominatimResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {"address": {"city": "Dhanbad", "state_district": "Dhanbad", "state": "Jharkhand"}}

    monkeypatch.setattr(main, "_reverse_geocode_cache", {})
    monkeypatch.setattr(main, "_last_nominatim_request", 0.0)
    monkeypatch.setattr(main.httpx, "get", lambda *args, **kwargs: NominatimResponse())
    response = client.get("/api/location/reverse?lat=23.7957&lng=86.4304")

    assert response.status_code == 200
    assert response.json() == {
        "locality": "Dhanbad", "ward": "Dhanbad", "district": "Dhanbad", "state": "Jharkhand", "pin_code": "",
        "jurisdiction_label": "Dhanbad, Jharkhand",
    }


def test_reverse_geocode_caches_rounded_coordinates(monkeypatch):
    requested = []

    class NominatimResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {"address": {"suburb": "Bank More", "state": "Jharkhand"}}

    def reverse_request(*args, **kwargs):
        requested.append((args, kwargs))
        return NominatimResponse()

    monkeypatch.setattr(main, "_reverse_geocode_cache", {})
    monkeypatch.setattr(main, "_last_nominatim_request", 0.0)
    monkeypatch.setattr(main.httpx, "get", reverse_request)
    first = client.get("/api/location/reverse?lat=23.795701&lng=86.430401")
    second = client.get("/api/location/reverse?lat=23.795704&lng=86.430404")

    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    assert len(requested) == 1


def test_reverse_geocode_cache_uses_three_decimal_coordinates(monkeypatch):
    requested = []

    class NominatimResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {"address": {"city": "Dhanbad", "state": "Jharkhand"}}

    monkeypatch.setattr(main, "_reverse_geocode_cache", {})
    monkeypatch.setattr(main, "_last_nominatim_request", 0.0)
    monkeypatch.setattr(main.httpx, "get", lambda *args, **kwargs: (requested.append(kwargs) or NominatimResponse()))

    first = client.get("/api/location/reverse?lat=23.79531&lng=86.43031")
    second = client.get("/api/location/reverse?lat=23.79549&lng=86.43049")

    assert first.status_code == second.status_code == 200
    assert len(requested) == 1


def test_reverse_geocode_throttles_distinct_upstream_requests(monkeypatch):
    requested = []
    waits = []
    clock = [100.0]

    class NominatimResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {"address": {"city": "Dhanbad", "state": "Jharkhand"}}

    def sleep(seconds):
        waits.append(seconds)
        clock[0] += seconds

    def reverse_request(*args, **kwargs):
        requested.append((args, kwargs))
        return NominatimResponse()

    monkeypatch.setattr(main, "_reverse_geocode_cache", {})
    monkeypatch.setattr(main, "_last_nominatim_request", 99.5)
    monkeypatch.setattr(main.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(main.time, "sleep", sleep)
    monkeypatch.setattr(main.httpx, "get", reverse_request)
    first = client.get("/api/location/reverse?lat=21.1&lng=85.1")
    second = client.get("/api/location/reverse?lat=21.2&lng=85.2")

    assert first.status_code == second.status_code == 200
    assert len(requested) == 2
    assert waits == pytest.approx([0.5, 1.0])


@pytest.mark.parametrize(("category", "department"), [
    ("pothole", "PWD / Road Construction Department"),
    ("garbage", "Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads)"),
    ("streetlight", "Electricity Board / DISCOM (Streetlights & Power)"),
    ("water", "Water Supply / PHED / Jal Board"),
    ("drainage", "Drainage & Sewerage Board"),
    ("traffic", "Traffic Police / Transport Department"),
    ("other", "District Collectorate / DC Office (General Grievance)"),
])
def test_create_ticket_defaults_department_from_category_and_stores_jurisdiction(monkeypatch, category, department):
    database = InsertSupabase()
    monkeypatch.setattr(main, "supabase", database)

    response = client.post("/api/tickets", json={
        "category": category, "summary": "A civic issue to inspect", "ward": "Local area",
        "latitude": 10.0, "longitude": 20.0, "photo_url": "https://example.test/issue.jpg",
        "jurisdiction_label": "City, Region, Country",
    }, headers={"X-Forwarded-For": f"198.51.100.{sorted(main.CATEGORIES).index(category) + 1}"})

    assert response.status_code == 201
    assert database.query.values["department"] == department
    assert database.query.values["jurisdiction_label"] == "City, Region, Country"


def test_create_ticket_avoids_optional_address_columns_in_insert(monkeypatch):
    database = InsertSupabase()
    monkeypatch.setattr(main, "supabase", database)

    response = client.post("/api/tickets", json={
        "category": "pothole", "summary": "A civic issue to inspect", "ward": "Central Ward",
        "district": "Dhanbad", "state": "Jharkhand", "pin_code": "826001",
        "latitude": 23.7957, "longitude": 86.4304, "photo_url": "https://example.test/issue.jpg",
        "jurisdiction_label": "Bank More, Dhanbad, Jharkhand",
    }, headers={"X-Forwarded-For": "198.51.100.91"})

    assert response.status_code == 201
    assert not {"district", "state", "pin_code"}.intersection(database.query.values)
    assert database.query.values["ward"] == "Central Ward"
    assert database.query.values["jurisdiction_label"] == "Bank More, Dhanbad, Jharkhand"
    assert response.json()["summary"] == "A civic issue to inspect"
    assert response.json()["district"] == "Dhanbad"
    assert response.json()["state"] == "Jharkhand"
    assert response.json()["pin_code"] == "826001"
    assert "nd-address" in database.query.values["summary"]


def test_ticket_creation_stores_optional_reporter_email_when_column_is_available(monkeypatch):
    class ReporterEmailQuery(InsertTable):
        def __init__(self):
            super().__init__()
            self.updated = None

        def update(self, values):
            self.updated = values
            return self

        def eq(self, field, value):
            self.lookup = (field, value)
            return self

    class ReporterEmailSupabase:
        def __init__(self):
            self.query = ReporterEmailQuery()

        def table(self, name):
            assert name == "tickets"
            return self.query

    database = ReporterEmailSupabase()
    monkeypatch.setattr(main, "supabase", database)
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("RESEND_FROM_EMAIL", raising=False)

    response = client.post("/api/tickets", json={
        "category": "other", "summary": "A civic issue to inspect", "ward": "Local area",
        "latitude": 10.0, "longitude": 20.0, "photo_url": "https://example.test/issue.jpg",
        "reporter_email": "citizen@example.test",
    }, headers={"X-Forwarded-For": "198.51.100.78"})

    assert response.status_code == 201
    assert database.query.updated == {"reporter_email": "citizen@example.test"}
    assert database.query.lookup == ("tracking_code", response.json()["tracking_code"])
    assert "reporter_email" not in response.json()


def test_invalid_reporter_email_is_rejected():
    response = client.post("/api/tickets", json={
        "category": "other", "summary": "A civic issue to inspect", "ward": "Local area",
        "latitude": 10.0, "longitude": 20.0, "photo_url": "https://example.test/issue.jpg",
        "reporter_email": "not-an-email",
    }, headers={"X-Forwarded-For": "198.51.100.79"})

    assert response.status_code == 422
    assert "valid email" in response.json()["detail"]


def test_ticket_rejects_whitespace_only_ward():
    response = client.post("/api/tickets", json={
        "category": "other", "summary": "A civic issue to inspect", "ward": "   ",
        "latitude": 10.0, "longitude": 20.0, "photo_url": "https://example.test/issue.jpg",
    }, headers={"X-Forwarded-For": "198.51.100.80"})

    assert response.status_code == 422
    assert "Ward / locality cannot be empty" in response.json()["detail"]


def test_resolving_ticket_queues_reporter_email_with_note_and_proof(monkeypatch):
    class StatusQuery:
        def __init__(self, database):
            self.database = database
            self.fields = None
            self.values = None
            self.lookup = None

        def select(self, fields):
            self.fields = fields
            return self

        def update(self, values):
            self.values = values
            return self

        def eq(self, field, value):
            self.lookup = (field, value)
            return self

        def maybe_single(self):
            return self

        def execute(self):
            if self.fields:
                return SimpleNamespace(data={"tracking_code": "ND-RESOLVED", "reporter_email": "citizen@example.test"})
            if self.values:
                row = {**self.database.ticket, **self.values}
                return SimpleNamespace(data=[row])
            return SimpleNamespace(data=None)

    class StatusSupabase:
        def __init__(self):
            self.ticket = {
                "id": "ticket-id", "tracking_code": "ND-RESOLVED", "category": "pothole",
                "summary": "Repaired road", "ward": "Central", "department": "PWD / Road Construction Department",
                "jurisdiction_label": "Central, Bihar", "status": "pending", "latitude": 25.0, "longitude": 85.0,
                "photo_url": "https://example.test/before.jpg", "resolution_photo_url": None,
                "upvote_count": 0, "upvotes": 0, "created_at": "2026-01-01T00:00:00+00:00",
                "escalated_at": None, "resolved_at": None,
            }

        def table(self, name):
            assert name == "tickets"
            return StatusQuery(self)

    database = StatusSupabase()
    scheduled = []
    sent = []
    monkeypatch.setattr(main, "supabase", database)
    monkeypatch.setenv("ADMIN_PASSCODE", "test-admin-passcode")
    monkeypatch.setenv("RESEND_API_KEY", "test-resend-key")
    monkeypatch.setenv("RESEND_FROM_EMAIL", "reports@example.test")
    monkeypatch.setenv("FRONTEND_URL", "https://civic.example.test")
    monkeypatch.setattr(main.BackgroundTasks, "add_task", lambda self, func, *args, **kwargs: scheduled.append((func, args)))
    monkeypatch.setattr(
        main,
        "httpx",
        SimpleNamespace(post=lambda url, **kwargs: (sent.append((url, kwargs)) or SimpleNamespace(raise_for_status=lambda: None))),
        raising=False,
    )

    result = main.update_ticket_status(
        main.BackgroundTasks(),
        "ticket-id",
        main.StatusUpdate(
            status="resolved",
            resolution_photo_url="https://example.test/after.jpg",
            resolution_note="The road surface was repaired.",
        ),
        "test-admin-passcode",
    )

    assert result["status"] == "resolved"
    assert len(scheduled) == 1
    scheduled[0][0](*scheduled[0][1])
    assert len(sent) == 1
    message = sent[0][1]["json"]
    assert message["to"] == ["citizen@example.test"]
    assert "ND-RESOLVED" in message["text"]
    assert "Status: Resolved" in message["text"]
    assert "The road surface was repaired." in message["text"]
    assert "https://example.test/after.jpg" in message["text"]


def test_resolution_email_without_provider_configuration_logs_and_returns(caplog, monkeypatch):
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("RESEND_FROM_EMAIL", raising=False)

    with caplog.at_level("WARNING"):
        main._dispatch_resolution_email("citizen@example.test", "ND-NO-CONFIG", None, None)

    assert "RESEND_API_KEY" in caplog.text


def test_resolution_without_reporter_email_logs_and_does_not_queue(monkeypatch, caplog):
    ticket = {
        "id": "ticket-id", "tracking_code": "ND-NO-REPORTER", "category": "pothole",
        "summary": "Road issue", "ward": "Central", "department": "PWD / Road Construction Department",
        "jurisdiction_label": "Central, Bihar", "status": "pending", "latitude": 25.0, "longitude": 85.0,
        "photo_url": "https://example.test/before.jpg", "resolution_photo_url": None,
        "upvote_count": 0, "upvotes": 0, "created_at": "2026-01-01T00:00:00+00:00",
        "escalated_at": None, "resolved_at": None, "reporter_email": None,
    }

    class StatusQuery:
        def __init__(self, values=None):
            self.values = values
            self.fields = None

        def select(self, fields):
            self.fields = fields
            return self

        def update(self, values):
            self.values = values
            return self

        def eq(self, field, value):
            return self

        def maybe_single(self):
            return self

        def execute(self):
            if self.values:
                ticket.update(self.values)
                return SimpleNamespace(data=[dict(ticket)])
            return SimpleNamespace(data=dict(ticket))

    class StatusSupabase:
        def table(self, name):
            assert name == "tickets"
            return StatusQuery()

    scheduled = []
    monkeypatch.setattr(main, "supabase", StatusSupabase())
    monkeypatch.setenv("ADMIN_PASSCODE", "test-admin-passcode")
    monkeypatch.setattr(main.BackgroundTasks, "add_task", lambda self, func, *args, **kwargs: scheduled.append(func))

    with caplog.at_level("INFO"):
        result = main.update_ticket_status(
            main.BackgroundTasks(),
            "ticket-id",
            main.StatusUpdate(status="resolved", resolution_photo_url="https://example.test/after.jpg"),
            "test-admin-passcode",
        )

    assert result["status"] == "resolved"
    assert scheduled == []
    assert "no reporter_email is configured" in caplog.text


def test_create_ticket_returns_insert_failure_detail_outside_production(monkeypatch):
    class FailedInsert:
        def insert(self, values):
            return self

        def execute(self):
            raise RuntimeError("database insert rejected")

    class FailedInsertSupabase:
        def table(self, name):
            assert name == "tickets"
            return FailedInsert()

    monkeypatch.setattr(main, "supabase", FailedInsertSupabase())
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.delenv("STRICT_PROD", raising=False)

    response = client.post("/api/tickets", json={
        "category": "pothole", "summary": "A civic issue to inspect", "ward": "Local area",
        "latitude": 10.0, "longitude": 20.0, "photo_url": "https://example.test/issue.jpg",
    }, headers={"X-Forwarded-For": "198.51.100.92"})

    assert response.status_code == 503
    assert response.json()["detail"] == "Could not save this ticket: database insert rejected"


def test_create_ticket_accepts_department_override(monkeypatch):
    database = InsertSupabase()
    monkeypatch.setattr(main, "supabase", database)

    response = client.post("/api/tickets", json={
        "category": "pothole", "summary": "A civic issue to inspect", "ward": "Local area",
        "latitude": 10.0, "longitude": 20.0, "photo_url": "https://example.test/issue.jpg",
        "department": "Traffic Police / Transport Department",
    }, headers={"X-Forwarded-For": "198.51.100.20"})

    assert response.status_code == 201
    assert database.query.values["department"] == "Traffic Police / Transport Department"


def test_ticket_creation_reports_email_dispatch_false_without_resend_configuration(monkeypatch):
    monkeypatch.setattr(main, "supabase", InsertSupabase())
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("RESEND_FROM_EMAIL", raising=False)

    response = client.post("/api/tickets", json={
        "category": "other", "summary": "A civic issue to inspect", "ward": "Local area",
        "jurisdiction_label": "Example City, Region, Country", "latitude": 10.0, "longitude": 20.0,
        "photo_url": "https://example.test/issue.jpg",
    }, headers={"X-Forwarded-For": "198.51.100.61"})

    assert response.status_code == 201
    assert response.json()["email_dispatched"] is False


def test_ticket_creation_queues_email_for_case_insensitive_department_contact(monkeypatch):
    database = DispatchSupabase([{
        "jurisdiction_label": "example city, REGION, country",
        "department": "pwd / road construction department",
        "contact_email": "roads@example.test",
    }])
    monkeypatch.setattr(main, "supabase", database)
    monkeypatch.setenv("RESEND_API_KEY", "test-resend-key")
    monkeypatch.setenv("RESEND_FROM_EMAIL", "NagarDrishti <reports@example.test>")
    monkeypatch.setenv("FRONTEND_URL", "https://civic.example.test/")
    sent = []

    def send_email(url, *, headers, json, timeout):
        sent.append({"url": url, "headers": headers, "json": json, "timeout": timeout})
        return SimpleNamespace(raise_for_status=lambda: None)

    monkeypatch.setattr(main, "httpx", SimpleNamespace(post=send_email), raising=False)
    scheduled = []
    monkeypatch.setattr(main.BackgroundTasks, "add_task", lambda self, func, *args, **kwargs: scheduled.append((func, args)))
    response = client.post("/api/tickets", json={
        "category": "pothole", "summary": "Broken road near the market", "ward": "Central",
        "department": "PWD / Road Construction Department", "jurisdiction_label": "Example City, Region, Country",
        "district": "Example District", "state": "Example State", "pin_code": "800001",
        "latitude": 10.25, "longitude": 20.75, "photo_url": "https://example.test/evidence.jpg",
    }, headers={"X-Forwarded-For": "198.51.100.62"})

    assert response.status_code == 201
    ticket = response.json()
    assert ticket["email_dispatched"] is True
    assert ticket["district"] == "Example District"
    assert ticket["state"] == "Example State"
    assert ticket["pin_code"] == "800001"
    assert database.contact_query.filters == {
        "jurisdiction_label": "Example City, Region, Country",
        "department": "PWD / Road Construction Department",
    }
    assert sent == []
    assert len(scheduled) == 1
    scheduled[0][0](*scheduled[0][1])
    assert len(sent) == 1
    message = sent[0]["json"]
    assert sent[0]["url"] == "https://api.resend.com/emails"
    assert sent[0]["headers"]["Authorization"] == "Bearer test-resend-key"
    assert message["to"] == ["roads@example.test"]
    assert ticket["tracking_code"] in message["text"]
    assert "PWD / Road Construction Department" in message["text"]
    assert "Example City, Region, Country" in message["text"]
    assert "Ward / Locality: Central" in message["text"]
    assert "District: Example District" in message["text"]
    assert "State: Example State" in message["text"]
    assert "PIN Code: 800001" in message["text"]
    assert "Broken road near the market" in message["text"]
    assert "10.25, 20.75" in message["text"]
    assert "https://www.google.com/maps/search/?api=1&query=10.25%2C20.75" in message["text"]
    assert "https://example.test/evidence.jpg" in message["text"]
    assert f"https://civic.example.test/?track={ticket['tracking_code']}" in message["text"]
    for address_detail in (
        "Ward / Locality:</strong> Central", "District:</strong> Example District",
        "State:</strong> Example State", "PIN Code:</strong> 800001",
    ):
        assert address_detail in message["html"]


@pytest.mark.parametrize("resend_failure", [False, True])
def test_ticket_creation_still_succeeds_when_contact_or_email_dispatch_fails(monkeypatch, resend_failure):
    contacts = [] if not resend_failure else [{
        "jurisdiction_label": "Example City, Region, Country",
        "department": "District Collectorate / DC Office (General Grievance)",
        "contact_email": "general@example.test",
    }]
    monkeypatch.setattr(main, "supabase", DispatchSupabase(contacts))
    monkeypatch.setenv("RESEND_API_KEY", "test-resend-key")
    monkeypatch.setenv("RESEND_FROM_EMAIL", "reports@example.test")

    def send_email(*args, **kwargs):
        raise RuntimeError("Resend unavailable")

    monkeypatch.setattr(main, "httpx", SimpleNamespace(post=send_email), raising=False)
    response = client.post("/api/tickets", json={
        "category": "other", "summary": "A civic issue to inspect", "ward": "Local area",
        "jurisdiction_label": "Example City, Region, Country", "latitude": 10.0, "longitude": 20.0,
        "photo_url": "https://example.test/issue.jpg",
    }, headers={"X-Forwarded-For": "198.51.100.63" if not resend_failure else "198.51.100.64"})

    assert response.status_code == 201
    assert response.json()["email_dispatched"] is resend_failure


def test_ticket_list_filters_by_department_and_jurisdiction(monkeypatch):
    rows = [
        {"id": "match", "department": "Water Supply / PHED / Jal Board", "jurisdiction_label": "Springfield, Illinois, United States"},
        {"id": "other-department", "department": "PWD / Road Construction Department", "jurisdiction_label": "Springfield, Illinois, United States"},
        {"id": "other-area", "department": "Water Supply / PHED / Jal Board", "jurisdiction_label": "Springfield, Oregon, United States"},
    ]
    monkeypatch.setattr(main, "supabase", RpcUnavailableSupabase(rows))

    response = client.get("/api/tickets?department=Water%20Supply%20%2F%20PHED%20%2F%20Jal%20Board&jurisdiction=Illinois")

    assert response.status_code == 200
    assert [ticket["id"] for ticket in response.json()] == ["match"]


def test_ticket_list_filters_by_state_and_district(monkeypatch):
    rows = [
        {"id": "match", "summary": main._summary_with_address("Road issue", {"state": "Jharkhand", "district": "Dhanbad"})},
        {"id": "other-district", "summary": main._summary_with_address("Road issue", {"state": "Jharkhand", "district": "Ranchi"})},
        {"id": "other-state", "summary": main._summary_with_address("Road issue", {"state": "Bihar", "district": "Dhanbad"})},
    ]
    monkeypatch.setattr(main, "_all_tickets", lambda *args, **kwargs: rows)

    response = client.get("/api/tickets?state=Jharkhand&district=Dhanbad")

    assert response.status_code == 200
    assert [ticket["id"] for ticket in response.json()] == ["match"]


def test_request_validation_error_uses_structured_detail_string():
    response = client.post("/api/admin/verify", json={"unexpected": "value"})

    assert response.status_code == 422
    assert isinstance(response.json()["detail"], str)
    assert "unexpected" in response.json()["detail"]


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
    monkeypatch.setenv("ADMIN_PASSCODE", "test-admin-passcode")
    response = client.patch(
        "/api/tickets/unknown/status",
        json={"status": "resolved"},
        headers={"X-Admin-Passcode": "test-admin-passcode"},
    )

    assert response.status_code == 422
    assert "proof photo" in response.json()["detail"]


def test_classification_has_safe_local_fallback(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    response = client.post("/api/ai/classify", json={"description": "There is a large pothole in the road"})

    assert response.status_code == 200
    assert response.json()["category"] == "pothole"
    assert response.json()["source"] == "local"
    assert response.json()["department"] == "PWD / Road Construction Department"
    assert response.json()["severity"] in {"low", "medium", "high", "critical"}


def test_classification_routes_traffic_signal_issues_to_traffic_category(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    response = client.post("/api/ai/classify", json={"description": "The traffic signal at the crossing is not working"})

    assert response.status_code == 200
    assert response.json()["category"] == "traffic"
    assert main.DEPARTMENT_BY_CATEGORY[response.json()["category"]] == "Traffic Police / Transport Department"


def test_admin_verification_and_mutations_require_configured_passcode(monkeypatch):
    monkeypatch.setenv("ADMIN_PASSCODE", "correct-horse-battery")

    assert client.post("/api/admin/verify", json={}).status_code == 401
    assert client.post("/api/admin/verify", json={"passcode": ""}).status_code == 401
    assert client.post("/api/admin/verify", json={"passcode": "wrong"}).status_code == 401
    assert client.post("/api/admin/verify", json={"passcode": "correct-horse-battery"}).json() == {"verified": True}
    assert client.patch("/api/tickets/id/status", json={"status": "pending"}).status_code == 401
    assert client.patch(
        "/api/tickets/id/status",
        json={"status": "pending"},
        headers={"X-Admin-Passcode": "wrong"},
    ).status_code == 401
    assert client.post("/api/escalations/run").status_code == 401


def test_admin_routes_fail_closed_when_passcode_is_not_configured(monkeypatch):
    monkeypatch.delenv("ADMIN_PASSCODE", raising=False)

    assert client.post("/api/admin/verify", json={"passcode": "anything"}).status_code == 401
    assert client.patch(
        "/api/tickets/id/status",
        json={"status": "pending"},
        headers={"X-Admin-Passcode": "anything"},
    ).status_code == 401


def test_ticket_upload_rejects_unsupported_mime_and_payload_over_5mb(monkeypatch):
    monkeypatch.setattr(main, "supabase", InsertSupabase())
    payload = {
        "category": "other", "summary": "A civic issue to inspect", "ward": "Local area",
        "latitude": 10.0, "longitude": 20.0, "photo_url": "data:image/gif;base64,Zm9v",
    }
    headers = {"X-Forwarded-For": "198.51.100.30"}
    assert client.post("/api/tickets", json=payload, headers=headers).status_code == 400

    oversized = base64.b64encode(b"x" * (5 * 1024 * 1024 + 1)).decode("ascii")
    payload["photo_url"] = f"data:image/jpeg;base64,{oversized}"
    response = client.post("/api/tickets", json=payload, headers=headers)
    assert response.status_code == 413
    assert response.json()["detail"] == "Image uploads must be 5 MB or smaller."


def test_create_ticket_is_limited_to_five_requests_per_minute(monkeypatch):
    monkeypatch.setattr(main, "supabase", InsertSupabase())
    headers = {"X-Forwarded-For": "198.51.100.40"}
    payload = {
        "category": "other", "summary": "A civic issue to inspect", "ward": "Local area",
        "latitude": 10.0, "longitude": 20.0, "photo_url": "https://example.test/issue.jpg",
    }

    responses = [client.post("/api/tickets", json=payload, headers=headers) for _ in range(6)]

    assert [response.status_code for response in responses] == [201, 201, 201, 201, 201, 429]
    assert responses[-1].json()["detail"] == "Rate limit exceeded. Please try again later."


def test_tracking_lookup_is_limited_to_thirty_requests_per_minute(monkeypatch):
    monkeypatch.setattr(main, "supabase", TrackingSupabase(None))
    headers = {"X-Forwarded-For": "198.51.100.50"}

    responses = [client.get("/api/tickets/track/ND-FFFFFFFF", headers=headers) for _ in range(31)]

    assert all(response.status_code == 404 for response in responses[:30])
    assert responses[-1].status_code == 429