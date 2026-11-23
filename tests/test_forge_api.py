"""Tests for forge_api.py using httpx.MockTransport."""

import json
from datetime import datetime, timezone, timedelta
import pytest
import httpx

from oss_triage.tools.forge_api import ForgeClient
from oss_triage.llm.schemas import FileCollision


@pytest.mark.asyncio
async def test_token_resolution(monkeypatch):
    client = ForgeClient()

    # 1. Runtime PAT override
    token = await client.resolve_token("github", "github.com", runtime_token="custom_pat_123")
    assert token == "custom_pat_123"

    # 2. Env var GITHUB_TOKEN
    monkeypatch.setenv("GITHUB_TOKEN", "env_github_token")
    token = await client.resolve_token("github", "github.com")
    assert token == "env_github_token"

    # 3. Env var GITLAB_TOKEN
    monkeypatch.setenv("GITLAB_TOKEN", "env_gitlab_token")
    token = await client.resolve_token("gitlab", "code.videolan.org")
    assert token == "env_gitlab_token"

    # 4. CLI resolution mock
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("GITLAB_TOKEN", raising=False)

    async def mock_run_cmd(cmd: list[str]):
        if cmd[0] == "gh":
            return 0, "gh_cli_token_abc\n", ""
        if cmd[0] == "glab":
            return 0, "glab_cli_token_xyz\n", ""
        return 1, "", "not found"

    monkeypatch.setattr("oss_triage.tools.forge_api._run_subprocess", mock_run_cmd)

    token_gh = await client.resolve_token("github", "github.com")
    assert token_gh == "gh_cli_token_abc"

    token_gl = await client.resolve_token("gitlab", "gitlab.com")
    assert token_gl == "glab_cli_token_xyz"


@pytest.mark.asyncio
async def test_find_file_collisions_github():
    # Mock GitHub PRs and files
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "/repos/owner/repo/pulls?" in url:
            prs = [
                {
                    "number": 101,
                    "title": "Fix widget layout",
                    "html_url": "https://github.com/owner/repo/pull/101",
                    "user": {"login": "alice"},
                }
            ]
            return httpx.Response(200, json=prs)
        elif "/repos/owner/repo/pulls/101/files" in url:
            files = [
                {"filename": "src/widget.py"},
                {"filename": "README.md"},
            ]
            return httpx.Response(200, json=files)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    client = ForgeClient(transport=transport, token="test_token")

    collisions = await client.find_file_collisions(
        forge="github",
        host="github.com",
        repo_path="owner/repo",
        touched_files=["src/widget.py", "docs/index.md"],
    )

    assert len(collisions) == 1
    assert collisions[0].pr_mr_number == 101
    assert collisions[0].title == "Fix widget layout"
    assert collisions[0].author == "alice"
    assert collisions[0].overlapping_files == ["src/widget.py"]


@pytest.mark.asyncio
async def test_find_file_collisions_gitlab_url_encoding_and_iid():
    requested_urls = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        requested_urls.append(url)
        # Note URL-encoded repo path videolan%2Fvlc
        if "/api/v4/projects/videolan%2Fvlc/merge_requests?" in url:
            mrs = [
                {
                    "iid": 10656,
                    "title": "qt: fix tooltip position clamping",
                    "web_url": "https://code.videolan.org/videolan/vlc/-/merge_requests/10656",
                    "author": {"username": "chub"},
                }
            ]
            return httpx.Response(200, json=mrs)
        elif "/api/v4/projects/videolan%2Fvlc/merge_requests/10656/diffs" in url:
            diffs = [
                {
                    "new_path": "modules/gui/qt/components/extended_panels.cpp",
                    "old_path": "modules/gui/qt/components/extended_panels.cpp",
                }
            ]
            return httpx.Response(200, json=diffs)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    client = ForgeClient(transport=transport, token="test_gl_token")

    collisions = await client.find_file_collisions(
        forge="gitlab",
        host="code.videolan.org",
        repo_path="videolan/vlc",
        touched_files=["modules/gui/qt/components/extended_panels.cpp"],
    )

    # Verify project-scoped iid and URL encoding were used in requests
    assert any("videolan%2Fvlc" in u for u in requested_urls)
    assert any("/merge_requests/10656/diffs" in u for u in requested_urls)

    assert len(collisions) == 1
    assert collisions[0].pr_mr_number == 10656
    assert collisions[0].title == "qt: fix tooltip position clamping"
    assert collisions[0].author == "chub"
    assert collisions[0].overlapping_files == ["modules/gui/qt/components/extended_panels.cpp"]


@pytest.mark.asyncio
async def test_fetch_issue_with_comments_github():
    four_days_ago = (datetime.now(timezone.utc) - timedelta(days=4)).isoformat()

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "/repos/psf/requests/issues/5000/comments" in url:
            comments = [
                {
                    "id": 999,
                    "user": {"login": "bob"},
                    "body": "I am working on this claim.",
                    "created_at": four_days_ago,
                    "html_url": "https://github.com/psf/requests/issues/5000#issuecomment-999",
                }
            ]
            return httpx.Response(200, json=comments)
        elif "/repos/psf/requests/issues/5000" in url:
            issue = {
                "number": 5000,
                "title": "Connection leak on redirect",
                "html_url": "https://github.com/psf/requests/issues/5000",
                "state": "open",
                "user": {"login": "charlie"},
                "assignees": [{"login": "bob"}],
                "body": "Detailed description of bug.",
                "created_at": four_days_ago,
                "updated_at": four_days_ago,
            }
            return httpx.Response(200, json=issue)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    client = ForgeClient(transport=transport)

    issue_data = await client.fetch_issue_with_comments(
        forge="github",
        host="github.com",
        repo_path="psf/requests",
        issue_number=5000,
    )

    assert issue_data["number"] == 5000
    assert issue_data["title"] == "Connection leak on redirect"
    assert issue_data["assignees"] == ["bob"]
    assert len(issue_data["comments"]) == 1
    comment = issue_data["comments"][0]
    assert comment["author"] == "bob"
    assert comment["comment_age_days"] == 4
    assert "working on this claim" in comment["body"]


@pytest.mark.asyncio
async def test_fetch_issue_with_comments_gitlab():
    two_days_ago = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "/api/v4/projects/videolan%2Fvlc/issues/27337/notes" in url:
            notes = [
                {
                    "id": 402123,
                    "author": {"username": "jbk"},
                    "body": "Taking this for 4.0 release",
                    "created_at": two_days_ago,
                }
            ]
            return httpx.Response(200, json=notes)
        elif "/api/v4/projects/videolan%2Fvlc/issues/27337" in url:
            issue = {
                "iid": 27337,
                "title": "Tooltip position unclamped",
                "web_url": "https://code.videolan.org/videolan/vlc/-/issues/27337",
                "state": "opened",
                "author": {"username": "reporter"},
                "assignees": [{"username": "jbk"}],
                "description": "Tooltip jumps offscreen",
                "created_at": two_days_ago,
                "updated_at": two_days_ago,
            }
            return httpx.Response(200, json=issue)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    client = ForgeClient(transport=transport)

    issue_data = await client.fetch_issue_with_comments(
        forge="gitlab",
        host="code.videolan.org",
        repo_path="videolan/vlc",
        issue_number=27337,
    )

    assert issue_data["number"] == 27337
    assert issue_data["title"] == "Tooltip position unclamped"
    assert issue_data["assignees"] == ["jbk"]
    assert len(issue_data["comments"]) == 1
    note = issue_data["comments"][0]
    assert note["author"] == "jbk"
    assert note["comment_age_days"] == 2
    assert "Taking this for 4.0 release" in note["body"]


@pytest.mark.asyncio
async def test_search_related_items_github_and_gitlab():
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "github.com" in url:
            return httpx.Response(
                200,
                json=[
                    {
                        "number": 88,
                        "title": "Tooltip crash on multi-monitor",
                        "html_url": "https://github.com/owner/repo/issues/88",
                        "state": "open",
                        "updated_at": datetime.now(timezone.utc).isoformat(),
                    }
                ],
            )
        elif "code.videolan.org" in url:
            return httpx.Response(
                200,
                json=[
                    {
                        "iid": 27337,
                        "title": "Tooltip position unclamped",
                        "web_url": "https://code.videolan.org/videolan/vlc/-/issues/27337",
                        "state": "opened",
                        "updated_at": datetime.now(timezone.utc).isoformat(),
                    }
                ],
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    client = ForgeClient(transport=transport)

    items_gh = await client.search_related_items("github", "github.com", "owner/repo", query="tooltip")
    assert len(items_gh) == 1
    assert items_gh[0]["number"] == 88
    assert "tooltip" in items_gh[0]["title"].lower()

    items_gl = await client.search_related_items("gitlab", "code.videolan.org", "videolan/vlc", query="tooltip")
    assert len(items_gl) == 1
    assert items_gl[0]["number"] == 27337
    assert "tooltip" in items_gl[0]["title"].lower()
