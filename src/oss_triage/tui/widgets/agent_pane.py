"""Agent progress pane widget."""

from __future__ import annotations

from rich.text import Text
from textual.widget import Widget

from oss_triage.llm.schemas import AgentEvent, AgentFinding


class AgentPane(Widget):
    """Left sidebar displaying status badges and verdicts for the 3 sub-agents."""

    def __init__(self, **kwargs) -> None:
        super().__init__(**kwargs)
        self.agent_states: dict[str, dict] = {
            "dupe_agent": {"status": "QUEUED", "message": "Pending initialization", "verdict": None},
            "claim_agent": {"status": "QUEUED", "message": "Pending initialization", "verdict": None},
            "arch_agent": {"status": "QUEUED", "message": "Pending initialization", "verdict": None},
        }

    def handle_event(self, event: AgentEvent) -> None:
        if event.agent in self.agent_states:
            self.agent_states[event.agent]["status"] = event.status.upper()
            self.agent_states[event.agent]["message"] = event.message
            self.refresh()

    def update_findings(self, findings: list[AgentFinding]) -> None:
        for f in findings:
            if f.agent in self.agent_states:
                self.agent_states[f.agent]["status"] = "DONE"
                self.agent_states[f.agent]["verdict"] = f.verdict
                self.agent_states[f.agent]["message"] = f.summary
        self.refresh()

    @property
    def text_content(self) -> str:
        lines = []
        for name, data in self.agent_states.items():
            lines.append(f"{name}: [{data['status']}] verdict={data['verdict']} msg={data['message']}")
        return "\n".join(lines)

    def render(self) -> Text:
        t = Text()
        t.append(" SPECIALIST AGENTS\n", style="bold underline #94a3b8")
        t.append("-" * 30 + "\n", style="dim #475569")

        for name, data in self.agent_states.items():
            t.append(f"\n{name}\n", style="bold white")
            status = data["status"]
            status_style = "yellow" if status == "RUNNING" else ("green" if status == "DONE" else "dim")
            t.append(f" Status:  [{status}]\n", style=status_style)

            verdict = data.get("verdict")
            if verdict:
                v_style = "bold #dc2626" if verdict == "STOP" else ("bold #d97706" if verdict == "CAUTION" else "bold #16a34a")
                t.append(f" Verdict: {verdict}\n", style=v_style)

            msg = data.get("message", "")
            if len(msg) > 60:
                msg = msg[:57] + "..."
            t.append(f" {msg}\n", style="dim")
            t.append("-" * 30 + "\n", style="dim #334155")

        return t
