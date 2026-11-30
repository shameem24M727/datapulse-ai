from pydantic import BaseModel
from typing import Optional, Any, Dict
from datetime import datetime

class ReportGenerateRequest(BaseModel):
    name: str
    report_type: str = "quality"  # quality, anomaly, pipeline, executive
    format: str = "PDF"  # PDF, CSV, JSON
    dataset_id: Optional[str] = None

class ReportResponse(BaseModel):
    id: str
    name: str
    report_type: str
    format: str
    status: str
    file_size_bytes: int
    dataset_id: Optional[str] = None
    organization_id: str
    created_at: datetime

    class Config:
        from_attributes = True
