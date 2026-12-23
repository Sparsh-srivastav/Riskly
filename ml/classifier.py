
import re
from typing import Any, Dict, List


SUSPICIOUS_PATTERNS = {
    "phishing": [
        r"\b(otp|one[-\s]time[-\s]password|pin|cvv|password)\b",
        r"\b(click\s+here|login\s+link|verify\s+account|update\s+kyc)\b",
        r"\b(bank\s+alert|debit\s+card|credit\s+card|account\s+suspended)\b",
    ],
    "fraud": [
        r"\b(lottery|prize|won\s+\d+|cashback|reward\s+points)\b",
        r"\b(wire\s+transfer|gift\s+card|crypto|bitcoin|investment\s+return)\b",
        r"\b(guaranteed\s+profit|double\s+your\s+money|customs\s+fee)\b",
    ],
    "urgency": [
        r"\b(urgent|immediate|within\s+\d+\s+hours|action\s+required)\b",
        r"\b(police|legal\s+notice|arrest\s+warrant|court\s+order)\b",
        r"\b(account\s+blocked|sim\s+deactivation)\b",
    ],
    "impersonation": [
        r"\b(customs\s+officer|income\s+tax|cbi|rbi|fedex|courier)\b",
        r"\b(manager|bank\s+executive|tech\s+support|microsoft\s+support)\b",
    ],
}


MESSAGE_SIGNALS = [
    (
        "credential_or_otp_lure",
        r"\b(otp|one[\s-]?time[\s-]?password|pin|cvv|password|verify\s+account|kyc)\b",
        28,
    ),
    (
        "urgency_or_threat",
        r"\b(urgent|immediately|within\s+\d+\s*(?:hour|hr|minute|min)|suspended|blocked|freeze|legal\s+action|arrest)\b",
        22,
    ),
    (
        "payment_or_upi_lure",
        r"\b(refund|cashback|lottery|prize|claim\s+now|collect\s+request|upi|pay\s+now|fee)\b",
        24,
    ),
    (
        "impersonation_cue",
        r"\b(bank|rbi|customer\s+care|support|police|cyber\s+cell|income\s+tax|customs|parcel|courier)\b",
        18,
    ),
    (
        "shortened_or_suspicious_link",
        r"(?:bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|cutt\.ly|rb\.gy|is\.gd|ngrok|duckdns)",
        20,
    ),
]


class FraudTextClassifier:
    """Rule-based fraud text classifier and message signal analyzer."""

    def __init__(self):
        self.compiled_rules = {
            category: [
                re.compile(pattern, re.IGNORECASE)
                for pattern in patterns
            ]
            for category, patterns in SUSPICIOUS_PATTERNS.items()
        }

        self.compiled_message_signals = [
            (label, re.compile(pattern, re.IGNORECASE), weight)
            for label, pattern, weight in MESSAGE_SIGNALS
        ]

    def analyze(self, text: str) -> Dict[str, Any]:
        cleaned = (text or "").strip()

        if not cleaned:
            return {
                "ml_risk_score": 0.0,
                "detected_flags": [],
                "primary_category": "none",
                "urgency_level": "low",
                "is_high_risk": False,
                "signals_detected": [],
                "heuristic_score": 0,
            }

        matched_flags: List[str] = []
        category_hits = {
            category: 0 for category in SUSPICIOUS_PATTERNS
        }

        for category, patterns in self.compiled_rules.items():
            for regex in patterns:
                matches = regex.findall(cleaned)

                if matches:
                    category_hits[category] += len(matches)
                    matched_flags.extend(
                        f"{category}:{match}"
                        for match in dict.fromkeys(matches)
                    )

        score = (
            min(category_hits["phishing"] * 25.0, 50.0)
            + min(category_hits["fraud"] * 25.0, 50.0)
            + min(category_hits["urgency"] * 15.0, 30.0)
            + min(category_hits["impersonation"] * 20.0, 40.0)
        )

        normalized_score = min(round(score, 2), 100.0)

        if (
            category_hits["phishing"]
            and category_hits["phishing"] >= category_hits["fraud"]
        ):
            primary_category = "phishing"
        elif category_hits["fraud"]:
            primary_category = "fraud"
        elif category_hits["impersonation"]:
            primary_category = "impersonation"
        else:
            primary_category = "spam"

        urgency_level = (
            "high" if category_hits["urgency"] > 1
            else "medium" if category_hits["urgency"] == 1
            else "low"
        )

        signals_detected = []
        heuristic_score = 0

        for label, regex, weight in self.compiled_message_signals:
            if regex.search(cleaned):
                signals_detected.append(label)
                heuristic_score += weight

        return {
            "ml_risk_score": normalized_score,
            "detected_flags": matched_flags,
            "primary_category": primary_category,
            "urgency_level": urgency_level,
            "is_high_risk": normalized_score >= 60.0,
            "signals_detected": signals_detected,
            "heuristic_score": min(heuristic_score, 100),
        }


classifier = FraudTextClassifier()
