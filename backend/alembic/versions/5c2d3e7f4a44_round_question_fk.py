"""round question fk

Adds rounds.question_id -> question_bank.id so a round remembers which assigned
coding question it should serve and be graded against.

Revision ID: 5c2d3e7f4a44
Revises: 4b9c1d6e2f33
Create Date: 2026-06-16 00:30:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = "5c2d3e7f4a44"
down_revision: Union[str, None] = "4b9c1d6e2f33"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("rounds", sa.Column("question_id", UUID(as_uuid=True), nullable=True))
    op.create_foreign_key(
        "fk_rounds_question_id",
        "rounds",
        "question_bank",
        ["question_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint("fk_rounds_question_id", "rounds", type_="foreignkey")
    op.drop_column("rounds", "question_id")
