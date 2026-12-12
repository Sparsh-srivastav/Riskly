"""add user role column

Revision ID: 4b7c2d9e1a60
Revises: 788d00c2ae5b
Create Date: 2026-11-28
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "4b7c2d9e1a60"
down_revision: Union[str, Sequence[str], None] = "788d00c2ae5b"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add the role column if it is missing."""
    bind = op.get_bind()
    existing_columns = {
        column["name"]
        for column in sa.inspect(bind).get_columns("users")
    }

    if "role" not in existing_columns:
        op.add_column(
            "users",
            sa.Column(
                "role",
                sa.String(length=32),
                nullable=False,
                server_default="analyst",
            ),
        )


def downgrade() -> None:
    """
    Intentionally retain users.role.

    The column may have existed before this migration was introduced.
    Dropping it could destroy an existing installation's application data.
    """
    pass