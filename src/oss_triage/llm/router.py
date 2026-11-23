"""LiteLLM router and agent loop execution."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any

import litellm
from litellm import Router

from oss_triage.config import Settings, settings
from oss_triage.llm.schemas import AgentEvent, AgentFinding, AgentName


def create_router(custom_settings: Settings | None = None) -> Router:
    """Create a configured litellm.Router with SiliconFlow primary and Groq/OpenRouter fallbacks."""
    cfg = custom_settings or settings
    model_list = [
        {
            "model_name": "triage-fast",
            "litellm_params": {
                "model": cfg.siliconflow_model,
                "api_key": cfg.siliconflow_api_key or "sk-dummy-key",
                "api_base": cfg.siliconflow_api_base,
            },
        },
        {
            "model_name": "triage-groq",
            "litellm_params": {
                "model": cfg.groq_model,
                "api_key": cfg.groq_api_key or "sk-dummy-key",
            },
        },
        {
            "model_name": "triage-openrouter",
            "litellm_params": {
                "model": cfg.openrouter_model,
                "api_key": cfg.openrouter_api_key or "sk-dummy-key",
            },
        },
    ]

    fallbacks = [{"triage-fast": ["triage-groq", "triage-openrouter"]}]

    return Router(
        model_list=model_list,
        fallbacks=fallbacks,
        num_retries=2,
        timeout=30,
    )


def _clean_json_text(text: str) -> str:
    """Strip markdown code fence blocks if present."""
    text = text.strip()
    match = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", text, re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return text


async def run_agent_loop(
    router: Router,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]] | None = None,
    dispatcher: Any = None,
    event_queue: asyncio.Queue[AgentEvent] | None = None,
    agent_name: AgentName = "dupe_agent",
    max_turns: int = 4,
) -> tuple[AgentFinding, str]:
    """Execute LLM agent turn loop handling tool calls, JSON parsing, and JSON repair."""
    current_messages = list(messages)
    last_model = "unknown"

    async def emit_event(status: str, msg: str, tool_name: str | None = None) -> None:
        if event_queue is not None:
            await event_queue.put(
                AgentEvent(
                    agent=agent_name,
                    status=status,  # type: ignore[arg-type]
                    message=msg,
                    tool_name=tool_name,
                )
            )

    for turn in range(max_turns):
        await emit_event("running", f"Calling LLM (turn {turn + 1}/{max_turns})...")

        kwargs: dict[str, Any] = {
            "model": "triage-fast",
            "messages": current_messages,
        }
        if tools:
            kwargs["tools"] = tools

        try:
            response = await router.acompletion(**kwargs)
        except Exception as e:
            await emit_event("error", f"LLM completion error: {e}")
            return (
                AgentFinding(
                    agent=agent_name,
                    verdict="CAUTION",
                    confidence=0.0,
                    summary=f"Router exception: {e}",
                ),
                last_model,
            )

        last_model = getattr(response, "model", "unknown")
        choice = response.choices[0]
        msg = choice.message

        # Handle tool calls
        if hasattr(msg, "tool_calls") and msg.tool_calls:
            current_messages.append(msg)
            for tool_call in msg.tool_calls:
                func_name = tool_call.function.name
                func_args = tool_call.function.arguments
                await emit_event("running", f"Executing tool {func_name}...", tool_name=func_name)

                result_str = "{}"
                if dispatcher is not None and hasattr(dispatcher, "call_tool"):
                    result_str = await dispatcher.call_tool(func_name, func_args)

                current_messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tool_call.id,
                        "name": func_name,
                        "content": result_str,
                    }
                )
            continue

        # Handle text content
        raw_content = getattr(msg, "content", "") or ""
        cleaned = _clean_json_text(raw_content)

        try:
            parsed_dict = json.loads(cleaned)
            # Ensure agent field matches if missing
            if "agent" not in parsed_dict:
                parsed_dict["agent"] = agent_name
            finding = AgentFinding.model_validate(parsed_dict)

            await emit_event("done", f"Verdict: {finding.verdict} ({finding.confidence*100:.0f}%)")
            return finding, last_model
        except Exception as parse_err:
            await emit_event("running", f"JSON parsing error: {parse_err}. Requesting repair...")
            if turn < max_turns - 1:
                current_messages.append(
                    {
                        "role": "assistant",
                        "content": raw_content,
                    }
                )
                current_messages.append(
                    {
                        "role": "user",
                        "content": (
                            f"Your response could not be parsed into the required AgentFinding JSON schema ({parse_err}). "
                            "Return ONLY valid raw JSON conforming strictly to AgentFinding schema."
                        ),
                    }
                )
            else:
                await emit_event("error", "Exceeded max repair turns; returning fallback finding.")
                return (
                    AgentFinding(
                        agent=agent_name,
                        verdict="CAUTION",
                        confidence=0.0,
                        summary=f"Malformed LLM JSON: {raw_content[:200]}",
                    ),
                    last_model,
                )

    await emit_event("error", "Reached max turns without a final verdict.")
    return (
        AgentFinding(
            agent=agent_name,
            verdict="CAUTION",
            confidence=0.0,
            summary="Agent reached max turns without outputting valid AgentFinding.",
        ),
        last_model,
    )
