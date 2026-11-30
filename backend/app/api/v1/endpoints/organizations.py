from typing import List, Optional
from datetime import datetime, timezone
import secrets
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from pydantic import BaseModel, EmailStr

from app.db.session import get_db
from app.models.auth import UserModel, OrganizationModel, UserOrganizationModel
from app.schemas.auth import (
    OrganizationResponse,
    OrganizationCreateRequest,
    OrganizationMemberResponse,
    UpdateMemberRoleRequest,
    TokenResponse,
)
from app.schemas.api_key import (
    ApiKeyCreateRequest,
    ApiKeyResponse,
    ApiKeyCreatedResponse,
)
from app.services.auth_service import auth_service
from app.services.api_key_service import api_key_service
from app.core.security import get_password_hash
from app.core.roles import UserRole
from app.core.config import settings
from app.api.deps import (
    get_current_active_user,
    get_current_organization,
    require_roles,
)

router = APIRouter()

class AddMemberRequest(BaseModel):
    email: EmailStr
    role: str = "viewer"

@router.get("/", response_model=List[OrganizationResponse])
def list_user_organizations(
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """Retrieves all organizations that the current user belongs to."""
    if current_user.role == UserRole.ADMIN.value:
        # Global admin sees all active organizations
        return db.query(OrganizationModel).filter(OrganizationModel.is_active == True).all()

    memberships = (
        db.query(UserOrganizationModel)
        .filter(UserOrganizationModel.user_id == current_user.id)
        .all()
    )
    org_ids = [m.organization_id for m in memberships]
    return (
        db.query(OrganizationModel)
        .filter(OrganizationModel.id.in_(org_ids), OrganizationModel.is_active == True)
        .all()
    )

@router.post("/", response_model=OrganizationResponse, status_code=status.HTTP_201_CREATED)
def create_organization(
    request: OrganizationCreateRequest,
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """Creates a new organization and grants the creator Admin privileges within it."""
    slug = request.slug.strip().lower() if request.slug else request.name.strip().lower().replace(" ", "-")
    slug = f"{slug}-{current_user.id[:6]}"

    existing = db.query(OrganizationModel).filter(OrganizationModel.slug == slug).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Organization with slug '{slug}' already exists.",
        )

    org = OrganizationModel(
        name=request.name.strip(),
        slug=slug,
        description=request.description,
        is_active=True,
    )
    db.add(org)
    db.flush()

    membership = UserOrganizationModel(
        user_id=current_user.id,
        organization_id=org.id,
        role=UserRole.ADMIN.value,
        is_default=False,
    )
    db.add(membership)
    db.commit()
    db.refresh(org)

    return org

@router.post("/switch/{org_id}", response_model=TokenResponse)
def switch_active_organization(
    org_id: str,
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """Switches caller's active organization context and mints a new tenant-scoped access token."""
    # Verify membership
    membership = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == current_user.id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )

    if not membership and current_user.role != UserRole.ADMIN.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: You are not a member of this organization.",
        )

    org = db.query(OrganizationModel).filter(OrganizationModel.id == org_id).first()
    if not org or not org.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Organization not found or inactive.",
        )

    # Issue fresh tokens scoped to selected organization
    access_token, raw_refresh_token = auth_service.generate_tokens(db, current_user, org.id)
    db.commit()

    return TokenResponse(
        access_token=access_token,
        refresh_token=raw_refresh_token,
        token_type="bearer",
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )

@router.get("/{org_id}/members", response_model=List[OrganizationMemberResponse])
def get_organization_members(
    org_id: str,
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """Retrieves all members of an organization with full user details and status."""
    # Check caller has permission in this org
    caller_mem = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == current_user.id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )
    if not caller_mem and current_user.role != UserRole.ADMIN.value:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to organization members.")

    memberships = (
        db.query(UserOrganizationModel)
        .filter(UserOrganizationModel.organization_id == org_id)
        .all()
    )

    result = []
    for mem in memberships:
        u = mem.user
        result.append(
            OrganizationMemberResponse(
                id=mem.id,
                user_id=mem.user_id,
                organization_id=mem.organization_id,
                role=mem.role,
                is_default=mem.is_default,
                created_at=mem.created_at,
                user_email=u.email if u else None,
                user_full_name=u.full_name if u else None,
                status="active" if u and u.is_active else "pending",
            )
        )
    return result

@router.post("/{org_id}/members", response_model=OrganizationMemberResponse, status_code=status.HTTP_201_CREATED)
def add_organization_member(
    org_id: str,
    request: AddMemberRequest,
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    Adds or invites a user to an organization with a specific role.
    If the invited user does not exist yet, creates a secure pending profile.
    Requires Admin privileges.
    """
    caller_mem = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == current_user.id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )
    if (not caller_mem or caller_mem.role != UserRole.ADMIN.value) and current_user.role != UserRole.ADMIN.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Organization Admins can add or invite members.",
        )

    clean_role = request.role.strip().lower()
    allowed_roles = {UserRole.ADMIN.value, UserRole.DATA_ENGINEER.value, UserRole.ANALYST.value, UserRole.VIEWER.value}
    if clean_role not in allowed_roles:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid role '{request.role}'. Allowed roles: {', '.join(allowed_roles)}.",
        )

    clean_email = request.email.lower().strip()
    target_user = db.query(UserModel).filter(UserModel.email == clean_email).first()

    # If user doesn't exist, create a pending user invitation record
    is_new_invite = False
    if not target_user:
        target_user = UserModel(
            email=clean_email,
            hashed_password=get_password_hash(secrets.token_urlsafe(32)),
            full_name=clean_email.split("@")[0].replace(".", " ").title(),
            role=clean_role,
            is_active=False,  # Marked inactive/pending until invitation completion
        )
        db.add(target_user)
        db.flush()
        is_new_invite = True

    existing_mem = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == target_user.id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )
    if existing_mem:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"User '{clean_email}' is already a member of this organization.",
        )

    new_mem = UserOrganizationModel(
        user_id=target_user.id,
        organization_id=org_id,
        role=clean_role,
        is_default=False,
    )
    db.add(new_mem)
    db.commit()
    db.refresh(new_mem)

    return OrganizationMemberResponse(
        id=new_mem.id,
        user_id=new_mem.user_id,
        organization_id=new_mem.organization_id,
        role=new_mem.role,
        is_default=new_mem.is_default,
        created_at=new_mem.created_at,
        user_email=target_user.email,
        user_full_name=target_user.full_name,
        status="pending" if is_new_invite or not target_user.is_active else "active",
    )

@router.put("/{org_id}/members/{user_id}", response_model=OrganizationMemberResponse)
def update_organization_member_role(
    org_id: str,
    user_id: str,
    request: UpdateMemberRoleRequest,
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    Updates an existing member's role within an organization.
    Protects the last remaining administrator from demotion.
    """
    caller_mem = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == current_user.id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )
    if (not caller_mem or caller_mem.role != UserRole.ADMIN.value) and current_user.role != UserRole.ADMIN.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Organization Admins can modify member roles.",
        )

    clean_role = request.role.strip().lower()
    allowed_roles = {UserRole.ADMIN.value, UserRole.DATA_ENGINEER.value, UserRole.ANALYST.value, UserRole.VIEWER.value}
    if clean_role not in allowed_roles:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid role '{request.role}'. Allowed roles: {', '.join(allowed_roles)}.",
        )

    target_mem = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == user_id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )
    if not target_mem:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Member not found in this organization.",
        )

    # Prevent demoting the last admin
    if target_mem.role == UserRole.ADMIN.value and clean_role != UserRole.ADMIN.value:
        admin_count = (
            db.query(UserOrganizationModel)
            .filter(
                UserOrganizationModel.organization_id == org_id,
                UserOrganizationModel.role == UserRole.ADMIN.value,
            )
            .count()
        )
        if admin_count <= 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot demote the last remaining administrator of this organization.",
            )

    target_mem.role = clean_role
    db.commit()
    db.refresh(target_mem)

    u = target_mem.user
    return OrganizationMemberResponse(
        id=target_mem.id,
        user_id=target_mem.user_id,
        organization_id=target_mem.organization_id,
        role=target_mem.role,
        is_default=target_mem.is_default,
        created_at=target_mem.created_at,
        user_email=u.email if u else None,
        user_full_name=u.full_name if u else None,
        status="active" if u and u.is_active else "pending",
    )

@router.delete("/{org_id}/members/{user_id}")
def remove_organization_member(
    org_id: str,
    user_id: str,
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    Removes a member from an organization.
    Allows Admins to remove members, or users to remove themselves.
    Protects the last remaining administrator from accidental removal.
    """
    caller_mem = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == current_user.id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )
    is_caller_admin = (caller_mem and caller_mem.role == UserRole.ADMIN.value) or (current_user.role == UserRole.ADMIN.value)
    is_self_removal = current_user.id == user_id

    if not is_caller_admin and not is_self_removal:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Organization Admins can remove team members.",
        )

    target_mem = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == user_id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )
    if not target_mem:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Member not found in this organization.",
        )

    # Protect last remaining admin from accidental removal
    if target_mem.role == UserRole.ADMIN.value:
        admin_count = (
            db.query(UserOrganizationModel)
            .filter(
                UserOrganizationModel.organization_id == org_id,
                UserOrganizationModel.role == UserRole.ADMIN.value,
            )
            .count()
        )
        if admin_count <= 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot remove the last remaining administrator of this organization.",
            )

    db.delete(target_mem)
    db.commit()
    return {
        "message": "Team member successfully removed from organization.",
        "user_id": user_id,
        "organization_id": org_id,
    }

# ── Workspace API Key Management Endpoints ────────────────────────────────────

@router.get("/{org_id}/api-keys", response_model=List[ApiKeyResponse])
def list_workspace_api_keys(
    org_id: str,
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    Lists metadata for all API keys issued for this workspace.
    Restricted to Organization Admins and Data Engineers.
    """
    membership = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == current_user.id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )
    if not membership and current_user.role != UserRole.ADMIN.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied to organization API keys.",
        )

    caller_role = membership.role if membership else current_user.role
    if caller_role not in [UserRole.ADMIN.value, UserRole.DATA_ENGINEER.value] and current_user.role != UserRole.ADMIN.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Organization Admins and Data Engineers can view workspace API keys.",
        )

    return api_key_service.list_api_keys(db=db, organization_id=org_id)

@router.post("/{org_id}/api-keys", response_model=ApiKeyCreatedResponse, status_code=status.HTTP_201_CREATED)
def create_workspace_api_key(
    org_id: str,
    request: ApiKeyCreateRequest,
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    Generates a new workspace API key with configured scopes and optional expiration.
    The plaintext key is returned strictly once upon creation.
    Restricted to Organization Admins.
    """
    membership = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == current_user.id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )
    if not membership and current_user.role != UserRole.ADMIN.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied to organization API keys.",
        )

    caller_role = membership.role if membership else current_user.role
    if caller_role != UserRole.ADMIN.value and current_user.role != UserRole.ADMIN.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Organization Admins can generate workspace API keys.",
        )

    key_record, raw_key = api_key_service.create_api_key(
        db=db,
        organization_id=org_id,
        user_id=current_user.id,
        name=request.name,
        scopes=request.scopes,
        expires_in_days=request.expires_in_days,
    )

    return ApiKeyCreatedResponse(
        id=key_record.id,
        organization_id=key_record.organization_id,
        name=key_record.name,
        key_prefix=key_record.key_prefix,
        scopes=key_record.scopes,
        is_active=key_record.is_active,
        expires_at=key_record.expires_at,
        last_used_at=key_record.last_used_at,
        created_at=key_record.created_at,
        revoked_at=key_record.revoked_at,
        plaintext_key=raw_key,
    )

@router.delete("/{org_id}/api-keys/{key_id}")
def revoke_workspace_api_key(
    org_id: str,
    key_id: str,
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    Revokes an active workspace API key.
    Restricted to Organization Admins.
    """
    membership = (
        db.query(UserOrganizationModel)
        .filter(
            UserOrganizationModel.user_id == current_user.id,
            UserOrganizationModel.organization_id == org_id,
        )
        .first()
    )
    if not membership and current_user.role != UserRole.ADMIN.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied to organization API keys.",
        )

    caller_role = membership.role if membership else current_user.role
    if caller_role != UserRole.ADMIN.value and current_user.role != UserRole.ADMIN.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Organization Admins can revoke workspace API keys.",
        )

    revoked = api_key_service.revoke_api_key(db=db, organization_id=org_id, key_id=key_id)
    return {
        "message": "Workspace API key successfully revoked.",
        "key_id": revoked.id,
        "organization_id": org_id,
        "is_active": False,
    }
