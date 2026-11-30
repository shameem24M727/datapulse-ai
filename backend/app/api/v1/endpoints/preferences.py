import logging
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.auth import UserModel
from app.models.preference import UserPreferenceModel
from app.schemas.preference import UserPreferenceResponse, UserPreferenceUpdateRequest
from app.api.deps import get_current_active_user

logger = logging.getLogger("datapulse.preferences")
router = APIRouter()

@router.get("/", response_model=UserPreferenceResponse)
def get_user_preferences(
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    Retrieve the authenticated user's persistent UI and workspace preferences.
    If no preference record exists yet, creates one with sensible defaults.
    """
    prefs = db.query(UserPreferenceModel).filter(UserPreferenceModel.user_id == current_user.id).first()
    if not prefs:
        prefs = UserPreferenceModel(
            user_id=current_user.id,
            theme="dark",
            default_dashboard_view="standard",
            sidebar_collapsed=False,
            email_notifications=True,
            anomaly_alert_threshold="medium",
        )
        db.add(prefs)
        db.commit()
        db.refresh(prefs)
    return prefs

@router.put("/", response_model=UserPreferenceResponse)
def update_user_preferences(
    request: UserPreferenceUpdateRequest,
    current_user: UserModel = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """
    Update persistent preferences for the current authenticated user.
    """
    prefs = db.query(UserPreferenceModel).filter(UserPreferenceModel.user_id == current_user.id).first()
    if not prefs:
        prefs = UserPreferenceModel(user_id=current_user.id)
        db.add(prefs)

    if request.theme is not None:
        prefs.theme = request.theme
    if request.default_workspace_id is not None:
        prefs.default_workspace_id = request.default_workspace_id
    if request.default_dashboard_view is not None:
        prefs.default_dashboard_view = request.default_dashboard_view
    if request.sidebar_collapsed is not None:
        prefs.sidebar_collapsed = request.sidebar_collapsed
    if request.email_notifications is not None:
        prefs.email_notifications = request.email_notifications
    if request.anomaly_alert_threshold is not None:
        prefs.anomaly_alert_threshold = request.anomaly_alert_threshold

    db.commit()
    db.refresh(prefs)
    return prefs
