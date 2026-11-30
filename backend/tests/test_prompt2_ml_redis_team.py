import os
import uuid
import unittest
import pandas as pd
import numpy as np
from fastapi.testclient import TestClient

from app.main import app
from app.db.init_db import init_db
from app.db.session import SessionLocal
from app.models.auth import UserModel, OrganizationModel, UserOrganizationModel
from app.models.dataset import DatasetModel, AnomalyModel
from tests.test_helpers import get_admin_headers, ensure_test_admin
from app.core.security import create_access_token, get_password_hash
from app.core.roles import UserRole
from app.services.anomaly_engine import run_isolation_forest_detection, detect_anomalies
from app.services.stream_processor import PipelineStreamState, stream_processor

class TestMLRedisTeam(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        ensure_test_admin()
        cls.admin_headers = get_admin_headers()
        cls.client = TestClient(app)

        # Setup test organization and users
        db = SessionLocal()
        try:
            # 1. Test Organization
            org = db.query(OrganizationModel).filter(OrganizationModel.slug == "prompt2-team-org").first()
            if not org:
                org = OrganizationModel(
                    name="Prompt2 Team Org",
                    slug="prompt2-team-org",
                    description="Organization for testing Team & RBAC",
                    is_active=True,
                )
                db.add(org)
                db.commit()
                db.refresh(org)
            cls.org_id = str(org.id)

            # 2. Org Admin User
            admin_user = db.query(UserModel).filter(UserModel.email == "prompt2_admin@datapulse.ai").first()
            if not admin_user:
                admin_user = UserModel(
                    email="prompt2_admin@datapulse.ai",
                    hashed_password=get_password_hash("AdminPass2026!"),
                    full_name="Prompt2 Admin",
                    role=UserRole.ADMIN.value,
                    is_active=True,
                )
                db.add(admin_user)
                db.commit()
                db.refresh(admin_user)

            admin_membership = db.query(UserOrganizationModel).filter(
                UserOrganizationModel.user_id == admin_user.id,
                UserOrganizationModel.organization_id == org.id,
            ).first()
            if not admin_membership:
                db.add(UserOrganizationModel(
                    user_id=admin_user.id,
                    organization_id=org.id,
                    role=UserRole.ADMIN.value,
                ))
                db.commit()
            else:
                admin_membership.role = UserRole.ADMIN.value
                db.commit()
            cls.admin_user_id = str(admin_user.id)

            # 3. Org Viewer User
            viewer_user = db.query(UserModel).filter(UserModel.email == "prompt2_viewer@datapulse.ai").first()
            if not viewer_user:
                viewer_user = UserModel(
                    email="prompt2_viewer@datapulse.ai",
                    hashed_password=get_password_hash("ViewerPass2026!"),
                    full_name="Prompt2 Viewer",
                    role=UserRole.VIEWER.value,
                    is_active=True,
                )
                db.add(viewer_user)
                db.commit()
                db.refresh(viewer_user)

            viewer_membership = db.query(UserOrganizationModel).filter(
                UserOrganizationModel.user_id == viewer_user.id,
                UserOrganizationModel.organization_id == org.id,
            ).first()
            if not viewer_membership:
                db.add(UserOrganizationModel(
                    user_id=viewer_user.id,
                    organization_id=org.id,
                    role=UserRole.VIEWER.value,
                ))
                db.commit()
            else:
                viewer_membership.role = UserRole.VIEWER.value
                db.commit()
            cls.viewer_user_id = str(viewer_user.id)

            # Clean up any leftover test invite users from prior runs
            leftovers = db.query(UserModel).filter(UserModel.email.like("new_colleague%@datapulse.ai")).all()
            for leftover in leftovers:
                db.query(UserOrganizationModel).filter(UserOrganizationModel.user_id == leftover.id).delete()
                db.delete(leftover)
            db.commit()

            cls.org_admin_token = create_access_token({
                "sub": cls.admin_user_id,
                "role": UserRole.ADMIN.value,
                "org_id": cls.org_id,
                "email": "prompt2_admin@datapulse.ai",
            })
            cls.org_admin_headers = {"Authorization": f"Bearer {cls.org_admin_token}"}

            cls.org_viewer_token = create_access_token({
                "sub": cls.viewer_user_id,
                "role": UserRole.VIEWER.value,
                "org_id": cls.org_id,
                "email": "prompt2_viewer@datapulse.ai",
            })
            cls.org_viewer_headers = {"Authorization": f"Bearer {cls.org_viewer_token}"}

        finally:
            db.close()

    # ── 1. Machine Learning Anomaly Detection Tests ───────────────────────────

    def test_01_isolation_forest_multivariate_detection(self):
        """Verify IsolationForest detects synthetic multivariate outliers."""
        np.random.seed(42)
        n_samples = 100
        # Normal clusters
        latency = np.random.normal(loc=50.0, scale=5.0, size=n_samples)
        payload_size = np.random.normal(loc=1024.0, scale=100.0, size=n_samples)
        # ID column that must be filtered out
        customer_id = [f"cust_{i}" for i in range(n_samples)]

        # Introduce clear multivariate outlier
        latency[-1] = 500.0
        payload_size[-1] = 50000.0

        df = pd.DataFrame({
            "customer_id": customer_id,
            "latency_ms": latency,
            "payload_bytes": payload_size,
        })

        anomalies = run_isolation_forest_detection(df, contamination=0.05)
        self.assertIsInstance(anomalies, list)
        self.assertGreater(len(anomalies), 0)

        # Check structure of detected anomaly
        first = anomalies[0]
        self.assertEqual(first["anomaly_type"], "isolation_forest")
        self.assertIn(first["severity"], ["critical", "high", "medium"])
        self.assertIn("worst_decision_score", first["details"])
        self.assertIn("sample_anomalies", first["details"])

    def test_02_isolation_forest_handles_small_or_sparse_datasets(self):
        """Verify IsolationForest safely returns empty on small datasets without crashing."""
        small_df = pd.DataFrame({
            "a": [1.0, 2.0, 3.0],
            "b": [4.0, 5.0, 6.0],
        })
        res = run_isolation_forest_detection(small_df)
        self.assertEqual(res, [])

        # Only 1 numeric feature (multivariate requires >= 2)
        single_col_df = pd.DataFrame({
            "a": list(range(50)),
        })
        res2 = run_isolation_forest_detection(single_col_df)
        self.assertEqual(res2, [])

    def test_03_isolation_forest_null_imputation(self):
        """Verify null values are imputed without crashing the ML model."""
        np.random.seed(42)
        df = pd.DataFrame({
            "feat_1": [10.0, np.nan, 12.0, 11.0, 10.5, 11.2, 10.8, 11.1, 10.9, 11.0, 500.0],
            "feat_2": [100.0, 102.0, np.nan, 101.0, 99.0, 100.5, 99.8, 100.2, 101.1, 100.0, 9999.0],
        })
        anomalies = run_isolation_forest_detection(df, contamination=0.1)
        self.assertIsInstance(anomalies, list)
        self.assertGreater(len(anomalies), 0)

    # ── 2. Redis-Backed Streaming State Tests ─────────────────────────────────

    def test_04_pipeline_stream_state_deduplication(self):
        """Verify stream state detects duplicate records using bounded hashing."""
        state = PipelineStreamState(pipeline_id="test_pipe_001", org_id="test_org_001", max_history=100)
        h1 = "hash_sample_abc_123"
        h2 = "hash_sample_xyz_789"

        # First insertion should not be duplicate
        is_dup_1 = state.add_hash(h1)
        self.assertFalse(is_dup_1)

        # Second insertion with same hash should be detected as duplicate
        is_dup_2 = state.add_hash(h1)
        self.assertTrue(is_dup_2)

        # Different hash is unique
        is_dup_3 = state.add_hash(h2)
        self.assertFalse(is_dup_3)

    def test_05_pipeline_stream_state_numeric_stats(self):
        """Verify sliding numeric stats computation."""
        state = PipelineStreamState(pipeline_id="test_pipe_002", org_id="test_org_001")
        # Fewer than 10 samples -> returns None
        for i in range(5):
            state.add_numeric_sample("latency", float(i))
        self.assertIsNone(state.get_numeric_stats("latency"))

        # Add remaining to reach >= 10 samples
        for i in range(5, 15):
            state.add_numeric_sample("latency", float(i))

        stats = state.get_numeric_stats("latency")
        self.assertIsNotNone(stats)
        mean, std, count = stats
        self.assertEqual(count, 15)
        self.assertGreater(mean, 0)
        self.assertGreater(std, 0)

    def test_06_streaming_telemetry_and_health_integration(self):
        """Verify streaming telemetry is returned in detailed health check."""
        telemetry = stream_processor.get_streaming_telemetry()
        self.assertIn("mode", telemetry)
        self.assertIn(telemetry["mode"], ["redis_distributed", "memory_fallback"])

        res = self.client.get("/api/v1/health/detailed")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("services", data)
        self.assertIn("streaming_mode", data["services"])
        self.assertIn("streaming", data)

    # ── 3. Team Management & RBAC APIs Tests ─────────────────────────────────

    def test_07_get_organization_members(self):
        """Verify members list returns user details and roles."""
        res = self.client.get(
            f"/api/v1/organizations/{self.org_id}/members",
            headers=self.org_admin_headers,
        )
        self.assertEqual(res.status_code, 200)
        members = res.json()
        self.assertIsInstance(members, list)
        self.assertGreaterEqual(len(members), 2)

        emails = [m.get("user_email") for m in members]
        self.assertIn("prompt2_admin@datapulse.ai", emails)
        self.assertIn("prompt2_viewer@datapulse.ai", emails)

    def test_08_invite_member_admin_allowed(self):
        """Verify organization admin can invite new team members."""
        new_email = f"new_colleague_{uuid.uuid4().hex[:6]}@datapulse.ai"
        res = self.client.post(
            f"/api/v1/organizations/{self.org_id}/members",
            headers=self.org_admin_headers,
            json={"email": new_email, "role": "data_engineer"},
        )
        self.assertIn(res.status_code, [200, 201])
        data = res.json()
        self.assertEqual(data["user_email"], new_email)
        self.assertEqual(data["role"], "data_engineer")
        self.assertIn(data["status"], ["active", "pending"])

    def test_09_invite_member_viewer_forbidden(self):
        """Verify non-admin cannot invite team members (403 Forbidden)."""
        res = self.client.post(
            f"/api/v1/organizations/{self.org_id}/members",
            headers=self.org_viewer_headers,
            json={"email": "hacker@datapulse.ai", "role": "admin"},
        )
        self.assertEqual(res.status_code, 403)

    def test_10_update_member_role(self):
        """Verify admin can update member role."""
        res = self.client.put(
            f"/api/v1/organizations/{self.org_id}/members/{self.viewer_user_id}",
            headers=self.org_admin_headers,
            json={"role": "analyst"},
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["role"], "analyst")

    def test_11_last_admin_protection_prevent_demotion(self):
        """Verify attempting to demote the sole remaining admin returns 400 Bad Request."""
        res = self.client.put(
            f"/api/v1/organizations/{self.org_id}/members/{self.admin_user_id}",
            headers=self.org_admin_headers,
            json={"role": "viewer"},
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("Cannot demote the last remaining administrator", res.json()["detail"])

    def test_12_last_admin_protection_prevent_removal(self):
        """Verify attempting to remove the sole remaining admin returns 400 Bad Request."""
        res = self.client.delete(
            f"/api/v1/organizations/{self.org_id}/members/{self.admin_user_id}",
            headers=self.org_admin_headers,
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("Cannot remove the last remaining administrator", res.json()["detail"])

    def test_13_remove_non_admin_member(self):
        """Verify admin can safely remove a non-admin member."""
        res = self.client.delete(
            f"/api/v1/organizations/{self.org_id}/members/{self.viewer_user_id}",
            headers=self.org_admin_headers,
        )
        self.assertEqual(res.status_code, 200)
        self.assertIn("successfully removed", res.json()["message"])

    def test_02_isolation_forest_handles_small_or_sparse_datasets(self):
        """Verify IsolationForest safely returns empty on small datasets without crashing."""
        small_df = pd.DataFrame({
            "a": [1.0, 2.0, 3.0],
            "b": [4.0, 5.0, 6.0],
        })
        res = run_isolation_forest_detection(small_df)
        self.assertEqual(res, [])

        # Only 1 numeric feature (multivariate requires >= 2)
        single_col_df = pd.DataFrame({
            "a": list(range(50)),
        })
        res2 = run_isolation_forest_detection(single_col_df)
        self.assertEqual(res2, [])

    def test_03_isolation_forest_null_imputation(self):
        """Verify null values are imputed without crashing the ML model."""
        np.random.seed(42)
        df = pd.DataFrame({
            "feat_1": [10.0, np.nan, 12.0, 11.0, 10.5, 11.2, 10.8, 11.1, 10.9, 11.0, 500.0],
            "feat_2": [100.0, 102.0, np.nan, 101.0, 99.0, 100.5, 99.8, 100.2, 101.1, 100.0, 9999.0],
        })
        anomalies = run_isolation_forest_detection(df, contamination=0.1)
        self.assertIsInstance(anomalies, list)
        self.assertGreater(len(anomalies), 0)

    # ── 2. Redis-Backed Streaming State Tests ─────────────────────────────────

    def test_04_pipeline_stream_state_deduplication(self):
        """Verify stream state detects duplicate records using bounded hashing."""
        state = PipelineStreamState(pipeline_id="test_pipe_001", org_id="test_org_001", max_history=100)
        h1 = "hash_sample_abc_123"
        h2 = "hash_sample_xyz_789"

        # First insertion should not be duplicate
        is_dup_1 = state.add_hash(h1)
        self.assertFalse(is_dup_1)

        # Second insertion with same hash should be detected as duplicate
        is_dup_2 = state.add_hash(h1)
        self.assertTrue(is_dup_2)

        # Different hash is unique
        is_dup_3 = state.add_hash(h2)
        self.assertFalse(is_dup_3)

    def test_05_pipeline_stream_state_numeric_stats(self):
        """Verify sliding numeric stats computation."""
        state = PipelineStreamState(pipeline_id="test_pipe_002", org_id="test_org_001")
        # Fewer than 10 samples -> returns None
        for i in range(5):
            state.add_numeric_sample("latency", float(i))
        self.assertIsNone(state.get_numeric_stats("latency"))

        # Add remaining to reach >= 10 samples
        for i in range(5, 15):
            state.add_numeric_sample("latency", float(i))

        stats = state.get_numeric_stats("latency")
        self.assertIsNotNone(stats)
        mean, std, count = stats
        self.assertEqual(count, 15)
        self.assertGreater(mean, 0)
        self.assertGreater(std, 0)

    def test_06_streaming_telemetry_and_health_integration(self):
        """Verify streaming telemetry is returned in detailed health check."""
        telemetry = stream_processor.get_streaming_telemetry()
        self.assertIn("mode", telemetry)
        self.assertIn(telemetry["mode"], ["redis_distributed", "memory_fallback"])

        res = self.client.get("/api/v1/health/detailed")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("services", data)
        self.assertIn("streaming_mode", data["services"])
        self.assertIn("streaming", data)

    # ── 3. Team Management & RBAC APIs Tests ─────────────────────────────────

    def test_07_get_organization_members(self):
        """Verify members list returns user details and roles."""
        res = self.client.get(
            f"/api/v1/organizations/{self.org_id}/members",
            headers=self.org_admin_headers,
        )
        self.assertEqual(res.status_code, 200)
        members = res.json()
        self.assertIsInstance(members, list)
        self.assertGreaterEqual(len(members), 2)

        emails = [m.get("user_email") for m in members]
        self.assertIn("prompt2_admin@datapulse.ai", emails)
        self.assertIn("prompt2_viewer@datapulse.ai", emails)

    def test_08_invite_member_admin_allowed(self):
        """Verify organization admin can invite new team members."""
        new_email = "new_colleague@datapulse.ai"
        res = self.client.post(
            f"/api/v1/organizations/{self.org_id}/members",
            headers=self.org_admin_headers,
            json={"email": new_email, "role": "data_engineer"},
        )
        self.assertIn(res.status_code, [200, 201])
        data = res.json()
        self.assertEqual(data["user_email"], new_email)
        self.assertEqual(data["role"], "data_engineer")
        self.assertIn(data["status"], ["active", "pending"])

    def test_09_invite_member_viewer_forbidden(self):
        """Verify non-admin cannot invite team members (403 Forbidden)."""
        res = self.client.post(
            f"/api/v1/organizations/{self.org_id}/members",
            headers=self.org_viewer_headers,
            json={"email": "hacker@datapulse.ai", "role": "admin"},
        )
        self.assertEqual(res.status_code, 403)

    def test_10_update_member_role(self):
        """Verify admin can update member role."""
        res = self.client.put(
            f"/api/v1/organizations/{self.org_id}/members/{self.viewer_user_id}",
            headers=self.org_admin_headers,
            json={"role": "analyst"},
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["role"], "analyst")

    def test_11_last_admin_protection_prevent_demotion(self):
        """Verify attempting to demote the sole remaining admin returns 400 Bad Request."""
        res = self.client.put(
            f"/api/v1/organizations/{self.org_id}/members/{self.admin_user_id}",
            headers=self.org_admin_headers,
            json={"role": "viewer"},
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("Cannot demote the last remaining administrator", res.json()["detail"])

    def test_12_last_admin_protection_prevent_removal(self):
        """Verify attempting to remove the sole remaining admin returns 400 Bad Request."""
        res = self.client.delete(
            f"/api/v1/organizations/{self.org_id}/members/{self.admin_user_id}",
            headers=self.org_admin_headers,
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("Cannot remove the last remaining administrator", res.json()["detail"])

    def test_13_remove_non_admin_member(self):
        """Verify admin can safely remove a non-admin member."""
        res = self.client.delete(
            f"/api/v1/organizations/{self.org_id}/members/{self.viewer_user_id}",
            headers=self.org_admin_headers,
        )
        self.assertEqual(res.status_code, 200)
        self.assertIn("successfully removed", res.json()["message"])

if __name__ == "__main__":
    unittest.main()
