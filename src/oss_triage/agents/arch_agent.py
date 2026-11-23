"""Architectural and style consistency agent."""

from __future__ import annotations

import asyncio

from litellm import Router

from oss_triage.llm.prompts import ARCH_AGENT_PROMPT
from oss_triage.llm.router import run_agent_loop
from oss_triage.llm.schemas import AgentEvent, AgentFinding, RepoContext
from oss_triage.tools.forge_api import ForgeClient
from oss_triage.tools.registry import TOOL_SCHEMAS, ToolDispatcher


async def run_arch_agent(
    repo_context: RepoContext,
    router: Router,
    forge_client: ForgeClient,
    event_queue: asyncio.Queue[AgentEvent] | None = None,
) -> AgentFinding:
    """Run architectural consistency and coding conventions agent."""
    diff_or_intent = (
        f"Local Git Diff:\n{repo_context.git_diff}"
        if repo_context.git_diff.strip()
        else f"Planned Intent (No code written yet):\n{repo_context.user_intent or 'No diff or intent provided'}"
    )

    user_prompt = (
        f"Repository: {repo_context.host}/{repo_context.repo_path}\n"
        f"Branch: {repo_context.branch}\n"
        f"Touched Files: {repo_context.touched_files}\n"
        f"Recent File Commits Conventions:\n{chr(10).join(repo_context.recent_file_commits)}\n\n"
        f"Repository Rules and Configs:\n{repo_context.repo_rules_excerpt}\n\n"
        f"{diff_or_intent}\n\n"
        "Audit the local diff or planned intent against repository standards and conventions."
    )

    dispatcher = ToolDispatcher(
        repo_context=repo_context,
        forge_client=forge_client,
        event_queue=event_queue,
        agent_name="arch_agent",
    )

    messages = [
        {"role": "system", "content": ARCH_AGENT_PROMPT},
        {"role": "user", "content": user_prompt},
    ]

    finding, _ = await run_agent_loop(
        router=router,
        messages=messages,
        tools=TOOL_SCHEMAS,
        dispatcher=dispatcher,
        event_queue=event_queue,
        agent_name="arch_agent",
    )

    return finding
