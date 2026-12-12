"""Tests for health check and system privacy/LLM posture endpoints."""

from fastapi.testclient import TestClient


def test_health_endpoint(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["version"] == "0.1.0"


def test_system_status_reports_db_and_privacy_posture(client: TestClient) -> None:
    response = client.get("/api/v1/system/status")
    assert response.status_code == 200
    body = response.json()
    assert body["database_ok"] is True
    assert body["environment"] == "test"
    posture = body["privacy_and_llm"]
    assert posture["privacy_strict_mode"] is True
    assert posture["allow_cloud_for_sensitive"] is False
    assert posture["local_tier"]["is_local"] is True
    assert [item["id"] for item in posture["cloud_providers"]] == ["deepseek", "openai"]
    assert posture["cloud_tier"]["api_mode"] == "mock"
    assert posture["cloud_tier"]["reasoning_effort"] is None
    deepseek, openai = posture["cloud_providers"]
    assert deepseek["available_models"][0] == deepseek["model"]
    assert openai["available_models"][0] == openai["model"]
    assert openai["supported_efforts"] == ["none", "minimal", "low", "medium", "high", "xhigh"]
