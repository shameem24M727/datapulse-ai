import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, Integer, DateTime, ForeignKey, Text
from sqlalchemy.orm import relationship
from app.db.base import Base

def generate_uuid() -> str:
    return str(uuid.uuid4())

class ReportModel(Base):
    __tablename__ = "reports"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    name = Column(String(255), nullable=False)
    report_type = Column(String(50), nullable=False, default="quality")  # quality, anomaly, pipeline, executive
    format = Column(String(10), nullable=False, default="PDF")  # PDF, CSV, JSON
    status = Column(String(50), default="ready", nullable=False)  # generating, ready, failed
    file_path = Column(String(500), nullable=True)
    file_size_bytes = Column(Integer, default=0)

    dataset_id = Column(String(36), ForeignKey("datasets.id", ondelete="SET NULL"), nullable=True)
    organization_id = Column(String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    created_by_user_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)
    content = Column(Text, nullable=True)  # Raw structured string/data representation
