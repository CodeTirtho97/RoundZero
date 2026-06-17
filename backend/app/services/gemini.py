import json
import re

from fastapi import HTTPException
from google import genai
from google.genai import types
from google.genai.errors import ClientError

from app.config import settings

_RESUME_PARSE_PROMPT = """You are a resume parser. Extract structured information from this resume PDF.

Return ONLY valid JSON with this exact structure — no markdown fences, no explanation, raw JSON only:
{
  "name": "candidate full name or empty string",
  "email": "email address or empty string",
  "projects": [
    {
      "name": "project name",
      "description": "what the project does in 1-2 sentences",
      "tech_stack": ["specific tech1", "specific tech2"],
      "highlights": ["key feature or achievement"]
    }
  ],
  "skills": ["skill1", "skill2"],
  "experience": [
    {
      "company": "company name",
      "role": "job title",
      "duration": "start date - end date",
      "highlights": ["measurable achievement or responsibility"]
    }
  ],
  "education": [
    {
      "institution": "university or college name",
      "degree": "degree type and field",
      "year": "graduation year"
    }
  ],
  "stack": ["primary technologies — the candidate's main working stack"]
}

Rules:
- Extract ALL projects and ALL work experiences listed
- Be specific about technologies: write "PostgreSQL" not "databases", "React 18" not "frontend"
- For stack, include only technologies the candidate clearly has hands-on experience with
- If a field has no data, use an empty string or empty array
- Return only the JSON object, nothing else"""


def _get_client() -> genai.Client:
    return genai.Client(api_key=settings.GEMINI_API_KEY)


def _extract_json(text: str) -> dict:
    cleaned = re.sub(r"```(?:json)?\s*|\s*```", "", text).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        return {
            "name": "", "email": "",
            "projects": [], "skills": [],
            "experience": [], "education": [], "stack": [],
        }


def _handle_gemini_error(e: ClientError, context: str) -> None:
    if e.code == 429:
        raise HTTPException(
            status_code=503,
            detail=f"Gemini API quota exceeded for {context}. Try again shortly or switch to a different model.",
        )
    raise HTTPException(status_code=502, detail=f"Gemini API error during {context}: {e.message}")


async def parse_resume_pdf(pdf_bytes: bytes) -> dict:
    client = _get_client()
    try:
        response = await client.aio.models.generate_content(
            model=settings.GEMINI_MODEL,
            contents=[
                types.Part.from_bytes(data=pdf_bytes, mime_type="application/pdf"),
                _RESUME_PARSE_PROMPT,
            ],
        )
    except ClientError as e:
        _handle_gemini_error(e, "resume parsing")
    return _extract_json(response.text)


async def analyze_whiteboard(image_bytes: bytes) -> str:
    """Describe an Excalidraw screenshot for the System Design agent."""
    client = _get_client()
    try:
        response = await client.aio.models.generate_content(
            model=settings.GEMINI_MODEL,
            contents=[
                types.Part.from_bytes(data=image_bytes, mime_type="image/png"),
                (
                    "You are reviewing a system design whiteboard diagram. "
                    "Describe what you see concisely: components drawn, connections between them, "
                    "any labels or annotations. Focus on the architecture — databases, services, "
                    "queues, caches, load balancers, clients. Keep it under 150 words."
                ),
            ],
        )
    except ClientError as e:
        _handle_gemini_error(e, "whiteboard analysis")
    return response.text
