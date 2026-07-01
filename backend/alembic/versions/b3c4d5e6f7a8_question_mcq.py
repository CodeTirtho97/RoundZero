"""question bank mcq payload

Adds question_bank.mcq (JSON) — {options, correct_index, explanation, category} for MCQ-type
questions (OA MCQ sections). Null for every non-MCQ question. See
agents/question_generator.generate_mcq_question.

Revision ID: b3c4d5e6f7a8
Revises: a2b3c4d5e6f7
Create Date: 2026-06-30 02:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSON

revision: str = "b3c4d5e6f7a8"
down_revision: Union[str, None] = "a2b3c4d5e6f7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("question_bank", sa.Column("mcq", JSON, nullable=True))


def downgrade() -> None:
    op.drop_column("question_bank", "mcq")
