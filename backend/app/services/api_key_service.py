import secrets
import hashlib
from datetime import datetime, timezone, timedelta
from typing import List, Optional, Tuple
from sqlalchemy.orm import Session
from fastapi import HTTPException, status

from app.models.api_key import ApiKeyModel
from app.models.auth import OrganizationModel, UserModel

class ApiKeyService:
    """
    Enterprise Workspace API Key Management Service:
    - High-entropy cryptographically secure random token generation
    - SHA-256 one-way salted/deterministic hash storage
    - Strict organization-scoped multi-tenancy
    - Revocation, expiration, and last-used timestamp auditing
    - Plaintext key is displayed strictly once at creation and never logged
    """

    def generate_raw_key(self, prefix: str = "dp_live_") -> str:
        # 32 bytes URL-safe string has ~256 bits of entropy
        secret = secrets.token_urlsafe(32)
        return f"{prefix}{secret}"

    def hash_key(self, raw_key: str) -> str:
        return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()

    def create_api_key(
        self,
        db: Session,
        organization_id: str,
        user_id: Optional[str],
        name: str,
        scopes: Optional[List[str]] = None,
        expires_in_days: Optional[int] = None,
    ) -> Tuple[ApiKeyModel, str]:
        """
        Creates a new API key for the organization.
        Returns tuple of (persisted ApiKeyModel, plaintext_key).
        """
        raw_key = self.generate_raw_key()
        hashed = self.hash_key(raw_key)
        prefix = raw_key[:16]  # e.g. "dp_live_a1b2c3d4"

        now = datetime.now(timezone.utc)
        expires_at = (now + timedelta(days=expires_in_days)) if expires_in_days else None

        valid_scopes = scopes or ["read", "write"]

        key_record = ApiKeyModel(
            organization_id=organization_id,
            user_id=user_id,
            name=name,
            key_prefix=prefix,
            hashed_key=hashed,
            scopes=valid_scopes,
            is_active=True,
            expires_at=expires_at,
            created_at=now,
        )
        db.add(key_record)
        db.commit()
        db.refresh(key_record)

        return key_record, raw_key

    def list_api_keys(
        self,
        db: Session,
        organization_id: str,
    ) -> List[ApiKeyModel]:
        """Returns all API keys belonging to the organization ordered by creation date."""
        return (
            db.query(ApiKeyModel)
            .filter(ApiKeyModel.organization_id == organization_id)
            .order_by(ApiKeyModel.created_at.desc())
            .all()
        )

    def revoke_api_key(
        self,
        db: Session,
        organization_id: str,
        key_id: str,
    ) -> ApiKeyModel:
        """Revokes an API key within the organization."""
        key_record = (
            db.query(ApiKeyModel)
            .filter(
                ApiKeyModel.id == key_id,
                ApiKeyModel.organization_id == organization_id,
            )
            .first()
        )
        if not key_record:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="API key not found in this organization.",
            )

        if not key_record.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="API key is already revoked.",
            )

        key_record.is_active = False
        key_record.revoked_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(key_record)
        return key_record

    def verify_api_key(
        self,
        db: Session,
        raw_key: str,
    ) -> Optional[ApiKeyModel]:
        """
        Verifies raw API key against stored SHA-256 hash.
        Updates last_used_at on success.
        """
        hashed = self.hash_key(raw_key)
        key_record = (
            db.query(ApiKeyModel)
            .filter(ApiKeyModel.hashed_key == hashed)
            .first()
        )

        if not key_record or not key_record.is_active:
            return None

        now = datetime.now(timezone.utc)
        if key_record.expires_at:
            exp = key_record.expires_at.replace(tzinfo=timezone.utc) if key_record.expires_at.tzinfo is None else key_record.expires_at
            if exp < now:
                return None

        # Update last_used_at timestamp
        key_record.last_used_at = now
        db.commit()
        return key_record

api_key_service = ApiKeyService()
