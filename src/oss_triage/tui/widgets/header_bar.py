"""Header bar widget for oss-triage."""

from __future__ import annotations

from rich.text import Text
from textual.widget import Widget

from oss_triage.llm.schemas import RepoContext


class HeaderBar(Widget):
    """Top bar displaying forge badge, repository path, branch, and target context."""

    def __init__(self, repo: RepoContext | None = None, **kwargs) -> None:
        super().__init__(**kwargs)
        self.repo = repo

    def update_repo(self, repo: RepoContext) -> None:
        self.repo = repo
        self.refresh()

    @property
    def text_content(self) -> str:
        if not self.repo:
            return "oss-triage | No active repository context"
        target_str = (
            f"#{self.repo.issue_number}"
            if self.repo.issue_number
            else (f"intent:'{self.repo.user_intent[:25]}...'" if self.repo.user_intent else "No Target")
        )
        auth_str = "Auth: Session" if self.repo.has_auth_token else "Auth: Public"
        return f"[{self.repo.forge.upper()}] {self.repo.host}/{self.repo.repo_path} | branch:{self.repo.branch} | {target_str} | {auth_str}"

    def render(self) -> Text:
        t = Text()
        if not self.repo:
            t.append(" oss-triage ", style="bold black on #38bdf8")
            t.append(" No active repository context", style="dim")
            return t

        badge_color = "#f97316" if self.repo.forge == "gitlab" else "#3b82f6"
        t.append(f" {self.repo.forge.upper()} ", style=f"bold white on {badge_color}")
        t.append(f"  {self.repo.host}/{self.repo.repo_path}", style="bold white")
        t.append("  |  branch: ", style="dim")
        t.append(self.repo.branch, style="cyan bold")

        if self.repo.issue_number:
            t.append("  |  issue: ", style="dim")
            t.append(f"#{self.repo.issue_number}", style="yellow bold")
        elif self.repo.user_intent:
            intent_snippet = self.repo.user_intent
            if len(intent_snippet) > 35:
                intent_snippet = intent_snippet[:32] + "..."
            t.append("  |  planning: ", style="dim")
            t.append(f'"{intent_snippet}"', style="italic white")

        auth_text = "Auth: Session" if self.repo.has_auth_token else "Auth: Public"
        auth_color = "#10b981" if self.repo.has_auth_token else "#64748b"
        t.append("  |  ", style="dim")
        t.append(auth_text, style=f"{auth_color}")

        return t
