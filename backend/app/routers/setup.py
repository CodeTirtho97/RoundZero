from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_current_user
from app.db.models import Resume, User
from app.db.session import get_session
from app.schemas.resume import ParsedResume, ResumeUploadResponse
from app.services.gemini import parse_resume_pdf

router = APIRouter(prefix="/setup", tags=["setup"])

MAX_RESUME_SIZE = 10 * 1024 * 1024  # 10 MB


@router.post("/resume", response_model=ResumeUploadResponse, status_code=status.HTTP_201_CREATED)
async def upload_resume(
    file: Annotated[UploadFile, File(description="Resume PDF")],
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
):
    if file.content_type not in ("application/pdf", "application/octet-stream"):
        raise HTTPException(status_code=400, detail="Only PDF files are accepted")

    pdf_bytes = await file.read()

    if len(pdf_bytes) > MAX_RESUME_SIZE:
        raise HTTPException(status_code=400, detail="File too large — max 10 MB")

    if not pdf_bytes[:4] == b"%PDF":
        raise HTTPException(status_code=400, detail="File does not appear to be a valid PDF")

    parsed_dict = await parse_resume_pdf(pdf_bytes)

    resume = Resume(
        user_id=current_user.id,
        file_name=file.filename or "resume.pdf",
        parsed_data=parsed_dict,
    )
    session.add(resume)
    await session.commit()
    await session.refresh(resume)

    return ResumeUploadResponse(
        resume_id=resume.id,
        parsed_summary=ParsedResume.model_validate(parsed_dict),
    )
