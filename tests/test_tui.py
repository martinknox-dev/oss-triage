"""Tests for zero-friction 3-pane Textual TUI dashboard using headless Pilot API."""

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch
import pytest
from textual.widgets import Input, TabbedContent

from oss_triage.llm.schemas import RepoContext, TriageReport
from oss_triage.tools.forge_api import ForgeAuthRequiredError
from oss_triage.tui.app import TriageApp
from oss_triage.tui.widgets.agent_pane import AgentPane
from oss_triage.tui.widgets.command_bar import CommandBar
from oss_triage.tui.widgets.diff_view import DiffView
from oss_triage.tui.widgets.header_bar import HeaderBar
from oss_triage.tui.widgets.trace_view import TraceView
from oss_triage.tui.widgets.verdict_view import VerdictView


@pytest.fixture
def mock_report():
    fixture_path = Path(__file__).parent / "fixtures" / "mock_report.json"
    with open(fixture_path, "r", encoding="utf-8") as f:
        return TriageReport.model_validate_json(f.read())


@pytest.fixture
def clean_repo():
    return RepoContext(
        forge="gitlab",
        host="code.videolan.org",
        repo_path="videolan/vlc",
        branch="main",
        touched_files=[],
        git_diff="",
        issue_number=None,
        user_intent=None,
    )


@pytest.mark.asyncio
async def test_tui_renders_mock_report(mock_report):
    app = TriageApp(mock_report=mock_report)
    async with app.run_test() as pilot:
        assert app.query_one(HeaderBar) is not None
        assert app.query_one(AgentPane) is not None
        assert app.query_one(VerdictView) is not None
        assert app.query_one(DiffView) is not None
        assert app.query_one(TraceView) is not None
        assert app.query_one(CommandBar) is not None

        header = app.query_one(HeaderBar)
        assert "videolan/vlc" in header.text_content
        assert "27337" in header.text_content

        verdict_view = app.query_one(VerdictView)
        assert "STOP" in verdict_view.text_content
        assert "Active collision" in verdict_view.text_content

        agent_pane = app.query_one(AgentPane)
        assert "dupe_agent" in agent_pane.text_content
        assert "claim_agent" in agent_pane.text_content
        assert "arch_agent" in agent_pane.text_content


@pytest.mark.asyncio
async def test_tui_clean_repo_intent_prompt(clean_repo):
    app = TriageApp(repo_context=clean_repo)
    async with app.run_test() as pilot:
        verdict_view = app.query_one(VerdictView)
        # Should render intent prompt on clean repo
        assert "What are you planning to work on?" in verdict_view.text_content

        # Submit intent
        intent_input = verdict_view.query_one("#intent-input", Input)
        intent_input.value = "fix seekbar tooltip clamping on Wayland"
        await intent_input.action_submit()
        await pilot.pause()

        assert app.repo_context.user_intent == "fix seekbar tooltip clamping on Wayland"


@pytest.mark.asyncio
async def test_tui_auth_required_inline_recovery(clean_repo):
    app = TriageApp(repo_context=clean_repo)
    async with app.run_test() as pilot:
        verdict_view = app.query_one(VerdictView)

        # Trigger auth required error view
        auth_err = ForgeAuthRequiredError(host="code.videolan.org", forge="gitlab", status_code=401)
        verdict_view.show_auth_recovery(auth_err)
        await pilot.pause()

        assert "Authentication required for code.videolan.org" in verdict_view.text_content

        # Submit PAT recovery
        pat_input = verdict_view.query_one("#pat-input", Input)
        pat_input.value = "glpat-secret-12345"
        await pat_input.action_submit()
        await pilot.pause()

        assert app.runtime_token == "glpat-secret-12345"
        assert app.repo_context.has_auth_token is True


@pytest.mark.asyncio
async def test_tui_tab_switching(mock_report):
    app = TriageApp(mock_report=mock_report)
    async with app.run_test() as pilot:
        tabs = app.query_one(TabbedContent)
        assert tabs.active == "tab-verdict"

        tabs.active = "tab-diff"
        await pilot.pause()
        assert tabs.active == "tab-diff"

        tabs.active = "tab-trace"
        await pilot.pause()
        assert tabs.active == "tab-trace"
