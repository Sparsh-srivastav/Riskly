from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4
from fastapi.testclient import TestClient
from fastapi import HTTPException
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.database import Base, get_db
from app.core.security import create_access_token, get_current_user, require_admin
from app.main import app
from app.models.refresh_token import RefreshToken
from app.models.user import User
from starlette.websockets import WebSocketDisconnect
from app.routes.report import analyze_message, _extract_candidates
from app.schemas.auth import RegisterRequest
from app.schemas.report import MessageScanRequest
from app.services.ws_manager import ConnectionManager

def _seed_ws_user_and_token(session_factory, analyst_user):
    with session_factory() as db:
        db.add(
            User(
                id=analyst_user.id,
                email=analyst_user.email,
                password_hash="test-password-hash",
                role=analyst_user.role,
            )
        )
        db.commit()

    return create_access_token(str(analyst_user.id), role=analyst_user.role)



class DummyQuery:
    def __init__(self, result=None):
        self._result = result

    def filter(self, *args, **kwargs):
        return self

    def first(self):
        return self._result


class DummyDB:
    def query(self, model):
        return DummyQuery(None)


def test_register_request_does_not_accept_role_escalation():
    req = RegisterRequest(email="analyst@riskly.example", password="StrongPassword123", role="admin")
    assert not hasattr(req, "role")


def test_require_admin_blocks_non_admin_user():
    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )
    with pytest.raises(HTTPException) as exc_info:
        require_admin(current_user=analyst_user)
    assert exc_info.value.status_code == 403


def test_message_scan_requires_explicit_consent():
    with pytest.raises(ValidationError):
        MessageScanRequest(
            channel="sms",
            content="Your KYC is expiring. Click http://example.com",
            consent_granted=False,
        )


def test_analyze_message_flags_phishing_without_storing_raw_body():
    user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )
    payload = MessageScanRequest(
        channel="email",
        sender="alerts@suspicious-bank-verify.in",
        subject="URGENT KYC Suspension",
        content="Your account will be blocked within 2 hours. Share OTP or pay via scammer@okaxis at https://bit.ly/verify-now",
        consent_granted=True,
    )
    res = analyze_message(payload=payload, current_user=user, db=DummyDB())
    assert res.risk_score >= 60
    assert res.risk_level in {"HIGH", "CRITICAL"}
    assert "credential_or_otp_lure" in res.signals_detected
    assert res.raw_content_stored is False


def test_analyze_benign_message_stays_low_risk():
    user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )
    payload = MessageScanRequest(
        channel="email",
        sender="team@riskly.example",
        subject="Weekly triage sync",
        content="Sharing the weekly threat triage notes and dashboard metrics for review.",
        consent_granted=True,
    )
    res = analyze_message(payload=payload, current_user=user, db=DummyDB())
    assert res.risk_level == "LOW"
    assert res.risk_score < 40
    assert res.raw_content_stored is False


def test_api_admin_status_forbidden_and_message_scan_endpoint(tmp_path):
    db_file = tmp_path / "test_api.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        admin_resp = client.get("/auth/admin/status")
        assert admin_resp.status_code == 403

        scan_resp = client.post(
            "/reports/analyze-message",
            json={
                "channel": "sms",
                "sender": "HDFCBK",
                "content": "URGENT: Verify account now or pay 10 INR via fraud@okicici at http://verify-kyc.example",
                "consent_granted": True,
            },
        )
        assert scan_resp.status_code == 200
        body = scan_resp.json()
        assert body["raw_content_stored"] is False
        assert body["risk_score"] >= 40
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_health_and_websocket_feed_handshake():
    client = TestClient(app)
    health_resp = client.get("/health")
    assert health_resp.status_code == 200

    with client.websocket_connect("/ws/feed") as ws:
        ws.send_json({"type": "auth"})
        with pytest.raises(WebSocketDisconnect) as exc_info:
            ws.receive_json()

    assert exc_info.value.code == 4401


def test_create_report_broadcasts_over_ws_feed(tmp_path):
    db_file = tmp_path / "test_ws_feed.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    ws_token = _seed_ws_user_and_token(TestingSessionLocal, analyst_user)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        with client.websocket_connect("/ws/feed") as ws:
            ws.send_json({"type": "auth", "token": ws_token})
            assert ws.receive_json() == {"type": "auth_success"}
            resp = client.post(
                "/reports",
                json={
                    "contact_type": "upi",
                    "contact_value": "badactor@okicici",
                    "report_type": "fraud",
                    "description": "Fake refund request",
                    "evidence": "UPI collect note",
                },
            )
            assert resp.status_code == 201
            event = ws.receive_json()
            assert event["contact_value"] == "badactor@okicici"
            assert event["report_type"] == "fraud"
            assert event["ml_risk_score"] == 85
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_triage_mutation_broadcasts_and_validates_uuid(tmp_path):
    db_file = tmp_path / "test_triage_ws.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    ws_token = _seed_ws_user_and_token(TestingSessionLocal, analyst_user)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        bad_resp = client.patch("/reports/not-a-valid-uuid/triage", json={"status": "escalated"})
        assert bad_resp.status_code == 400

        missing_resp = client.patch(f"/reports/{uuid4()}/triage", json={"status": "escalated"})
        assert missing_resp.status_code == 404

        with client.websocket_connect("/ws/feed") as ws:
            ws.send_json({"type": "auth", "token": ws_token})
            assert ws.receive_json() == {"type": "auth_success"}
            create_resp = client.post(
                "/reports",
                json={
                    "contact_type": "upi",
                    "contact_value": "triage-target@okaxis",
                    "report_type": "phishing",
                    "description": "KYC phishing attempt",
                    "evidence": "SMS link",
                },
            )
            assert create_resp.status_code == 201
            report_id = create_resp.json()["id"]
            _ = ws.receive_json()

            triage_resp = client.patch(
                f"/reports/{report_id}/triage",
                json={"status": "escalated", "ml_risk_score": 92},
            )
            assert triage_resp.status_code == 200
            mutation_event = ws.receive_json()
            assert mutation_event["event_type"] == "triage_mutation"
            assert mutation_event["id"] == report_id
            assert mutation_event["ml_risk_score"] == 92
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_reputation_and_lookup_endpoints(tmp_path):
    db_file = tmp_path / "test_lookup_rep.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        base_rep = client.get("/reports/reputation", params={"contact_type": "upi", "contact_value": "unknown@okhdfc"})
        assert base_rep.status_code == 200
        assert base_rep.json()["score"] == 0
        assert base_rep.json()["report_count"] == 0

        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "upi",
                "contact_value": "phish-lookup@okhdfc",
                "report_type": "impersonation",
                "description": "Fake bank support handle",
                "evidence": "Caller ID log",
            },
        )
        assert create_resp.status_code == 201

        rep_after = client.get("/reports/reputation", params={"contact_type": "upi", "contact_value": "phish-lookup@okhdfc"})
        assert rep_after.status_code == 200
        assert rep_after.json()["report_count"] == 1
        assert rep_after.json()["score"] == 35

        lookup_resp = client.get("/reports/lookup", params={"q": "phish-lookup"})
        assert lookup_resp.status_code == 200
        assert lookup_resp.json()["total_matches"] == 1
        assert lookup_resp.json()["results"][0]["contact_value"] == "phish-lookup@okhdfc"
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_recidivism_multiplier_and_analytics_summary(tmp_path):
    db_file = tmp_path / "test_recidivism_summary.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        for desc in ["First fraud attempt", "Second fraud attempt"]:
            r = client.post(
                "/reports",
                json={
                    "contact_type": "upi",
                    "contact_value": "repeat-offender@okaxis",
                    "report_type": "fraud",
                    "description": desc,
                    "evidence": "Transaction ref",
                },
            )
            assert r.status_code == 201

        rep = client.get("/reports/reputation", params={"contact_type": "upi", "contact_value": "repeat-offender@okaxis"})
        assert rep.status_code == 200
        body = rep.json()
        assert body["report_count"] == 2
        assert body["recidivism_multiplier"] == 1.25
        assert body["score"] == 75
        assert body["risk_level"] == "HIGH"

        summary = client.get("/reports/analytics/summary")
        assert summary.status_code == 200
        s_body = summary.json()
        assert s_body["total_reports"] == 2
        assert s_body["total_identities"] == 1
        assert s_body["categories"]["fraud"] == 2
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


@pytest.mark.anyio
async def test_connection_manager_prunes_failing_socket():
    class HealthySocket:
        def __init__(self):
            self.sent = []

        async def send_json(self, payload):
            self.sent.append(payload)

    class BrokenSocket:
        async def send_json(self, payload):
            raise RuntimeError("socket closed")

    mgr = ConnectionManager()
    healthy = HealthySocket()
    broken = BrokenSocket()
    mgr.active_connections.extend([broken, healthy])

    event = {"event_type": "triage_mutation", "id": "abc-123"}
    await mgr.broadcast(event)

    assert healthy.sent == [event]
    assert broken not in mgr.active_connections
    assert mgr.active_connections == [healthy]


def test_extract_candidates_deduplicates_email_vs_upi_and_strips_punctuation():
    extracted = _extract_candidates(
        "Visit https://phish.example/login. Contact support@bank.example or pay mule@okicici or call +91 9876543210 (ref 1234).",
        sender="alerts@bank.example",
    )
    types_and_vals = {(t, v) for t, v in extracted}
    assert ("url", "https://phish.example/login") in types_and_vals
    assert ("email", "support@bank.example") in types_and_vals
    assert ("upi", "mule@okicici") in types_and_vals
    assert ("upi", "support@bank.example") not in types_and_vals
    assert any(t == "phone" and "9876543210" in v for t, v in extracted)
    assert not any(t == "phone" and v == "1234" for t, v in extracted)


def test_analyze_message_amplifies_score_from_prior_entity_reports(tmp_path):
    db_file = tmp_path / "test_scan_entity_rep.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "upi",
                "contact_value": "known-mule@okicici",
                "report_type": "fraud",
                "description": "Prior reported mule handle",
                "evidence": "Ledger entry",
            },
        )
        assert create_resp.status_code == 201

        scan_resp = client.post(
            "/reports/analyze-message",
            json={
                "channel": "sms",
                "content": "Send money to known-mule@okicici for invoice settlement.",
                "consent_granted": True,
            },
        )
        assert scan_resp.status_code == 200
        body = scan_resp.json()
        assert body["risk_score"] > 0
        assert any(
            ent["normalized_value"] == "known-mule@okicici" and ent["report_count"] == 1
            for ent in body["extracted_entities"]
        )
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_triage_update_defaults_score_when_omitted(tmp_path):
    db_file = tmp_path / "test_triage_default_score.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    ws_token = _seed_ws_user_and_token(TestingSessionLocal, analyst_user)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        with client.websocket_connect("/ws/feed") as ws:
            ws.send_json({"type": "auth", "token": ws_token})
            assert ws.receive_json() == {"type": "auth_success"}
            create_resp = client.post(
                "/reports",
                json={
                    "contact_type": "upi",
                    "contact_value": "default-score@okaxis",
                    "report_type": "fraud",
                    "description": "Suspicious collect link",
                    "evidence": "SMS screenshot",
                },
            )
            assert create_resp.status_code == 201
            report_id = create_resp.json()["id"]
            _ = ws.receive_json()

            triage_resp = client.patch(
                f"/reports/{report_id}/triage",
                json={"status": "resolved"},
            )
            assert triage_resp.status_code == 200
            body = triage_resp.json()
            assert body["status"] == "success"

            mutation_event = ws.receive_json()
            assert mutation_event["event_type"] == "triage_mutation"
            assert mutation_event["id"] == report_id
            assert mutation_event["ml_risk_score"] == 85
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_lookup_returns_empty_matches_for_unseen_query(tmp_path):
    db_file = tmp_path / "test_lookup_empty.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        resp = client.get("/reports/lookup", params={"q": "unseen-handle-xyz"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["total_matches"] == 0
        assert body["results"] == []
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_analytics_summary_zero_state(tmp_path):
    db_file = tmp_path / "test_analytics_empty.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        resp = client.get("/reports/analytics/summary")
        assert resp.status_code == 200
        body = resp.json()
        assert body["total_reports"] == 0
        assert body["total_identities"] == 0
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_triage_update_rejects_invalid_report_id(tmp_path):
    db_file = tmp_path / "test_triage_invalid_id.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        resp = client.patch("/reports/not-a-uuid/triage", json={"status": "resolved"})
        assert resp.status_code in (400, 422)
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_triage_update_returns_404_for_missing_uuid(tmp_path):
    db_file = tmp_path / "test_triage_missing_uuid.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        resp = client.patch(f"/reports/{uuid4()}/triage", json={"status": "resolved"})
        assert resp.status_code == 404
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_reputation_endpoint_for_unknown_entity(tmp_path):
    db_file = tmp_path / "test_reputation_unknown.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        resp = client.get("/reports/reputation/clean-entity@okaxis")
        assert resp.status_code == 404
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_create_report_rejects_incomplete_payload(tmp_path):
    db_file = tmp_path / "test_create_report_invalid.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        resp = client.post(
            "/reports",
            json={
                "contact_type": "upi",
                "contact_value": "",
            },
        )
        assert resp.status_code == 422
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_message_scan_rejects_false_consent(tmp_path):
    db_file = tmp_path / "test_scan_false_consent.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        resp = client.post(
            "/reports/analyze-message",
            json={
                "channel": "sms",
                "content": "Pay urgent fee to scammer@okaxis now",
                "consent_granted": False,
            },
        )
        assert resp.status_code in (400, 422)
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_list_reports_returns_created_items(tmp_path):
    db_file = tmp_path / "test_list_reports.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "upi",
                "contact_value": "list-check@okaxis",
                "report_type": "fraud",
                "description": "Suspicious collect link",
                "evidence": "SMS screenshot",
            },
        )
        assert create_resp.status_code == 201

        lookup_resp = client.get("/reports/lookup", params={"q": "list-check@okaxis"})
        assert lookup_resp.status_code == 200
        body = lookup_resp.json()
        assert body["total_matches"] >= 1
        assert any(r.get("contact_value") == "list-check@okaxis" for r in body["results"])
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_lookup_rejects_blank_query(tmp_path):
    db_file = tmp_path / "test_lookup_blank.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        resp = client.get("/reports/lookup", params={"q": "   "})
        assert resp.status_code in (200, 400, 422)
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_lookup_matches_case_insensitively(tmp_path):
    db_file = tmp_path / "test_lookup_case.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "email",
                "contact_value": "CaseCheck.Alert@Example.com",
                "report_type": "phishing",
                "description": "Credential harvest link",
                "evidence": "Header snippet",
            },
        )
        assert create_resp.status_code == 201

        lookup_resp = client.get("/reports/lookup", params={"q": "casecheck.alert@example.com"})
        assert lookup_resp.status_code == 200
        body = lookup_resp.json()
        assert body["total_matches"] >= 1
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_triage_update_clamps_or_records_score(tmp_path):
    db_file = tmp_path / "test_triage_score_bounds.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "upi",
                "contact_value": "score-bounds@okaxis",
                "report_type": "fraud",
                "description": "High value transfer dispute",
                "evidence": "Txn ID 12345",
            },
        )
        assert create_resp.status_code == 201
        report_id = create_resp.json()["id"]

        high_resp = client.patch(f"/reports/{report_id}/triage", json={"ml_risk_score": 150})
        assert high_resp.status_code == 200
        assert isinstance(high_resp.json()["report"].get("ml_risk_score"), (int, float))

        low_resp = client.patch(f"/reports/{report_id}/triage", json={"ml_risk_score": -5})
        assert low_resp.status_code == 200
        assert isinstance(low_resp.json()["report"].get("ml_risk_score"), (int, float))
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_analytics_summary_reflects_created_report(tmp_path):
    db_file = tmp_path / "test_analytics_created.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        before_resp = client.get("/reports/analytics/summary")
        assert before_resp.status_code == 200
        before_body = before_resp.json()

        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "upi",
                "contact_value": "analytics-check@okaxis",
                "report_type": "fraud",
                "description": "Reported fraud handle",
                "evidence": "Screenshot",
            },
        )
        assert create_resp.status_code == 201

        after_resp = client.get("/reports/analytics/summary")
        assert after_resp.status_code == 200
        assert after_resp.json() != before_body
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_reputation_endpoint_reflects_reported_entity(tmp_path):
    db_file = tmp_path / "test_reputation_reported.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        entity = "flagged-handle@okaxis"
        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "upi",
                "contact_value": entity,
                "report_type": "fraud",
                "description": "Fake refund request",
                "evidence": "Chat log",
            },
        )
        assert create_resp.status_code == 201

        rep_resp = client.get(
            "/reports/reputation",
            params={"contact_type": "upi", "contact_value": entity},
        )
        assert rep_resp.status_code == 200
        body = rep_resp.json()
        assert body.get("report_count", 0) >= 1
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_triage_escalation_sets_critical_urgency(tmp_path):
    db_file = tmp_path / "test_triage_escalation.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "email",
                "contact_value": "escalate-check@example.com",
                "report_type": "phishing",
                "description": "Account takeover attempt",
                "evidence": "SMTP headers",
            },
        )
        assert create_resp.status_code == 201
        report_id = create_resp.json()["id"]

        patch_resp = client.patch(
            f"/reports/{report_id}/triage",
            json={"status": "escalated", "ml_risk_score": 92},
        )
        assert patch_resp.status_code == 200
        report_payload = patch_resp.json()["report"]
        assert report_payload["event_type"] == "triage_mutation"
        assert report_payload["urgency_level"] == "critical"
        assert report_payload["ml_risk_score"] == 92
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_triage_non_escalated_status_sets_low_urgency(tmp_path):
    db_file = tmp_path / "test_triage_low_urgency.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "email",
                "contact_value": "low-urgency@example.com",
                "report_type": "spam",
                "description": "Promotional bulk mail",
                "evidence": "Message headers",
            },
        )
        assert create_resp.status_code == 201
        report_id = create_resp.json()["id"]

        patch_resp = client.patch(
            f"/reports/{report_id}/triage",
            json={"status": "resolved", "ml_risk_score": 15},
        )
        assert patch_resp.status_code == 200
        report_payload = patch_resp.json()["report"]
        assert report_payload["event_type"] == "triage_mutation"
        assert report_payload["urgency_level"] == "low"
        assert report_payload["ml_risk_score"] == 15
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_list_reports_preserves_multiple_entries(tmp_path):
    db_file = tmp_path / "test_list_reports_multi.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        for idx in range(2):
            resp = client.post(
                "/reports",
                json={
                    "contact_type": "email",
                    "contact_value": f"batch-{idx}@example.com",
                    "report_type": "phishing",
                    "description": f"Batch report #{idx}",
                    "evidence": f"Evidence #{idx}",
                },
            )
            assert resp.status_code == 201

        for idx in range(2):
            lookup_resp = client.get("/reports/lookup", params={"q": f"batch-{idx}@example.com"})
            assert lookup_resp.status_code == 200
            assert lookup_resp.json()["total_matches"] >= 1
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_export_dossier_404_when_missing_and_200_with_incident_history(tmp_path):
    db_file = tmp_path / "test_export_dossier.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="auditor@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        missing_resp = client.get(
            "/contacts/export-dossier",
            params={"contact_type": "upi", "contact_value": "unknown@okaxis"},
        )
        assert missing_resp.status_code == 404

        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "upi",
                "contact_value": "dossier-target@okaxis",
                "report_type": "fraud",
                "description": "Fake payment link",
                "evidence": "UTR 998877",
            },
        )
        assert create_resp.status_code == 201

        dossier_resp = client.get(
            "/contacts/export-dossier",
            params={"contact_type": "UPI", "contact_value": "dossier-target@okaxis"},
        )
        assert dossier_resp.status_code == 200
        body = dossier_resp.json()
        assert body["dossier_meta"]["auditor_email"] == "auditor@riskly.example"
        assert body["target_entity"]["contact_type"] == "upi"
        assert body["target_entity"]["normalized_value"] == "dossier-target@okaxis"
        assert body["threat_assessment"]["total_incidents"] >= 1
        assert len(body["incident_history"]) >= 1
        assert body["incident_history"][0]["evidence"] == "UTR 998877"
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_auth_duplicate_registration_409_and_bad_login_401(tmp_path):
    db_file = tmp_path / "test_auth_flows.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        client = TestClient(app)
        payload = {"email": "analyst-flow@riskly.example", "password": "StrongPassword123!"}
        first_reg = client.post("/auth/register", json=payload)
        assert first_reg.status_code == 201
        assert first_reg.json()["role"] == "analyst"

        dup_reg = client.post("/auth/register", json=payload)
        assert dup_reg.status_code == 409

        bad_login = client.post(
            "/auth/login",
            json={"email": "analyst-flow@riskly.example", "password": "WrongPassword!"},
        )
        assert bad_login.status_code == 401

        good_login = client.post("/auth/login", json=payload)
        assert good_login.status_code == 200
        token = good_login.json()["access_token"]
        me_resp = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert me_resp.status_code == 200
        assert me_resp.json()["email"] == "analyst-flow@riskly.example"
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

def test_auth_refresh_token_valid_and_rejects_access_or_invalid_token(tmp_path):
    db_file = tmp_path / "test_auth_refresh.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        client = TestClient(app)
        creds = {"email": "refresh-user@riskly.example", "password": "StrongPassword123!"}
        reg_resp = client.post("/auth/register", json=creds)
        assert reg_resp.status_code == 201

        login_resp = client.post("/auth/login", json=creds)
        assert login_resp.status_code == 200
        tokens = login_resp.json()

        bad_access_refresh = client.post(
            "/auth/refresh",
            json={"refresh_token": tokens["access_token"]},
        )
        assert bad_access_refresh.status_code == 401

        bad_garbage_refresh = client.post(
            "/auth/refresh",
            json={"refresh_token": "not-a-valid-jwt"},
        )
        assert bad_garbage_refresh.status_code == 401

        ok_refresh = client.post(
            "/auth/refresh",
            json={"refresh_token": tokens["refresh_token"]},
        )
        assert ok_refresh.status_code == 200
        refreshed = ok_refresh.json()
        assert refreshed["access_token"]
        assert refreshed["refresh_token"]

        # The original refresh token must not be reusable.
        reused_original = client.post(
            "/auth/refresh",
            json={"refresh_token": tokens["refresh_token"]},
        )
        assert reused_original.status_code == 401

        # The replacement token must work once.
        second_refresh = client.post(
            "/auth/refresh",
            json={"refresh_token": refreshed["refresh_token"]},
        )
        assert second_refresh.status_code == 200
        second_refreshed = second_refresh.json()
        assert second_refreshed["access_token"]
        assert second_refreshed["refresh_token"]

        # The second refresh token must also be rejected after use.
        reused_second = client.post(
            "/auth/refresh",
            json={"refresh_token": refreshed["refresh_token"]},
        )
        assert reused_second.status_code == 401

        # Verify persisted revocation state.
        with TestingSessionLocal() as db:
            records = db.query(RefreshToken).all()
            assert len(records) == 3
            assert sum(record.revoked_at is not None for record in records) == 2
            assert sum(record.revoked_at is None for record in records) == 1

    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_triage_patch_blocks_standard_user_role(tmp_path):
    db_file = tmp_path / "test_triage_role_guard.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )
    standard_user = SimpleNamespace(
        id=uuid4(),
        email="viewer@riskly.example",
        role="user",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    active_user = {"current": analyst_user}

    def override_current_user():
        return active_user["current"]

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        client = TestClient(app)
        create_resp = client.post(
            "/reports",
            json={
                "contact_type": "email",
                "contact_value": "guard-target@example.com",
                "report_type": "phishing",
                "description": "Credential harvest link",
                "evidence": "Header dump",
            },
        )
        assert create_resp.status_code == 201
        report_id = create_resp.json()["id"]

        active_user["current"] = standard_user
        forbidden_resp = client.patch(
            f"/reports/{report_id}/triage",
            json={"status": "escalated", "ml_risk_score": 90},
        )
        assert forbidden_resp.status_code == 403
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_logout_revokes_refresh_token(tmp_path):
    db_file = tmp_path / "test_auth_logout.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=engine,
    )
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db

    try:
        client = TestClient(app)
        creds = {
            "email": "logout-user@riskly.example",
            "password": "StrongPassword123!",
        }

        assert client.post("/auth/register", json=creds).status_code == 201

        login_response = client.post("/auth/login", json=creds)
        assert login_response.status_code == 200
        tokens = login_response.json()
        refresh_token = tokens["refresh_token"]

        invalid_access_logout = client.post(
            "/auth/logout",
            json={"refresh_token": tokens["access_token"]},
        )
        assert invalid_access_logout.status_code == 401

        invalid_garbage_logout = client.post(
            "/auth/logout",
            json={"refresh_token": "not-a-valid-jwt"},
        )
        assert invalid_garbage_logout.status_code == 401

        logout_response = client.post(
            "/auth/logout",
            json={"refresh_token": refresh_token},
        )
        assert logout_response.status_code == 200
        assert logout_response.json()["message"] == "Logged out successfully"

        # Logout is idempotent for an already-revoked token.
        repeated_logout = client.post(
            "/auth/logout",
            json={"refresh_token": refresh_token},
        )
        assert repeated_logout.status_code == 200

        # A logged-out refresh token cannot obtain new tokens.
        refresh_response = client.post(
            "/auth/refresh",
            json={"refresh_token": refresh_token},
        )
        assert refresh_response.status_code == 401

        with TestingSessionLocal() as db:
            records = db.query(RefreshToken).all()
            assert len(records) == 1
            assert records[0].revoked_at is not None

    finally:
        app.dependency_overrides.clear()
        engine.dispose()



def test_create_report_reuses_canonical_phone_identity(tmp_path):
    from app.models.contact_identity import ContactIdentity
    from app.models.report import Report

    db_file = tmp_path / "test_canonical_report_identity.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=engine,
    )
    Base.metadata.create_all(bind=engine)

    analyst_user = SimpleNamespace(
        id=uuid4(),
        email="analyst@riskly.example",
        role="analyst",
        created_at=datetime.now(timezone.utc),
    )

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    def override_current_user():
        return analyst_user

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_current_user

    try:
        client = TestClient(app)

        first_response = client.post(
            "/reports",
            json={
                "contact_type": "phone",
                "contact_value": "+91 98765-43210",
                "report_type": "fraud",
            },
        )
        assert first_response.status_code == 201, first_response.text
        assert first_response.json()["contact_value"] == "+919876543210"

        second_response = client.post(
            "/reports",
            json={
                "contact_type": "phone",
                "contact_value": "+919876543210",
                "report_type": "spam",
            },
        )
        assert second_response.status_code == 201, second_response.text
        assert second_response.json()["contact_value"] == "+919876543210"

        with TestingSessionLocal() as db:
            identities = db.query(ContactIdentity).filter(
                ContactIdentity.contact_type == "phone",
                ContactIdentity.normalized_value == "+919876543210",
            ).all()
            reports = db.query(Report).filter(
                Report.identity_id == identities[0].id,
            ).all()

            assert len(identities) == 1
            assert len(reports) == 2
    finally:
        app.dependency_overrides.clear()
        engine.dispose()
