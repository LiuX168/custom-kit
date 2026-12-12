"""Local contribution attribution, stack detection, and metric questions."""

import json
import os
import re
import subprocess
import tomllib
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from custom_kit.core.exceptions import ValidationFailedError
from custom_kit.domain.evidence import MetricPrompt
from custom_kit.domain.models import Language

_SKIP_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    "dist",
    "build",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
}
_MANIFESTS = {
    "pyproject.toml": "Python",
    "requirements.txt": "Python",
    "package.json": "Node.js",
    "go.mod": "Go",
    "Cargo.toml": "Rust",
    "pom.xml": "Java",
    "Dockerfile": "Docker",
}
_EXTENSIONS = {
    ".py": "Python",
    ".ts": "TypeScript",
    ".tsx": "TypeScript",
    ".js": "JavaScript",
    ".jsx": "JavaScript",
    ".go": "Go",
    ".rs": "Rust",
    ".java": "Java",
    ".cs": "C#",
    ".cpp": "C++",
    ".kt": "Kotlin",
    ".rb": "Ruby",
    ".sql": "SQL",
    ".swift": "Swift",
}
_DEPENDENCIES = {
    "fastapi": "FastAPI",
    "django": "Django",
    "flask": "Flask",
    "pytest": "pytest",
    "sqlalchemy": "SQLAlchemy",
    "pydantic": "Pydantic",
    "playwright": "Playwright",
    "@playwright/test": "Playwright",
    "react": "React",
    "vue": "Vue",
    "next": "Next.js",
    "typescript": "TypeScript",
    "express": "Express",
    "jest": "Jest",
    "vite": "Vite",
}


@dataclass
class GitScanOutput:
    """Local scan material awaiting redaction."""

    repo_name: str
    resolved_path: str
    raw_summary: str
    tech_stack: list[str]
    metadata: dict[str, Any]


def _git(path: Path, *args: str) -> str:
    # A parent Git process may have exported a different repository or work tree.
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    try:
        return subprocess.run(
            ["git", "-C", str(path), *args],
            shell=False,
            check=True,
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            env={**env, "GIT_NO_LAZY_FETCH": "1", "GIT_ALLOW_PROTOCOL": ""},
        ).stdout
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise ValidationFailedError("Cannot read the specified local Git repository.") from exc


def _history(root: Path, author_filter: str | None, max_commits: int) -> dict[str, Any]:
    args = [
        "log",
        "-n",
        str(max_commits),
        "--root",
        "--format=commit:%as%x09%s",
        "--numstat",
        "-z",
        "--encoding=UTF-8",
        "--no-notes",
        "--no-ext-diff",
        "--no-textconv",
        "--no-show-signature",
        "--no-color",
    ]
    if author_filter:
        args.append(f"--author={author_filter}")
    # An unborn branch has no revisions and would make git log fail.
    log = _git(root, *args, "--") if _git(root, "rev-parse", "--revs-only", "HEAD") else ""
    dates: list[str] = []
    subjects: list[str] = []
    modules: Counter[str] = Counter()
    added = deleted = 0
    # NUL-delimited numstat preserves tabs, newlines and non-ASCII paths.
    entries = iter(log.split("\0"))
    for entry in entries:
        if not entry:
            continue
        if entry.startswith("commit:"):
            date, _, subject = entry.removeprefix("commit:").partition("\t")
            dates.append(date)
            if subject and len(subjects) < 15:
                subjects.append(subject)
            continue
        plus, minus, name = entry.lstrip("\n").split("\t", 2)
        if not name:
            # Renames have separate old and new paths. Attribute the destination once.
            next(entries)
            name = next(entries)
        modules[name.split("/", 1)[0] if "/" in name else "(root)"] += 1
        if plus != "-":  # Binary files have no line counts.
            added += int(plus)
            deleted += int(minus)
    return {
        "commit_count": len(dates),
        "first_commit_date": min(dates, default=None),
        "last_commit_date": max(dates, default=None),
        "files_touched": modules.total(),
        "lines_added": added,
        "lines_deleted": deleted,
        "top_modules": dict(modules.most_common(8)),
        "recent_subjects": subjects,
    }


def _dependencies(path: Path) -> set[str]:
    """Report only known technologies, never private package names or dependency URLs."""
    try:
        if not path.is_file() or path.stat().st_size > 1_000_000:
            return set()
        text = path.read_text(encoding="utf-8")
        if path.name == "package.json":
            data = json.loads(text)
            names = [*data.get("dependencies", {}), *data.get("devDependencies", {})]
        elif path.name == "pyproject.toml":
            data = tomllib.loads(text)
            project = data.get("project", {})
            names = list(project.get("dependencies", []))
            for group in project.get("optional-dependencies", {}).values():
                names.extend(group)
            names.extend(data.get("tool", {}).get("poetry", {}).get("dependencies", {}))
        else:
            names = text.splitlines()
        stack = set()
        for name in names:
            match = re.match(r"[\w@./-]+", name.strip().lower())
            if match and match[0] in _DEPENDENCIES:
                stack.add(_DEPENDENCIES[match[0]])
        return stack
    except (OSError, ValueError, AttributeError, TypeError, RecursionError):
        # Malformed or inaccessible manifests still identify the language.
        return set()


def _structure(root: Path) -> tuple[list[str], list[str]]:
    stack: set[str] = set()
    modules: list[str] = []
    for directory, dirs, files in root.walk():
        dirs[:] = [d for d in dirs if d not in _SKIP_DIRS and not (directory / d).is_junction()]
        if directory == root:
            modules = sorted(dirs)
        for name in files:
            path = directory / name
            if name in _MANIFESTS:
                stack.add(_MANIFESTS[name])
                if (
                    name in {"pyproject.toml", "requirements.txt", "package.json"}
                    and not path.is_symlink()
                ):
                    stack.update(_dependencies(path))
            if path.suffix.lower() in _EXTENSIONS:
                stack.add(_EXTENSIONS[path.suffix.lower()])
            if directory.parts[-2:] == (".github", "workflows") and path.suffix in {
                ".yml",
                ".yaml",
            }:
                stack.add("GitHub Actions")
    return modules, sorted(stack)


def scan_local_git_repo(
    repo_path: str,
    *,
    author_filter: str | None = None,
    max_commits: int = 100,
    lang: Language = "en",
) -> GitScanOutput:
    """Summarize the checked-out repository without collecting source code."""
    path = Path(repo_path)
    if not repo_path.strip() or not path.is_dir():
        raise ValidationFailedError("Provide an existing local repository directory.")
    root = Path(_git(path, "rev-parse", "--show-toplevel").rstrip("\n")).resolve()
    stats = _history(root, author_filter, max_commits)
    modules, stack = _structure(root)
    stats["top_level_dirs"] = modules
    if lang == "zh":
        activity = f"共匹配 {stats['commit_count']} 次提交"
        if stats["commit_count"]:
            activity += f"（{stats['first_commit_date']} 至 {stats['last_commit_date']}）"
        lines = [
            f"仓库：{root.name}",
            f"模块：{'、'.join(modules[:12]) or '根目录'}",
            f"技术栈：{'、'.join(stack) or '未识别'}",
            f"{activity}，文件变更 {stats['files_touched']} 次，"
            f"新增 {stats['lines_added']} 行，删除 {stats['lines_deleted']} 行。",
        ]
        if stats["top_modules"]:
            names = ["根目录" if n == "(root)" else n for n in stats["top_modules"]]
            lines.append("变更最频繁的模块：" + "、".join(names))
    else:
        activity = f"{stats['commit_count']} matching commits"
        if stats["commit_count"]:
            activity += f" from {stats['first_commit_date']} to {stats['last_commit_date']}"
        lines = [
            f"Repository: {root.name}",
            f"Modules: {', '.join(modules[:12]) or '(root)'}",
            f"Stack: {', '.join(stack) or 'undetected'}",
            f"{activity}, {stats['files_touched']} file changes, "
            f"+{stats['lines_added']} / -{stats['lines_deleted']} lines.",
        ]
        if stats["top_modules"]:
            lines.append("Most changed: " + ", ".join(stats["top_modules"]))
    if stats["recent_subjects"]:
        lines.append("近期提交：" if lang == "zh" else "Recent commits:")
        lines.extend(f"- {subject}" for subject in stats["recent_subjects"])
    return GitScanOutput(root.name, str(root), "\n".join(lines), stack, stats)


_METRIC_PROMPTS: dict[Language, dict[str, tuple[str, str]]] = {
    "en": {
        "latency": (
            "How did p95 request latency change at comparable load?",
            "Tail latency captures the experience of slower requests.",
        ),
        "ci_duration": (
            "How long did a typical CI run take before and after the change?",
            "Shorter CI runs give developers faster feedback.",
        ),
        "test_coverage": (
            "How did automated coverage of critical paths change?",
            "A measured coverage change shows the reach of the tests.",
        ),
        "scale": (
            "How many users, records or jobs did this support per day?",
            "Volume gives the work a concrete scale.",
        ),
        "efficiency": (
            "How much time or cost did the change save each month?",
            "A before-and-after estimate connects the work to a recurring benefit.",
        ),
        "defect_escape_rate": (
            "How many defects reached users per release before and after?",
            "Escaped defects measure the effect on reliability.",
        ),
    },
    "zh": {
        "latency": (
            "在相同负载下，优化前后的请求延迟 P95 分别是多少？",
            "P95 能反映较慢请求的响应时间，避免平均值掩盖长尾问题。",
        ),
        "ci_duration": (
            "改动前后，跑完一次典型的 CI 流水线分别需要多长时间？",
            "对比流水线耗时，可以看出开发者能提前多久拿到反馈。",
        ),
        "test_coverage": (
            "改动前后，关键业务流程的自动化测试覆盖率分别是多少？",
            "对比覆盖率，可以看出有多少关键流程已纳入自动化测试。",
        ),
        "scale": (
            "系统每天服务多少用户、处理多少条记录或执行多少个任务？",
            "用实际业务量说明项目需要支撑的规模。",
        ),
        "efficiency": (
            "这项改动每月能节省多少工时或成本？",
            "对比改动前后的投入，可以量化持续节省的时间或费用。",
        ),
        "defect_escape_rate": (
            "改进前后，每个版本有多少缺陷在上线后才被发现？占全部缺陷的比例是多少？",
            "对比缺陷逃逸率，可以评估发布前的质量检查是否有效。",
        ),
    },
}


def suggest_metric_prompts(
    tech_stack: Sequence[str],
    existing_metrics: Mapping[str, str],
    summary: str = "",
    lang: Language = "en",
) -> list[MetricPrompt]:
    """Prioritize missing measures relevant to the work described."""
    context = " ".join([*tech_stack, summary]).lower()
    keys = []
    if re.search(
        r"\b(fastapi|apis?|services?|backend|server|express|django|flask|latency)\b"
        r"|接口|后端|服务|延迟|响应时间",
        context,
        re.ASCII,
    ):
        keys.append("latency")
    if re.search(
        r"\bci\b|github actions|pipeline|deploy|docker|jenkins|持续集成|流水线|部署",
        context,
        re.ASCII,
    ):
        keys.append("ci_duration")
    if re.search(r"test|coverage|playwright|jest|quality|defect|测试|覆盖率|质量|缺陷", context):
        keys.append("test_coverage")
    keys.extend(["scale", "efficiency", "defect_escape_rate"])
    prompts = _METRIC_PROMPTS[lang]
    return [
        MetricPrompt(metric_key=key, question=prompts[key][0], rationale=prompts[key][1])
        for key in keys
        if not existing_metrics.get(key, "").strip()
    ][:5]
