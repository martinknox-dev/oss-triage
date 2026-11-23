"""OpenAI-compatible tool registry and dispatcher for forge and git tools."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from oss_triage.llm.schemas import AgentEvent, AgentName, RepoContext
from oss_triage.tools.forge_api import ForgeAuthRequiredError, ForgeClient

TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "search_related_items",
            "description": "Search open and recent issues and pull/merge requests in the target repository by keyword or phrase.",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Keyword or phrase to search for in issue/PR titles and bodies.",
                    },
                    "state": {
                        "type": "string",
                        "enum": ["all", "open", "closed"],
                        "default": "all",
                        "description": "Filter by issue/PR state.",
                    },
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "fetch_issue_with_comments",
            "description": "Fetch details, assignees, and chronological comments (with computed comment age in days) for a specific issue number or iid.",
            "parameters": {
                "type": "object",
                "properties": {
                    "issue_number": {
                        "type": "integer",
                        "description": "Issue number (GitHub) or project-scoped iid (GitLab).",
                    },
                },
                "required": ["issue_number"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "find_file_collisions",
            "description": "Check if any files modified in the local working copy overlap with files changed in open pull requests or merge requests.",
            "parameters": {
                "type": "object",
                "properties": {},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_repo_file",
            "description": "Read contents of a specific file in the repository (e.g. CONTRIBUTING.md, linter config, or touched source file).",
            "parameters": {
                "type": "object",
                "properties": {
                    "relative_path": {
                        "type": "string",
                        "description": "Relative path to file within the repository root.",
                    },
                },
                "required": ["relative_path"],
            },
        },
    },
]


class ToolDispatcher:
    """Dispatches tool calls safely to ForgeClient and local filesystem."""

    def __init__(
        self,
        repo_context: RepoContext,
        forge_client: ForgeClient,
        base_path: Path | None = None,
        event_queue: asyncio.Queue[AgentEvent] | None = None,
        agent_name: AgentName = "dupe_agent",
    ) -> None:
        self.repo_context = repo_context
        self.forge_client = forge_client
        self.base_path = base_path or Path.cwd()
        self.event_queue = event_queue
        self.agent_name = agent_name

    async def _emit_event(self, message: str, tool_name: str) -> None:
        if self.event_queue is not None:
            await self.event_queue.put(
                AgentEvent(
                    agent=self.agent_name,
                    status="running",
                    message=message,
                    tool_name=tool_name,
                )
            )

    async def call_tool(self, name: str, arguments: dict[str, Any] | str) -> str:
        """Route tool call by name, propagate ForgeAuthRequiredError, and catch other exceptions."""
        await self._emit_event(f"Executing tool {name}...", tool_name=name)

        if isinstance(arguments, str):
            try:
                args = json.loads(arguments) if arguments.strip() else {}
            except Exception:
                args = {}
        else:
            args = arguments or {}

        try:
            if name == "find_file_collisions":
                return await self.find_file_collisions()
            elif name == "fetch_issue_with_comments":
                issue_num = int(args.get("issue_number", self.repo_context.issue_number or 0))
                return await self.fetch_issue_with_comments(issue_number=issue_num)
            elif name == "search_related_items":
                query = str(args.get("query", ""))
                state = str(args.get("state", "all"))
                return await self.search_related_items(query=query, state=state)
            elif name == "read_repo_file":
                rel_path = str(args.get("relative_path", ""))
                return await self.read_repo_file(relative_path=rel_path)
            else:
                return json.dumps({"error": f"Unknown tool: {name}"})
        except ForgeAuthRequiredError:
            # Re-raise so TUI can trigger just-in-time PAT recovery!
            raise
        except Exception as e:
            return json.dumps({"error": str(e)})

    async def find_file_collisions(self) -> str:
        """Check for overlapping file paths against open PRs/MRs."""
        collisions = await self.forge_client.find_file_collisions(
            forge=self.repo_context.forge,
            host=self.repo_context.host,
            repo_path=self.repo_context.repo_path,
            touched_files=self.repo_context.touched_files,
        )
        return json.dumps([c.model_dump() for c in collisions])

    async def fetch_issue_with_comments(self, issue_number: int) -> str:
        """Fetch issue details and chronological comments."""
        if not issue_number:
            return json.dumps({"error": "No issue number provided or found in context"})
        res = await self.forge_client.fetch_issue_with_comments(
            forge=self.repo_context.forge,
            host=self.repo_context.host,
            repo_path=self.repo_context.repo_path,
            issue_number=issue_number,
        )
        return json.dumps(res)

    async def search_related_items(self, query: str, state: str = "all") -> str:
        """Search issues and PRs matching query."""
        res = await self.forge_client.search_related_items(
            forge=self.repo_context.forge,
            host=self.repo_context.host,
            repo_path=self.repo_context.repo_path,
            query=query,
        )
        return json.dumps(res)

    async def read_repo_file(self, relative_path: str) -> str:
        """Safely read repo file with path traversal check."""
        clean_rel = relative_path.strip().lstrip("/")
        resolved_base = self.base_path.resolve()
        target_path = (self.base_path / clean_rel).resolve()

        if resolved_base not in target_path.parents and target_path != resolved_base:
            return json.dumps({"error": f"Path traversal detected: {relative_path}"})

        if not target_path.is_file():
            return json.dumps({"error": f"File not found: {clean_rel}"})

        try:
            content = target_path.read_text(encoding="utf-8", errors="replace")
            if len(content) > 8000:
                content = content[:8000] + "\n... [truncated at 8000 chars]"
            return json.dumps({"path": clean_rel, "content": content})
        except Exception as e:
            return json.dumps({"error": f"Could not read file: {e}"})
