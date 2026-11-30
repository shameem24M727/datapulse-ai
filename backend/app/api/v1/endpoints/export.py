import json
from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from app.services.export_service import generate_openapi_spec, generate_postman_collection

router = APIRouter()

@router.get("/openapi.json")
def get_openapi_specification(request: Request):
    """
    Returns the real, dynamically generated OpenAPI 3.1 specification
    matching all registered application endpoints.
    """
    app = request.app
    spec = generate_openapi_spec(app)
    return JSONResponse(
        content=spec,
        headers={"Content-Disposition": 'attachment; filename="datapulse_openapi_spec.json"'},
    )

@router.get("/postman.json")
def get_postman_collection(request: Request):
    """
    Returns a valid Postman Collection v2.1.0 configured with
    environment variables (BASE_URL, ACCESS_TOKEN, API_KEY) and
    all registered endpoints organized into logical folders.
    """
    app = request.app
    collection = generate_postman_collection(app)
    return JSONResponse(
        content=collection,
        headers={"Content-Disposition": 'attachment; filename="datapulse_postman_collection.json"'},
    )
