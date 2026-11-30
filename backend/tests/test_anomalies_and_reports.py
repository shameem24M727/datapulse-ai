import os
import unittest
from fastapi.testclient import TestClient

from app.main import app
from app.db.init_db import init_db
from app.db.session import SessionLocal
from app.models.auth import UserModel, OrganizationModel, UserOrganizationModel
from app.models.dataset import DatasetModel, AnomalyModel
from app.models.report import ReportModel
from tests.test_helpers import get_admin_headers, ensure_test_admin
from app.core.security import create_access_token, get_password_hash
from app.core.roles import UserRole

class TestAnomaliesAndReports(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        ensure_test_admin()
        cls.headers = get_admin_headers()
        cls.client = TestClient(app, headers=cls.headers)

        # Ensure a secondary organization and user for isolation testing
        db = SessionLocal()
        try:
            iso_org = db.query(OrganizationModel).filter(OrganizationModel.slug == "gamma-isolated").first()
            if not iso_org:
                iso_org = OrganizationModel(
                    name="Gamma Isolated",
                    slug="gamma-isolated",
                    description="Tenant for isolation test",
                    is_active=True,
                )
                db.add(iso_org)
                db.commit()
                db.refresh(iso_org)

            iso_user = db.query(UserModel).filter(UserModel.email == "gamma_user@isolated.com").first()
            if not iso_user:
                iso_user = UserModel(
                    email="gamma_user@isolated.com",
                    hashed_password=get_password_hash("GammaSecurePass2026!"),
                    full_name="Gamma User",
                    role=UserRole.VIEWER.value,
                    is_active=True,
                )
                db.add(iso_user)
                db.commit()
                db.refresh(iso_user)

                user_org = UserOrganizationModel(
                    user_id=iso_user.id,
                    organization_id=iso_org.id,
                    role=UserRole.VIEWER.value,
                )
                db.add(user_org)
                db.commit()

            cls.isolated_user_id = str(iso_user.id)
            cls.isolated_org_id = str(iso_org.id)
            cls.isolated_email = str(iso_user.email)
        finally:
            db.close()

    def test_01_get_all_anomalies_empty_or_list(self):
        res = self.client.get("/api/v1/anomalies/all")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIsInstance(data, list)

    def test_02_anomaly_creation_and_retrieval(self):
        db = SessionLocal()
        try:
            # Create a dataset for testing
            ds = DatasetModel(
                name="Telemetry Anomaly Test Set",
                original_filename="telemetry.csv",
                file_type="csv",
                storage_path="/tmp/test_telemetry.csv",
                file_size_bytes=1024,
                row_count=100,
                column_count=5,
                quality_score=78.5,
                status="warning",
                organization_id="org_default_001",
                created_by_user_id="user_admin_001",
            )
            db.add(ds)
            db.commit()
            db.refresh(ds)
            dataset_id = ds.id

            # Add an anomaly
            anom = AnomalyModel(
                dataset_id=dataset_id,
                column_name="latency_ms",
                anomaly_type="statistical_outlier",
                severity="high",
                description="Z-Score 4.2 deviation detected in latency_ms",
                affected_rows=5,
                details={"outliers": [890, 950, 1020], "z_score": 4.2},
            )
            db.add(anom)
            db.commit()
            db.refresh(anom)
            anomaly_id = anom.id
        finally:
            db.close()

        # Test dataset anomalies endpoint
        res = self.client.get(f"/api/v1/datasets/{dataset_id}/anomalies")
        self.assertEqual(res.status_code, 200)
        items = res.json()
        self.assertGreaterEqual(len(items), 1)
        self.assertEqual(items[0]["column_name"], "latency_ms")
        self.assertEqual(items[0]["severity"], "high")

        # Test global anomalies endpoint
        res_all = self.client.get("/api/v1/anomalies/all?severity=high")
        self.assertEqual(res_all.status_code, 200)
        all_items = res_all.json()
        matching = [a for a in all_items if a["id"] == anomaly_id]
        self.assertEqual(len(matching), 1)
        self.assertEqual(matching[0]["dataset_name"], "Telemetry Anomaly Test Set")

    def test_03_tenant_isolation_for_anomalies(self):
        other_token = create_access_token({
            "sub": self.isolated_user_id,
            "role": UserRole.VIEWER.value,
            "org_id": self.isolated_org_id,
            "email": self.isolated_email,
        })
        other_client = TestClient(app, headers={"Authorization": f"Bearer {other_token}"})

        # The other org should see zero anomalies from org_default_001
        res = other_client.get("/api/v1/anomalies/all")
        self.assertEqual(res.status_code, 200)
        items = res.json()
        for item in items:
            self.assertNotEqual(item.get("dataset_name"), "Telemetry Anomaly Test Set")

    def test_04_generate_and_download_json_report(self):
        # Generate JSON report
        payload = {
            "name": "Audit Test JSON Report",
            "report_type": "quality_summary",
            "format": "json"
        }
        res = self.client.post("/api/v1/reports/generate", json=payload)
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertEqual(data["name"], "Audit Test JSON Report")
        self.assertEqual(data["format"].upper(), "JSON")
        self.assertEqual(data["status"], "ready")
        report_id = data["id"]

        # Retrieve report metadata
        res_meta = self.client.get(f"/api/v1/reports/{report_id}")
        self.assertEqual(res_meta.status_code, 200)
        self.assertEqual(res_meta.json()["id"], report_id)

        # Download report
        res_down = self.client.get(f"/api/v1/reports/{report_id}/download")
        self.assertEqual(res_down.status_code, 200)
        self.assertIn("application/json", res_down.headers.get("content-type", ""))
        self.assertIn("Audit Test JSON Report", res_down.text)

    def test_05_generate_and_download_pdf_report(self):
        # Generate PDF report
        payload = {
            "name": "Audit Test PDF Report",
            "report_type": "executive_summary",
            "format": "pdf"
        }
        res = self.client.post("/api/v1/reports/generate", json=payload)
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertEqual(data["format"].upper(), "PDF")
        self.assertEqual(data["status"], "ready")
        report_id = data["id"]

        # Download report
        res_down = self.client.get(f"/api/v1/reports/{report_id}/download")
        self.assertEqual(res_down.status_code, 200)
        self.assertIn("application/pdf", res_down.headers.get("content-type", ""))
        # Verify valid PDF header
        self.assertTrue(res_down.content.startswith(b"%PDF-1.4"))

    def test_06_generate_and_download_csv_report(self):
        # Generate CSV report
        payload = {
            "name": "Audit Test CSV Report",
            "report_type": "anomaly_audit",
            "format": "csv"
        }
        res = self.client.post("/api/v1/reports/generate", json=payload)
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertEqual(data["format"].upper(), "CSV")
        report_id = data["id"]

        # Download report
        res_down = self.client.get(f"/api/v1/reports/{report_id}/download")
        self.assertEqual(res_down.status_code, 200)
        self.assertIn("text/csv", res_down.headers.get("content-type", ""))
        self.assertIn("DataPulse AI Observability Report", res_down.text)

    def test_07_list_reports(self):
        res = self.client.get("/api/v1/reports/")
        self.assertEqual(res.status_code, 200)
        reports = res.json()
        self.assertIsInstance(reports, list)
        self.assertGreaterEqual(len(reports), 3)

    def test_08_overview_summary_no_fake_identities(self):
        res = self.client.get("/api/v1/overview/summary")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        # Verify alex.chen is completely eradicated
        summary_str = str(data)
        self.assertNotIn("alex.chen@acme.com", summary_str)
        self.assertIn("pipeline_health_score", data)
        self.assertIn("pipeline_summary", data)
        self.assertIn("total_datasets", data)
        self.assertIn("total_anomalies", data)
        self.assertIn("average_quality_score", data)
        self.assertIsInstance(data["recent_activities"], list)
        self.assertIsInstance(data["recent_alerts"], list)
        self.assertIsInstance(data["quality_trend"], list)

    def test_09_overview_metrics_consistency(self):
        res = self.client.get("/api/v1/overview/summary")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertGreaterEqual(data["total_datasets"], 1)
        self.assertGreaterEqual(data["pipeline_health_score"], 0.0)
        self.assertLessEqual(data["pipeline_health_score"], 100.0)
        pipe_sum = data["pipeline_summary"]
        self.assertEqual(
            pipe_sum["total"],
            pipe_sum["active"] + pipe_sum["degraded"] + pipe_sum["stopped"] + pipe_sum["error"]
        )
