from unittest.mock import MagicMock

import pytest

from app.core.normalizer import NormalizationError
from app.models.contact_identity import ContactIdentity
from app.services.contact_identity import get_or_create_contact_identity


def test_creates_identity_with_normalized_phone():
    db = MagicMock()
    db.query.return_value.filter.return_value.first.return_value = None

    identity = get_or_create_contact_identity(
        "phone",
        "+91 98765-43210",
        db,
    )

    assert identity.contact_type == "phone"
    assert identity.normalized_value == "+919876543210"
    db.add.assert_called_once_with(identity)
    db.flush.assert_called_once_with()


def test_creates_identity_with_normalized_email():
    db = MagicMock()
    db.query.return_value.filter.return_value.first.return_value = None

    identity = get_or_create_contact_identity(
        "email",
        " TEST.User@Example.COM ",
        db,
    )

    assert identity.contact_type == "email"
    assert identity.normalized_value == "test.user@example.com"
    db.add.assert_called_once_with(identity)
    db.flush.assert_called_once_with()


def test_reuses_existing_canonical_identity():
    existing = ContactIdentity(
        contact_type="email",
        normalized_value="test@example.com",
    )
    db = MagicMock()
    db.query.return_value.filter.return_value.first.return_value = existing

    identity = get_or_create_contact_identity(
        "email",
        " TEST@Example.COM ",
        db,
    )

    assert identity is existing
    db.add.assert_not_called()
    db.flush.assert_not_called()


def test_rejects_invalid_email_before_database_query():
    db = MagicMock()

    with pytest.raises(NormalizationError):
        get_or_create_contact_identity("email", "invalid-email", db)

    db.query.assert_not_called()
    db.add.assert_not_called()
    db.flush.assert_not_called()
