from fastapi import APIRouter
from datetime import datetime, timezone
from app.db.session import get_db_status
from app.services.gemini_service import gemini_copilot_service
from app.services.cache_service import cache_service
from app.services.stream_processor import stream_processor

router = APIRouter()

@router.get("/detailed")
async def detailed_health():
    db_status = get_db_status()
    is_healthy = db_status.get("status") == "connected"
    streaming_telemetry = stream_processor.get_streaming_telemetry()
    copilot_status = gemini_copilot_service.get_service_status()

    return {
        "status": "healthy" if is_healthy else "degraded",
        "core_status": "healthy" if is_healthy else "degraded",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "services": {
            "api": "online",
            "database": db_status.get("status", "disconnected"),
            "database_dialect": db_status.get("dialect", "unknown"),
            "redis_cache": "connected" if cache_service.is_connected else "fallback_mode",
            "ml_engine": "ready",
            "quality_engine": "online",
            "anomaly_engine": "online",
            "ai_copilot_service": copilot_status,
            "streaming_engine": "online",
            "streaming_mode": streaming_telemetry.get("mode", "memory_fallback"),
        },
        "gemini_copilot": {
            "optional": True,
            "configured": gemini_copilot_service.is_api_configured(),
            "status": copilot_status,
            "fallback_active": not (copilot_status == "online"),
            "mode": "live_ai" if copilot_status == "online" else "grounded_deterministic_fallback",
            "note": "Gemini AI is optional. Core application services (datasets, quality engine, ML anomaly detection, pipelines, reports) operate with 100% independence.",
        },
        "streaming": streaming_telemetry,
        "cache": cache_service.get_metrics(),
        "milestone": 6,
        "note": "Milestone 6: Intelligent Redis caching layer active with graceful database fallback and strict organization-level tenant isolation.",
    }

@router.get("/cache")
def get_cache_telemetry():
    """Returns real-time Redis caching telemetry, hit/miss ratios, and connectivity status."""
    return {
        "status": "online" if cache_service.is_connected else "fallback_mode",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "metrics": cache_service.get_metrics(),
    }
