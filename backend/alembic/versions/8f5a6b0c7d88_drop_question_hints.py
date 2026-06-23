"""drop unused question_bank.hints

The `hints` column was generated and stored but never read anywhere (the live DSA
agent produces hints on the fly via code_observation; OA has no hints). Removed.

Revision ID: 8f5a6b0c7d88
Revises: 7e4f5a9b6c77
Create Date: 2026-06-19 00:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSON

revision: str = "8f5a6b0c7d88"
down_revision: Union[str, None] = "7e4f5a9b6c77"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column("question_bank", "hints")


def downgrade() -> None:
    op.add_column("question_bank", sa.Column("hints", JSON, nullable=True))
