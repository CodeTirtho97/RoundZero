"""round oa items

Adds rounds.oa_items (JSON) — the ordered coding+MCQ item set for a HackerRank-style
multi-question OA, [{kind, question_id}], assembled at round start. Null for every non-OA
round. See routers/rounds._assemble_oa_items.

Revision ID: c4d5e6f7a8b9
Revises: b3c4d5e6f7a8
Create Date: 2026-06-30 03:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSON

revision: str = "c4d5e6f7a8b9"
down_revision: Union[str, None] = "b3c4d5e6f7a8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("rounds", sa.Column("oa_items", JSON, nullable=True))


def downgrade() -> None:
    op.drop_column("rounds", "oa_items")
