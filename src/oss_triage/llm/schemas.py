from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal
from pydantic import BaseModel, Field

VerdictLevel = Literal["GO", "CAUTION", "STOP"]
ForgeType = Literal["github", "gitlab"]
AgentName = Literal["dupe_agent", "claim_agent", "arch_agent"]
AgentStatus = Literal["queued", "running", "done", "error"]


class RepoContext(BaseModel):
    forge: ForgeType
    host: str  # e.g., "github.com" or "code.videolan.org"
    repo_path: str  # e.g., "videolan/vlc"
    branch: str
    issue_number: int | None = None
    user_intent: str | None = None  # Planned task or feature description
    touched_files: list[str] = Field(default_factory=list)
    git_diff: str = ""
    recent_file_commits: list[str] = Field(default_factory=list)
    repo_rules_excerpt: str = ""  # CONTRIBUTING.md + nearest linter/build configs
    has_auth_token: bool = False


class EvidenceLink(BaseModel):
    title: str
    url: str
    kind: Literal["issue", "pr_mr", "comment", "rule"]
    detail: str


class FileCollision(BaseModel):
    pr_mr_number: int
    title: str
    url: str
    author: str
    overlapping_files: list[str]


class ClaimFinding(BaseModel):
    is_claimed: bool
    is_stale: bool = False
    claimant: str | None = None
    comment_age_days: int | None = None
    linked_pr_mr_url: str | None = None
    evidence_url: str | None = None


class AgentFinding(BaseModel):
    agent: AgentName
    verdict: VerdictLevel
    confidence: float = Field(ge=0.0, le=1.0)
    summary: str
    evidence: list[EvidenceLink] = Field(default_factory=list)
    file_collisions: list[FileCollision] = Field(default_factory=list)
    claim_finding: ClaimFinding | None = None


class TriageReport(BaseModel):
    repo: RepoContext
    final_verdict: VerdictLevel
    headline: str
    findings: list[AgentFinding]
    recommended_next_step: str
    model_used: str
    elapsed_seconds: float


class AgentEvent(BaseModel):
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    agent: AgentName
    status: AgentStatus
    message: str
    tool_name: str | None = None
