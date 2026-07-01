"""round question plan

Adds rounds.question_plan (JSON) — {mode: static_set|adaptive, min, max} resolved from the
round-type defaults + company overrides at session creation. See data/round_spec.py.

Revision ID: a2b3c4d5e6f7
Revises: 9a1b2c3d4e55
Create Date: 2026-06-30 01:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSON

revision: str = "a2b3c4d5e6f7"
down_revision: Union[str, None] = "9a1b2c3d4e55"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("rounds", sa.Column("question_plan", JSON, nullable=True))


def downgrade() -> None:
    op.drop_column("rounds", "question_plan")
