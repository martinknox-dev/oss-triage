"""Duplicate issue and PR collision detection agent."""

from __future__ import annotations

import asyncio
import json

from litellm import Router

from oss_triage.llm.prompts import DUPE_AGENT_PROMPT
from oss_triage.llm.router import run_agent_loop
from oss_triage.llm.schemas import AgentEvent, AgentFinding, FileCollision, RepoContext
from oss_triage.tools.forge_api import ForgeClient
from oss_triage.tools.registry import TOOL_SCHEMAS, ToolDispatcher


async def run_dupe_agent(
    repo_context: RepoContext,
    router: Router,
    forge_client: ForgeClient,
    event_queue: asyncio.Queue[AgentEvent] | None = None,
) -> AgentFinding:
    """Run duplicate and file collision triage agent with deterministic pre-seeding."""
    collisions: list[FileCollision] = []
    if repo_context.touched_files:
        try:
            collisions = await forge_client.find_file_collisions(
                forge=repo_context.forge,
                host=repo_context.host,
                repo_path=repo_context.repo_path,
                touched_files=repo_context.touched_files,
            )
        except Exception:
            collisions = []

    collision_text = (
        json.dumps([c.model_dump() for c in collisions], indent=2)
        if collisions
        else "No direct file collisions detected."
    )

    intent_str = f"Planned User Intent: {repo_context.user_intent}\n" if repo_context.user_intent else ""

    user_prompt = (
        f"Repository: {repo_context.host}/{repo_context.repo_path}\n"
        f"Branch: {repo_context.branch}\n"
        f"Target Issue Number: {repo_context.issue_number}\n"
        f"{intent_str}"
        f"Touched Files: {repo_context.touched_files}\n\n"
        f"Deterministic File Collision Pre-Check:\n{collision_text}\n\n"
        "Analyze whether active open PRs/MRs or duplicate issues collide with this work. "
        "Use tools if you need to search related items."
    )

    dispatcher = ToolDispatcher(
        repo_context=repo_context,
        forge_client=forge_client,
        event_queue=event_queue,
        agent_name="dupe_agent",
    )

    messages = [
        {"role": "system", "content": DUPE_AGENT_PROMPT},
        {"role": "user", "content": user_prompt},
    ]

    finding, _ = await run_agent_loop(
        router=router,
        messages=messages,
        tools=TOOL_SCHEMAS,
        dispatcher=dispatcher,
        event_queue=event_queue,
        agent_name="dupe_agent",
    )

    if collisions and not finding.file_collisions:
        finding.file_collisions = collisions
        if finding.verdict != "STOP":
            finding.verdict = "STOP"

    return finding
