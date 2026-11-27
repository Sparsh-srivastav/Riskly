from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4
import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.core.security import require_admin
from app.routes.report import analyze_message
from app.schemas.auth import RegisterRequest
from app.schemas.report import MessageScanRequest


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

