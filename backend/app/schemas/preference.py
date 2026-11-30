from typing import Optional
from datetime import datetime
from pydantic import BaseModel, Field

class UserPreferenceResponse(BaseModel):
    user_id: str
    theme: str = Field(default="dark", description="Visual theme: dark, light, or system")
    default_workspace_id: Optional[str] = Field(default=None, description="Preferred active workspace / org ID")
    default_dashboard_view: str = Field(default="standard", description="Default view: standard, compact, analytics")
    sidebar_collapsed: bool = Field(default=False)
    email_notifications: bool = Field(default=True)
    anomaly_alert_threshold: str = Field(default="medium", description="Alert trigger sensitivity: low, medium, high")
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True

class UserPreferenceUpdateRequest(BaseModel):
    theme: Optional[str] = Field(None, pattern="^(dark|light|system)$")
    default_workspace_id: Optional[str] = None
    default_dashboard_view: Optional[str] = Field(None, pattern="^(standard|compact|analytics)$")
    sidebar_collapsed: Optional[bool] = None
    email_notifications: Optional[bool] = None
    anomaly_alert_threshold: Optional[str] = Field(None, pattern="^(low|medium|high)$")
