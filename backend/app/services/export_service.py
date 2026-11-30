import json
from typing import Dict, Any, List
from fastapi import FastAPI
from fastapi.openapi.utils import get_openapi

def generate_openapi_spec(app: FastAPI) -> Dict[str, Any]:
    """
    Extracts the official, dynamically validated OpenAPI 3.1 schema
    directly from FastAPI's runtime route metadata.
    Never hardcodes or leaks secrets.
    """
    openapi_schema = get_openapi(
        title="DataPulse AI — Public Enterprise API",
        version="1.0.0",
        description=(
            "### DataPulse AI Platform Integration API\n\n"
            "Official REST API specification for Data Quality Profiling, "
            "Multivariate Anomaly Detection, Streaming Pipeline Telemetry, "
            "and Observability Reports.\n\n"
            "#### Authentication Methods Supported:\n"
            "1. **JWT Bearer Token**: `Authorization: Bearer <access_token>`\n"
            "2. **Workspace API Key (Bearer)**: `Authorization: Bearer dp_live_<token>`\n"
            "3. **Workspace API Key (Header)**: `X-API-Key: dp_live_<token>`\n"
        ),
        routes=app.routes,
    )

    # Ensure security schemes are documented
    if "components" not in openapi_schema:
        openapi_schema["components"] = {}
    if "securitySchemes" not in openapi_schema["components"]:
        openapi_schema["components"]["securitySchemes"] = {}

    openapi_schema["components"]["securitySchemes"].update({
        "OAuth2PasswordBearer": {
            "type": "http",
            "scheme": "bearer",
            "bearerFormat": "JWT",
            "description": "Standard session token acquired from POST /api/v1/auth/login",
        },
        "WorkspaceApiKey": {
            "type": "apiKey",
            "in": "header",
            "name": "X-API-Key",
            "description": "Enterprise workspace API key (dp_live_...)",
        },
    })

    return openapi_schema

def generate_postman_collection(app: FastAPI) -> Dict[str, Any]:
    """
    Generates a production-ready Postman Collection v2.1.0
    derived from the actual registered FastAPI endpoints.
    Uses environment variables for all sensitive values.
    """
    openapi = generate_openapi_spec(app)
    paths = openapi.get("paths", {})

    # Categorize items into folders
    tag_folders: Dict[str, List[Dict[str, Any]]] = {}

    for path, path_item in paths.items():
        for method, op in path_item.items():
            if method.lower() not in ["get", "post", "put", "delete", "patch"]:
                continue

            tags = op.get("tags", ["General"])
            tag = tags[0] if tags else "General"
            summary = op.get("summary") or f"{method.upper()} {path}"
            description = op.get("description", "")

            # Path segments formatted for Postman
            clean_path = path.lstrip("/").replace("{", ":").replace("}", "")
            path_segments = [p for p in clean_path.split("/") if p]

            # Headers
            headers = [
                {"key": "Accept", "value": "application/json", "type": "text"},
            ]
            if "auth" not in path.lower() or "me" in path.lower() or "refresh" in path.lower():
                headers.append({
                    "key": "Authorization",
                    "value": "Bearer {{ACCESS_TOKEN}}",
                    "type": "text",
                    "description": "JWT Access Token or Workspace API Key",
                })
                headers.append({
                    "key": "X-API-Key",
                    "value": "{{API_KEY}}",
                    "type": "text",
                    "description": "Alternative Workspace API Key header",
                })

            req_item: Dict[str, Any] = {
                "name": summary,
                "request": {
                    "method": method.upper(),
                    "header": headers,
                    "url": {
                        "raw": "{{BASE_URL}}" + path,
                        "host": ["{{BASE_URL}}"],
                        "path": path_segments,
                    },
                    "description": description,
                },
                "response": [],
            }

            # Add placeholder request body if required
            if method.lower() in ["post", "put", "patch"] and "requestBody" in op:
                headers.append({"key": "Content-Type", "value": "application/json", "type": "text"})
                req_item["request"]["body"] = {
                    "mode": "raw",
                    "raw": "{\n  // See OpenAPI schema for request properties\n}",
                    "options": {"raw": {"language": "json"}},
                }

            if tag not in tag_folders:
                tag_folders[tag] = []
            tag_folders[tag].append(req_item)

    items: List[Dict[str, Any]] = []
    for tag_name, req_list in tag_folders.items():
        items.append({
            "name": tag_name,
            "item": req_list,
            "description": f"Endpoints associated with {tag_name}",
        })

    collection = {
        "info": {
            "_postman_id": "datapulse-ai-postman-collection-v2-1",
            "name": "DataPulse AI Platform API",
            "description": (
                "Comprehensive Postman collection for DataPulse AI.\n\n"
                "### Required Postman Environment Variables:\n"
                "- `BASE_URL`: API Base URL (e.g. `http://localhost:8000` or production URL)\n"
                "- `ACCESS_TOKEN`: User session JWT token from `/api/v1/auth/login`\n"
                "- `API_KEY`: Workspace API key (e.g. `dp_live_...`)\n"
            ),
            "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
        "item": items,
        "variable": [
            {"key": "BASE_URL", "value": "http://localhost:8000", "type": "string"},
            {"key": "ACCESS_TOKEN", "value": "your_jwt_access_token_here", "type": "string"},
            {"key": "API_KEY", "value": "dp_live_your_workspace_api_key_here", "type": "string"},
        ],
    }

    return collection
