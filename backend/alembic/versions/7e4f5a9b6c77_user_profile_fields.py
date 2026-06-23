"""user profile fields

Adds profile defaults to users: default_level, preferred_language,
target_companies (JSON), default_resume_id (FK -> resumes).

Revision ID: 7e4f5a9b6c77
Revises: 6d3e4f8a5b66
Create Date: 2026-06-17 01:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSON, UUID

revision: str = "7e4f5a9b6c77"
down_revision: Union[str, None] = "6d3e4f8a5b66"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("default_level", sa.String(10), nullable=True))
    op.add_column("users", sa.Column("preferred_language", sa.String(20), nullable=True))
    op.add_column("users", sa.Column("target_companies", JSON, nullable=True))
    op.add_column("users", sa.Column("default_resume_id", UUID(as_uuid=True), nullable=True))
    op.create_foreign_key(
        "fk_users_default_resume_id", "users", "resumes",
        ["default_resume_id"], ["id"], ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint("fk_users_default_resume_id", "users", type_="foreignkey")
    op.drop_column("users", "default_resume_id")
    op.drop_column("users", "target_companies")
    op.drop_column("users", "preferred_language")
    op.drop_column("users", "default_level")
