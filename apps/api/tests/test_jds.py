"""Vertical slice integration tests for the Job Description CRUD API."""

from fastapi.testclient import TestClient


def test_jd_crud_lifecycle(client: TestClient) -> None:
    create_payload = {
        "title": "Senior SDET / Test Development Engineer",
        "company": "ExampleTech",
        "role_category": "sdet",
        "source_type": "manual_paste",
        "raw_content": "Responsible for Python test automation, Playwright UI testing, and CI/CD.",
        "tags": ["python", "playwright", "ci"],
    }

    create_resp = client.post("/api/v1/jds", json=create_payload)
    assert create_resp.status_code == 201
    created = create_resp.json()
    jd_id = created["id"]
    assert created["title"] == create_payload["title"]
    assert created["role_category"] == "sdet"
    assert created["tags"] == ["python", "playwright", "ci"]

    get_resp = client.get(f"/api/v1/jds/{jd_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["id"] == jd_id

    list_resp = client.get("/api/v1/jds", params={"role_category": "sdet"})
    assert list_resp.status_code == 200
    items = list_resp.json()
    assert len(items) == 1
    assert items[0]["id"] == jd_id

    empty_list = client.get("/api/v1/jds", params={"role_category": "frontend"})
    assert empty_list.status_code == 200
    assert empty_list.json() == []

    del_resp = client.delete(f"/api/v1/jds/{jd_id}")
    assert del_resp.status_code == 204

    not_found_resp = client.get(f"/api/v1/jds/{jd_id}")
    assert not_found_resp.status_code == 404
    assert not_found_resp.json()["error_code"] == "RESOURCE_NOT_FOUND"
