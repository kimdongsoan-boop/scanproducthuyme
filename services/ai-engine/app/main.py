from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import get_settings
from app.routers import onboarding, single, table
from app.schemas import (
    AiErrorCode,
    AiErrorDetail,
    AiErrorResponse,
    AuthCheckResponse,
    HealthResponse,
)
from app.security import ApiError, verify_api_key
from app.vision.embedder import ModelNotLoadedError
from app.vision.registry import VisionRegistry
from app.vision.table_pipeline import ArucoNotFoundError


def _error_response(
    status_code: int,
    error_code: AiErrorCode,
    message: str,
    details: dict | None = None,
) -> JSONResponse:
    payload = AiErrorResponse(
        error_code=error_code,
        message=message,
        error=AiErrorDetail(code=error_code, message=message, details=details),
    )
    return JSONResponse(status_code=status_code, content=payload.model_dump())


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Load singleton ONNX vision models once on FastAPI startup."""
    registry = VisionRegistry()
    status = registry.load_models(get_settings())
    app.state.vision_registry = registry
    app.state.models_loaded = status
    yield


settings = get_settings()

app = FastAPI(
    title="ScanProduct AI Engine",
    version=settings.APP_VERSION,
    lifespan=lifespan,
)


@app.exception_handler(ApiError)
async def api_error_handler(_request: Request, exc: ApiError) -> JSONResponse:
    return _error_response(
        status_code=exc.status_code,
        error_code=exc.error_code,
        message=exc.message,
        details=exc.details,
    )


@app.exception_handler(ModelNotLoadedError)
async def model_not_loaded_handler(
    request: Request, exc: ModelNotLoadedError
) -> JSONResponse:
    models_detail = getattr(
        request.app.state, "models_loaded", {"dinov2": False, "fastsam": False}
    )
    return _error_response(
        status_code=503,
        error_code="AI_OFFLINE",
        message=str(exc),
        details={"models_loaded": models_detail},
    )


@app.exception_handler(ArucoNotFoundError)
async def aruco_not_found_handler(
    _request: Request, exc: ArucoNotFoundError
) -> JSONResponse:
    return _error_response(
        status_code=422,
        error_code="ARUCO_NOT_FOUND",
        message=str(exc),
        details={
            "markers_required": 4,
            "markers_found": len(exc.detected_marker_ids),
            "detected_marker_ids": exc.detected_marker_ids,
        },
    )


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(
    _request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    code_map: dict[int, AiErrorCode] = {
        401: "UNAUTHORIZED",
        413: "PAYLOAD_TOO_LARGE",
        422: "VALIDATION_ERROR",
    }
    error_code: AiErrorCode = code_map.get(exc.status_code, "INTERNAL_ERROR")
    return _error_response(
        status_code=exc.status_code,
        error_code=error_code,
        message=str(exc.detail),
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    return _error_response(
        status_code=422,
        error_code="VALIDATION_ERROR",
        message="Invalid request payload.",
        details={"errors": exc.errors()},
    )


@app.exception_handler(ValueError)
async def value_error_handler(_request: Request, exc: ValueError) -> JSONResponse:
    return _error_response(
        status_code=400,
        error_code="VALIDATION_ERROR",
        message=str(exc),
        details={"reason": "INVALID_IMAGE"} if "INVALID_IMAGE" in str(exc) else None,
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(
    _request: Request, exc: Exception
) -> JSONResponse:
    return _error_response(
        status_code=500,
        error_code="INTERNAL_ERROR",
        message="Unexpected internal server error.",
        details={"type": type(exc).__name__},
    )


app.include_router(single.router)
app.include_router(onboarding.router)
app.include_router(table.router)


@app.get("/health", response_model=HealthResponse, tags=["Health"])
async def health_check(request: Request) -> HealthResponse:
    models_detail: dict[str, bool] = getattr(
        request.app.state,
        "models_loaded",
        {"dinov2": False, "fastsam": False},
    )
    all_loaded = all(models_detail.values())
    return HealthResponse(
        status="ok" if all_loaded else "degraded",
        models_loaded=all_loaded,
        models_detail=models_detail,
        embedding_dim=settings.EMBEDDING_DIM,
        version=settings.APP_VERSION,
    )


@app.get(
    "/ai/v1/auth-check",
    response_model=AuthCheckResponse,
    dependencies=[Depends(verify_api_key)],
    tags=["Security"],
)
async def auth_check() -> AuthCheckResponse:
    return AuthCheckResponse(authenticated=True)
