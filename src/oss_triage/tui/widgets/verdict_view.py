"""Verdict summary view widget with intent prompt and inline auth recovery."""

from __future__ import annotations

from rich.text import Text
from textual.app import ComposeResult
from textual.containers import Container
from textual.widget import Widget
from textual.widgets import Input, Static

from oss_triage.llm.schemas import RepoContext, TriageReport
from oss_triage.tools.forge_api import ForgeAuthRequiredError
from oss_triage.tools.local_git import needs_user_intent


class VerdictView(Widget):
    """Displays prompt card for clean repos, inline auth recovery, or full triage report."""

    def __init__(
        self,
        report: TriageReport | None = None,
        repo: RepoContext | None = None,
        **kwargs,
    ) -> None:
        super().__init__(**kwargs)
        self.report = report
        self.repo = repo
        self.auth_error: ForgeAuthRequiredError | None = None

    def compose(self) -> ComposeResult:
        with Container(id="verdict-container"):
            yield Static(id="verdict-display-text")
            # Inline Intent Input Prompt
            with Container(id="intent-card", classes="prompt-card"):
                yield Static("What are you planning to work on?", id="intent-label")
                yield Input(
                    placeholder="e.g., fix seekbar tooltip clamping on Wayland or #27337",
                    id="intent-input",
                )
            # Inline Auth Recovery Prompt
            with Container(id="auth-card", classes="auth-card"):
                yield Static(
                    "Authentication required — paste a read-only PAT or run 'glab/gh auth login'",
                    id="auth-label",
                )
                yield Input(
                    placeholder="Paste read-only Personal Access Token (PAT)...",
                    id="pat-input",
                )

    def on_mount(self) -> None:
        self._update_visibility()

    def update_report(self, report: TriageReport) -> None:
        self.report = report
        self.repo = report.repo
        self.auth_error = None
        self._update_visibility()

    def update_repo(self, repo: RepoContext) -> None:
        self.repo = repo
        self.report = None
        self.auth_error = None
        self._update_visibility()

    def show_auth_recovery(self, err: ForgeAuthRequiredError) -> None:
        self.auth_error = err
        self._update_visibility()

    def _update_visibility(self) -> None:
        intent_card = self.query_one("#intent-card")
        auth_card = self.query_one("#auth-card")
        display_text = self.query_one("#verdict-display-text", Static)

        # 1. Auth required state takes priority
        if self.auth_error is not None:
            intent_card.display = False
            auth_card.display = True
            auth_label = self.query_one("#auth-label", Static)
            auth_label.update(
                f"Authentication required for {self.auth_error.host} ({self.auth_error.forge}) — "
                "paste a read-only PAT or run glab/gh auth login:"
            )
            display_text.update("")
            return

        auth_card.display = False

        # 2. Clean repo requiring intent
        if self.report is None and self.repo is not None and needs_user_intent(self.repo):
            intent_card.display = True
            display_text.update(
                Text(
                    f"\n  Active repository: {self.repo.host}/{self.repo.repo_path} ({self.repo.branch})\n"
                    "  No active diff or issue detected on this branch.\n",
                    style="dim",
                )
            )
            return

        intent_card.display = False

        # 3. Report state
        if self.report:
            display_text.update(self._render_report_text(self.report))
        else:
            display_text.update(
                Text("\n  Scanning repository and running triage agents...\n", style="dim italic")
            )

    async def on_input_submitted(self, event: Input.Submitted) -> None:
        if event.input.id == "intent-input":
            val = event.value.strip()
            if val and hasattr(self.app, "start_triage_with_intent"):
                await self.app.start_triage_with_intent(val)
        elif event.input.id == "pat-input":
            val = event.value.strip()
            if val and hasattr(self.app, "submit_auth_pat"):
                await self.app.submit_auth_pat(val)

    @property
    def text_content(self) -> str:
        if self.auth_error:
            return f"Authentication required for {self.auth_error.host} ({self.auth_error.forge})"
        if self.report is None and self.repo is not None and needs_user_intent(self.repo):
            return "What are you planning to work on? e.g., fix seekbar tooltip clamping"
        if not self.report:
            return "Scanning repository and running triage agents..."
        res = [
            f"VERDICT: {self.report.final_verdict}",
            f"HEADLINE: {self.report.headline}",
            f"RECOMMENDED NEXT STEP: {self.report.recommended_next_step}",
        ]
        for f in self.report.findings:
            res.append(f"[{f.agent}] {f.verdict}: {f.summary}")
            for c in f.file_collisions:
                res.append(f"Collision PR/MR #{c.pr_mr_number} by {c.author}: {c.overlapping_files}")
            if f.claim_finding and f.claim_finding.is_claimed:
                res.append(f"Claim by {f.claim_finding.claimant} (age {f.claim_finding.comment_age_days}d)")
        return "\n".join(res)

    def _render_report_text(self, report: TriageReport) -> Text:
        t = Text()
        v = report.final_verdict
        banner_style = (
            "bold white on #dc2626"
            if v == "STOP"
            else ("bold white on #d97706" if v == "CAUTION" else "bold white on #16a34a")
        )

        t.append(f"\n  ====================== VERDICT: {v} ======================\n\n", style=banner_style)
        t.append(f"  {report.headline}\n\n", style="bold white")

        t.append("  Recommended Next Step:\n", style="bold #38bdf8")
        t.append(f"  {report.recommended_next_step}\n\n", style="italic")

        all_collisions = [c for f in report.findings for c in f.file_collisions]
        if all_collisions:
            t.append("  Deterministic File Collisions Detected:\n", style="bold #ef4444")
            for c in all_collisions:
                t.append(f"    - PR/MR #{c.pr_mr_number}: {c.title} (by @{c.author})\n", style="bold")
                t.append(f"      Overlapping: {', '.join(c.overlapping_files)}\n", style="dim")
                t.append(f"      Link: {c.url}\n\n", style="blue underline")

        claim_finding = next(
            (f.claim_finding for f in report.findings if f.claim_finding and f.claim_finding.is_claimed),
            None,
        )
        if claim_finding:
            status_desc = "STALE CLAIM (>21 days)" if claim_finding.is_stale else "ACTIVE CLAIM (<14 days)"
            t.append(f"  Claim Status: {status_desc}\n", style="bold #f59e0b")
            t.append(
                f"    Claimant: @{claim_finding.claimant} (posted {claim_finding.comment_age_days} days ago)\n",
                style="white",
            )
            if claim_finding.evidence_url:
                t.append(f"    Evidence: {claim_finding.evidence_url}\n\n", style="blue underline")

        t.append("  Specialist Agent Breakdown:\n", style="bold #94a3b8")
        for f in report.findings:
            f_color = "#dc2626" if f.verdict == "STOP" else ("#d97706" if f.verdict == "CAUTION" else "#16a34a")
            t.append(f"    * {f.agent} [{f.verdict}] ({f.confidence*100:.0f}%): ", style=f"bold {f_color}")
            t.append(f"{f.summary}\n", style="white")

        return t
