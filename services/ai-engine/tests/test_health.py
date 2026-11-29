from pathlib import Path

from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app

SERVICE_ROOT = Path(__file__).resolve().parent.parent


def test_health_endpoint() -> None:
    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    data = response.json()
    assert data["status"] in {"ok", "degraded"}
    assert isinstance(data["models_loaded"], bool)
    assert data["models_detail"] == {"dinov2": False, "fastsam": False}
    assert data["embedding_dim"] == 384
    assert data["version"] == get_settings().APP_VERSION


def test_auth_check_missing_key_returns_401() -> None:
    with TestClient(app) as client:
        response = client.get("/ai/v1/auth-check")

    assert response.status_code == 401
    data = response.json()
    assert data["success"] is False
    assert data["error_code"] == "UNAUTHORIZED"
    assert data["error"]["code"] == "UNAUTHORIZED"


def test_auth_check_invalid_and_valid_key() -> None:
    valid_key = get_settings().AI_ENGINE_API_KEY
    with TestClient(app) as client:
        bad_resp = client.get(
            "/ai/v1/auth-check", headers={"X-AI-API-Key": "wrong_secret"}
        )
        ok_resp = client.get(
            "/ai/v1/auth-check", headers={"X-AI-API-Key": valid_key}
        )

    assert bad_resp.status_code == 401
    assert bad_resp.json()["error_code"] == "UNAUTHORIZED"
    assert ok_resp.status_code == 200
    assert ok_resp.json() == {"authenticated": True}


def test_stateless_architecture_guardrails() -> None:
    forbidden_tokens = [
        "supabase",
        "psycopg2",
        "sqlalchemy",
        "supabase_service_role_key",
        "ultralytics",
        "yolov8",
        "yolo11",
    ]

    requirements_text = (SERVICE_ROOT / "requirements.txt").read_text(
        encoding="utf-8"
    ).lower()
    for token in forbidden_tokens:
        assert token not in requirements_text, (
            f"Forbidden dependency '{token}' found in requirements.txt"
        )

    for py_file in (SERVICE_ROOT / "app").rglob("*.py"):
        content = py_file.read_text(encoding="utf-8").lower()
        for token in forbidden_tokens:
            assert token not in content, (
                f"Forbidden reference '{token}' found in {py_file}"
            )
