"""Exercise the offline evals with their real fixtures and a deliberate regression."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

import run_evals


async def test_all_eval_gates() -> None:
    results = {row.name: row for row in await run_evals.run_all_evals()}
    assert all(row.passed for row in results.values()), results
    assert results.pop("privacy").metrics == {"redacted_pct": 100, "false_positive_pct": 0}
    assert results.pop("anti_hallucination").metrics == {"detection_pct": 100, "false_alarm_pct": 0}
    minimums = {"jd_resume/sdet": 80, "jd_resume/backend": 80, "jd_resume/fullstack-ai": 85}
    assert results.keys() == minimums.keys()
    for name, minimum in minimums.items():
        metrics = results[name].metrics
        assert minimum <= metrics["coverage_pct"] <= 100
        assert metrics["traceability_pct"] == 100
        assert 3 <= metrics["min_depth"] <= metrics["max_depth"] <= 5
        assert metrics["mock_tokens"] > 0


def test_eval_cli_and_json_report(tmp_path: Path) -> None:
    report = tmp_path / "reports" / "results.json"
    result = subprocess.run(
        [sys.executable, run_evals.__file__, "--json-out", str(report)],
        cwd=tmp_path,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.count("PASS") == 5
    data = json.loads(report.read_text(encoding="utf-8"))
    assert data["passed"] and len(data["results"]) == 5
    assert all(row["passed"] and not row["failures"] for row in data["results"])


def test_eval_cli_fails_on_regressions(tmp_path: Path) -> None:
    script = shutil.copy(run_evals.__file__, tmp_path)
    fixtures = shutil.copytree(run_evals.FIXTURES, tmp_path / "fixtures")
    benign = fixtures / "privacy_benign_cases.json"
    benign.write_text('[{"id":"misclassified","input":"10.0.0.1"}]', encoding="utf-8")
    grounding = fixtures / "anti_hallucination_cases.json"
    suite = json.loads(grounding.read_text(encoding="utf-8"))
    suite["cases"][0]["bullet"]["text"] = "Claimed 88%."
    grounding.write_text(json.dumps(suite), encoding="utf-8")
    benchmark = fixtures / "jd_resume_benchmark.json"
    roles = json.loads(benchmark.read_text(encoding="utf-8"))
    roles[0]["min_coverage_pct"] = 100
    benchmark.write_text(json.dumps(roles), encoding="utf-8")
    result = subprocess.run([sys.executable, script], capture_output=True, text=True)
    assert result.returncode == 1, result.stderr
    assert result.stdout.count("FAIL") == 3
    assert "misclassified" in result.stdout
    assert "grounded-metrics" in result.stdout
    assert "JD coverage below 100%" in result.stdout
