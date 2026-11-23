"""Tests for local_git.py deterministic git and forge tools."""

import asyncio
from pathlib import Path
import pytest

from oss_triage.tools.local_git import (
    collect_repo_rules_excerpt,
    extract_issue_from_branch,
    gather_local_repo_context,
    get_current_branch,
    get_local_diff,
    get_recent_commits_for_files,
    get_remote_info,
    needs_user_intent,
    parse_forge_url,
    parse_remote_url,
    truncate_diff,
)


def test_parse_remote_url():
    # GitHub SSH and HTTPS
    assert parse_remote_url("git@github.com:owner/repo.git") == ("github", "github.com", "owner/repo")
    assert parse_remote_url("https://github.com/owner/repo.git") == ("github", "github.com", "owner/repo")
    assert parse_remote_url("https://github.com/owner/repo") == ("github", "github.com", "owner/repo")

    # GitLab self-hosted SSH and HTTPS
    assert parse_remote_url("git@code.videolan.org:videolan/vlc.git") == ("gitlab", "code.videolan.org", "videolan/vlc")
    assert parse_remote_url("https://code.videolan.org/videolan/vlc.git") == ("gitlab", "code.videolan.org", "videolan/vlc")
    assert parse_remote_url("https://gitlab.freedesktop.org/mesa/mesa") == ("gitlab", "gitlab.freedesktop.org", "mesa/mesa")

    # GitLab nested groups
    assert parse_remote_url("https://gitlab.com/group/subgroup/project.git") == ("gitlab", "gitlab.com", "group/subgroup/project")


def test_extract_issue_from_branch():
    assert extract_issue_from_branch("fix/issue-142") == 142
    assert extract_issue_from_branch("bug/27337-tooltip-clamp") == 27337
    assert extract_issue_from_branch("142-fix-crash") == 142
    assert extract_issue_from_branch("gh-99") == 99
    assert extract_issue_from_branch("feat/gh-1234-improve-perf") == 1234
    assert extract_issue_from_branch("feature/awesome-ui") is None
    assert extract_issue_from_branch("main") is None


def test_parse_forge_url():
    # GitHub issue & PR
    assert parse_forge_url("https://github.com/psf/requests/issues/5000") == (
        "github", "github.com", "psf/requests", 5000, "issue"
    )
    assert parse_forge_url("https://github.com/psf/requests/pull/5001") == (
        "github", "github.com", "psf/requests", 5001, "pr_mr"
    )

    # GitLab issue & MR
    assert parse_forge_url("https://code.videolan.org/videolan/vlc/-/issues/27337") == (
        "gitlab", "code.videolan.org", "videolan/vlc", 27337, "issue"
    )
    assert parse_forge_url("https://code.videolan.org/videolan/vlc/-/merge_requests/10656") == (
        "gitlab", "code.videolan.org", "videolan/vlc", 10656, "pr_mr"
    )


def test_truncate_diff():
    short_diff = "diff --git a/file.py b/file.py\n+hello world"
    assert truncate_diff(short_diff, max_chars=100) == short_diff

    # Over limit diff with file headers
    header = "diff --git a/file.py b/file.py\n--- a/file.py\n+++ b/file.py\n"
    body = "+line\n" * 5000
    long_diff = header + body
    truncated = truncate_diff(long_diff, max_chars=1000)

    assert len(truncated) <= 1200
    assert "diff --git a/file.py b/file.py" in truncated
    assert "[... diff truncated at 1000 characters ...]" in truncated


@pytest.fixture
def temp_git_repo(tmp_path: Path):
    """Initializes a temporary git repository with initial commit and remotes."""
    import subprocess

    def run_git(*args):
        return subprocess.run(
            ["git", *args],
            cwd=tmp_path,
            check=True,
            capture_output=True,
            text=True,
        )

    run_git("init", "-b", "main")
    run_git("config", "user.name", "Test User")
    run_git("config", "user.email", "test@example.com")

    # Add remotes: origin and upstream
    run_git("remote", "add", "origin", "https://code.videolan.org/fork/vlc.git")
    run_git("remote", "add", "upstream", "https://code.videolan.org/videolan/vlc.git")

    # Create dummy files
    contributing = tmp_path / "CONTRIBUTING.md"
    contributing.write_text("Rule 1: Always test.\nRule 2: Follow code style.", encoding="utf-8")

    code_file = tmp_path / "src.py"
    code_file.write_text("print('hello')", encoding="utf-8")

    run_git("add", ".")
    run_git("commit", "-m", "chore: initial commit")

    return tmp_path


@pytest.mark.asyncio
async def test_get_remote_info_upstream_priority(temp_git_repo: Path):
    forge, host, repo_path = await get_remote_info(cwd=str(temp_git_repo))
    # upstream takes precedence over origin
    assert forge == "gitlab"
    assert host == "code.videolan.org"
    assert repo_path == "videolan/vlc"


@pytest.mark.asyncio
async def test_get_current_branch(temp_git_repo: Path):
    import subprocess
    subprocess.run(["git", "checkout", "-b", "fix/27337-clamp"], cwd=temp_git_repo, check=True)

    branch = await get_current_branch(cwd=str(temp_git_repo))
    assert branch == "fix/27337-clamp"


@pytest.mark.asyncio
async def test_get_local_diff_staged_and_unstaged(temp_git_repo: Path):
    import subprocess

    # Staged change
    file1 = temp_git_repo / "staged.py"
    file1.write_text("# staged content\n", encoding="utf-8")
    subprocess.run(["git", "add", "staged.py"], cwd=temp_git_repo, check=True)

    # Unstaged change
    file2 = temp_git_repo / "src.py"
    file2.write_text("print('hello modified')", encoding="utf-8")

    diff_text, touched_files = await get_local_diff(cwd=str(temp_git_repo))
    assert "staged.py" in touched_files
    assert "src.py" in touched_files
    assert "diff --git" in diff_text
    assert "staged content" in diff_text
    assert "hello modified" in diff_text


@pytest.mark.asyncio
async def test_get_recent_commits_for_files(temp_git_repo: Path):
    commits = await get_recent_commits_for_files(["src.py"], count=5, cwd=str(temp_git_repo))
    assert len(commits) == 1
    assert "chore: initial commit" in commits[0]


@pytest.mark.asyncio
async def test_collect_repo_rules_excerpt(temp_git_repo: Path):
    rules = await collect_repo_rules_excerpt(cwd=str(temp_git_repo))
    assert "CONTRIBUTING.md" in rules
    assert "Rule 1: Always test." in rules


@pytest.mark.asyncio
async def test_gather_local_repo_context_with_intent_and_target_override(temp_git_repo: Path):
    # 1. Clean repo without intent -> needs_user_intent is True
    ctx_clean = await gather_local_repo_context(cwd=str(temp_git_repo))
    assert needs_user_intent(ctx_clean) is True

    # 2. Positional integer issue ID override ("#27337")
    ctx_issue = await gather_local_repo_context(cwd=str(temp_git_repo), target_override="#27337")
    assert ctx_issue.issue_number == 27337
    assert needs_user_intent(ctx_issue) is False

    # 3. Positional planned task description override
    ctx_intent = await gather_local_repo_context(
        cwd=str(temp_git_repo),
        target_override="add LRCLIB lyrics fetcher",
    )
    assert ctx_intent.user_intent == "add LRCLIB lyrics fetcher"
    assert needs_user_intent(ctx_intent) is False

    # 4. Positional URL override
    ctx_url = await gather_local_repo_context(
        cwd=str(temp_git_repo),
        target_override="https://code.videolan.org/videolan/vlc/-/issues/27337",
    )
    assert ctx_url.issue_number == 27337
    assert ctx_url.repo_path == "videolan/vlc"
