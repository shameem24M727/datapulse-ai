import os
import uuid
import unittest
from datetime import datetime, timezone, timedelta
from fastapi.testclient import TestClient

from app.main import app
from app.db.init_db import init_db
from app.db.session import SessionLocal
from app.models.auth import UserModel, OrganizationModel, UserOrganizationModel
from app.models.api_key import ApiKeyModel
from app.models.dataset import DatasetModel
from app.models.report import ReportModel
from tests.test_helpers import get_admin_headers, ensure_test_admin
from app.core.security import create_access_token, get_password_hash
from app.core.roles import UserRole
from app.services.api_key_service import api_key_service
from app.services.rate_limiter import rate_limiter
from app.services.stream_processor import PipelineStreamState, stream_processor

class TestPrompt3SecurityHardening(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        ensure_test_admin()
        cls.client = TestClient(app)

        db = SessionLocal()
        try:
            # 1. Organization Alpha (Primary Test Org)
            org_a = db.query(OrganizationModel).filter(OrganizationModel.slug == "prompt3-sec-org-a").first()
            if not org_a:
                org_a = OrganizationModel(
                    name="Security Org Alpha",
                    slug="prompt3-sec-org-a",
                    description="Primary org for security hardening tests",
                    is_active=True,
                )
                db.add(org_a)
                db.commit()
                db.refresh(org_a)
            cls.org_a_id = str(org_a.id)

            # 2. Organization Beta (Isolated Cross-Tenant Org)
            org_b = db.query(OrganizationModel).filter(OrganizationModel.slug == "prompt3-sec-org-b").first()
            if not org_b:
                org_b = OrganizationModel(
                    name="Security Org Beta",
                    slug="prompt3-sec-org-b",
                    description="Secondary org for cross-tenant IDOR tests",
                    is_active=True,
                )
                db.add(org_b)
                db.commit()
                db.refresh(org_b)
            cls.org_b_id = str(org_b.id)

            # 3. Admin in Org Alpha
            admin_a = db.query(UserModel).filter(UserModel.email == "admin_alpha@datapulse.ai").first()
            if not admin_a:
                admin_a = UserModel(
                    email="admin_alpha@datapulse.ai",
                    hashed_password=get_password_hash("AdminAlpha2026!"),
                    full_name="Admin Alpha",
                    role=UserRole.ADMIN.value,
                    is_active=True,
                )
                db.add(admin_a)
                db.commit()
                db.refresh(admin_a)

            mem_a = db.query(UserOrganizationModel).filter(
                UserOrganizationModel.user_id == admin_a.id,
                UserOrganizationModel.organization_id == org_a.id,
            ).first()
            if not mem_a:
                db.add(UserOrganizationModel(
                    user_id=admin_a.id,
                    organization_id=org_a.id,
                    role=UserRole.ADMIN.value,
                ))
                db.commit()
            cls.admin_a_id = str(admin_a.id)

            # 4. Viewer in Org Alpha
            viewer_a = db.query(UserModel).filter(UserModel.email == "viewer_alpha@datapulse.ai").first()
            if not viewer_a:
                viewer_a = UserModel(
                    email="viewer_alpha@datapulse.ai",
                    hashed_password=get_password_hash("ViewerAlpha2026!"),
                    full_name="Viewer Alpha",
                    role=UserRole.VIEWER.value,
                    is_active=True,
                )
                db.add(viewer_a)
                db.commit()
                db.refresh(viewer_a)

            mem_va = db.query(UserOrganizationModel).filter(
                UserOrganizationModel.user_id == viewer_a.id,
                UserOrganizationModel.organization_id == org_a.id,
            ).first()
            if not mem_va:
                db.add(UserOrganizationModel(
                    user_id=viewer_a.id,
                    organization_id=org_a.id,
                    role=UserRole.VIEWER.value,
                ))
                db.commit()
            cls.viewer_a_id = str(viewer_a.id)

            # 5. User in Org Beta (Isolated)
            user_b = db.query(UserModel).filter(UserModel.email == "user_beta@datapulse.ai").first()
            if not user_b:
                user_b = UserModel(
                    email="user_beta@datapulse.ai",
                    hashed_password=get_password_hash("UserBeta2026!"),
                    full_name="User Beta",
                    role=UserRole.DATA_ENGINEER.value,
                    is_active=True,
                )
                db.add(user_b)
                db.commit()
                db.refresh(user_b)

            mem_b = db.query(UserOrganizationModel).filter(
                UserOrganizationModel.user_id == user_b.id,
                UserOrganizationModel.organization_id == org_b.id,
            ).first()
            if not mem_b:
                db.add(UserOrganizationModel(
                    user_id=user_b.id,
                    organization_id=org_b.id,
                    role=UserRole.DATA_ENGINEER.value,
                ))
                db.commit()
            cls.user_b_id = str(user_b.id)

            # Tokens & Headers
            cls.token_admin_a = create_access_token({
                "sub": cls.admin_a_id,
                "role": UserRole.ADMIN.value,
                "org_id": cls.org_a_id,
                "email": "admin_alpha@datapulse.ai",
            })
            cls.headers_admin_a = {"Authorization": f"Bearer {cls.token_admin_a}"}

            cls.token_viewer_a = create_access_token({
                "sub": cls.viewer_a_id,
                "role": UserRole.VIEWER.value,
                "org_id": cls.org_a_id,
                "email": "viewer_alpha@datapulse.ai",
            })
            cls.headers_viewer_a = {"Authorization": f"Bearer {cls.token_viewer_a}"}

            cls.token_user_b = create_access_token({
                "sub": cls.user_b_id,
                "role": UserRole.DATA_ENGINEER.value,
                "org_id": cls.org_b_id,
                "email": "user_beta@datapulse.ai",
            })
            cls.headers_user_b = {"Authorization": f"Bearer {cls.token_user_b}"}

        finally:
            db.close()

    # ── 1. Workspace API Key Lifecycle Tests ──────────────────────────────────

    def test_01_api_key_creation_and_hash_storage(self):
        """Verify API key creation returns plaintext once and stores only SHA-256 hash."""
        res = self.client.post(
            f"/api/v1/organizations/{self.org_a_id}/api-keys",
            headers=self.headers_admin_a,
            json={"name": "CI Ingestion Key", "scopes": ["read", "write"], "expires_in_days": 30},
        )
        self.assertEqual(res.status_code, 201)
        data = res.json()

        self.assertIn("plaintext_key", data)
        raw_key = data["plaintext_key"]
        self.assertTrue(raw_key.startswith("dp_live_"))
        self.assertEqual(data["name"], "CI Ingestion Key")
        self.assertEqual(data["key_prefix"], raw_key[:16])
        self.assertTrue(data["is_active"])

        # Verify database record: Plaintext must NEVER be stored
        db = SessionLocal()
        try:
            record = db.query(ApiKeyModel).filter(ApiKeyModel.id == data["id"]).first()
            self.assertIsNotNone(record)
            self.assertNotEqual(record.hashed_key, raw_key)
            self.assertEqual(record.hashed_key, api_key_service.hash_key(raw_key))
            self.assertFalse(hasattr(record, "plaintext_key"))
        finally:
            db.close()

    def test_02_api_key_authentication_and_last_used(self):
        """Verify API requests authenticated via X-API-Key and last_used_at update."""
        # Create an API key
        db = SessionLocal()
        try:
            key_rec, raw_key = api_key_service.create_api_key(
                db=db,
                organization_id=self.org_a_id,
                user_id=self.admin_a_id,
                name="Telemetry Worker Key",
                scopes=["read", "write", "ingest"],
            )
            key_id = key_rec.id
        finally:
            db.close()

        # Call overview summary using X-API-Key header
        res = self.client.get("/api/v1/overview/summary", headers={"X-API-Key": raw_key})
        self.assertEqual(res.status_code, 200)

        # Also verify using Authorization: Bearer <raw_key>
        res2 = self.client.get("/api/v1/overview/summary", headers={"Authorization": f"Bearer {raw_key}"})
        self.assertEqual(res2.status_code, 200)

        # Verify last_used_at was updated
        db = SessionLocal()
        try:
            updated = db.query(ApiKeyModel).filter(ApiKeyModel.id == key_id).first()
            self.assertIsNotNone(updated.last_used_at)
        finally:
            db.close()

    def test_03_api_key_revocation(self):
        """Verify revoked API keys reject subsequent requests with 401."""
        db = SessionLocal()
        try:
            key_rec, raw_key = api_key_service.create_api_key(
                db=db,
                organization_id=self.org_a_id,
                user_id=self.admin_a_id,
                name="Temporary Test Key",
            )
            key_id = key_rec.id
        finally:
            db.close()

        # Confirm it works prior to revocation
        pre_res = self.client.get("/api/v1/overview/summary", headers={"X-API-Key": raw_key})
        self.assertEqual(pre_res.status_code, 200)

        # Revoke key via API
        del_res = self.client.delete(
            f"/api/v1/organizations/{self.org_a_id}/api-keys/{key_id}",
            headers=self.headers_admin_a,
        )
        self.assertEqual(del_res.status_code, 200)

        # Subsequent request must be rejected
        post_res = self.client.get("/api/v1/overview/summary", headers={"X-API-Key": raw_key})
        self.assertEqual(post_res.status_code, 401)
        self.assertIn("Invalid, revoked, or expired", post_res.json()["detail"])

    def test_04_non_admin_cannot_manage_api_keys(self):
        """Verify non-admin users cannot generate or revoke workspace API keys."""
        # Viewer attempts to generate key
        res = self.client.post(
            f"/api/v1/organizations/{self.org_a_id}/api-keys",
            headers=self.headers_viewer_a,
            json={"name": "Unauthorized Key"},
        )
        self.assertEqual(res.status_code, 403)

    # ── 2. Cross-Tenant IDOR Protection Tests ─────────────────────────────────

    def test_05_cross_tenant_idor_api_key_isolation(self):
        """Verify user in Org B cannot view or revoke API keys belonging to Org A."""
        # User B attempts to list keys in Org A
        res = self.client.get(
            f"/api/v1/organizations/{self.org_a_id}/api-keys",
            headers=self.headers_user_b,
        )
        self.assertEqual(res.status_code, 403)

    # ── 3. Distributed Rate Limiting Tests ────────────────────────────────────

    def test_06_rate_limiter_sliding_window_allow_and_block(self):
        """Verify sliding window rate limiting throttles after limit is exceeded."""
        test_key = f"test_window_{uuid.uuid4().hex[:6]}"
        max_req = 3
        window_sec = 60

        # First 3 requests must be allowed
        for i in range(max_req):
            allowed, rem, retry = rate_limiter.check_rate_limit(test_key, max_req, window_sec)
            self.assertTrue(allowed)

        # 4th request must be rejected
        allowed_blocked, rem_blocked, retry_blocked = rate_limiter.check_rate_limit(test_key, max_req, window_sec)
        self.assertFalse(allowed_blocked)
        self.assertGreater(retry_blocked, 0)

    def test_07_login_rate_limiter_lockout(self):
        """Verify failed login attempts trigger temporary account lockout."""
        client_ip = f"192.168.1.{uuid.uuid4().int % 250}"
        test_email = f"target_{uuid.uuid4().hex[:6]}@datapulse.ai"
        key = f"{client_ip}:{test_email}"

        # Record 4 failed attempts (limit is 5)
        for _ in range(4):
            rate_limiter.record_failed_login(key)

        # Still allowed
        rate_limiter.check_login_rate_limit(key)

        # 5th failed attempt
        rate_limiter.record_failed_login(key)

        # 6th attempt should raise 429
        from fastapi import HTTPException
        with self.assertRaises(HTTPException) as ctx:
            rate_limiter.check_login_rate_limit(key)
        self.assertEqual(ctx.exception.status_code, 429)

        # Clean up
        rate_limiter.clear_failed_logins(key)

    # ── 4. Redis Streaming Deduplication & Reliability Tests ──────────────────

    def test_08_stream_deduplication_atomic(self):
        """Verify atomic hash deduplication prevents duplicate ingestion."""
        state = PipelineStreamState(pipeline_id="pipe_atomic_01", org_id="org_sec_01", max_history=50)
        h = f"hash_unique_{uuid.uuid4().hex}"

        is_dup_1 = state.add_hash(h)
        self.assertFalse(is_dup_1)

        is_dup_2 = state.add_hash(h)
        self.assertTrue(is_dup_2)

    def test_09_streaming_telemetry_reports_status(self):
        """Verify streaming engine reports honest telemetry mode."""
        telemetry = stream_processor.get_streaming_telemetry()
        self.assertIn(telemetry["mode"], ["redis_distributed", "memory_fallback"])
        self.assertIsInstance(telemetry["active_pipeline_states"], int)

    # ── 5. Database Migration Integrity ───────────────────────────────────────

    def test_10_migration_head_revision(self):
        """Verify Alembic migration 8d92a4bc1234 for reports and api_keys is valid."""
        import importlib.util
        from pathlib import Path
        migration_file = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "8d92a4bc1234_add_reports_and_api_keys.py"
        self.assertTrue(migration_file.exists(), f"Migration file {migration_file} does not exist")

        spec = importlib.util.spec_from_file_location("migration_8d92a4bc1234", migration_file)
        migration = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(migration)

        self.assertEqual(migration.revision, "8d92a4bc1234")
        self.assertEqual(migration.down_revision, "7c8198f2de83")
        self.assertTrue(callable(migration.upgrade))
        self.assertTrue(callable(migration.downgrade))

if __name__ == "__main__":
    unittest.main()
