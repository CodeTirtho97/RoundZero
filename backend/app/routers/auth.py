from typing import Annotated

import redis.asyncio as aioredis
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache.redis_client import get_redis, loop_usage, round_usage
from app.config import settings
from app.core.security import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.db.models import Resume, User
from app.db.session import get_session
from app.schemas.user import (
    ProfileUpdate,
    RegisterResponse,
    Token,
    UserCreate,
    UserLogin,
    UserResponse,
)

router = APIRouter(prefix="/auth", tags=["auth"])


async def _user_out(db: AsyncSession, user: User) -> UserResponse:
    """Build a UserResponse, resolving the default resume's filename for display."""
    resume_name = None
    if user.default_resume_id:
        resume = await db.get(Resume, user.default_resume_id)
        resume_name = resume.file_name if resume else None
    return UserResponse(
        id=user.id,
        email=user.email,
        first_name=user.first_name,
        last_name=user.last_name,
        default_level=user.default_level,
        preferred_language=user.preferred_language,
        target_companies=user.target_companies,
        default_resume_id=user.default_resume_id,
        default_resume_name=resume_name,
    )


@router.post("/register", response_model=RegisterResponse, status_code=status.HTTP_201_CREATED)
async def register(
    body: UserCreate,
    session: Annotated[AsyncSession, Depends(get_session)],
):
    result = await session.execute(select(User).where(User.email == body.email))
    if result.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Email already registered")

    user = User(
        email=body.email,
        password_hash=hash_password(body.password),
        first_name=body.first_name,
        last_name=body.last_name,
    )
    session.add(user)
    await session.commit()
    await session.refresh(user)

    return RegisterResponse(
        user=UserResponse.model_validate(user),
        access_token=create_access_token(user.id),
    )


@router.post("/login", response_model=Token)
async def login(
    body: UserLogin,
    session: Annotated[AsyncSession, Depends(get_session)],
):
    result = await session.execute(select(User).where(User.email == body.email))
    user = result.scalar_one_or_none()

    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
        )

    return Token(access_token=create_access_token(user.id))


@router.post("/logout", status_code=status.HTTP_200_OK)
async def logout(_: Annotated[User, Depends(get_current_user)]):
    # JWT is stateless — client drops the token on their end
    return {"message": "Logged out"}


@router.get("/me", response_model=UserResponse)
async def me(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    return await _user_out(db, current_user)


@router.patch("/me", response_model=UserResponse)
async def update_me(
    body: ProfileUpdate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    data = body.model_dump(exclude_unset=True)
    if data.get("default_resume_id") is not None:
        resume = await db.get(Resume, data["default_resume_id"])
        if not resume or resume.user_id != current_user.id:
            raise HTTPException(status_code=404, detail="Resume not found")
    for key, value in data.items():
        setattr(current_user, key, value)
    await db.commit()
    await db.refresh(current_user)
    return await _user_out(db, current_user)


@router.get("/usage")
async def usage(
    current_user: Annotated[User, Depends(get_current_user)],
    redis: Annotated[aioredis.Redis, Depends(get_redis)],
):
    """Current rate-limit usage for the dashboard meter."""
    uid = str(current_user.id)
    return {
        "loops_used": await loop_usage(redis, uid),
        "loops_limit": settings.RATE_LOOPS_PER_WEEK,
        "rounds_used": await round_usage(redis, uid),
        "rounds_limit": settings.RATE_ROUNDS_PER_DAY,
    }
