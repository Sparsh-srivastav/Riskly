"""align refresh token jti uniqueness with model

Revision ID: 6a2d8f4c1b90
Revises: 9c1e6a4f2b70
"""

from typing import Sequence, Union

from alembic import op


revision: str = "6a2d8f4c1b90"
down_revision: Union[str, Sequence[str], None] = "9c1e6a4f2b70"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_constraint(
        "refresh_tokens_jti_key",
        "refresh_tokens",
        type_="unique",
    )
    op.drop_index(
        "ix_refresh_tokens_jti",
        table_name="refresh_tokens",
    )
    op.create_index(
        "ix_refresh_tokens_jti",
        "refresh_tokens",
        ["jti"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_refresh_tokens_jti",
        table_name="refresh_tokens",
    )
    op.create_index(
        "ix_refresh_tokens_jti",
        "refresh_tokens",
        ["jti"],
        unique=False,
    )
    op.create_unique_constraint(
        "refresh_tokens_jti_key",
        "refresh_tokens",
        ["jti"],
    )
