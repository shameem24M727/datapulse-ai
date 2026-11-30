from typing import List, Optional
from datetime import datetime
from pydantic import BaseModel, Field

class ApiKeyCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=100, description="Descriptive identifier for the API key")
    scopes: Optional[List[str]] = Field(default=["read", "write"], description="Authorized permission scopes (e.g. read, write, ingest, admin)")
    expires_in_days: Optional[int] = Field(default=None, ge=1, le=365, description="Optional lifespan in days")

class ApiKeyResponse(BaseModel):
    id: str
    organization_id: str
    name: str
    key_prefix: str
    scopes: List[str]
    is_active: bool
    expires_at: Optional[datetime] = None
    last_used_at: Optional[datetime] = None
    created_at: datetime
    revoked_at: Optional[datetime] = None

    class Config:
        from_attributes = True

class ApiKeyCreatedResponse(ApiKeyResponse):
    plaintext_key: str = Field(..., description="Plaintext secret key. Only revealed once upon creation.")
