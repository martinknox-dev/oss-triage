"""Tests for llm/schemas.py data models and mock report fixture."""

import json
from pathlib import Path
import pytest
from pydantic import ValidationError

from oss_triage.llm.schemas import (
    AgentEvent,
    AgentFinding,
    AgentName,
    AgentStatus,
    ClaimFinding,
    EvidenceLink,
    FileCollision,
    ForgeType,
    RepoContext,
    TriageReport,
    VerdictLevel,
)


def test_triage_report_from_mock_fixture():
    fixture_path = Path(__file__).parent / "fixtures" / "mock_report.json"
    assert fixture_path.exists(), f"Mock fixture not found at {fixture_path}"

    with open(fixture_path, "r", encoding="utf-8") as f:
        data_str = f.read()

    report = TriageReport.model_validate_json(data_str)

    # Validate overall report requirements
    assert report.final_verdict == "STOP"
    assert report.repo.forge == "gitlab"
    assert report.repo.host == "code.videolan.org"
    assert report.repo.repo_path == "videolan/vlc"
    assert report.repo.issue_number == 27337
    assert len(report.repo.touched_files) > 0
    assert report.repo.has_auth_token is True

    # Validate agent findings
    findings_by_agent = {f.agent: f for f in report.findings}
    assert "dupe_agent" in findings_by_agent
    assert "claim_agent" in findings_by_agent
    assert "arch_agent" in findings_by_agent

    # Validate collision details
    dupe_finding = findings_by_agent["dupe_agent"]
    assert len(dupe_finding.file_collisions) > 0
    collision = dupe_finding.file_collisions[0]
    assert collision.pr_mr_number > 0
    assert len(collision.overlapping_files) > 0
    assert collision.author != ""

    # Validate claim details
    claim_finding = findings_by_agent["claim_agent"]
    assert claim_finding.claim_finding is not None
    assert claim_finding.claim_finding.is_claimed is True
    assert claim_finding.claim_finding.is_stale is False
    assert claim_finding.claim_finding.comment_age_days is not None
    assert claim_finding.claim_finding.comment_age_days <= 14

    # Validate evidence links
    all_evidence = [e for f in report.findings for e in f.evidence]
    assert len(all_evidence) > 0
    assert any(e.kind == "pr_mr" for e in all_evidence)


def test_repo_context_user_intent():
    ctx = RepoContext(
        forge="github",
        host="github.com",
        repo_path="owner/repo",
        branch="main",
        user_intent="Add LRCLIB lyrics provider support",
    )
    assert ctx.user_intent == "Add LRCLIB lyrics provider support"
    assert ctx.touched_files == []
    assert ctx.issue_number is None


def test_agent_event_schema():
    event = AgentEvent(
        agent="dupe_agent",
        status="running",
        message="Scanning open MRs for overlapping files",
        tool_name="find_file_collisions",
    )
    assert event.agent == "dupe_agent"
    assert event.status == "running"
    assert event.tool_name == "find_file_collisions"


def test_confidence_validation():
    # Confidence must be between 0.0 and 1.0
    with pytest.raises(ValidationError):
        AgentFinding(
            agent="dupe_agent",
            verdict="GO",
            confidence=1.5,
            summary="Invalid confidence",
        )
