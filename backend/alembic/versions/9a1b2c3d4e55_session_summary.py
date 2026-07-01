"""session synthesis cache

Adds interview_sessions.summary (JSON) to cache the cross-round debrief
(narrative + focus_areas + signature). Recomputed when the set of scored
rounds changes — see scores.get_scorecard / scoring_agent.synthesize_session.

Revision ID: 9a1b2c3d4e55
Revises: 8f5a6b0c7d88
Create Date: 2026-06-30 00:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSON

revision: str = "9a1b2c3d4e55"
down_revision: Union[str, None] = "8f5a6b0c7d88"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("interview_sessions", sa.Column("summary", JSON, nullable=True))


def downgrade() -> None:
    op.drop_column("interview_sessions", "summary")
