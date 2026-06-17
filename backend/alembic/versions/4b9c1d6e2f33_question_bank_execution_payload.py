"""question_bank execution payload

Adds the execution columns the question generator validates and the OA/DSA
rounds grade against: constraints, examples, starter_code, reference_solution,
test_cases, validated_at.

Revision ID: 4b9c1d6e2f33
Revises: 3a7f8b2c4e1d
Create Date: 2026-06-16 00:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSON

revision: str = "4b9c1d6e2f33"
down_revision: Union[str, None] = "3a7f8b2c4e1d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("question_bank", sa.Column("constraints", sa.Text(), nullable=True))
    op.add_column("question_bank", sa.Column("examples", JSON, nullable=True))
    op.add_column("question_bank", sa.Column("starter_code", JSON, nullable=True))
    op.add_column("question_bank", sa.Column("reference_solution", JSON, nullable=True))
    op.add_column("question_bank", sa.Column("test_cases", JSON, nullable=True))
    op.add_column(
        "question_bank",
        sa.Column("validated_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("question_bank", "validated_at")
    op.drop_column("question_bank", "test_cases")
    op.drop_column("question_bank", "reference_solution")
    op.drop_column("question_bank", "starter_code")
    op.drop_column("question_bank", "examples")
    op.drop_column("question_bank", "constraints")
