import secrets
from typing import Any

from fastapi import Depends, Header

from app.config import Settings, get_settings
from app.schemas import AiErrorCode


class ApiError(Exception):
    """Domain/HTTP error rendered uniformly as AiErrorResponse."""

    def __init__(
        self,
        status_code: int,
        error_code: AiErrorCode,
        message: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        self.status_code = status_code
        self.error_code = error_code
        self.message = message
        self.details = details
        super().__init__(message)


def verify_api_key(
    x_ai_api_key: str | None = Header(default=None, alias="X-AI-API-Key"),
    settings: Settings = Depends(get_settings),
) -> str:
    """Validate X-AI-API-Key header using constant-time comparison."""
    if not x_ai_api_key or not secrets.compare_digest(
        x_ai_api_key.encode("utf-8"),
        settings.AI_ENGINE_API_KEY.encode("utf-8"),
    ):
        raise ApiError(
            status_code=401,
            error_code="UNAUTHORIZED",
            message="Invalid or missing X-AI-API-Key header.",
        )
    return x_ai_api_key
