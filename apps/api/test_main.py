from fastapi.testclient import TestClient

from apps.api import main

client = TestClient(main.app)


def reset_demo(monkeypatch):
    monkeypatch.setattr(main, "supabase", None)
    monkeypatch.setattr(main, "demo_tickets", main._fallback_tickets())


def test_health_and_demo_ticket_fixture(monkeypatch):
    reset_demo(monkeypatch)
    health = client.get("/health")
    tickets = client.get("/api/tickets")

    assert health.status_code == 200
    assert health.json()["mode"] == "demo"
    assert len(tickets.json()) == 6
    assert any(ticket["tracking_code"] == "ND-W14-DEMO-001" for ticket in tickets.json())


def test_duplicate_check_finds_nearby_ward_report(monkeypatch):
    reset_demo(monkeypatch)
    response = client.post("/api/tickets/check-duplicates", json={
        "latitude": 25.60946,
        "longitude": 85.13760,
        "category": "pothole",
        "radius_m": 50,
    })

    assert response.status_code == 200
    match = next(ticket for ticket in response.json()["matches"] if ticket["tracking_code"] == "ND-W14-DEMO-001")
    assert 17 <= match["distance_m"] <= 19


def test_resolving_ticket_requires_proof_photo(monkeypatch):
    reset_demo(monkeypatch)
    ticket = client.get("/api/tickets").json()[0]
    response = client.patch(f"/api/tickets/{ticket['id']}/status", json={"status": "resolved"})

    assert response.status_code == 422
    assert "proof photo" in response.json()["detail"]


def test_escalation_packet_marks_only_overdue_pending_tickets(monkeypatch):
    reset_demo(monkeypatch)
    response = client.post("/api/escalations/run")

    assert response.status_code == 200
    packet = response.json()
    assert packet["threshold_days"] == 7
    assert packet["count"] == 1
    assert packet["tickets"][0]["tracking_code"] == "ND-W14-DEMO-001"
    updated = next(ticket for ticket in client.get("/api/tickets").json() if ticket["tracking_code"] == "ND-W14-DEMO-001")
    assert updated["status"] == "escalated"


def test_classification_has_safe_local_fallback(monkeypatch):
    reset_demo(monkeypatch)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    response = client.post("/api/ai/classify", json={"description": "There is a large pothole in the road"})

    assert response.status_code == 200
    assert response.json()["category"] == "pothole"
    assert response.json()["source"] == "demo"