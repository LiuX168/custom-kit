"""Local Git attribution, document ingestion, and evidence review tests."""

import os
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from custom_kit.pipelines.git_scanner import scan_local_git_repo, suggest_metric_prompts

EVIDENCE = "/api/v1/evidence"
SCAN = f"{EVIDENCE}/scan/git"
RULES = "/api/v1/privacy/rules"
DOCUMENT = {"title": "Service work", "source_ref": "notes.md", "raw_content": "Built an API"}
SECRET = "sk-proj-abcdef0123456789"
INTERNAL_URL = "https://ci.internal.acme-corp.net"
EMAIL = "alice@acme-corp.net"


def _git(repo: Path, *args: str, **env: str) -> str:
    base_env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    return subprocess.run(
        ["git", "-C", str(repo), *args],
        shell=False,
        check=True,
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        timeout=15,
        env={**base_env, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1", **env},
    ).stdout.strip()


@pytest.fixture()
def git_repo(tmp_path: Path) -> Path:
    repo = tmp_path / "sample project"
    repo.mkdir()
    _git(repo, "init", "-q")

    def revision(author: str, day: int, subject: str) -> None:
        timestamp = f"2026-01-{day:02d}T12:00:00+00:00"
        _git(repo, "add", "-A")
        tree = _git(repo, "write-tree")
        parent = _git(repo, "rev-parse", "--revs-only", "HEAD")
        sha = _git(
            repo,
            "commit-tree",
            tree,
            *(["-p", parent] if parent else []),
            "-m",
            subject,
            GIT_AUTHOR_NAME=author,
            GIT_AUTHOR_EMAIL=f"{author.lower()}@acme-corp.net",
            GIT_AUTHOR_DATE=timestamp,
            GIT_COMMITTER_NAME="Tester",
            GIT_COMMITTER_EMAIL="tester@example.org",
            GIT_COMMITTER_DATE=timestamp,
        )
        _git(repo, "update-ref", "HEAD", sha)

    api = repo / "api"
    web = repo / "web"
    api.mkdir()
    web.mkdir()
    (api / "pyproject.toml").write_text(
        '[project]\ndependencies = ["fastapi>=0.115", "pytest", "private-lib"]\n',
        encoding="utf-8",
    )
    (web / "package.json").write_text(
        '{"dependencies":{"react":"^18"},"devDependencies":{"typescript":"^5"}}\n',
        encoding="utf-8",
    )
    source = api / "service.py"
    source.write_text("# PRIVATE_IMPLEMENTATION\nold = 1\n", encoding="utf-8")
    revision("Alice", 1, f"Build AcmeCorp API for Orion using {SECRET}")
    (repo / "README.md").write_text("Other work\n", encoding="utf-8")
    revision("Bob", 2, "Unrelated documentation")
    source.write_text("# PRIVATE_IMPLEMENTATION\nnew = 2\nextra = 3\n", encoding="utf-8")
    (web / "binary file.bin").write_bytes(b"\x00\xff")
    revision("Alice", 3, f"Fix CI at {INTERNAL_URL} for {EMAIL}")
    (repo / "node_modules").mkdir()
    (repo / "node_modules" / "Cargo.toml").touch()
    return repo


def test_git_attribution_and_redaction(client: TestClient, git_repo: Path) -> None:
    _git(git_repo, "config", "log.showRoot", "false")
    rule = {"pattern": "AcmeCorp", "replacement": "[COMPANY]"}
    assert client.post(RULES, json=rule).status_code == 201
    response = client.post(
        SCAN,
        json={
            "repo_path": str(git_repo / "api"),
            "author_filter": EMAIL,
            "extra_aliases": {"Orion": "[PROJECT]"},
        },
    )
    assert response.status_code == 201
    result = response.json()
    card = result["evidence"]
    assert card["title"] == git_repo.name
    assert card["source_ref"] == str(git_repo.resolve())
    assert card["source_type"] == "git_repo"
    assert card["privacy_status"] == "pending_review"
    assert set(card["tech_stack"]) == {
        "Python",
        "FastAPI",
        "pytest",
        "Node.js",
        "React",
        "TypeScript",
    }
    stats = card["raw_local_metadata"]
    assert stats["commit_count"] == 2
    assert stats["first_commit_date"] == "2026-01-01"
    assert stats["last_commit_date"] == "2026-01-03"
    assert stats["files_touched"] == 5
    assert stats["lines_added"] == 7
    assert stats["lines_deleted"] == 1
    assert stats["top_modules"] == {"api": 3, "web": 2}
    assert stats["top_level_dirs"] == ["api", "web"]
    assert stats["recent_subjects"] == [
        "Fix CI at [REDACTED_INTERNAL_URL] for [REDACTED_EMAIL]",
        "Build [COMPANY] API for [PROJECT] using [REDACTED_SECRET]",
    ]
    preview = result["redaction"]
    assert preview["redacted_count"] == 5
    assert preview["redacted_text"] == card["sanitized_summary"]
    for subject in stats["recent_subjects"]:
        assert subject in card["sanitized_summary"]
    for sensitive in (SECRET, EMAIL, INTERNAL_URL, "AcmeCorp", "Orion"):
        assert sensitive in preview["original_text"]
        assert sensitive not in card["sanitized_summary"]
    for excluded in ("Unrelated documentation", "PRIVATE_IMPLEMENTATION", "private-lib"):
        assert excluded not in response.text
    url = f"{EVIDENCE}/{card['id']}"
    assert client.get(url).json() == card
    prompts = result["metric_prompts"]
    assert 3 <= len(prompts) <= 5
    assert {"latency", "test_coverage", "ci_duration"} <= {p["metric_key"] for p in prompts}
    assert client.get(f"{url}/metric-prompts").json() == prompts


def test_git_limit_and_unmatched_author(git_repo: Path) -> None:
    assert scan_local_git_repo(str(git_repo)).metadata["commit_count"] == 3
    latest = scan_local_git_repo(str(git_repo), max_commits=1).metadata
    assert latest["commit_count"] == 1
    assert latest["files_touched"] == 2
    assert latest["first_commit_date"] == latest["last_commit_date"] == "2026-01-03"
    unmatched = scan_local_git_repo(str(git_repo), author_filter="Unknown").metadata
    assert unmatched["commit_count"] == 0
    assert unmatched["recent_subjects"] == []


def test_empty_git_repo_and_structure(client: TestClient, tmp_path: Path) -> None:
    _git(tmp_path, "init", "-q")
    for name in ("go.mod", "Cargo.toml", "pom.xml", "Dockerfile", "lib.kt"):
        (tmp_path / name).touch()
    (tmp_path / "package.json").write_text("{", encoding="utf-8")
    (tmp_path / "requirements.txt").write_text("Django==5.1\n", encoding="utf-8")
    workflows = tmp_path / ".github" / "workflows"
    workflows.mkdir(parents=True)
    (workflows / "ci.yml").touch()
    response = client.post(SCAN, json={"repo_path": str(tmp_path), "title": "New project"})
    assert response.status_code == 201
    card = response.json()["evidence"]
    assert card["title"] == "New project"
    aliased = client.post(
        SCAN,
        json={
            "repo_path": str(tmp_path),
            "title": "AcmeCorp Internal Portal",
            "extra_aliases": {"AcmeCorp": "[COMPANY]"},
        },
    )
    assert aliased.status_code == 201
    assert aliased.json()["evidence"]["title"] == "[COMPANY] Internal Portal"
    assert set(card["tech_stack"]) == {
        "Go",
        "Rust",
        "Java",
        "Docker",
        "Kotlin",
        "Python",
        "Django",
        "GitHub Actions",
        "Node.js",
    }
    stats = card["raw_local_metadata"]
    assert stats["commit_count"] == stats["files_touched"] == 0
    assert stats["first_commit_date"] is stats["last_commit_date"] is None
    assert stats["top_modules"] == {}


def test_invalid_git_path(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The scanner must still validate the requested directory when called from a Git hook.
    other_repo = tmp_path / "other"
    other_repo.mkdir()
    _git(other_repo, "init", "-q")
    monkeypatch.setenv("GIT_DIR", str(other_repo / ".git"))
    monkeypatch.setenv("GIT_WORK_TREE", str(other_repo))
    for path in (tmp_path, tmp_path / "missing"):
        response = client.post(SCAN, json={"repo_path": str(path)})
        assert response.status_code == 422
        assert response.json()["error_code"] == "VALIDATION_ERROR"
    assert client.get(EVIDENCE).json() == []


def test_git_evidence_requires_a_bounded_scan(client: TestClient, tmp_path: Path) -> None:
    forged = client.post(EVIDENCE, json={**DOCUMENT, "source_type": "git_repo"})
    assert forged.status_code == 422
    assert forged.json()["error_code"] == "VALIDATION_ERROR"
    _git(tmp_path, "init", "-q")
    for limit in (0, 501):
        response = client.post(SCAN, json={"repo_path": str(tmp_path), "max_commits": limit})
        assert response.status_code == 422
    assert client.get(EVIDENCE).json() == []


@pytest.mark.parametrize("source_type", ["markdown_doc", "existing_resume", "metric_interview"])
def test_ingest_document(client: TestClient, source_type: str) -> None:
    rule = {"pattern": "AcmeCorp", "replacement": "[COMPANY]"}
    assert client.post(RULES, json=rule).status_code == 201
    disabled = {"pattern": "Public", "replacement": "[OTHER]", "enabled": False}
    assert client.post(RULES, json=disabled).status_code == 201
    raw = f"# Public AcmeCorp Orion\nContact {EMAIL} at 10.1.2.3"
    payload = {
        **DOCUMENT,
        "source_type": source_type,
        "raw_content": raw,
        "extra_aliases": {"Orion": "[PROJECT]"},
        "privacy_status": "approved_sanitized",
    }
    response = client.post(EVIDENCE, json=payload)
    assert response.status_code == 201
    result = response.json()
    card = result["evidence"]
    assert card["source_type"] == source_type
    assert card["privacy_status"] == "pending_review"
    assert card["raw_local_metadata"] == {"raw_char_count": len(raw), "redacted_count": 4}
    assert result["redaction"]["original_text"] == raw
    assert card["sanitized_summary"] == result["redaction"]["redacted_text"]
    assert card["sanitized_summary"] == (
        "# Public [COMPANY] [PROJECT]\nContact [REDACTED_EMAIL] at [REDACTED_IP]"
    )
    assert EMAIL not in client.get(EVIDENCE).text


def test_approval_filters_and_re_review(client: TestClient) -> None:
    card = client.post(EVIDENCE, json=DOCUMENT).json()["evidence"]
    assert card["source_type"] == "markdown_doc"
    resume = client.post(EVIDENCE, json={**DOCUMENT, "source_type": "existing_resume"}).json()
    url = f"{EVIDENCE}/{card['id']}"
    for status in ("local_only", "pending_review", "approved_sanitized"):
        response = client.patch(f"{url}/approval", json={"privacy_status": status})
        assert response.status_code == 200
        assert response.json()["privacy_status"] == status
        filters = {"privacy_status": status, "source_type": "markdown_doc"}
        assert client.get(EVIDENCE, params=filters).json() == [response.json()]
    pending = client.get(EVIDENCE, params={"privacy_status": "pending_review"})
    assert pending.json() == [resume["evidence"]]
    assert client.get(EVIDENCE, params={"limit": 1, "offset": 1}).json() == [response.json()]
    same = client.patch(url, json={"sanitized_summary": card["sanitized_summary"]})
    assert same.json()["privacy_status"] == "approved_sanitized"
    rule = {"pattern": "AcmeCorp", "replacement": "[COMPANY]"}
    assert client.post(RULES, json=rule).status_code == 201
    edited = client.patch(url, json={"sanitized_summary": f"AcmeCorp {SECRET}"})
    assert edited.status_code == 200
    assert edited.json()["privacy_status"] == "pending_review"
    assert edited.json()["sanitized_summary"] == "[COMPANY] [REDACTED_SECRET]"
    assert client.get(url).json() == edited.json()


def test_metric_answers_and_partial_edits(client: TestClient) -> None:
    payload = {**DOCUMENT, "metrics": {" scale ": "500 users", " ": "skip"}}
    result = client.post(EVIDENCE, json=payload).json()
    initial = {p["metric_key"] for p in result["metric_prompts"]}
    assert "scale" not in initial
    assert "latency" in initial
    url = f"{EVIDENCE}/{result['evidence']['id']}"
    changes = {
        "title": "Backend",
        "tech_stack": ["FastAPI", "pytest"],
        "metrics": {" latency ": " 45ms ", "test_coverage": " ", "": "skip"},
    }
    edited = client.patch(url, json=changes).json()
    assert edited["metrics"] == {"scale": "500 users", "latency": "45ms", "test_coverage": ""}
    assert edited["title"] == "Backend"
    assert edited["tech_stack"] == changes["tech_stack"]
    prompts = client.get(f"{url}/metric-prompts").json()
    keys = {p["metric_key"] for p in prompts}
    assert "test_coverage" in keys
    assert not keys.intersection({"latency", "scale"})
    assert all(p["question"] and p["rationale"] for p in prompts)
    assert (
        suggest_metric_prompts([], {"scale": "1k", "efficiency": "10%", "defect_escape_rate": "0"})
        == []
    )


def test_delete_and_missing_evidence(client: TestClient) -> None:
    card = client.post(EVIDENCE, json=DOCUMENT).json()["evidence"]
    url = f"{EVIDENCE}/{card['id']}"
    deleted = client.delete(url)
    assert deleted.status_code == 204
    assert deleted.content == b""
    assert client.get(EVIDENCE).json() == []
    for missing in (
        client.get(url),
        client.patch(url, json={"title": "Missing"}),
        client.patch(f"{url}/approval", json={"privacy_status": "local_only"}),
        client.get(f"{url}/metric-prompts"),
        client.delete(url),
    ):
        assert missing.status_code == 404
        assert missing.json()["error_code"] == "RESOURCE_NOT_FOUND"
