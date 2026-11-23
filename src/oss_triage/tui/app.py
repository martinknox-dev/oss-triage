"""Textual App implementation for oss-triage."""

from __future__ import annotations

import asyncio
from pathlib import Path

from textual import work
from textual.app import App, ComposeResult
from textual.containers import Container, Horizontal
from textual.widgets import TabbedContent, TabPane

from oss_triage.agents.orchestrator import Orchestrator
from oss_triage.llm.schemas import AgentEvent, RepoContext, TriageReport
from oss_triage.tools.forge_api import ForgeAuthRequiredError, ForgeClient
from oss_triage.tools.local_git import gather_local_repo_context, needs_user_intent, parse_forge_url
from oss_triage.tui.widgets.agent_pane import AgentPane
from oss_triage.tui.widgets.command_bar import CommandBar
from oss_triage.tui.widgets.diff_view import DiffView
from oss_triage.tui.widgets.header_bar import HeaderBar
from oss_triage.tui.widgets.trace_view import TraceView
from oss_triage.tui.widgets.verdict_view import VerdictView


class TriageApp(App):
    """oss-triage zero-friction mission control dashboard."""

    CSS_PATH = "styles.tcss"

    def __init__(
        self,
        repo_context: RepoContext | None = None,
        mock_report: TriageReport | None = None,
        runtime_token: str | None = None,
        **kwargs,
    ) -> None:
        super().__init__(**kwargs)
        self.repo_context = repo_context or (mock_report.repo if mock_report else None)
        self.mock_report = mock_report
        self.runtime_token = runtime_token
        self.target_override: str | None = None
        self.event_queue: asyncio.Queue[AgentEvent] = asyncio.Queue()

    def compose(self) -> ComposeResult:
        yield HeaderBar(repo=self.repo_context, id="header-bar")
        with Horizontal(id="main-container"):
            yield AgentPane(id="agent-pane")
            with TabbedContent(initial="tab-verdict"):
                with TabPane("Verdict", id="tab-verdict"):
                    yield VerdictView(report=self.mock_report, repo=self.repo_context, id="verdict-view")
                with TabPane("Diff & Rules", id="tab-diff"):
                    yield DiffView(repo=self.repo_context, id="diff-view")
                with TabPane("Trace Log", id="tab-trace"):
                    yield TraceView(id="trace-view")
        yield CommandBar(id="command-bar")

    async def on_mount(self) -> None:
        """Start event draining worker and trigger triage run if ready."""
        self.drain_events()
        if self.mock_report:
            self.load_report(self.mock_report)
            return

        if not self.repo_context:
            self.repo_context = await gather_local_repo_context()

        # If repo context has changes or issue number or intent, auto-run immediately!
        if not needs_user_intent(self.repo_context):
            self.run_triage_worker()
        else:
            # Clean repo: update verdict view to prompt for user intent
            self.query_one(VerdictView).update_repo(self.repo_context)
            self.query_one(HeaderBar).update_repo(self.repo_context)

    def load_report(self, report: TriageReport) -> None:
        """Populate all widgets with findings from a TriageReport."""
        self.repo_context = report.repo
        self.query_one(HeaderBar).update_repo(report.repo)
        self.query_one(AgentPane).update_findings(report.findings)
        self.query_one(VerdictView).update_report(report)
        self.query_one(DiffView).update_repo(report.repo)

    @work(exclusive=True)
    async def drain_events(self) -> None:
        """Drain events from queue live into AgentPane and TraceView."""
        agent_pane = self.query_one(AgentPane)
        trace_view = self.query_one(TraceView)
        while True:
            try:
                event = await self.event_queue.get()
                agent_pane.handle_event(event)
                trace_view.add_event(event)
                self.event_queue.task_done()
            except asyncio.CancelledError:
                break
            except Exception:
                continue

    @work(exclusive=True)
    async def run_triage_worker(self) -> None:
        """Run repository context collection and live orchestrator."""
        try:
            if not self.repo_context:
                self.repo_context = await gather_local_repo_context(
                    target_override=self.target_override
                )

            # Apply runtime overrides if target specified
            if self.target_override:
                t_clean = self.target_override.strip()
                if t_clean.startswith("http://") or t_clean.startswith("https://"):
                    forge, host, repo_path, num, _ = parse_forge_url(t_clean)
                    self.repo_context.forge = forge
                    self.repo_context.host = host
                    self.repo_context.repo_path = repo_path
                    if num:
                        self.repo_context.issue_number = num
                elif t_clean.lstrip("#").isdigit():
                    self.repo_context.issue_number = int(t_clean.lstrip("#"))
                else:
                    self.repo_context.user_intent = t_clean

            self.query_one(HeaderBar).update_repo(self.repo_context)
            self.query_one(DiffView).update_repo(self.repo_context)

            forge_client = ForgeClient(token=self.runtime_token)
            orchestrator = Orchestrator(forge_client=forge_client)

            report = await orchestrator.triage(
                repo_context=self.repo_context,
                event_queue=self.event_queue,
            )
            self.load_report(report)
        except ForgeAuthRequiredError as auth_err:
            # Inline PAT recovery prompt
            verdict_view = self.query_one(VerdictView)
            verdict_view.show_auth_recovery(auth_err)
            trace_view = self.query_one(TraceView)
            trace_view.add_event(
                AgentEvent(
                    agent="dupe_agent",
                    status="error",
                    message=f"Auth required: {auth_err}",
                )
            )
        except Exception as e:
            trace_view = self.query_one(TraceView)
            trace_view.add_event(
                AgentEvent(
                    agent="dupe_agent",
                    status="error",
                    message=f"Triage error: {e}",
                )
            )

    async def start_triage_with_intent(self, intent_text: str) -> None:
        """Called when user submits the intent prompt on clean repo."""
        if not self.repo_context:
            self.repo_context = await gather_local_repo_context()

        clean_text = intent_text.strip()
        if clean_text.lstrip("#").isdigit():
            self.repo_context.issue_number = int(clean_text.lstrip("#"))
        elif clean_text.startswith("http://") or clean_text.startswith("https://"):
            forge, host, repo_path, num, _ = parse_forge_url(clean_text)
            self.repo_context.forge = forge
            self.repo_context.host = host
            self.repo_context.repo_path = repo_path
            if num:
                self.repo_context.issue_number = num
        else:
            self.repo_context.user_intent = clean_text

        self.query_one(HeaderBar).update_repo(self.repo_context)
        self.query_one(VerdictView).update_repo(self.repo_context)
        self.run_triage_worker()

    async def submit_auth_pat(self, pat: str) -> None:
        """Called when user submits a PAT following ForgeAuthRequiredError."""
        self.runtime_token = pat.strip()
        if self.repo_context:
            self.repo_context.has_auth_token = True
            self.query_one(HeaderBar).update_repo(self.repo_context)
        self.run_triage_worker()

    async def handle_slash_command(self, command: str) -> None:
        """Dispatch commands entered in the CommandBar."""
        parts = command.strip().split(maxsplit=1)
        if not parts:
            return

        cmd = parts[0].lower()
        arg = parts[1] if len(parts) > 1 else ""

        if cmd == "/token" and arg:
            await self.submit_auth_pat(arg)
        elif cmd == "/plan" and arg:
            await self.start_triage_with_intent(arg)
        elif cmd == "/check" and arg:
            self.target_override = arg
            self.run_triage_worker()
        elif cmd == "/audit":
            self.run_triage_worker()
        else:
            # If plain text without slash, treat as new planned intent!
            await self.start_triage_with_intent(command.strip())
