from types import SimpleNamespace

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