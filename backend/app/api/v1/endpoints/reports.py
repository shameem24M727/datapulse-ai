import os
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.report import ReportModel
from app.models.dataset import DatasetModel
from app.models.auth import UserModel, OrganizationModel
from app.schemas.report import ReportGenerateRequest, ReportResponse
from app.services.report_generator import build_report_data, generate_report_file
from app.api.deps import get_current_active_user, get_current_organization

router = APIRouter()

@router.post("/generate", response_model=ReportResponse, status_code=status.HTTP_201_CREATED)
def generate_report(
    request: ReportGenerateRequest,
    current_user: UserModel = Depends(get_current_active_user),
    org: OrganizationModel = Depends(get_current_organization),
    db: Session = Depends(get_db),
):
    """
    Generates a genuine compliance/quality/observability report from real database models.
    Supports PDF, CSV, and JSON formats.
    """
    fmt = request.format.upper()
    if fmt not in {"PDF", "CSV", "JSON"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Unsupported format. Only PDF, CSV, and JSON are supported.",
        )

    target_dataset = None
    if request.dataset_id:
        target_dataset = (
            db.query(DatasetModel)
            .filter(DatasetModel.id == request.dataset_id, DatasetModel.organization_id == org.id)
            .first()
        )
        if not target_dataset:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Dataset with ID '{request.dataset_id}' not found in current organization.",
            )

    all_org_datasets = (
        db.query(DatasetModel)
        .filter(DatasetModel.organization_id == org.id)
        .all()
    )

    report_record = ReportModel(
        name=request.name.strip(),
        report_type=request.report_type.lower(),
        format=fmt,
        status="generating",
        dataset_id=target_dataset.id if target_dataset else None,
        organization_id=org.id,
        created_by_user_id=current_user.id,
    )
    db.add(report_record)
    db.flush()

    try:
        report_data = build_report_data(
            report_name=report_record.name,
            report_type=report_record.report_type,
            dataset=target_dataset,
            all_datasets=all_org_datasets,
        )
        file_path, file_size, content_str = generate_report_file(
            report_id=report_record.id,
            report_name=report_record.name,
            format_type=fmt,
            data=report_data,
        )

        report_record.file_path = file_path
        report_record.file_size_bytes = file_size
        report_record.content = content_str[:2000] if content_str else None
        report_record.status = "ready"
        db.commit()
        db.refresh(report_record)
    except Exception as e:
        db.rollback()
        report_record.status = "failed"
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to generate report: {str(e)}",
        )

    return report_record

@router.get("/", response_model=List[ReportResponse])
def list_reports(
    current_user: UserModel = Depends(get_current_active_user),
    org: OrganizationModel = Depends(get_current_organization),
    db: Session = Depends(get_db),
):
    """Retrieves all generated reports for the caller's organization."""
    return (
        db.query(ReportModel)
        .filter(ReportModel.organization_id == org.id)
        .order_by(ReportModel.created_at.desc())
        .all()
    )

@router.get("/{report_id}", response_model=ReportResponse)
def get_report_detail(
    report_id: str,
    current_user: UserModel = Depends(get_current_active_user),
    org: OrganizationModel = Depends(get_current_organization),
    db: Session = Depends(get_db),
):
    """Retrieves metadata for a specific report."""
    report = (
        db.query(ReportModel)
        .filter(ReportModel.id == report_id, ReportModel.organization_id == org.id)
        .first()
    )
    if not report:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Report with ID '{report_id}' not found in current organization.",
        )
    return report

@router.get("/{report_id}/download")
def download_report(
    report_id: str,
    current_user: UserModel = Depends(get_current_active_user),
    org: OrganizationModel = Depends(get_current_organization),
    db: Session = Depends(get_db),
):
    """Streams the generated report file for download."""
    report = (
        db.query(ReportModel)
        .filter(ReportModel.id == report_id, ReportModel.organization_id == org.id)
        .first()
    )
    if not report:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Report with ID '{report_id}' not found in current organization.",
        )

    if not report.file_path or not os.path.exists(report.file_path):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Report file is missing from storage or was not successfully generated.",
        )

    ext = report.format.lower()
    media_types = {
        "pdf": "application/pdf",
        "csv": "text/csv",
        "json": "application/json",
    }
    media_type = media_types.get(ext, "application/octet-stream")
    clean_filename = f"{report.name.lower().replace(' ', '_')}.{ext}"

    return FileResponse(
        path=report.file_path,
        media_type=media_type,
        filename=clean_filename,
    )
