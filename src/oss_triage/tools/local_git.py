"""Deterministic local Git repository discovery and inspection tools."""

from __future__ import annotations

import asyncio
import os
import re
from pathlib import Path
from urllib.parse import urlparse

from oss_triage.config import settings
from oss_triage.llm.schemas import ForgeType, RepoContext


async def _run_git_cmd(args: list[str], cwd: str | None = None) -> tuple[int, str, str]:
    """Execute a git command asynchronously without shell injection."""
    proc = await asyncio.create_subprocess_exec(
        "git",
        *args,
        cwd=cwd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate()
    return proc.returncode or 0, stdout.decode("utf-8", errors="replace").strip(), stderr.decode("utf-8", errors="replace").strip()


def parse_remote_url(remote_url: str) -> tuple[ForgeType, str, str]:
    """Parse git remote URL (SSH or HTTPS) into (forge, host, repo_path).

    Examples:
        git@github.com:owner/repo.git -> ('github', 'github.com', 'owner/repo')
        https://code.videolan.org/videolan/vlc.git -> ('gitlab', 'code.videolan.org', 'videolan/vlc')
    """
    clean_url = remote_url.strip()
    if clean_url.endswith(".git"):
        clean_url = clean_url[:-4]

    # Handle SSH format: git@host:path or ssh://git@host/path
    ssh_match = re.match(r"^(?:ssh://)?git@([^/:]+)[:/](.+)$", clean_url)
    if ssh_match:
        host, repo_path = ssh_match.group(1), ssh_match.group(2).lstrip("/")
    else:
        # Handle HTTPS / HTTP format
        parsed = urlparse(clean_url)
        host = parsed.netloc or ""
        repo_path = parsed.path.lstrip("/")

    # Normalize host
    host = host.lower()
    forge: ForgeType = "github" if host == "github.com" else "gitlab"

    return forge, host, repo_path


def extract_issue_from_branch(branch: str) -> int | None:
    """Extract integer issue number from branch name.

    Examples:
        fix/issue-142 -> 142
        bug/27337-tooltip-clamp -> 27337
        142-fix-crash -> 142
        gh-99 -> 99
        feat/gh-1234-improve-perf -> 1234
    """
    patterns = [
        r"(?:issue|bug|gh|fix|mr|pr)[-_/](\d+)",
        r"^(\d+)[-_]",
        r"(?:^|/)(\d+)(?:[-_]|$)",
    ]
    for pattern in patterns:
        match = re.search(pattern, branch, re.IGNORECASE)
        if match:
            return int(match.group(1))
    return None


def parse_forge_url(url: str) -> tuple[ForgeType, str, str, int | None, str | None]:
    """Parse manual URL override (/check <url>) into (forge, host, repo_path, number, kind).

    Examples:
        https://github.com/psf/requests/issues/5000 -> ('github', 'github.com', 'psf/requests', 5000, 'issue')
        https://github.com/psf/requests/pull/5001 -> ('github', 'github.com', 'psf/requests', 5001, 'pr_mr')
        https://code.videolan.org/videolan/vlc/-/issues/27337 -> ('gitlab', 'code.videolan.org', 'videolan/vlc', 27337, 'issue')
        https://code.videolan.org/videolan/vlc/-/merge_requests/10656 -> ('gitlab', 'code.videolan.org', 'videolan/vlc', 10656, 'pr_mr')
    """
    parsed = urlparse(url.strip())
    host = parsed.netloc.lower()
    path = parsed.path.strip("/")
    forge: ForgeType = "github" if host == "github.com" else "gitlab"

    # GitLab format: <repo_path>/-/issues/<iid> or <repo_path>/-/merge_requests/<iid>
    if "/-/" in path:
        repo_part, item_part = path.split("/-/", 1)
        if item_part.startswith("issues/"):
            num = int(item_part.split("/")[1])
            return forge, host, repo_part, num, "issue"
        elif item_part.startswith("merge_requests/"):
            num = int(item_part.split("/")[1])
            return forge, host, repo_part, num, "pr_mr"

    # GitHub format: <owner>/<repo>/issues/<num> or <owner>/<repo>/pull/<num>
    parts = path.split("/")
    if len(parts) >= 4:
        repo_path = f"{parts[0]}/{parts[1]}"
        if parts[2] == "issues":
            return forge, host, repo_path, int(parts[3]), "issue"
        elif parts[2] == "pull":
            return forge, host, repo_path, int(parts[3]), "pr_mr"

    return forge, host, path, None, None


def truncate_diff(diff_text: str, max_chars: int = 25000) -> str:
    """Cleanly truncate diff if over max_chars while preserving headers."""
    if len(diff_text) <= max_chars:
        return diff_text

    # Take slice up to max_chars and find last newline
    sliced = diff_text[:max_chars]
    last_newline = sliced.rfind("\n")
    if last_newline != -1:
        sliced = sliced[:last_newline]

    return f"{sliced}\n\n[... diff truncated at {max_chars} characters ...]"


async def get_remote_info(cwd: str | None = None) -> tuple[ForgeType, str, str]:
    """Check upstream remote first, then origin, and parse."""
    code, out, _ = await _run_git_cmd(["remote", "get-url", "upstream"], cwd=cwd)
    if code == 0 and out:
        return parse_remote_url(out)

    code, out, _ = await _run_git_cmd(["remote", "get-url", "origin"], cwd=cwd)
    if code == 0 and out:
        return parse_remote_url(out)

    return "github", "github.com", "unknown/unknown"


async def get_current_branch(cwd: str | None = None) -> str:
    """Get the current checked-out branch name."""
    code, out, _ = await _run_git_cmd(["rev-parse", "--abbrev-ref", "HEAD"], cwd=cwd)
    return out if code == 0 and out else "HEAD"


async def get_local_diff(cwd: str | None = None, max_diff_chars: int = 25000) -> tuple[str, list[str]]:
    """Collect staged and unstaged diffs plus deduplicated touched files."""
    # Staged diff
    _, cached_diff, _ = await _run_git_cmd(["diff", "--cached"], cwd=cwd)
    # Unstaged diff
    _, unstaged_diff, _ = await _run_git_cmd(["diff"], cwd=cwd)

    # Touched files
    _, cached_names, _ = await _run_git_cmd(["diff", "--cached", "--name-only"], cwd=cwd)
    _, unstaged_names, _ = await _run_git_cmd(["diff", "--name-only"], cwd=cwd)

    touched_set: set[str] = set()
    for name in (cached_names + "\n" + unstaged_names).splitlines():
        clean_name = name.strip()
        if clean_name:
            touched_set.add(clean_name)

    combined_diff = (cached_diff + "\n" + unstaged_diff).strip()
    truncated = truncate_diff(combined_diff, max_chars=max_diff_chars)

    return truncated, sorted(touched_set)


async def get_recent_commits_for_files(files: list[str], count: int = 5, cwd: str | None = None) -> list[str]:
    """Run git log -n count --oneline -- <files> for architectural commit conventions."""
    if not files:
        return []

    code, out, _ = await _run_git_cmd(["log", f"-n{count}", "--oneline", "--", *files], cwd=cwd)
    if code == 0 and out:
        return [line.strip() for line in out.splitlines() if line.strip()]
    return []


async def collect_repo_rules_excerpt(cwd: str | None = None) -> str:
    """Read CONTRIBUTING.md, README.md, and nearest build/style configs."""
    base_path = Path(cwd) if cwd else Path.cwd()
    target_files = [
        "CONTRIBUTING.md",
        "README.md",
        ".clang-format",
        "pyproject.toml",
        ".eslintrc.json",
        ".eslintrc.js",
        ".eslintrc.yml",
        "CMakeLists.txt",
        "meson.build",
    ]

    excerpts: list[str] = []
    total_len = 0
    max_total = 10000

    for fname in target_files:
        fpath = base_path / fname
        if fpath.is_file():
            try:
                content = fpath.read_text(encoding="utf-8", errors="replace").strip()
                if fname == "README.md" and len(content) > 2000:
                    content = content[:2000] + "\n... [truncated]"

                section = f"--- {fname} ---\n{content}\n"
                if total_len + len(section) > max_total:
                    break
                excerpts.append(section)
                total_len += len(section)
            except Exception:
                continue

    return "\n".join(excerpts)


async def gather_local_repo_context(cwd: str | None = None) -> RepoContext:
    """Assemble complete RepoContext from local repository state."""
    forge, host, repo_path = await get_remote_info(cwd=cwd)
    branch = await get_current_branch(cwd=cwd)
    issue_number = extract_issue_from_branch(branch)
    git_diff, touched_files = await get_local_diff(cwd=cwd, max_diff_chars=settings.max_diff_chars)
    recent_commits = await get_recent_commits_for_files(touched_files, count=5, cwd=cwd)
    rules_excerpt = await collect_repo_rules_excerpt(cwd=cwd)

    # Check for available auth token
    has_auth_token = False
    if forge == "github":
        has_auth_token = bool(settings.github_token or os.getenv("GITHUB_TOKEN"))
    else:
        has_auth_token = bool(settings.gitlab_token or os.getenv("GITLAB_TOKEN"))

    return RepoContext(
        forge=forge,
        host=host,
        repo_path=repo_path,
        branch=branch,
        issue_number=issue_number,
        touched_files=touched_files,
        git_diff=git_diff,
        recent_file_commits=recent_commits,
        repo_rules_excerpt=rules_excerpt,
        has_auth_token=has_auth_token,
    )
