"""user name fields

Adds users.first_name and users.last_name (collected at sign-up).

Revision ID: 6d3e4f8a5b66
Revises: 5c2d3e7f4a44
Create Date: 2026-06-17 00:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "6d3e4f8a5b66"
down_revision: Union[str, None] = "5c2d3e7f4a44"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("first_name", sa.String(100), nullable=True))
    op.add_column("users", sa.Column("last_name", sa.String(100), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "last_name")
    op.drop_column("users", "first_name")
