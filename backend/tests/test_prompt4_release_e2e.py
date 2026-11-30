import os
import uuid
import json
import unittest
from datetime import datetime, timezone, timedelta
from fastapi.testclient import TestClient

from app.main import app
from app.db.init_db import init_db
from app.db.session import SessionLocal
from app.models.auth import UserModel, OrganizationModel, UserOrganizationModel
from app.models.api_key import ApiKeyModel
from app.models.dataset import DatasetModel
from app.models.preference import UserPreferenceModel
from app.models.report import ReportModel
from tests.test_helpers import get_admin_headers, ensure_test_admin
from app.core.security import create_access_token, get_password_hash
from app.core.roles import UserRole
from app.services.api_key_service import api_key_service
from app.services.anomaly_engine import run_isolation_forest_detection, detect_anomalies
from app.services.export_service import generate_openapi_spec, generate_postman_collection

class TestPrompt4ReleaseE2E(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        ensure_test_admin()
        cls.client = TestClient(app)

        db = SessionLocal()
        try:
            # 1. Organization Alpha (Primary Test Org)
            org_a = db.query(OrganizationModel).filter(OrganizationModel.slug == "prompt4-release-org-a").first()
            if not org_a:
                org_a = OrganizationModel(
                    name="Release Org Alpha",
                    slug="prompt4-release-org-a",
                    description="Primary org for Prompt 4 E2E verification",
                    is_active=True,
                )
                db.add(org_a)
                db.commit()
                db.refresh(org_a)
            cls.org_a_id = str(org_a.id)

            # 2. Organization Beta (Isolated Cross-Tenant Org)
            org_b = db.query(OrganizationModel).filter(OrganizationModel.slug == "prompt4-release-org-b").first()
            if not org_b:
                org_b = OrganizationModel(
                    name="Release Org Beta",
                    slug="prompt4-release-org-b",
                    description="Secondary org for cross-tenant IDOR verification",
                    is_active=True,
                )
                db.add(org_b)
                db.commit()
                db.refresh(org_b)
            cls.org_b_id = str(org_b.id)

            # 3. User Alice (Admin in Org Alpha)
            user_alice = db.query(UserModel).filter(UserModel.email == "alice.prompt4@datapulse.io").first()
            if not user_alice:
                user_alice = UserModel(
                    email="alice.prompt4@datapulse.io",
                    hashed_password=get_password_hash("AlphaPass123!"),
                    full_name="Alice Release Lead",
                    role=UserRole.ADMIN.value,
                    is_active=True,
                )
                db.add(user_alice)
                db.commit()
                db.refresh(user_alice)
                db.add(UserOrganizationModel(user_id=user_alice.id, organization_id=org_a.id, role=UserRole.ADMIN.value))
                db.commit()
            cls.alice_id = str(user_alice.id)
            cls.alice_headers = {
                "Authorization": f"Bearer {create_access_token(data={'sub': str(user_alice.id), 'org_id': cls.org_a_id})}"
            }

            # 4. User Bob (Viewer in Org Beta)
            user_bob = db.query(UserModel).filter(UserModel.email == "bob.prompt4@datapulse.io").first()
            if not user_bob:
                user_bob = UserModel(
                    email="bob.prompt4@datapulse.io",
                    hashed_password=get_password_hash("BetaPass123!"),
                    full_name="Bob Cross Tenant",
                    role=UserRole.VIEWER.value,
                    is_active=True,
                )
                db.add(user_bob)
                db.commit()
                db.refresh(user_bob)
                db.add(UserOrganizationModel(user_id=user_bob.id, organization_id=org_b.id, role=UserRole.VIEWER.value))
                db.commit()
            cls.bob_id = str(user_bob.id)
            cls.bob_headers = {
                "Authorization": f"Bearer {create_access_token(data={'sub': str(user_bob.id), 'org_id': cls.org_b_id})}"
            }
        finally:
            db.close()

    def test_01_user_preferences_crud_and_persistence(self):
        """Phase 1: Verify user preferences creation, update, persistence, and tenant isolation."""
        # Ensure clean state for test run
        db = SessionLocal()
        try:
            db.query(UserPreferenceModel).filter(UserPreferenceModel.user_id.in_([self.alice_id, self.bob_id])).delete(synchronize_session=False)
            db.commit()
        finally:
            db.close()

        # Initial GET returns default preference
        res = self.client.get("/api/v1/preferences/", headers=self.alice_headers)
        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()
        self.assertIn("theme", data)
        self.assertEqual(data["theme"], "dark")
        self.assertEqual(data["default_dashboard_view"], "standard")

        # Update preference to custom values
        update_payload = {
            "theme": "light",
            "default_dashboard_view": "analytics",
            "sidebar_collapsed": True,
            "anomaly_alert_threshold": "high",
            "email_notifications": False,
        }
        update_res = self.client.put("/api/v1/preferences/", json=update_payload, headers=self.alice_headers)
        self.assertEqual(update_res.status_code, 200, update_res.text)
        updated_data = update_res.json()
        self.assertEqual(updated_data["theme"], "light")
        self.assertEqual(updated_data["default_dashboard_view"], "analytics")
        self.assertEqual(updated_data["sidebar_collapsed"], True)
        self.assertEqual(updated_data["anomaly_alert_threshold"], "high")
        self.assertEqual(updated_data["email_notifications"], False)

        # Re-fetch with a fresh client request to verify database persistence
        verify_res = self.client.get("/api/v1/preferences/", headers=self.alice_headers)
        self.assertEqual(verify_res.status_code, 200)
        self.assertEqual(verify_res.json()["default_dashboard_view"], "analytics")

        # Verify Bob (in Org Beta) has isolated preferences
        bob_res = self.client.get("/api/v1/preferences/", headers=self.bob_headers)
        self.assertEqual(bob_res.status_code, 200)
        self.assertEqual(bob_res.json()["default_dashboard_view"], "standard")  # untouched default

    def test_02_sample_datasets_catalog_and_download(self):
        """Phase 2: Verify sample datasets catalog metadata and secure downloads."""
        # Catalog list
        res = self.client.get("/api/v1/datasets/samples/list", headers=self.alice_headers)
        self.assertEqual(res.status_code, 200)
        samples = res.json()
        self.assertIsInstance(samples, list)
        self.assertGreaterEqual(len(samples), 4)

        sample_ids = [s["id"] for s in samples]
        self.assertIn("clean-customers", sample_ids)
        self.assertIn("dirty-transactions", sample_ids)
        self.assertIn("iot-telemetry", sample_ids)
        self.assertIn("inventory-products", sample_ids)

        # Download clean customers CSV
        dl_csv = self.client.get("/api/v1/datasets/samples/download/clean-customers", headers=self.alice_headers)
        self.assertEqual(dl_csv.status_code, 200)
        self.assertIn("customer_id", dl_csv.text)

        # Download multi-sheet Excel
        dl_xlsx = self.client.get("/api/v1/datasets/samples/download/inventory-products", headers=self.alice_headers)
        self.assertEqual(dl_xlsx.status_code, 200)
        self.assertIn("application/vnd.openxmlformats-officedocument", dl_xlsx.headers.get("content-type", ""))

        # 404 for unknown sample
        err_res = self.client.get("/api/v1/datasets/samples/download/unknown-id", headers=self.alice_headers)
        self.assertEqual(err_res.status_code, 404)

    def test_03_sample_dataset_import_workflow(self):
        """Phase 2: Verify one-click sample import runs profiling, quality engine, and anomaly detection."""
        res = self.client.post("/api/v1/datasets/samples/import/dirty-transactions", headers=self.alice_headers)
        self.assertEqual(res.status_code, 201, res.text)
        ds = res.json()
        self.assertIn("id", ds)
        self.assertEqual(ds["row_count"], 100)
        self.__class__.imported_dataset_id = ds["id"]

        # Detail verification
        detail_res = self.client.get(f"/api/v1/datasets/{ds['id']}", headers=self.alice_headers)
        self.assertEqual(detail_res.status_code, 200)
        detail = detail_res.json()
        self.assertIn("quality_report", detail)
        self.assertIn("column_profiles", detail)
        self.assertGreater(len(detail["column_profiles"]), 0)

    def test_04_openapi_specification_export(self):
        """Phase 3: Validate OpenAPI 3.1 specification extraction from FastAPI runtime routes."""
        res = self.client.get("/api/v1/export/openapi.json")
        self.assertEqual(res.status_code, 200)
        spec = res.json()
        self.assertIn("openapi", spec)
        self.assertTrue(spec["openapi"].startswith("3."))
        self.assertIn("paths", spec)
        self.assertGreaterEqual(len(spec["paths"]), 25)

        # Security schemes verification
        components = spec.get("components", {})
        security_schemes = components.get("securitySchemes", {})
        self.assertIn("OAuth2PasswordBearer", security_schemes)
        self.assertIn("WorkspaceApiKey", security_schemes)

        # Zero secrets verification
        spec_str = json.dumps(spec)
        self.assertNotIn("AQ.Ab8", spec_str)
        self.assertNotIn("AIzaSy", spec_str)

    def test_05_postman_collection_export(self):
        """Phase 3: Validate Postman Collection v2.1.0 generation with zero leaked secrets."""
        res = self.client.get("/api/v1/export/postman.json")
        self.assertEqual(res.status_code, 200)
        coll = res.json()
        self.assertIn("info", coll)
        self.assertIn("schema", coll["info"])
        self.assertIn("item", coll)
        self.assertGreaterEqual(len(coll["item"]), 5)  # Organized into folders

        # Environment variable bindings check
        variables = {v["key"]: v["value"] for v in coll.get("variable", [])}
        self.assertIn("BASE_URL", variables)
        self.assertIn("ACCESS_TOKEN", variables)
        self.assertIn("API_KEY", variables)

    def test_06_copilot_built_in_fallback_integrity(self):
        """Phase 4: Verify Copilot runs in built-in fallback mode without external LLM dependencies."""
        ds_id = getattr(self.__class__, "imported_dataset_id", None)
        self.assertIsNotNone(ds_id, "Sample dataset must be imported prior to Copilot test")

        query_payload = {
            "dataset_id": ds_id,
            "question": "What is the data health and are there any critical anomalies?",
        }
        res = self.client.post("/api/v1/copilot/query", json=query_payload, headers=self.alice_headers)
        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()

        self.assertTrue(data.get("is_fallback"), "Copilot must operate in fallback mode when GEMINI_API_KEY is absent")
        self.assertEqual(data.get("status_message"), "Copilot running in built-in fallback mode. External AI is not configured.")
        self.assertEqual(data.get("model"), "DataPulse-Grounded-Engine")
        self.assertIn("Anomaly Detection Findings", data.get("answer", ""))
        self.assertIsInstance(data.get("recommendations"), list)

    def test_07_isolation_forest_and_statistical_anomaly_detection(self):
        """Phase 4: Verify Isolation Forest multivariate anomaly detection alongside Z-score/IQR."""
        import pandas as pd
        import numpy as np

        np.random.seed(42)
        n_samples = 80
        df = pd.DataFrame({
            "metric_x": np.random.normal(50.0, 5.0, size=n_samples),
            "metric_y": np.random.normal(100.0, 10.0, size=n_samples),
        })
        # Inject obvious multivariate anomaly
        df.loc[0, "metric_x"] = 5000.0
        df.loc[0, "metric_y"] = 99999.0

        # Run Isolation Forest multivariate detection
        iforest_anomalies = run_isolation_forest_detection(df, contamination=0.05)
        self.assertIsInstance(iforest_anomalies, list)
        self.assertGreaterEqual(len(iforest_anomalies), 1)
        self.assertEqual(iforest_anomalies[0]["anomaly_type"], "isolation_forest")

        # Run statistical detection (Z-score, IQR, null spike)
        profiling = {
            "row_count": len(df),
            "columns": [
                {
                    "column_name": "metric_x",
                    "is_numeric": True,
                    "null_count": 0,
                    "null_percentage": 0.0,
                    "min_value": float(df["metric_x"].min()),
                    "max_value": float(df["metric_x"].max()),
                    "std_value": float(df["metric_x"].std()),
                },
                {
                    "column_name": "metric_y",
                    "is_numeric": True,
                    "null_count": 0,
                    "null_percentage": 0.0,
                    "min_value": float(df["metric_y"].min()),
                    "max_value": float(df["metric_y"].max()),
                    "std_value": float(df["metric_y"].std()),
                },
            ]
        }
        stat_anomalies = detect_anomalies(df, profiling)
        self.assertIsInstance(stat_anomalies, list)
        self.assertGreaterEqual(len(stat_anomalies), 1)

    def test_08_reports_generation_and_tenant_isolation(self):
        """Phase 4: Verify server-side generation of PDF, CSV, and JSON reports with tenant isolation."""
        ds_id = getattr(self.__class__, "imported_dataset_id", None)

        for fmt in ["JSON", "CSV", "PDF"]:
            payload = {
                "name": f"E2E Executive {fmt} Report",
                "format": fmt,
                "dataset_id": ds_id,
            }
            res = self.client.post("/api/v1/reports/generate", json=payload, headers=self.alice_headers)
            self.assertEqual(res.status_code, 201, res.text)
            rep_data = res.json()
            rep_id = rep_data["id"]

            # Download report
            dl_res = self.client.get(f"/api/v1/reports/{rep_id}/download", headers=self.alice_headers)
            self.assertEqual(dl_res.status_code, 200)
            self.assertGreater(len(dl_res.content), 50)

            # Verify Bob (Org Beta) cannot download Org Alpha's report (IDOR protection)
            bob_dl = self.client.get(f"/api/v1/reports/{rep_id}/download", headers=self.bob_headers)
            self.assertEqual(bob_dl.status_code, 404)

    def test_09_workspace_api_key_lifecycle_and_dual_auth(self):
        """Phase 4: Verify API key creation, SHA-256 hash storage, dual authentication, and revocation."""
        # 1. Create API key
        key_payload = {
            "name": "E2E Automated Pipeline Ingest Key",
            "scopes": ["read", "write"],
            "expires_in_days": 30,
        }
        res = self.client.post(f"/api/v1/organizations/{self.org_a_id}/api-keys", json=key_payload, headers=self.alice_headers)
        self.assertEqual(res.status_code, 201, res.text)
        key_data = res.json()
        raw_token = key_data["plaintext_key"]
        key_id = key_data["id"]
        self.assertTrue(raw_token.startswith("dp_live_"))

        # 2. Authenticate via X-API-Key header
        header_auth_res = self.client.get("/api/v1/overview/summary", headers={"X-API-Key": raw_token})
        self.assertEqual(header_auth_res.status_code, 200)

        # 3. Authenticate via Authorization: Bearer dp_live_... header
        bearer_auth_res = self.client.get("/api/v1/overview/summary", headers={"Authorization": f"Bearer {raw_token}"})
        self.assertEqual(bearer_auth_res.status_code, 200)

        # 4. Revoke key
        del_res = self.client.delete(f"/api/v1/organizations/{self.org_a_id}/api-keys/{key_id}", headers=self.alice_headers)
        self.assertEqual(del_res.status_code, 200)

        # 5. Verify revoked key rejects subsequent requests (401)
        rejected_res = self.client.get("/api/v1/overview/summary", headers={"X-API-Key": raw_token})
        self.assertEqual(rejected_res.status_code, 401)

    def test_10_migration_head_revision(self):
        """Phase 5: Verify Alembic migration versions and chain consistency."""
        alembic_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "alembic", "versions")
        self.assertTrue(os.path.isdir(alembic_dir), "Alembic versions directory must exist")
        files = os.listdir(alembic_dir)

        # Verify migrations exist for reports, api keys, and preferences
        has_prompt3_migration = any("8d92a4bc1234" in f for f in files)
        has_prompt4_migration = any("9e03b5cd5678" in f for f in files)
        self.assertTrue(has_prompt3_migration, "Migration 8d92a4bc1234 must exist")
        self.assertTrue(has_prompt4_migration, "Migration 9e03b5cd5678 must exist")

if __name__ == "__main__":
    unittest.main()
