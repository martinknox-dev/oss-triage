"""Tests for tools/registry.py ToolDispatcher and tool schemas."""

import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock
import pytest

from oss_triage.llm.schemas import FileCollision, RepoContext
from oss_triage.tools.forge_api import ForgeAuthRequiredError
from oss_triage.tools.registry import TOOL_SCHEMAS, ToolDispatcher


def test_tool_schemas_structure():
    assert len(TOOL_SCHEMAS) >= 4
    names = [s["function"]["name"] for s in TOOL_SCHEMAS]
    assert "search_related_items" in names
    assert "fetch_issue_with_comments" in names
    assert "find_file_collisions" in names
    assert "read_repo_file" in names


@pytest.fixture
def mock_repo_context():
    return RepoContext(
        forge="gitlab",
        host="code.videolan.org",
        repo_path="videolan/vlc",
        branch="fix/27337-clamp",
        issue_number=27337,
        touched_files=["modules/gui/qt/dialogs/extended.hpp"],
    )


@pytest.mark.asyncio
async def test_dispatcher_read_repo_file_safe_and_traversal(mock_repo_context, tmp_path: Path):
    safe_file = tmp_path / "README.md"
    safe_file.write_text("# VLC Media Player", encoding="utf-8")

    dispatcher = ToolDispatcher(
        repo_context=mock_repo_context,
        forge_client=MagicMock(),
        base_path=tmp_path,
    )

    # 1. Read existing safe file
    res = await dispatcher.call_tool("read_repo_file", {"relative_path": "README.md"})
    assert "VLC Media Player" in res

    # 2. Block path traversal
    traversal_res = await dispatcher.call_tool("read_repo_file", {"relative_path": "../../secret.txt"})
    assert "error" in traversal_res
    assert "Path traversal detected" in traversal_res

    # 3. Non-existent file
    missing_res = await dispatcher.call_tool("read_repo_file", {"relative_path": "nonexistent.cpp"})
    assert "error" in missing_res


@pytest.mark.asyncio
async def test_dispatcher_find_file_collisions(mock_repo_context):
    mock_forge = MagicMock()
    mock_forge.find_file_collisions = AsyncMock(
        return_value=[
            FileCollision(
                pr_mr_number=10656,
                title="qt: clamp",
                url="https://code.videolan.org/videolan/vlc/-/merge_requests/10656",
                author="chub",
                overlapping_files=["modules/gui/qt/dialogs/extended.hpp"],
            )
        ]
    )

    dispatcher = ToolDispatcher(
        repo_context=mock_repo_context,
        forge_client=mock_forge,
    )

    res = await dispatcher.call_tool("find_file_collisions", "{}")
    data = json.loads(res)
    assert len(data) == 1
    assert data[0]["pr_mr_number"] == 10656


@pytest.mark.asyncio
async def test_dispatcher_error_encapsulation_non_auth(mock_repo_context):
    mock_forge = MagicMock()
    mock_forge.fetch_issue_with_comments = AsyncMock(side_effect=RuntimeError("Connection reset by peer"))

    dispatcher = ToolDispatcher(
        repo_context=mock_repo_context,
        forge_client=mock_forge,
    )

    res = await dispatcher.call_tool("fetch_issue_with_comments", {"issue_number": 27337})
    data = json.loads(res)
    assert "error" in data
    assert "Connection reset by peer" in data["error"]


@pytest.mark.asyncio
async def test_dispatcher_propagates_forge_auth_required(mock_repo_context):
    mock_forge = MagicMock()
    mock_forge.find_file_collisions = AsyncMock(
        side_effect=ForgeAuthRequiredError(host="code.videolan.org", forge="gitlab", status_code=401)
    )

    dispatcher = ToolDispatcher(
        repo_context=mock_repo_context,
        forge_client=mock_forge,
    )

    # Must propagate ForgeAuthRequiredError so TUI can prompt for PAT
    with pytest.raises(ForgeAuthRequiredError) as exc_info:
        await dispatcher.call_tool("find_file_collisions", "{}")

    assert exc_info.value.status_code == 401
    assert exc_info.value.host == "code.videolan.org"
