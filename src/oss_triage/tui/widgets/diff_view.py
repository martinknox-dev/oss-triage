"""Diff and context view widget (Tab 2)."""

from __future__ import annotations

from rich.text import Text
from textual.widget import Widget

from oss_triage.llm.schemas import RepoContext


class DiffView(Widget):
    """Displays local git diff, recent commit history, and repository guidelines."""

    def __init__(self, repo: RepoContext | None = None, **kwargs) -> None:
        super().__init__(**kwargs)
        self.repo = repo

    def update_repo(self, repo: RepoContext) -> None:
        self.repo = repo
        self.refresh()

    @property
    def text_content(self) -> str:
        if not self.repo:
            return "No git diff available."
        diff_part = self.repo.git_diff if self.repo.git_diff else f"No local diff — triaging planned intent: {self.repo.user_intent or 'None'}"
        return f"DIFF:\n{diff_part}\nCOMMITS:\n{self.repo.recent_file_commits}\nRULES:\n{self.repo.repo_rules_excerpt}"

    def render(self) -> Text:
        t = Text()
        if not self.repo:
            t.append("No active repository diff loaded.\n", style="dim")
            return t

        t.append("=== LOCAL GIT DIFF ===\n", style="bold #38bdf8")
        if self.repo.git_diff.strip():
            for line in self.repo.git_diff.splitlines():
                if line.startswith("+"):
                    t.append(f"{line}\n", style="green")
                elif line.startswith("-"):
                    t.append(f"{line}\n", style="red")
                elif line.startswith("@@"):
                    t.append(f"{line}\n", style="cyan")
                else:
                    t.append(f"{line}\n", style="white")
        else:
            if self.repo.user_intent:
                t.append(f"  No local code changes yet — triaging planned intent:\n  \"{self.repo.user_intent}\"\n", style="italic cyan")
            else:
                t.append("  (Clean working directory - no local unstaged or staged diff)\n", style="dim")

        t.append("\n=== RECENT FILE COMMITS (CONVENTIONS) ===\n", style="bold #38bdf8")
        if self.repo.recent_file_commits:
            for commit in self.repo.recent_file_commits:
                t.append(f"  * {commit}\n", style="white")
        else:
            t.append("  (None)\n", style="dim")

        t.append("\n=== REPOSITORY RULES & CONFIG EXCERPT ===\n", style="bold #38bdf8")
        if self.repo.repo_rules_excerpt.strip():
            t.append(f"{self.repo.repo_rules_excerpt}\n", style="dim")
        else:
            t.append("  (No CONTRIBUTING.md or style configs found)\n", style="dim")

        return t
