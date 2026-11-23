"""Live trace view widget (Tab 3)."""

from __future__ import annotations

from rich.text import Text
from textual.widget import Widget

from oss_triage.llm.schemas import AgentEvent


class TraceView(Widget):
    """Chronological event trace stream."""

    def __init__(self, **kwargs) -> None:
        super().__init__(**kwargs)
        self.events: list[AgentEvent] = []

    def add_event(self, event: AgentEvent) -> None:
        self.events.append(event)
        self.refresh()

    @property
    def text_content(self) -> str:
        return "\n".join(
            f"[{e.timestamp.strftime('%H:%M:%S')}] [{e.agent}] {e.tool_name or ''} {e.message}"
            for e in self.events
        )

    def render(self) -> Text:
        t = Text()
        t.append("=== LIVE AGENT TRACE LOG ===\n", style="bold #38bdf8")
        if not self.events:
            t.append("  (Awaiting agent execution events...)\n", style="dim")
            return t

        for e in self.events:
            time_str = e.timestamp.strftime("%H:%M:%S")
            t.append(f"[{time_str}] ", style="dim")

            agent_color = "#38bdf8" if e.agent == "dupe_agent" else ("#f59e0b" if e.agent == "claim_agent" else "#a855f7")
            t.append(f"[{e.agent}] ", style=f"bold {agent_color}")

            if e.tool_name:
                t.append(f"({e.tool_name}) ", style="cyan italic")

            status_style = "green" if e.status == "done" else ("red" if e.status == "error" else "white")
            t.append(f"{e.message}\n", style=status_style)

        return t
