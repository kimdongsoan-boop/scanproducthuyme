from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Stateless AI Engine settings loaded from environment variables."""

    AI_ENGINE_API_KEY: str = "dev_scanproduct_secret_2026"
    LAPLACIAN_BLUR_THRESHOLD: float = 80.0
    GLARE_WARNING_THRESHOLD: float = 0.08
    DINOV2_MODEL_PATH: str = "weights/dinov2_vits14.onnx"
    FASTSAM_MODEL_PATH: str = "weights/fastsam_s.onnx"
    ENABLE_CLAHE: bool = True
    ARUCO_DICT_NAME: str = "DICT_4X4_50"
    EMBEDDING_DIM: Literal[384] = 384
    APP_VERSION: str = "0.1.0"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()
