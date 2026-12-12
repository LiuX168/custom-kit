"""Unit, API, and fixture regression tests for the local privacy firewall."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from custom_kit.core.exceptions import ValidationFailedError
from custom_kit.domain.privacy import RedactionFinding, RedactionRuleInput
from custom_kit.pipelines.privacy import redact_text

RULES = "/api/v1/privacy/rules"
PREVIEW = "/api/v1/privacy/preview"
PRIVACY_CASES = Path(__file__).resolve().parents[3] / "evals/fixtures/sample_privacy_cases.json"


@pytest.mark.parametrize(
    "secret",
    [
        "sk-abcdef0123456789",
        "sk-proj-abcdef0123456789",
        "sk-ant-api03-abcdef0123456789",
        *(f"gh{kind}_abcdef0123456789" for kind in "pousr"),
        "github_pat_0123456789_abcdef",
        "AKIA" + "A1" * 8,
        *(f"xox{kind}-000000-abcdef" for kind in "baprs"),
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature",
        "-----BEGIN PRIVATE KEY-----\nexample\n-----END PRIVATE KEY-----",
        "-----BEGIN RSA PRIVATE KEY-----\r\nexample\r\n-----END RSA PRIVATE KEY-----",
        "API_KEY=abc",
        "secret_key: abc",
        "access_key_id=LTAI5tExampleKey12345",
        'access_token: "a value with spaces"',
        '"client_secret": "example"',
        "Authorization: Bearer abc",
        '"Authorization": "Bearer abc"',
        "password=abc&123",
        "zT5mK8nP2xQ7sW4bJ9rY6cV3",
        "jN7!sQ3@hK9#cR6$wP8%vT2^",
        "dSaIv6VYkWU6i4D+FxhF9/jpPMTRpcjTVzLgaqy11dU=",
    ],
)
def test_secret_detection(secret: str) -> None:
    result = redact_text(f"Before {secret} after")
    assert result.redacted_text == "Before [REDACTED_SECRET] after"
    assert result.has_changes is True
    assert result.redacted_count == 1
    assert result.findings == [
        RedactionFinding(category="secret", matched_text=secret, replacement="[REDACTED_SECRET]")
    ]


def test_assignments_preserve_surrounding_text_and_other_query_parameters() -> None:
    result = redact_text("(password=abc) https://example.com/?token=abc&lang=en")
    assert (
        result.redacted_text == "([REDACTED_SECRET]) https://example.com/?[REDACTED_SECRET]&lang=en"
    )
    assert result.redacted_count == 2


@pytest.mark.parametrize(
    "text",
    [
        "Building reliable applications with Python 3.12 and SQLAlchemy 2.0.",
        "负责自动化测试和持续集成平台的日常开发及维护工作。",
        "https://github.com/org/repo",
        "https://github.com/org/zT5mK8nP2xQ7sW4bJ9rY6cV3",
        "https://docs.example.com/internal/help?site=corp.local",
        r"C:\Users\dev\zT5mK8nP2xQ7sW4bJ9rY6cV3\app.py",
        "/srv/zT5mK8nP2xQ7sW4bJ9rY6cV3",
        "src/ProjectName2025/MyApplicationBackend",
        "550e8400-e29b-41d4-a716-446655440000",
        "aBcDeF0123456789abcdeF0123456789AbCdEf01",
        "Aa1Aa1Aa1Aa1Aa1Aa1Aa1Aa1",
        "[REDACTED_SECRET] [REDACTED_INTERNAL_URL]",
        "8.8.8.8 172.15.0.1 172.32.0.1 100.63.255.255 100.128.0.0 10.1.2.256",
        "id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)",
        "Built Kafka consumer with partition_key=order_id and cache_key=user:profile",
        "Auth design: authentication: OAuth2, authorization: RBAC, max_token=4096",
        "Shell output: pwd=/srv/custom-kit and api_key=None and token=128",
        "Config: key: Redis and sk-dashboard component",
        "PostgreSQL16ConnectionPoolManager2025",
        "Use threading.local, env.local, config.local.json, and internal.py",
        "Refactored com.company.internal.order.Service",
    ],
)
def test_benign_text_is_unchanged(text: str) -> None:
    result = redact_text(text)
    assert result.original_text == result.redacted_text == text
    assert result.findings == []
    assert result.redacted_count == 0
    assert result.has_changes is False


def test_email_private_ip_ranges_and_ports() -> None:
    ips = [
        "10.24.18.99",
        "172.16.0.1",
        "172.31.255.255",
        "192.168.1.2",
        "100.64.0.0",
        "100.127.0.1",
    ]
    email = "dev.ops+team@example.co.uk"
    result = redact_text(f"{email} " + " ".join(f"{ip}:6379" for ip in ips))
    assert result.redacted_text == "[REDACTED_EMAIL]" + " [REDACTED_IP]:6379" * len(ips)
    assert [item.matched_text for item in result.findings] == [email, *ips]
    assert result.redacted_count == 1 + len(ips)


@pytest.mark.parametrize(
    "host",
    [
        "ci.internal.acme.net",
        "git.CORP",
        "app.local",
        "dev.lan",
        "wiki.intranet",
        "10.0.0.1",
        "100.96.0.1",
    ],
)
def test_internal_url_is_one_finding(host: str) -> None:
    url = f"https://{host}:8080/api?token=abc"
    result = redact_text(f"Visit {url}.")
    assert result.redacted_text == "Visit [REDACTED_INTERNAL_URL]."
    assert result.findings == [
        RedactionFinding(
            category="internal_url", matched_text=url, replacement="[REDACTED_INTERNAL_URL]"
        )
    ]


def test_custom_rules_match_original_spans_longest_literal_first() -> None:
    rules = [
        RedactionRuleInput(pattern="Acme", replacement="[COMPANY]"),
        RedactionRuleInput(pattern="Acme.io", replacement="[PORTAL]"),
        RedactionRuleInput(pattern=r"PRJ-\d+", replacement="[PROJECT]", is_regex=True),
        RedactionRuleInput(pattern="PORTAL", replacement="nested"),
        RedactionRuleInput(pattern="EMAIL", replacement="nested"),
    ]
    text = "PRJ-42 Acme.io Acme AcmeXio a@Acme.io [REDACTED_EMAIL]"
    result = redact_text(text, rules)
    assert result.redacted_text == (
        "[PROJECT] [PORTAL] [COMPANY] [COMPANY]Xio [REDACTED_EMAIL] [REDACTED_EMAIL]"
    )
    assert [item.matched_text for item in result.findings] == [
        "PRJ-42",
        "Acme.io",
        "Acme",
        "Acme",
        "a@Acme.io",
    ]
    assert result.redacted_count == 5
    assert result == redact_text(text, rules)


def test_invalid_custom_regex_raises_validation_error() -> None:
    with pytest.raises(ValidationFailedError):
        redact_text("example", [RedactionRuleInput(pattern="(", replacement="X", is_regex=True)])


def test_zero_width_matches_and_unchanged_replacements_are_not_findings() -> None:
    rules = [
        RedactionRuleInput(pattern=r"\b", replacement="X", is_regex=True),
        RedactionRuleInput(pattern="Acme", replacement="Acme"),
    ]
    preview = redact_text("Acme", rules)
    assert preview.redacted_text == "Acme"
    assert preview.redacted_count == 0
    assert preview.has_changes is False


def test_privacy_rule_lifecycle(client: TestClient) -> None:
    payload = {"pattern": "Acme", "replacement": "[COMPANY]"}
    response = client.post(RULES, json=payload)
    assert response.status_code == 201
    created = response.json()
    assert created["enabled"] is True
    assert created["is_regex"] is False
    assert created["created_at"] and created["updated_at"]
    url = f"{RULES}/{created['id']}"

    listed = client.get(RULES, params={"enabled_only": True})
    assert listed.status_code == 200
    assert listed.json() == [created]
    updated = client.patch(url, json={"pattern": r"App-\d+", "is_regex": True})
    assert updated.status_code == 200
    assert updated.json()["replacement"] == "[COMPANY]"
    assert updated.json()["is_regex"] is True
    preview = client.post(PREVIEW, json={"text": "Acme App-73"})
    assert preview.status_code == 200
    assert preview.json()["redacted_text"] == "Acme [COMPANY]"

    disabled = client.patch(url, json={"enabled": False, "replacement": "[APP]"})
    assert disabled.status_code == 200
    assert disabled.json()["replacement"] == "[APP]"
    assert client.get(RULES).json() == [disabled.json()]
    assert client.get(RULES, params={"enabled_only": True}).json() == []
    assert client.post(PREVIEW, json={"text": "App-73"}).json()["has_changes"] is False

    deleted = client.delete(url)
    assert deleted.status_code == 204
    assert deleted.content == b""
    assert client.get(RULES).json() == []
    for missing in (client.patch(url, json={"enabled": True}), client.delete(url)):
        assert missing.status_code == 404
        assert missing.json()["error_code"] == "RESOURCE_NOT_FOUND"


def test_duplicate_patterns_conflict_on_create_and_update(client: TestClient) -> None:
    payload = {"pattern": "Acme", "replacement": "[COMPANY]"}
    assert client.post(RULES, json=payload).status_code == 201
    duplicate = client.post(RULES, json=payload)
    second = client.post(RULES, json={**payload, "pattern": "Other"}).json()
    url = f"{RULES}/{second['id']}"
    conflict = client.patch(url, json={"pattern": "Acme"})
    for response in (duplicate, conflict):
        assert response.status_code == 409
        assert response.json()["error_code"] == "RESOURCE_CONFLICT"
    assert client.patch(url, json={"pattern": "Other"}).status_code == 200


def test_invalid_regex_rejected_before_writing(client: TestClient) -> None:
    payload = {"pattern": "[", "replacement": "[PROJECT]"}
    invalid = client.post(RULES, json={**payload, "is_regex": True})
    literal = client.post(RULES, json=payload).json()
    url = f"{RULES}/{literal['id']}"
    toggle = client.patch(url, json={"is_regex": True})
    valid = client.patch(url, json={"is_regex": True, "pattern": r"App-\d+"})
    assert valid.status_code == 200
    change = client.patch(url, json={"pattern": "("})
    for response in (invalid, toggle, change):
        assert response.status_code == 422
        assert response.json()["error_code"] == "VALIDATION_ERROR"
    assert client.get(RULES).json() == [valid.json()]


def test_preview_can_skip_db_rules_and_use_literal_aliases(client: TestClient) -> None:
    rule = {"pattern": "Acme", "replacement": "[COMPANY]"}
    assert client.post(RULES, json=rule).status_code == 201
    payload = {"text": "Acme A.X AbX 10.0.0.1", "extra_aliases": {"A.X": "[TEAM]"}}
    preview = client.post(PREVIEW, json=payload).json()
    assert preview["original_text"] == payload["text"]
    assert preview["redacted_text"] == "[COMPANY] [TEAM] AbX [REDACTED_IP]"
    assert preview["redacted_count"] == len(preview["findings"]) == 3
    without_db = client.post(PREVIEW, json={**payload, "include_db_rules": False}).json()
    assert without_db["redacted_text"] == "Acme [TEAM] AbX [REDACTED_IP]"
    assert client.post(PREVIEW, json={"text": "A.X"}).json()["has_changes"] is False


def test_privacy_eval_regression() -> None:
    cases = json.loads(PRIVACY_CASES.read_text(encoding="utf-8"))
    assert cases
    for case in cases:
        aliases = case["custom_aliases"]
        rules = [RedactionRuleInput(pattern=k, replacement=v) for k, v in aliases.items()]
        result = redact_text(case["input"], rules)
        for forbidden in case["forbidden_substrings"]:
            assert forbidden not in result.redacted_text, case["id"]
        for alias, replacement in aliases.items():
            assert alias not in result.redacted_text, case["id"]
            # Some fixture aliases occur only inside a fully redacted email or URL.
            assert redact_text(alias, rules).redacted_text == replacement, case["id"]
            assert replacement in result.redacted_text or any(
                item.category in {"email", "internal_url"} and alias in item.matched_text
                for item in result.findings
            ), case["id"]
