import uuid
from datetime import datetime, timezone
from sqlalchemy import (
    Column,
    String,
    Boolean,
    DateTime,
    ForeignKey,
    JSON,
)
from sqlalchemy.orm import relationship
from app.db.base import Base

def generate_uuid() -> str:
    return str(uuid.uuid4())

class ApiKeyModel(Base):
    __tablename__ = "api_keys"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    organization_id = Column(String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    name = Column(String(100), nullable=False)
    key_prefix = Column(String(16), nullable=False, index=True)  # e.g. "dp_live_a1b2c3d4"
    hashed_key = Column(String(64), nullable=False, unique=True, index=True)  # SHA-256 hash of plaintext key
    scopes = Column(JSON, default=list, nullable=False)  # ["read", "write", "ingest", "admin"]
    is_active = Column(Boolean, default=True, nullable=False, index=True)

    expires_at = Column(DateTime, nullable=True)
    last_used_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)
    revoked_at = Column(DateTime, nullable=True)

    # Relationships
    organization = relationship("OrganizationModel", backref="api_keys")
    user = relationship("UserModel")
