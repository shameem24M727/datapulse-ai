from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import func, desc

from app.db.session import get_db
from app.models.dataset import DatasetModel, AnomalyModel
from app.models.pipeline import PipelineModel, PipelineAlertModel, PipelineAnomalyModel
from app.models.auth import UserModel, OrganizationModel
from app.api.deps import get_current_active_user, get_current_organization
from app.services.cache_service import cache_service
from app.core.config import settings

router = APIRouter()

@router.get("/summary")
def get_overview_summary(
    current_user: UserModel = Depends(get_current_active_user),
    org: OrganizationModel = Depends(get_current_organization),
    db: Session = Depends(get_db),
):
    """
    Returns aggregated platform metrics scoped strictly to the caller's organization.
    Computes genuine operational metrics from actual database records across datasets,
    anomalies, pipelines, and alert tables.
    """
    cache_key = cache_service.build_key(org.id, "overview", "summary")
    cached_summary = cache_service.get(cache_key)
    if cached_summary is not None:
        return cached_summary

    # 1. Dataset metrics
    dataset_records = (
        db.query(DatasetModel)
        .filter(DatasetModel.organization_id == org.id)
        .all()
    )
    total_datasets = len(dataset_records)
    dataset_ids = [d.id for d in dataset_records]

    avg_quality = (
        db.query(func.avg(DatasetModel.quality_score))
        .filter(DatasetModel.organization_id == org.id)
        .scalar()
    )
    # If no datasets are registered, quality score is 0.0 (no arbitrary fake defaults)
    avg_quality_score = round(float(avg_quality), 1) if avg_quality is not None else 0.0

    total_records = (
        db.query(func.sum(DatasetModel.row_count))
        .filter(DatasetModel.organization_id == org.id)
        .scalar()
        or 0
    )

    # 2. Pipeline metrics & Health Formula
    pipeline_records = (
        db.query(PipelineModel)
        .filter(PipelineModel.organization_id == org.id)
        .all()
    )
    total_pipelines = len(pipeline_records)
    pipeline_ids = [p.id for p in pipeline_records]

    active_pipes = sum(1 for p in pipeline_records if p.status == "active")
    degraded_pipes = sum(1 for p in pipeline_records if p.status == "degraded")
    stopped_pipes = sum(1 for p in pipeline_records if p.status == "stopped")
    error_pipes = sum(1 for p in pipeline_records if p.status == "error")

    # Formula: Arithmetic mean of individual pipeline health scores (0-100%)
    if total_pipelines > 0:
        pipeline_health_score = round(
            sum(p.health_score for p in pipeline_records) / total_pipelines, 1
        )
    else:
        pipeline_health_score = 100.0

    pipeline_summary = {
        "total": total_pipelines,
        "active": active_pipes,
        "degraded": degraded_pipes,
        "stopped": stopped_pipes,
        "error": error_pipes,
    }

    # 3. Anomalies count across datasets AND pipelines
    dataset_anomalies_count = (
        db.query(func.count(AnomalyModel.id))
        .filter(AnomalyModel.dataset_id.in_(dataset_ids))
        .scalar()
        if dataset_ids else 0
    )
    critical_dataset_anomalies = (
        db.query(func.count(AnomalyModel.id))
        .filter(AnomalyModel.dataset_id.in_(dataset_ids), AnomalyModel.severity == "critical")
        .scalar()
        if dataset_ids else 0
    )

    pipeline_anomalies_count = (
        db.query(func.count(PipelineAnomalyModel.id))
        .filter(PipelineAnomalyModel.pipeline_id.in_(pipeline_ids))
        .scalar()
        if pipeline_ids else 0
    )
    critical_pipeline_anomalies = (
        db.query(func.count(PipelineAnomalyModel.id))
        .filter(PipelineAnomalyModel.pipeline_id.in_(pipeline_ids), PipelineAnomalyModel.severity == "critical")
        .scalar()
        if pipeline_ids else 0
    )

    total_anomalies = (dataset_anomalies_count or 0) + (pipeline_anomalies_count or 0)
    critical_anomalies = (critical_dataset_anomalies or 0) + (critical_pipeline_anomalies or 0)

    # 4. Status counts for datasets
    healthy_count = sum(1 for d in dataset_records if d.status == "healthy")
    warning_count = sum(1 for d in dataset_records if d.status == "warning")
    critical_count = sum(1 for d in dataset_records if d.status == "critical")

    # 5. Genuine Recent Activities
    # Combine real dataset uploads, anomalies, and alerts sorted by timestamp
    activity_items = []

    # A) Recent Datasets
    for ds in sorted(dataset_records, key=lambda x: x.created_at, reverse=True)[:5]:
        creator_name = (
            ds.created_by.full_name
            if ds.created_by and ds.created_by.full_name
            else (
                ds.created_by.email
                if ds.created_by and ds.created_by.email
                else (current_user.full_name or current_user.email)
            )
        )
        activity_items.append({
            "_time": ds.created_at,
            "id": f"act-ds-{ds.id}",
            "type": "upload",
            "title": f"Dataset Ingested: {ds.name}",
            "description": f"{ds.row_count:,} rows profiled · Quality: {ds.quality_score:.1f}%",
            "timestamp": ds.created_at.strftime("%b %d, %H:%M UTC") if ds.created_at else "Recently",
            "user": creator_name,
        })

    # B) Recent Dataset Anomalies
    if dataset_ids:
        recent_anoms = (
            db.query(AnomalyModel, DatasetModel.name.label("dataset_name"))
            .join(DatasetModel, AnomalyModel.dataset_id == DatasetModel.id)
            .filter(AnomalyModel.dataset_id.in_(dataset_ids))
            .order_by(desc(AnomalyModel.detected_at))
            .limit(5)
            .all()
        )
        for anom, ds_name in recent_anoms:
            activity_items.append({
                "_time": anom.detected_at,
                "id": f"act-anom-{anom.id}",
                "type": "alert",
                "title": f"Anomaly on {ds_name} ({anom.column_name})",
                "description": f"{anom.severity.upper()}: {anom.description}",
                "timestamp": anom.detected_at.strftime("%b %d, %H:%M UTC") if anom.detected_at else "Recently",
                "user": "DataPulse ML Engine",
            })

    # C) Recent Pipeline Alerts
    if pipeline_ids:
        recent_alerts = (
            db.query(PipelineAlertModel)
            .filter(PipelineAlertModel.pipeline_id.in_(pipeline_ids))
            .order_by(desc(PipelineAlertModel.last_occurred_at))
            .limit(5)
            .all()
        )
        for alert in recent_alerts:
            activity_items.append({
                "_time": alert.last_occurred_at,
                "id": f"act-alert-{alert.id}",
                "type": "pipeline",
                "title": alert.title,
                "description": alert.description,
                "timestamp": alert.last_occurred_at.strftime("%b %d, %H:%M UTC") if alert.last_occurred_at else "Recently",
                "user": "Streaming Telemetry",
            })

    # Sort all activities descending by actual timestamp
    activity_items.sort(key=lambda x: x["_time"], reverse=True)
    recent_activities = [
        {k: v for k, v in item.items() if k != "_time"}
        for item in activity_items[:6]
    ]

    # 6. Real Active Alerts
    active_alerts = []
    if pipeline_ids:
        db_alerts = (
            db.query(PipelineAlertModel)
            .filter(PipelineAlertModel.pipeline_id.in_(pipeline_ids), PipelineAlertModel.resolved == False)
            .order_by(desc(PipelineAlertModel.last_occurred_at))
            .limit(5)
            .all()
        )
        for al in db_alerts:
            active_alerts.append({
                "id": al.id,
                "title": al.title,
                "description": al.description,
                "severity": al.severity,
                "timestamp": al.last_occurred_at.strftime("%b %d, %H:%M UTC") if al.last_occurred_at else "Recently",
                "read": al.acknowledged,
            })

    # If few pipeline alerts, also surface active critical/high dataset anomalies
    if len(active_alerts) < 3 and dataset_ids:
        critical_anoms = (
            db.query(AnomalyModel, DatasetModel.name.label("dataset_name"))
            .join(DatasetModel, AnomalyModel.dataset_id == DatasetModel.id)
            .filter(AnomalyModel.dataset_id.in_(dataset_ids), AnomalyModel.severity.in_(["critical", "high"]))
            .order_by(desc(AnomalyModel.detected_at))
            .limit(3 - len(active_alerts))
            .all()
        )
        for anom, ds_name in critical_anoms:
            active_alerts.append({
                "id": anom.id,
                "title": f"Critical outlier on {ds_name}",
                "description": f"{anom.column_name}: {anom.description}",
                "severity": anom.severity,
                "timestamp": anom.detected_at.strftime("%b %d, %H:%M UTC") if anom.detected_at else "Recently",
                "read": False,
            })

    # 7. Quality Trend from actual datasets
    quality_trend = [
        {
            "date": d.created_at.strftime("%b %d") if d.created_at else "Today",
            "score": round(d.quality_score, 1),
        }
        for d in sorted(dataset_records, key=lambda x: x.created_at)
    ]

    result = {
        "total_datasets": total_datasets,
        "average_quality_score": avg_quality_score,
        "total_records_monitored": total_records,
        "total_anomalies": total_anomalies,
        "critical_anomalies": critical_anomalies,
        "pipeline_health_score": pipeline_health_score,
        "pipeline_summary": pipeline_summary,
        "status_breakdown": {
            "healthy": healthy_count,
            "warning": warning_count,
            "critical": critical_count,
        },
        "recent_activities": recent_activities,
        "recent_alerts": active_alerts,
        "quality_trend": quality_trend,
    }
    cache_service.set(cache_key, result, ttl=settings.CACHE_TTL_OVERVIEW_SUMMARY)
    return result
