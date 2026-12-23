"""
Contact Identity Service.
Handles normalization and canonical resolution of contact identities.
"""

from sqlalchemy.orm import Session

from app.core.normalizer import normalize_identifier
from app.models.contact_identity import ContactIdentity


def get_or_create_contact_identity(
    contact_type: str,
    contact_value: str,
    db: Session,
) -> ContactIdentity:
    """Resolve or create an identity using its canonical representation."""
    normalized_type, normalized_value = normalize_identifier(
        contact_type,
        contact_value,
    )

    identity = (
        db.query(ContactIdentity)
        .filter(
            ContactIdentity.contact_type == normalized_type,
            ContactIdentity.normalized_value == normalized_value,
        )
        .first()
    )

    if identity is None:
        identity = ContactIdentity(
            contact_type=normalized_type,
            normalized_value=normalized_value,
        )
        db.add(identity)
        db.flush()

    return identity
