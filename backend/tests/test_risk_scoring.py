import pytest

from app.routes.report import (
    risk_score_for_report_type,
    risk_urgency_for_score,
)


@pytest.mark.parametrize(
    ("score", "expected"),
    [
        (0, "low"),
        (15, "low"),
        (34, "low"),
        (35, "medium"),
        (45, "medium"),
        (59, "medium"),
        (60, "high"),
        (70, "high"),
        (79, "high"),
        (80, "critical"),
        (92, "critical"),
        (100, "critical"),
    ],
)
def test_risk_urgency_boundaries(score, expected):
    assert risk_urgency_for_score(score) == expected


@pytest.mark.parametrize(
    ("score", "expected"),
    [
        (-10, "low"),
        (-1, "low"),
        (101, "critical"),
        (150, "critical"),
    ],
)
def test_risk_urgency_clamps_out_of_range_scores(score, expected):
    assert risk_urgency_for_score(score) == expected


@pytest.mark.parametrize(
    ("report_type", "expected"),
    [
        ("fraud", 85),
        ("FRAUD", 85),
        (" fraud ", 85),
        ("impersonation", 85),
        ("IMPERSONATION", 85),
        (" phishing ", 45),
        ("spam", 45),
        ("other", 45),
        ("", 45),
        (None, 45),
    ],
)
def test_risk_score_for_report_type(report_type, expected):
    assert risk_score_for_report_type(report_type) == expected
