"""Comment claim and assignment triage agent."""

from __future__ import annotations

import asyncio
import json
import re

from litellm import Router

from oss_triage.llm.prompts import CLAIM_AGENT_PROMPT
from oss_triage.llm.router import run_agent_loop
from oss_triage.llm.schemas import AgentEvent, AgentFinding, ClaimFinding, EvidenceLink, RepoContext
from oss_triage.tools.forge_api import ForgeClient
from oss_triage.tools.registry import TOOL_SCHEMAS, ToolDispatcher


async def run_claim_agent(
    repo_context: RepoContext,
    router: Router,
    forge_client: ForgeClient,
    event_queue: asyncio.Queue[AgentEvent] | None = None,
) -> AgentFinding:
    """Run claim triage agent with deterministic temporal calculation."""
    claim_finding: ClaimFinding | None = None
    issue_data: dict = {}

    # Deterministic Pre-Seeding: fetch issue and comments if issue number known
    if repo_context.issue_number:
        try:
            issue_data = await forge_client.fetch_issue_with_comments(
                forge=repo_context.forge,
                host=repo_context.host,
                repo_path=repo_context.repo_path,
                issue_number=repo_context.issue_number,
            )
        except Exception:
            issue_data = {}

    # Deterministic claim rules calculation
    if issue_data:
        assignees = issue_data.get("assignees", [])
        comments = issue_data.get("comments", [])
        if assignees:
            claim_finding = ClaimFinding(
                is_claimed=True,
                is_stale=False,
                claimant=assignees[0],
                comment_age_days=0,
                evidence_url=issue_data.get("url"),
            )
        else:
            claim_keywords = re.compile(r"\b(claim|take|work(?:ing)? on|dibs|pick up)\b", re.IGNORECASE)
            for comment in reversed(comments):
                body = comment.get("body", "")
                if claim_keywords.search(body):
                    age = comment.get("comment_age_days")
                    is_stale = age is not None and age > 21
                    claim_finding = ClaimFinding(
                        is_claimed=True,
                        is_stale=is_stale,
                        claimant=comment.get("author"),
                        comment_age_days=age,
                        evidence_url=comment.get("url"),
                    )
                    break

    user_prompt = (
        f"Repository: {repo_context.host}/{repo_context.repo_path}\n"
        f"Target Issue Number: {repo_context.issue_number}\n"
        f"Issue Details: {json.dumps(issue_data, indent=2) if issue_data else 'No issue details available'}\n"
        f"Deterministic Pre-Computed Claim Finding: {claim_finding.model_dump_json() if claim_finding else 'None'}\n\n"
        "Evaluate whether this issue is actively claimed (STOP), stale (>21 days without activity, CAUTION), or open for contribution (GO)."
    )

    dispatcher = ToolDispatcher(
        repo_context=repo_context,
        forge_client=forge_client,
        event_queue=event_queue,
        agent_name="claim_agent",
    )

    messages = [
        {"role": "system", "content": CLAIM_AGENT_PROMPT},
        {"role": "user", "content": user_prompt},
    ]

    finding, _ = await run_agent_loop(
        router=router,
        messages=messages,
        tools=TOOL_SCHEMAS,
        dispatcher=dispatcher,
        event_queue=event_queue,
        agent_name="claim_agent",
    )

    # Enforce deterministic claim finding if pre-computed
    if claim_finding:
        finding.claim_finding = claim_finding
        if claim_finding.is_claimed and not claim_finding.is_stale:
            finding.verdict = "STOP"
        elif claim_finding.is_claimed and claim_finding.is_stale:
            if finding.verdict != "STOP":
                finding.verdict = "CAUTION"

    return finding
