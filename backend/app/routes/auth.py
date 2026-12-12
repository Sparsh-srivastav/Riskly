from uuid import UUID
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import (
    create_access_token,
    create_refresh_token,
    get_current_user,
    hash_password,
    require_admin,
    verify_password,
    verify_token_payload,
)
from app.models.user import User
from app.models.refresh_token import RefreshToken
from app.schemas.auth import (
    LoginRequest,
    RefreshTokenRequest,
    RegisterRequest,
    TokenResponse,
    UserResponse,
)


router = APIRouter(
    prefix="/auth",
    tags=["Authentication"],
)


def store_refresh_token(
    db: Session,
    user_id: UUID,
    token: str,
) -> None:
    payload = verify_token_payload(token, expected_type="refresh")

    db.add(
        RefreshToken(
            jti=payload["jti"],
            user_id=user_id,
            expires_at=datetime.fromtimestamp(
                payload["exp"],
                tz=timezone.utc,
            ),
        )
    )


@router.post(
    "/register",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(
    data: RegisterRequest,
    db: Session = Depends(get_db),
):
    if db.scalar(select(User).where(User.email == data.email)):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email already registered",
        )

    user = User(
        email=data.email,
        password_hash=hash_password(data.password),
        role="analyst",
    )

    db.add(user)
    db.commit()
    db.refresh(user)

    return UserResponse(
        id=str(user.id),
        email=user.email,
        role=user.role,
        created_at=user.created_at.isoformat(),
    )


@router.post("/login", response_model=TokenResponse)
def login(
    data: LoginRequest,
    db: Session = Depends(get_db),
):
    user = db.scalar(select(User).where(User.email == data.email))

    if not user or not verify_password(data.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    access_token = create_access_token(str(user.id), role=user.role)
    refresh_token = create_refresh_token(str(user.id))

    try:
        store_refresh_token(db, user.id, refresh_token)
        db.commit()
    except Exception:
        db.rollback()
        raise

    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        token_type="bearer",
        role=user.role,
    )


@router.post("/refresh", response_model=TokenResponse)
def refresh_token_route(
    data: RefreshTokenRequest,
    db: Session = Depends(get_db),
):
    payload = verify_token_payload(
        data.refresh_token,
        expected_type="refresh",
    )

    try:
        user_id = UUID(payload["sub"])
        token_jti = payload["jti"]
        token_expiry = datetime.fromtimestamp(
            payload["exp"],
            tz=timezone.utc,
        )
    except (KeyError, ValueError, TypeError, OverflowError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token payload",
        )

    if not isinstance(token_jti, str) or not token_jti:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token identifier",
        )

    try:
        token_record = db.scalar(
            select(RefreshToken)
            .where(RefreshToken.jti == token_jti)
            .with_for_update()
        )

        if not token_record:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token not recognized",
            )

        if token_record.user_id != user_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid refresh token owner",
            )

        if token_record.revoked_at is not None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token has already been used",
            )

        stored_expiry = token_record.expires_at

        if stored_expiry.tzinfo is None:
            stored_expiry = stored_expiry.replace(tzinfo=timezone.utc)

        if stored_expiry <= datetime.now(timezone.utc):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token expired",
            )

        if int(stored_expiry.timestamp()) != int(token_expiry.timestamp()):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token expiry mismatch",
            )

        user = db.scalar(
            select(User).where(User.id == user_id)
        )

        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="User not found",
            )

        new_access_token = create_access_token(
            str(user.id),
            role=user.role,
        )

        new_refresh_token = create_refresh_token(str(user.id))

        token_record.revoked_at = datetime.now(timezone.utc)

        store_refresh_token(
            db,
            user.id,
            new_refresh_token,
        )

        db.commit()

    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise

    return TokenResponse(
        access_token=new_access_token,
        refresh_token=new_refresh_token,
        token_type="bearer",
        role=user.role,
    )


@router.post("/logout")
def logout(
    data: RefreshTokenRequest,
    db: Session = Depends(get_db),
):
    payload = verify_token_payload(
        data.refresh_token,
        expected_type="refresh",
    )

    try:
        user_id = UUID(payload["sub"])
        token_jti = payload["jti"]
    except (KeyError, ValueError, TypeError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token payload",
        )

    if not isinstance(token_jti, str) or not token_jti:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token identifier",
        )

    try:
        token_record = db.scalar(
            select(RefreshToken)
            .where(RefreshToken.jti == token_jti)
            .with_for_update()
        )

        if not token_record or token_record.user_id != user_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token not recognized",
            )

        if token_record.revoked_at is None:
            token_record.revoked_at = datetime.now(timezone.utc)
            db.commit()

    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise

    return {"message": "Logged out successfully"}


@router.get("/me", response_model=UserResponse)
def get_me(current_user: User = Depends(get_current_user)):
    return UserResponse(
        id=str(current_user.id),
        email=current_user.email,
        role=current_user.role,
        created_at=current_user.created_at.isoformat(),
    )


@router.get("/admin/status")
def get_admin_status(admin_user: User = Depends(require_admin)):
    return {
        "admin_access": True,
        "admin_email": admin_user.email,
        "role": admin_user.role,
    }
