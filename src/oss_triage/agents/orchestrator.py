"""Multi-agent orchestrator coordinating parallel specialist agents."""

from __future__ import annotations

import asyncio
import time

from litellm import Router

from oss_triage.agents.arch_agent import run_arch_agent
from oss_triage.agents.claim_agent import run_claim_agent
from oss_triage.agents.dupe_agent import run_dupe_agent
from oss_triage.llm.router import create_router
from oss_triage.llm.schemas import AgentEvent, AgentFinding, RepoContext, TriageReport, VerdictLevel
from oss_triage.tools.forge_api import ForgeClient


class Orchestrator:
    """Runs specialist triage agents concurrently and rolls up final verdict."""

    def __init__(
        self,
        router: Router | None = None,
        forge_client: ForgeClient | None = None,
    ) -> None:
        self.router = router or create_router()
        self.forge_client = forge_client or ForgeClient()

    async def triage(
        self,
        repo_context: RepoContext,
        event_queue: asyncio.Queue[AgentEvent] | None = None,
    ) -> TriageReport:
        """Run all 3 specialist agents in parallel and build TriageReport."""
        start_time = time.monotonic()

        # Emit queued events
        if event_queue is not None:
            for agent_name in ["dupe_agent", "claim_agent", "arch_agent"]:
                await event_queue.put(
                    AgentEvent(
                        agent=agent_name,  # type: ignore[arg-type]
                        status="queued",
                        message="Agent initialized and queued for triage.",
                    )
                )

        # Run 3 agents concurrently
        dupe_finding, claim_finding, arch_finding = await asyncio.gather(
            run_dupe_agent(repo_context, self.router, self.forge_client, event_queue),
            run_claim_agent(repo_context, self.router, self.forge_client, event_queue),
            run_arch_agent(repo_context, self.router, self.forge_client, event_queue),
        )

        findings = [dupe_finding, claim_finding, arch_finding]

        # Deterministic verdict rollup: STOP > CAUTION > GO
        if any(f.verdict == "STOP" for f in findings):
            final_verdict: VerdictLevel = "STOP"
        elif any(f.verdict == "CAUTION" for f in findings):
            final_verdict: VerdictLevel = "CAUTION"
        else:
            final_verdict = "GO"

        # Build headline and recommended next step
        headline = self._build_headline(final_verdict, findings)
        recommended_next_step = self._build_next_step(final_verdict, findings)

        elapsed = round(time.monotonic() - start_time, 2)

        return TriageReport(
            repo=repo_context,
            final_verdict=final_verdict,
            headline=headline,
            findings=findings,
            recommended_next_step=recommended_next_step,
            model_used="triage-fast",
            elapsed_seconds=elapsed,
        )

    def _build_headline(self, verdict: VerdictLevel, findings: list[AgentFinding]) -> str:
        stop_reasons = [f.summary for f in findings if f.verdict == "STOP"]
        if stop_reasons:
            return " | ".join(stop_reasons)
        caution_reasons = [f.summary for f in findings if f.verdict == "CAUTION"]
        if caution_reasons:
            return " | ".join(caution_reasons)
        return "Clean to proceed: No collisions, active claims, or style conflicts detected."

    def _build_next_step(self, verdict: VerdictLevel, findings: list[AgentFinding]) -> str:
        if verdict == "STOP":
            return "Stop work on this branch. Coordinate with existing claimants or PR authors to avoid duplicate effort."
        elif verdict == "CAUTION":
            return "Review the caution notes and address style/architectural comments before opening a PR."
        return "Proceed with your contribution, write tests, and submit your pull/merge request."
