"""Sandboxed multi-repository read, search, Git attribution, and safe test runner tools."""

from __future__ import annotations

import fnmatch
import os
import re
import shlex
import shutil
import subprocess
from collections import Counter
from pathlib import Path
from typing import Any

from custom_kit.core.exceptions import ValidationFailedError

_SKIP_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    "dist",
    "build",
    ".next",
    ".nuxt",
    "target",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
    ".tox",
    ".idea",
    ".vscode",
    "coverage",
    "htmlcov",
}

_SAFE_ENV_FILENAMES = {".env.example", ".env.sample", ".env.template"}
_SECRET_FILE_PATTERNS = (
    "*.pem",
    "*.key",
    "*.p12",
    "*.pfx",
    "*.jks",
    "id_rsa*",
    "id_ed25519*",
    "id_ecdsa*",
    "*credentials*.json",
    "*secret*.json",
    "*.kdbx",
)
_SHELL_METACHARS = re.compile(r"[;&|`$><\r\n]")
_SAFE_REF = re.compile(r"^[A-Za-z0-9._/^~:@-]{1,120}$")

# Strictly allowlisted read-only inspection and test execution prefixes (argv tuples).
_ALLOWED_COMMAND_PREFIXES: tuple[tuple[str, ...], ...] = (
    ("pytest",),
    ("python", "-m", "pytest"),
    ("python3", "-m", "pytest"),
    ("uv", "run", "pytest"),
    ("uv", "run", "ruff", "check"),
    ("uv", "run", "mypy"),
    ("npm", "test"),
    ("npm.cmd", "test"),
    ("npm", "run", "test"),
    ("npm.cmd", "run", "test"),
    ("npm", "run", "typecheck"),
    ("npm.cmd", "run", "typecheck"),
    ("pnpm", "test"),
    ("pnpm.cmd", "test"),
    ("pnpm", "run", "test"),
    ("vitest",),
    ("npx", "vitest"),
    ("npx.cmd", "vitest"),
    ("jest",),
    ("go", "test"),
    ("go", "vet"),
    ("cargo", "test"),
    ("cargo", "check"),
    ("mvn", "test"),
    ("mvn.cmd", "test"),
    ("gradle", "test"),
    ("dotnet", "test"),
    ("git", "status"),
    ("git", "log"),
    ("git", "show"),
    ("git", "diff"),
    ("git", "shortlog"),
    ("cloc",),
)

_MAX_READ_LINES = 250
_MAX_OUTPUT_CHARS = 14000


def is_secret_path(path: Path) -> bool:
    """Block sensitive credential and key files even in open-source cloud mode."""
    name = path.name.lower()
    if name == ".env" or (name.startswith(".env.") and name not in _SAFE_ENV_FILENAMES):
        return True
    return any(fnmatch.fnmatch(name, pattern) for pattern in _SECRET_FILE_PATTERNS)


def build_repo_aliases(repo_paths: list[str]) -> dict[str, Path]:
    """Resolve and validate local repo roots, assigning unique short aliases."""
    aliases: dict[str, Path] = {}
    counts: Counter[str] = Counter()
    seen_roots: set[Path] = set()
    for raw in repo_paths:
        text = raw.strip()
        if not text:
            continue
        root = Path(text).expanduser().resolve()
        if not root.exists() or not root.is_dir():
            raise ValidationFailedError(f"Repository directory does not exist: {text}")
        if root in seen_roots:
            continue
        seen_roots.add(root)
        base = root.name or "repo"
        counts[base] += 1
        alias = base if counts[base] == 1 else f"{base}-{counts[base]}"
        aliases[alias] = root
    if not aliases:
        raise ValidationFailedError("Provide at least one existing local repository directory.")
    return aliases


def validate_safe_command(command: str) -> list[str]:
    """Parse and validate a command against the read-only/test allowlist."""
    cleaned = command.strip()
    if not cleaned:
        raise ValidationFailedError("Command cannot be empty.")
    if _SHELL_METACHARS.search(cleaned):
        raise ValidationFailedError(
            "Shell chaining, pipes, redirection, and subshells are blocked for safety."
        )
    try:
        argv = shlex.split(cleaned, posix=(os.name != "nt"))
    except ValueError as exc:
        raise ValidationFailedError(f"Invalid command syntax: {exc}") from exc
    if not argv:
        raise ValidationFailedError("Command cannot be empty.")

    # Normalize quoted arguments on Windows when shlex(posix=False) retains surrounding quotes.
    argv = [
        arg[1:-1] if len(arg) >= 2 and arg[0] == arg[-1] and arg[0] in "\"'" else arg
        for arg in argv
    ]
    lowered = [part.lower() for part in argv]
    if not any(
        len(lowered) >= len(prefix) and tuple(lowered[: len(prefix)]) == prefix
        for prefix in _ALLOWED_COMMAND_PREFIXES
    ):
        raise ValidationFailedError(
            f"Command '{argv[0]}' is outside the read-only/test allowlist. "
            "Allowed families: pytest, uv run pytest/ruff/mypy, npm/pnpm test, vitest, jest, "
            "go test, cargo test, mvn/gradle/dotnet test, git read-only commands, cloc."
        )

    # On Windows, map bare npm/pnpm/npx/mvn to .cmd if available so CreateProcess finds them.
    if os.name == "nt" and lowered[0] in {"npm", "pnpm", "npx", "mvn"}:
        cmd_bin = shutil.which(f"{argv[0]}.cmd")
        if cmd_bin:
            argv[0] = cmd_bin
    return argv


def _truncate(text: str, limit: int = _MAX_OUTPUT_CHARS) -> str:
    if len(text) <= limit:
        return text
    return text[:limit].rstrip() + f"\n... [truncated {len(text) - limit} chars]"


class RepoSandbox:
    """Path-jailed multi-repository inspection and test runner."""

    def __init__(self, repo_paths: list[str]) -> None:
        self._repos = build_repo_aliases(repo_paths)

    @property
    def aliases(self) -> dict[str, str]:
        return {alias: str(path) for alias, path in self._repos.items()}

    def _resolve_repo(self, repo: str | None) -> tuple[str, Path]:
        if repo and repo in self._repos:
            return repo, self._repos[repo]
        if len(self._repos) == 1 and not repo:
            alias, path = next(iter(self._repos.items()))
            return alias, path
        available = ", ".join(self._repos.keys())
        raise ValidationFailedError(f"Unknown repo '{repo}'. Available repos: {available}")

    def _resolve_path(self, repo: str | None, relative_path: str = ".") -> tuple[str, Path, Path]:
        alias, root = self._resolve_repo(repo)
        rel = (relative_path or ".").strip() or "."
        candidate = (root / rel).resolve()
        if not candidate.is_relative_to(root):
            raise ValidationFailedError("Path escapes the authorized repository boundary.")
        if is_secret_path(candidate):
            raise ValidationFailedError(f"Access to sensitive file '{candidate.name}' is blocked.")
        return alias, root, candidate

    def list_directory(
        self,
        *,
        repo: str | None = None,
        path: str = ".",
        max_depth: int = 2,
        max_entries: int = 80,
    ) -> str:
        alias, root, target = self._resolve_path(repo, path)
        if not target.exists():
            return f"Directory not found: {path}"
        if not target.is_dir():
            return f"Path is a file, not a directory: {path}"

        depth_limit = max(1, min(int(max_depth), 4))
        entry_limit = max(10, min(int(max_entries), 150))
        lines: list[str] = [f"Repo `{alias}` directory `{target.relative_to(root).as_posix()}`:"]
        count = 0
        truncated = False

        def walk(current: Path, depth: int) -> None:
            nonlocal count, truncated
            if depth > depth_limit or truncated:
                return
            try:
                children = sorted(
                    current.iterdir(),
                    key=lambda item: (not item.is_dir(), item.name.lower()),
                )
            except OSError:
                return
            for child in children:
                if count >= entry_limit:
                    truncated = True
                    return
                if child.is_dir() and child.name in _SKIP_DIRS:
                    continue
                if child.is_file() and is_secret_path(child):
                    continue
                if not child.resolve().is_relative_to(root):
                    continue
                rel = child.relative_to(root).as_posix()
                indent = "  " * (depth - 1)
                if child.is_dir():
                    lines.append(f"{indent}{rel}/")
                    count += 1
                    walk(child, depth + 1)
                else:
                    try:
                        size = child.stat().st_size
                    except OSError:
                        size = 0
                    lines.append(f"{indent}{rel} ({size} B)")
                    count += 1

        walk(target, 1)
        if truncated:
            lines.append(f"... [reached max_entries={entry_limit}]")
        return "\n".join(lines)

    def read_file(
        self,
        *,
        repo: str | None = None,
        path: str,
        start_line: int = 1,
        end_line: int = 200,
    ) -> str:
        alias, root, target = self._resolve_path(repo, path)
        if not target.exists() or not target.is_file():
            return f"File not found: {path}"
        start = max(1, int(start_line))
        end = max(start, min(int(end_line), start + _MAX_READ_LINES - 1))
        try:
            raw_bytes = target.read_bytes()
        except OSError as exc:
            return f"Unable to read file: {exc}"
        if b"\x00" in raw_bytes[:4096]:
            return f"Skipped binary file: {target.relative_to(root).as_posix()}"

        lines = raw_bytes.decode("utf-8", errors="replace").splitlines()
        total = len(lines)
        sliced = lines[start - 1 : end]
        rel = target.relative_to(root).as_posix()
        header = f"Repo `{alias}` file `{rel}` (lines {start}-{min(end, total)} of {total}):"
        numbered = [f"{idx}: {line}" for idx, line in enumerate(sliced, start=start)]
        return _truncate("\n".join([header, *numbered]))

    def search_code(
        self,
        *,
        repo: str | None = None,
        query: str,
        glob: str = "",
        max_matches: int = 40,
    ) -> str:
        alias, root = self._resolve_repo(repo)
        needle = query.strip()
        if not needle:
            return "Search query cannot be empty."
        limit = max(1, min(int(max_matches), 80))

        try:
            pattern = re.compile(needle, re.IGNORECASE)
        except re.error:
            pattern = re.compile(re.escape(needle), re.IGNORECASE)

        matches: list[str] = []
        glob_filter = glob.strip()
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(d for d in dirnames if d not in _SKIP_DIRS)
            base = Path(dirpath)
            for filename in sorted(filenames):
                file_path = base / filename
                if is_secret_path(file_path):
                    continue
                try:
                    resolved = file_path.resolve()
                except OSError:
                    continue
                if not resolved.is_relative_to(root):
                    continue
                rel = resolved.relative_to(root).as_posix()
                if glob_filter and not (
                    fnmatch.fnmatch(rel, glob_filter) or fnmatch.fnmatch(filename, glob_filter)
                ):
                    continue
                try:
                    if resolved.stat().st_size > 512_000:
                        continue
                    raw = resolved.read_bytes()
                except OSError:
                    continue
                if b"\x00" in raw[:2048]:
                    continue
                text = raw.decode("utf-8", errors="replace")
                for line_no, line in enumerate(text.splitlines(), start=1):
                    if pattern.search(line):
                        matches.append(f"{rel}:{line_no}: {line.strip()[:220]}")
                        if len(matches) >= limit:
                            break
                if len(matches) >= limit:
                    break
            if len(matches) >= limit:
                break

        if not matches:
            return f"No matches for '{needle}' in repo `{alias}`."
        header = f"Repo `{alias}` search `{needle}` ({len(matches)} match(es)):"
        return _truncate("\n".join([header, *matches]))

    def _run_git(self, root: Path, args: list[str]) -> str:
        git_bin = shutil.which("git")
        if not git_bin:
            return "git executable is not installed on PATH."
        try:
            proc = subprocess.run(
                [git_bin, "-C", str(root), *args],
                shell=False,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=15,
                check=False,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            return f"git command failed: {exc}"
        output = (proc.stdout or "").strip()
        stderr = (proc.stderr or "").strip()
        if proc.returncode != 0:
            return f"git exited {proc.returncode}: {stderr or output}"
        return _truncate(output or "(no git output)")

    def git_inspect(
        self,
        *,
        repo: str | None = None,
        mode: str = "log",
        ref: str = "",
        author: str = "",
        limit: int = 20,
    ) -> str:
        alias, root = self._resolve_repo(repo)
        if not (root / ".git").exists():
            return f"Repo `{alias}` is not a Git repository (no .git directory)."

        safe_limit = max(1, min(int(limit), 50))
        author_arg = author.strip()
        ref_arg = ref.strip()
        if ref_arg and (ref_arg.startswith("-") or not _SAFE_REF.match(ref_arg)):
            raise ValidationFailedError(f"Unsafe Git ref: {ref_arg}")

        if mode == "log":
            args = [
                "log",
                f"-n{safe_limit}",
                "--date=short",
                "--pretty=format:%h | %ad | %an | %s",
                "--shortstat",
            ]
            if author_arg:
                args.append(f"--author={author_arg}")
            return f"Repo `{alias}` git log:\n" + self._run_git(root, args)

        if mode == "show":
            target_ref = ref_arg or "HEAD"
            args = ["show", "--stat", "--patch", "--unified=2", target_ref]
            return f"Repo `{alias}` git show {target_ref}:\n" + self._run_git(root, args)

        if mode == "hotspots":
            args = ["log", f"-n{max(safe_limit, 40)}", "--name-only", "--pretty=format:"]
            if author_arg:
                args.append(f"--author={author_arg}")
            raw = self._run_git(root, args)
            counts = Counter(line.strip() for line in raw.splitlines() if line.strip())
            if not counts:
                return (
                    f"No changed files found in repo `{alias}` for author '{author_arg or 'all'}'."
                )
            top = [f"- {path} ({num} commits)" for path, num in counts.most_common(25)]
            return f"Repo `{alias}` most frequently changed files:\n" + "\n".join(top)

        if mode == "contributors":
            args = ["shortlog", "-sn", "--all"]
            return f"Repo `{alias}` contributors:\n" + self._run_git(root, args)

        if mode == "diff_stat":
            target_ref = ref_arg or "HEAD~5..HEAD"
            args = ["diff", "--stat", target_ref]
            return f"Repo `{alias}` diff stat ({target_ref}):\n" + self._run_git(root, args)

        raise ValidationFailedError(
            f"Unknown git_inspect mode '{mode}'. Use: log, show, hotspots, contributors, diff_stat."
        )

    def run_safe_command(self, *, repo: str | None = None, command: str) -> str:
        alias, root = self._resolve_repo(repo)
        argv = validate_safe_command(command)
        try:
            proc = subprocess.run(
                argv,
                cwd=str(root),
                shell=False,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=60,
                check=False,
            )
        except FileNotFoundError:
            return f"Executable not found on PATH: {argv[0]}"
        except subprocess.TimeoutExpired:
            return f"Command timed out after 60s in repo `{alias}`: {command}"
        except OSError as exc:
            return f"Command failed to launch: {exc}"

        combined = "\n".join(
            part for part in ((proc.stdout or "").strip(), (proc.stderr or "").strip()) if part
        )
        return _truncate(
            f"Repo `{alias}` command `{command}` exited with code {proc.returncode}:\n"
            f"{combined or '(no output)'}"
        )


DISCOVERY_TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "list_directory",
            "description": "Inspect the directory tree of an authorized local repository.",
            "parameters": {
                "type": "object",
                "properties": {
                    "repo": {"type": "string", "description": "Repository alias from the session."},
                    "path": {
                        "type": "string",
                        "description": "Relative subdirectory path (default '.').",
                    },
                    "max_depth": {"type": "integer", "minimum": 1, "maximum": 4, "default": 2},
                    "max_entries": {
                        "type": "integer",
                        "minimum": 10,
                        "maximum": 150,
                        "default": 80,
                    },
                },
                "required": ["repo"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_code",
            "description": "Search text or regex across source files in an authorized repository.",
            "parameters": {
                "type": "object",
                "properties": {
                    "repo": {"type": "string", "description": "Repository alias."},
                    "query": {"type": "string", "description": "Keyword or regex pattern."},
                    "glob": {
                        "type": "string",
                        "description": "Optional filename/path glob filter (e.g. '*.py').",
                    },
                    "max_matches": {"type": "integer", "minimum": 1, "maximum": 80, "default": 40},
                },
                "required": ["repo", "query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_file",
            "description": "Read a bounded line range of a file in an authorized repository.",
            "parameters": {
                "type": "object",
                "properties": {
                    "repo": {"type": "string", "description": "Repository alias."},
                    "path": {
                        "type": "string",
                        "description": "Relative file path inside the repo.",
                    },
                    "start_line": {"type": "integer", "minimum": 1, "default": 1},
                    "end_line": {"type": "integer", "minimum": 1, "default": 200},
                },
                "required": ["repo", "path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "git_inspect",
            "description": (
                "Inspect Git commit history, author ownership hotspots, contributors, or commit "
                "diffs to attribute what the user personally engineered."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "repo": {"type": "string", "description": "Repository alias."},
                    "mode": {
                        "type": "string",
                        "enum": ["log", "show", "hotspots", "contributors", "diff_stat"],
                        "default": "log",
                    },
                    "ref": {
                        "type": "string",
                        "description": "Commit hash or range for mode='show' or 'diff_stat'.",
                    },
                    "author": {
                        "type": "string",
                        "description": "Optional git author filter for log/hotspots.",
                    },
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20},
                },
                "required": ["repo", "mode"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_safe_command",
            "description": (
                "Run an allowlisted read-only or test command (e.g. pytest, npm test, go test) "
                "inside an authorized repo to verify test coverage or collect real runtime metrics."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "repo": {"type": "string", "description": "Repository alias."},
                    "command": {
                        "type": "string",
                        "description": "Allowlisted test or read-only command without shell pipes.",
                    },
                    "reason": {
                        "type": "string",
                        "description": "Concise explanation shown to the user before execution.",
                    },
                },
                "required": ["repo", "command", "reason"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "propose_evidence_card",
            "description": (
                "Propose a structured, verifiable resume evidence card draft grounded in files, "
                "commits, test results, and user-confirmed metrics. Never invent numbers."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {
                        "type": "string",
                        "description": "Concise project/module highlight title.",
                    },
                    "repo": {"type": "string", "description": "Repository alias."},
                    "summary": {
                        "type": "string",
                        "description": (
                            "Detailed STAR-oriented engineering summary grounded in observed code "
                            "and user input (architecture, key decisions, outcomes)."
                        ),
                    },
                    "tech_stack": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Verified technologies and frameworks observed in the repo.",
                    },
                    "metrics": {
                        "type": "object",
                        "additionalProperties": {"type": "string"},
                        "description": (
                            "Only verified metrics from test runs or explicitly given by the user."
                        ),
                    },
                    "source_refs": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Supporting file paths or commit hashes.",
                    },
                },
                "required": ["title", "repo", "summary", "tech_stack"],
            },
        },
    },
]
