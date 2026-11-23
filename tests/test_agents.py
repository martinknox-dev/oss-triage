"""Tests for multi-agent execution, deterministic pre-seeding, user_intent, and orchestrator."""

import asyncio
from datetime import datetime, timezone
import json
from unittest.mock import AsyncMock, MagicMock
import pytest

from oss_triage.agents.arch_agent import run_arch_agent
from oss_triage.agents.claim_agent import run_claim_agent
from oss_triage.agents.dupe_agent import run_dupe_agent
from oss_triage.agents.orchestrator import Orchestrator
from oss_triage.llm.schemas import (
    AgentFinding,
    ClaimFinding,
    EvidenceLink,
    FileCollision,
    RepoContext,
)


@pytest.fixture
def sample_repo_context():
    return RepoContext(
        forge="gitlab",
        host="code.videolan.org",
        repo_path="videolan/vlc",
        branch="fix/27337-tooltip-clamp",
        issue_number=27337,
        touched_files=["modules/gui/qt/dialogs/extended.hpp"],
        git_diff="diff --git a/file b/file\n+code",
        recent_file_commits=["a1b2c3d qt: clamp"],
        repo_rules_excerpt="CONTRIBUTING: Follow Qt style",
        has_auth_token=True,
    )


@pytest.fixture
def clean_repo_with_intent():
    return RepoContext(
        forge="github",
        host="github.com",
        repo_path="psf/requests",
        branch="main",
        user_intent="Add LRCLIB lyrics fetcher support",
        touched_files=[],
        git_diff="",
        recent_file_commits=["feat: initial setup"],
        repo_rules_excerpt="CONTRIBUTING: Run pytest before submitting PR.",
        has_auth_token=False,
    )


@pytest.mark.asyncio
async def test_dupe_agent_preseeds_file_collisions(sample_repo_context):
    mock_forge = MagicMock()
    collision = FileCollision(
        pr_mr_number=10656,
        title="qt: clamp",
        url="https://code.videolan.org/videolan/vlc/-/merge_requests/10656",
        author="chub",
        overlapping_files=["modules/gui/qt/dialogs/extended.hpp"],
    )
    mock_forge.find_file_collisions = AsyncMock(return_value=[collision])

    mock_finding = AgentFinding(
        agent="dupe_agent",
        verdict="STOP",
        confidence=0.95,
        summary="Exact collision with MR !10656",
        file_collisions=[collision],
    )

    with pytest.MonkeyPatch.context() as m:
        m.setattr(
            "oss_triage.agents.dupe_agent.run_agent_loop",
            AsyncMock(return_value=(mock_finding, "deepseek-v3")),
        )
        finding = await run_dupe_agent(sample_repo_context, MagicMock(), mock_forge)
        assert finding.verdict == "STOP"
        assert len(finding.file_collisions) == 1
        assert finding.file_collisions[0].pr_mr_number == 10656


@pytest.mark.asyncio
async def test_dupe_agent_runs_with_user_intent_only(clean_repo_with_intent):
    mock_finding = AgentFinding(
        agent="dupe_agent",
        verdict="GO",
        confidence=0.88,
        summary="No existing issues or PRs mention LRCLIB lyrics fetcher",
    )

    with pytest.MonkeyPatch.context() as m:
        mock_loop = AsyncMock(return_value=(mock_finding, "deepseek-v3"))
        m.setattr("oss_triage.agents.dupe_agent.run_agent_loop", mock_loop)

        finding = await run_dupe_agent(clean_repo_with_intent, MagicMock(), MagicMock())
        assert finding.verdict == "GO"
        # Verify user prompt contained the planned user_intent
        call_args = mock_loop.call_args[1]
        user_msg = next(msg["content"] for msg in call_args["messages"] if msg["role"] == "user")
        assert "LRCLIB lyrics fetcher" in user_msg


@pytest.mark.asyncio
async def test_claim_agent_temporal_rules(sample_repo_context):
    mock_forge = MagicMock()
    mock_forge.fetch_issue_with_comments = AsyncMock(
        return_value={
            "number": 27337,
            "title": "Tooltip position unclamped",
            "url": "https://code.videolan.org/videolan/vlc/-/issues/27337",
            "state": "opened",
            "author": "reporter",
            "assignees": ["jbk"],
            "comments": [
                {
                    "author": "jbk",
                    "body": "I claim this issue",
                    "comment_age_days": 4,
                    "url": "https://code.videolan.org/videolan/vlc/-/issues/27337#note_1",
                }
            ],
        }
    )

    mock_finding = AgentFinding(
        agent="claim_agent",
        verdict="STOP",
        confidence=0.9,
        summary="Active claim by @jbk",
        claim_finding=ClaimFinding(
            is_claimed=True,
            is_stale=False,
            claimant="jbk",
            comment_age_days=4,
        ),
    )

    with pytest.MonkeyPatch.context() as m:
        m.setattr(
            "oss_triage.agents.claim_agent.run_agent_loop",
            AsyncMock(return_value=(mock_finding, "deepseek-v3")),
        )
        finding = await run_claim_agent(sample_repo_context, MagicMock(), mock_forge)
        assert finding.verdict == "STOP"
        assert finding.claim_finding is not None
        assert finding.claim_finding.is_claimed is True
        assert finding.claim_finding.is_stale is False


@pytest.mark.asyncio
async def test_orchestrator_deterministic_verdict_rollup(sample_repo_context):
    mock_dupe = AgentFinding(
        agent="dupe_agent",
        verdict="STOP",
        confidence=0.95,
        summary="Collision with MR !10656",
    )
    mock_claim = AgentFinding(
        agent="claim_agent",
        verdict="CAUTION",
        confidence=0.7,
        summary="Old stale claim",
    )
    mock_arch = AgentFinding(
        agent="arch_agent",
        verdict="GO",
        confidence=0.9,
        summary="Coding style matches",
    )

    with pytest.MonkeyPatch.context() as m:
        m.setattr("oss_triage.agents.orchestrator.run_dupe_agent", AsyncMock(return_value=mock_dupe))
        m.setattr("oss_triage.agents.orchestrator.run_claim_agent", AsyncMock(return_value=mock_claim))
        m.setattr("oss_triage.agents.orchestrator.run_arch_agent", AsyncMock(return_value=mock_arch))

        orchestrator = Orchestrator(router=MagicMock(), forge_client=MagicMock())
        report = await orchestrator.triage(sample_repo_context)

        # Since dupe_agent is STOP, overall verdict must be STOP
        assert report.final_verdict == "STOP"
        assert len(report.findings) == 3
        assert report.repo.issue_number == 27337
        assert report.elapsed_seconds >= 0.0
