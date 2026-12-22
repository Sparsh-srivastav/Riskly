from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import func
import re
from datetime import datetime, timedelta, timezone
from typing import Optional, List, Tuple
from pydantic import BaseModel
import uuid

from app.core.database import get_db
from app.models.report import Report
from app.models.contact_identity import ContactIdentity
from app.models.user import User
from app.core.normalizer import normalize_identifier, NormalizationError
from app.schemas.report import ReportCreate, MessageScanRequest, MessageScanResponse, ExtractedEntityRisk
from app.services.reputation import calculate_identity_reputation
from app.services.ws_manager import manager
from app.core.security import get_current_user, require_role

router = APIRouter(prefix="/reports", tags=["Reports"])

VECTOR_WEIGHTS = {
    "fraud": 30,
    "phishing": 25,
    "impersonation": 35,
    "harassment": 20,
    "spam": 10,
}


def risk_score_for_report_type(report_type: str) -> int:
    """Return the current deterministic heuristic score for a report category."""
    normalized_type = str(report_type or "").strip().lower()
    return 85 if normalized_type in {"fraud", "impersonation"} else 45


def risk_urgency_for_score(score: int) -> str:
    """Map a bounded risk score to the shared urgency classification."""
    bounded_score = max(0, min(100, int(score)))

    if bounded_score >= 80:
        return "critical"
    if bounded_score >= 60:
        return "high"
    if bounded_score >= 35:
        return "medium"
    return "low"

class TriageUpdate(BaseModel):
    urgency_level: Optional[str] = None
    ml_risk_score: Optional[int] = None
    status: Optional[str] = None

@router.get("/reputation")
def get_reputation(
    contact_type: str,
    contact_value: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    c_type = contact_type.strip().lower()
    c_val = contact_value.strip()

    identity = db.query(ContactIdentity).filter(
        ContactIdentity.contact_type == c_type,
        ContactIdentity.normalized_value == c_val,
    ).first()

    if not identity:
        return {
            "contact_type": c_type,
            "contact_value": c_val,
            "score": 0,
            "risk_level": "LOW",
            "report_count": 0,
            "recidivism_multiplier": 1.0,
        }

    reports = db.query(Report).filter(Report.identity_id == identity.id).all()
    report_count = len(reports)
    if report_count == 0:
        return {
            "contact_type": c_type,
            "contact_value": c_val,
            "score": 0,
            "risk_level": "LOW",
            "report_count": 0,
            "recidivism_multiplier": 1.0,
        }

    base_score = sum(VECTOR_WEIGHTS.get((r.report_type or "").lower(), 20) for r in reports)
    multiplier = round(1.0 + (report_count - 1) * 0.25, 2)
    score = min(100, int(round(base_score * multiplier)))
    risk_level = "HIGH" if score >= 75 else ("MEDIUM" if score >= 45 else "LOW")

    return {
        "contact_type": c_type,
        "contact_value": c_val,
        "score": score,
        "risk_level": risk_level,
        "report_count": report_count,
        "recidivism_multiplier": multiplier,
    }

@router.get("/analytics/summary")
def get_analytics_summary(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    total_reports = db.query(Report).count()
    total_identities = db.query(ContactIdentity).count()

    high_risk_identities = (
        db.query(func.count(func.distinct(Report.identity_id)))
        .filter(Report.status.in_(["critical", "flagged", "escalated"]))
        .scalar()
        or 0
    )

    window_start = datetime.now(timezone.utc) - timedelta(seconds=60)
    reports_per_min = (
        db.query(func.count(Report.id))
        .filter(Report.created_at >= window_start)
        .scalar()
        or 0
    )

    category_counts = (
        db.query(Report.report_type, func.count(Report.id))
        .group_by(Report.report_type)
        .all()
    )
    categories = {cat.lower(): count for cat, count in category_counts if cat}
    for category in ["fraud", "phishing", "impersonation", "harassment", "spam"]:
        categories.setdefault(category, 0)

    return {
        "total_reports": total_reports,
        "total_identities": total_identities,
        "high_risk_identities": high_risk_identities,
        "reports_per_min": reports_per_min,
        "active_subscribers": len(manager.active_connections),
        "categories": categories,
    }
@router.post("", status_code=status.HTTP_201_CREATED)
async def create_report(
    payload: ReportCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    c_type = payload.contact_type.lower()
    c_val = payload.contact_value.strip()

    identity = db.query(ContactIdentity).filter(
        ContactIdentity.contact_type == c_type,
        ContactIdentity.normalized_value == c_val,
    ).first()

    if not identity:
        identity = ContactIdentity(
            contact_type=c_type,
            normalized_value=c_val,
        )
        db.add(identity)
        db.commit()
        db.refresh(identity)

    reporter_id = current_user.id

    initial_status = "critical" if payload.report_type in ["fraud", "phishing"] else "pending"
    report = Report(
        reporter_id=reporter_id,
        identity_id=identity.id,
        report_type=payload.report_type.lower(),
        description=payload.description,
        evidence=payload.evidence,
        status=initial_status,
    )
    db.add(report)
    db.commit()
    db.refresh(report)

    ml_conf = risk_score_for_report_type(report.report_type)
    urgency = risk_urgency_for_score(ml_conf)

    await manager.broadcast({
        "id": str(report.id),
        "contact_type": identity.contact_type,
        "contact_value": identity.normalized_value,
        "report_type": report.report_type,
        "description": report.description,
        "status": report.status,
        "ml_risk_score": ml_conf,
        "urgency_level": urgency,
        "created_at": str(report.created_at),
    })

    return {
        "id": str(report.id),
        "contact_type": identity.contact_type,
        "contact_value": identity.normalized_value,
        "report_type": report.report_type,
        "description": report.description,
        "status": report.status,
        "ml_risk_score": ml_conf,
        "urgency_level": urgency,
    }

@router.patch("/{report_id}/triage")
async def update_report_triage(
    report_id: str,
    payload: TriageUpdate,
    current_user: User = Depends(require_role(["analyst", "admin"])),
    db: Session = Depends(get_db),
):
    try:
        parsed_uuid = uuid.UUID(report_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid Report UUID format")

    report = db.query(Report).filter(Report.id == parsed_uuid).first()
    if not report:
        raise HTTPException(status_code=404, detail="Incident report not found")

    if payload.status is not None:
        report.status = payload.status.strip().lower()

    db.commit()
    db.refresh(report)

    identity = db.query(ContactIdentity).filter(ContactIdentity.id == report.identity_id).first()

    triage_score = (
        max(0, min(100, payload.ml_risk_score))
        if payload.ml_risk_score is not None
        else risk_score_for_report_type(report.report_type)
    )
    urgency = (
        "critical"
        if report.status == "escalated"
        else risk_urgency_for_score(triage_score)
    )

    event_payload = {
        "event_type": "triage_mutation",
        "id": str(report.id),
        "contact_value": identity.normalized_value if identity else "",
        "status": report.status,
        "urgency_level": urgency,
        "ml_risk_score": triage_score,
    }
    await manager.broadcast(event_payload)

    return {"status": "success", "report": event_payload}

@router.get("/lookup")
def lookup_threat(
    q: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = q.strip().lower()
    if not query:
        return {"query": query, "results": []}

    identities = db.query(ContactIdentity).filter(
        ContactIdentity.normalized_value.contains(query)
    ).all()

    identity_ids = [ident.id for ident in identities]

    reports = db.query(Report).filter(
        (Report.description.contains(query)) |
        (Report.report_type.contains(query)) |
        (Report.identity_id.in_(identity_ids))
    ).all() if identity_ids else db.query(Report).filter(
        (Report.description.contains(query)) |
        (Report.report_type.contains(query))
    ).all()

    results = []
    for rep in reports:
        ident = db.query(ContactIdentity).filter(ContactIdentity.id == rep.identity_id).first()
        results.append({
            "id": str(rep.id),
            "contact_type": ident.contact_type if ident else "unknown",
            "contact_value": ident.normalized_value if ident else "N/A",
            "report_type": rep.report_type,
            "description": rep.description,
            "status": rep.status,
            "ml_risk_score": risk_score_for_report_type(rep.report_type),
            "urgency_level": (
                "critical"
                if rep.status == "escalated"
                else risk_urgency_for_score(risk_score_for_report_type(rep.report_type))
            ),
            "created_at": str(rep.created_at),
        })

    return {"query": query, "total_matches": len(results), "results": results}


URL_PATTERN = re.compile(r"https?://[^\s<>'\"]+|www\.[^\s<>'\"]+", re.IGNORECASE)
UPI_PATTERN = re.compile(r"\b[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\b")
EMAIL_PATTERN = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
PHONE_PATTERN = re.compile(r"(?:\+?\d[\d\s\-]{7,14}\d)")

URGENCY_PATTERNS: List[Tuple[str, str, int]] = [
    ("credential_or_otp_lure", r"\b(otp|one[\s-]?time[\s-]?password|pin|cvv|password|verify\s+account|kyc)\b", 28),
    ("urgency_or_threat", r"\b(urgent|immediately|within\s+\d+\s*(?:hour|hr|minute|min)|suspended|blocked|freeze|legal\s+action|arrest)\b", 22),
    ("payment_or_upi_lure", r"\b(refund|cashback|lottery|prize|claim\s+now|collect\s+request|upi|pay\s+now|fee)\b", 24),
    ("impersonation_cue", r"\b(bank|rbi|customer\s+care|support|police|cyber\s+cell|income\s+tax|customs|parcel|courier)\b", 18),
    ("shortened_or_suspicious_link", r"(?:bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|cutt\.ly|rb\.gy|is\.gd|ngrok|duckdns)", 20),
]


def _extract_candidates(text: str, sender: Optional[str]) -> List[Tuple[str, str]]:
    combined = f"{sender or ''} {text}".strip()
    candidates: List[Tuple[str, str]] = []
    seen = set()

    for match in URL_PATTERN.findall(combined):
        raw = match.rstrip(".,);!?]")
        try:
            _, norm = normalize_identifier("url", raw)
            key = ("url", norm)
            if key not in seen:
                seen.add(key)
                candidates.append(("url", raw))
        except NormalizationError:
            continue

    for match in EMAIL_PATTERN.findall(combined):
        raw = match.strip()
        try:
            _, norm = normalize_identifier("email", raw)
            key = ("email", norm)
            if key not in seen:
                seen.add(key)
                candidates.append(("email", raw))
        except NormalizationError:
            continue

    for match in UPI_PATTERN.findall(combined):
        raw = match.strip()
        # Skip addresses that already matched as standard emails
        if any(raw.lower() == c[1].lower() for c in candidates if c[0] == "email"):
            continue
        try:
            _, norm = normalize_identifier("upi", raw)
            key = ("upi", norm)
            if key not in seen:
                seen.add(key)
                candidates.append(("upi", raw))
        except NormalizationError:
            continue

    for match in PHONE_PATTERN.findall(combined):
        raw = match.strip()
        digits_only = re.sub(r"\D", "", raw)
        if len(digits_only) < 8 or len(digits_only) > 15:
            continue
        try:
            _, norm = normalize_identifier("phone", raw)
            key = ("phone", norm)
            if key not in seen:
                seen.add(key)
                candidates.append(("phone", raw))
        except NormalizationError:
            continue

    return candidates


@router.post("/analyze-message", response_model=MessageScanResponse)
def analyze_message(
    payload: MessageScanRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Permission-gated SMS/Email/Message fraud risk analyzer.
    Evaluates linguistic/structural threat signals and cross-checks extracted
    entities against stored threat identities without persisting raw message bodies.
    """
    searchable_text = f"{payload.subject or ''} {payload.sender or ''} {payload.content}".lower()

    signals_detected: List[str] = []
    heuristic_score = 0

    for label, pattern, weight in URGENCY_PATTERNS:
        if re.search(pattern, searchable_text, re.IGNORECASE):
            signals_detected.append(label)
            heuristic_score += weight

    extracted_entities: List[ExtractedEntityRisk] = []
    max_entity_score = 0

    for c_type, raw_val in _extract_candidates(payload.content, payload.sender):
        try:
            _, norm_val = normalize_identifier(c_type, raw_val)
        except NormalizationError:
            continue

        identity = db.query(ContactIdentity).filter(
            ContactIdentity.contact_type == c_type,
            ContactIdentity.normalized_value == norm_val,
        ).first()

        if identity:
            rep_data = calculate_identity_reputation(identity.id, db)
            entity_score = int(rep_data["score"])
            entity_level = str(rep_data["risk_level"])
            entity_count = int(rep_data["report_count"])
        else:
            entity_score = 0
            entity_level = "LOW"
            entity_count = 0

        max_entity_score = max(max_entity_score, entity_score)
        extracted_entities.append(
            ExtractedEntityRisk(
                contact_type=c_type,  # type: ignore[arg-type]
                raw_value=raw_val,
                normalized_value=norm_val,
                reputation_score=entity_score,
                risk_level=entity_level,
                report_count=entity_count,
            )
        )

    final_score = min(100, max(heuristic_score, int(round(heuristic_score * 0.55 + max_entity_score * 0.65))))

    if final_score >= 85:
        risk_level = "CRITICAL"
        recommended_action = "Block sender/link immediately, do not share OTP/UPI approval, and dispatch an incident report."
    elif final_score >= 60:
        risk_level = "HIGH"
        recommended_action = "Treat message as high-risk; verify sender via an independent official channel before acting."
    elif final_score >= 25:
        risk_level = "MEDIUM"
        recommended_action = "Proceed with caution; inspect links and verify request authenticity independently."
    else:
        risk_level = "LOW"
        recommended_action = "No strong fraud indicators detected; keep standard vigilance."

    if "credential_or_otp_lure" in signals_detected or "shortened_or_suspicious_link" in signals_detected:
        suggested_category = "phishing"
    elif "impersonation_cue" in signals_detected:
        suggested_category = "impersonation"
    elif "payment_or_upi_lure" in signals_detected or "urgency_or_threat" in signals_detected:
        suggested_category = "fraud"
    elif extracted_entities:
        suggested_category = "spam"
    else:
        suggested_category = "other"

    return MessageScanResponse(
        channel=payload.channel,
        risk_score=final_score,
        risk_level=risk_level,
        suggested_category=suggested_category,
        signals_detected=signals_detected,
        extracted_entities=extracted_entities,
        recommended_action=recommended_action,
        raw_content_stored=False,
    )


@router.get("")
def list_reports(
    limit: int = 50,
    current_user: User = Depends(require_role(["analyst", "admin"])),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Report, ContactIdentity)
        .join(ContactIdentity, ContactIdentity.id == Report.identity_id)
        .order_by(Report.created_at.desc())
        .limit(max(1, min(limit, 200)))
        .all()
    )
    return [
        {
            "id": str(r.id),
            "contact_type": i.contact_type,
            "contact_value": i.normalized_value,
            "report_type": r.report_type,
            "description": r.description,
            "status": r.status,
            "ml_risk_score": risk_score_for_report_type(r.report_type),
            "urgency_level": (
                "critical"
                if r.status == "escalated"
                else risk_urgency_for_score(risk_score_for_report_type(r.report_type))
            ),
            "created_at": str(r.created_at),
        }
        for r, i in rows
    ]
