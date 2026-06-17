# Resume parser agent — thin wrapper; actual parsing lives in services/gemini.py
# Kept here for consistency with the agent roster in the architecture.
from app.services.gemini import parse_resume_pdf

__all__ = ["parse_resume_pdf"]
