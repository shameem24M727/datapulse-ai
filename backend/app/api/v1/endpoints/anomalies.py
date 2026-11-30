from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.dataset import DatasetModel, AnomalyModel
from app.models.auth import UserModel, OrganizationModel
from app.schemas.dataset import AnomalyWithDatasetSchema
from app.api.deps import get_current_active_user, get_current_organization

router = APIRouter()

@router.get("/all", response_model=List[AnomalyWithDatasetSchema])
@router.get("/", response_model=List[AnomalyWithDatasetSchema])
def get_all_anomalies(
    severity: Optional[str] = Query(None, description="Filter by severity (low, medium, high, critical)"),
    dataset_id: Optional[str] = Query(None, description="Filter by dataset ID"),
    anomaly_type: Optional[str] = Query(None, description="Filter by anomaly type"),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    current_user: UserModel = Depends(get_current_active_user),
    org: OrganizationModel = Depends(get_current_organization),
    db: Session = Depends(get_db),
):
    """Retrieves all persisted anomalies across all datasets in the caller's organization."""
    query = (
        db.query(AnomalyModel, DatasetModel.name.label("dataset_name"))
        .join(DatasetModel, AnomalyModel.dataset_id == DatasetModel.id)
        .filter(DatasetModel.organization_id == org.id)
    )

    if dataset_id:
        query = query.filter(AnomalyModel.dataset_id == dataset_id)
    if severity:
        query = query.filter(AnomalyModel.severity == severity.lower())
    if anomaly_type:
        query = query.filter(AnomalyModel.anomaly_type == anomaly_type.lower())

    results = query.order_by(AnomalyModel.detected_at.desc()).offset(skip).limit(limit).all()

    return [
        AnomalyWithDatasetSchema(
            id=anomaly.id,
            dataset_id=anomaly.dataset_id,
            dataset_name=dataset_name or "Unknown Dataset",
            column_name=anomaly.column_name,
            anomaly_type=anomaly.anomaly_type,
            severity=anomaly.severity,
            affected_rows=anomaly.affected_rows or 0,
            description=anomaly.description,
            details=anomaly.details,
            detected_at=anomaly.detected_at,
            status="open",
        )
        for anomaly, dataset_name in results
    ]
