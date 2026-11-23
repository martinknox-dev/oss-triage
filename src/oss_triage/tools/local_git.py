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
    return (
        proc.returncode or 0,
        stdout.decode("utf-8", errors="replace").strip(),
        stderr.decode("utf-8", errors="replace").strip(),
    )


def parse_remote_url(remote_url: str) -> tuple[ForgeType, str, str]:
    """Parse git remote URL (SSH or HTTPS) into (forge, host, repo_path)."""
    clean_url = remote_url.strip()
    if clean_url.endswith(".git"):
        clean_url = clean_url[:-4]

    ssh_match = re.match(r"^(?:ssh://)?git@([^/:]+)[:/](.+)$", clean_url)
    if ssh_match:
        host, repo_path = ssh_match.group(1), ssh_match.group(2).lstrip("/")
    else:
        parsed = urlparse(clean_url)
        host = parsed.netloc or ""
        repo_path = parsed.path.lstrip("/")

    host = host.lower()
    forge: ForgeType = "github" if host == "github.com" else "gitlab"
    return forge, host, repo_path


def extract_issue_from_branch(branch: str) -> int | None:
    """Extract integer issue number from branch name."""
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
    """Parse manual URL override (/check <url>) into (forge, host, repo_path, number, kind)."""
    parsed = urlparse(url.strip())
    host = parsed.netloc.lower()
    path = parsed.path.strip("/")
    forge: ForgeType = "github" if host == "github.com" else "gitlab"

    if "/-/" in path:
        repo_part, item_part = path.split("/-/", 1)
        if item_part.startswith("issues/"):
            num = int(item_part.split("/")[1])
            return forge, host, repo_part, num, "issue"
        elif item_part.startswith("merge_requests/"):
            num = int(item_part.split("/")[1])
            return forge, host, repo_part, num, "pr_mr"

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
    _, cached_diff, _ = await _run_git_cmd(["diff", "--cached"], cwd=cwd)
    _, unstaged_diff, _ = await _run_git_cmd(["diff"], cwd=cwd)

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


def needs_user_intent(ctx: RepoContext) -> bool:
    """Return True only when repository is clean with no issue ID or planned intent."""
    return not ctx.touched_files and ctx.issue_number is None and not ctx.user_intent


async def gather_local_repo_context(
    cwd: str | None = None,
    user_intent: str | None = None,
    target_override: str | None = None,
) -> RepoContext:
    """Assemble complete RepoContext from local repository state and overrides."""
    forge, host, repo_path = await get_remote_info(cwd=cwd)
    branch = await get_current_branch(cwd=cwd)
    issue_number = extract_issue_from_branch(branch)
    git_diff, touched_files = await get_local_diff(cwd=cwd, max_diff_chars=settings.max_diff_chars)
    recent_commits = await get_recent_commits_for_files(touched_files, count=5, cwd=cwd)
    rules_excerpt = await collect_repo_rules_excerpt(cwd=cwd)

    resolved_intent = user_intent

    # Handle target_override (can be URL, #issue_num, or planned intent text)
    if target_override:
        t_clean = target_override.strip()
        if t_clean.startswith("http://") or t_clean.startswith("https://"):
            t_forge, t_host, t_repo, t_num, _ = parse_forge_url(t_clean)
            forge = t_forge
            host = t_host
            repo_path = t_repo
            if t_num:
                issue_number = t_num
        elif t_clean.lstrip("#").isdigit():
            issue_number = int(t_clean.lstrip("#"))
        else:
            resolved_intent = t_clean

    has_auth_token = bool(
        (os.getenv("GITHUB_TOKEN") or settings.github_token)
        if forge == "github"
        else (os.getenv("GITLAB_TOKEN") or settings.gitlab_token)
    )

    return RepoContext(
        forge=forge,
        host=host,
        repo_path=repo_path,
        branch=branch,
        issue_number=issue_number,
        user_intent=resolved_intent,
        touched_files=touched_files,
        git_diff=git_diff,
        recent_file_commits=recent_commits,
        repo_rules_excerpt=rules_excerpt,
        has_auth_token=has_auth_token,
    )
