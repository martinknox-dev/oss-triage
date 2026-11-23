"""Tests for LiteLLM router and run_agent_loop."""

import asyncio
import json
from unittest.mock import AsyncMock, MagicMock, patch
import pytest

from oss_triage.config import Settings
from oss_triage.llm.router import create_router, run_agent_loop
from oss_triage.llm.schemas import AgentEvent, AgentFinding


def test_create_router():
    settings = Settings(
        siliconflow_api_key="sf-test",
        groq_api_key="groq-test",
        openrouter_api_key="or-test",
        siliconflow_model="openai/deepseek-ai/DeepSeek-V3",
    )
    router = create_router(settings)
    assert router is not None
    # Check that model list contains triage-fast, triage-groq, and triage-openrouter
    models = [m["model_name"] for m in router.model_list]
    assert "triage-fast" in models
    assert "triage-groq" in models
    assert "triage-openrouter" in models


@pytest.mark.asyncio
async def test_run_agent_loop_direct_json_success():
    mock_router = MagicMock()

    # Create mock response containing valid AgentFinding JSON
    expected_finding = {
        "agent": "dupe_agent",
        "verdict": "STOP",
        "confidence": 0.95,
        "summary": "Exact file collision detected with MR !10656",
        "evidence": [],
        "file_collisions": [],
        "claim_finding": None,
    }

    mock_choice = MagicMock()
    mock_choice.message.tool_calls = None
    mock_choice.message.content = f"```json\n{json.dumps(expected_finding)}\n```"

    mock_response = MagicMock()
    mock_response.choices = [mock_choice]
    mock_response.model = "deepseek-v3"

    mock_router.acompletion = AsyncMock(return_value=mock_response)

    queue = asyncio.Queue()
    messages = [{"role": "user", "content": "Analyze collisions"}]

    finding, model_used = await run_agent_loop(
        router=mock_router,
        messages=messages,
        event_queue=queue,
        agent_name="dupe_agent",
    )

    assert finding.agent == "dupe_agent"
    assert finding.verdict == "STOP"
    assert finding.confidence == 0.95
    assert model_used == "deepseek-v3"

    # Verify event queue received running and done events
    events: list[AgentEvent] = []
    while not queue.empty():
        events.append(await queue.get())

    assert len(events) >= 2
    assert any(e.status == "running" for e in events)
    assert any(e.status == "done" and "STOP" in e.message for e in events)


@pytest.mark.asyncio
async def test_run_agent_loop_tool_call_then_json():
    mock_router = MagicMock()

    # Turn 1: LLM requests a tool call to find_file_collisions
    mock_tool_call = MagicMock()
    mock_tool_call.id = "call_abc123"
    mock_tool_call.function.name = "find_file_collisions"
    mock_tool_call.function.arguments = "{}"

    turn1_choice = MagicMock()
    turn1_choice.message.tool_calls = [mock_tool_call]
    turn1_choice.message.content = None

    turn1_response = MagicMock()
    turn1_response.choices = [turn1_choice]
    turn1_response.model = "deepseek-v3"

    # Turn 2: LLM receives tool result and outputs final JSON
    turn2_finding = {
        "agent": "dupe_agent",
        "verdict": "GO",
        "confidence": 0.9,
        "summary": "No collisions found",
        "evidence": [],
        "file_collisions": [],
        "claim_finding": None,
    }
    turn2_choice = MagicMock()
    turn2_choice.message.tool_calls = None
    turn2_choice.message.content = json.dumps(turn2_finding)

    turn2_response = MagicMock()
    turn2_response.choices = [turn2_choice]
    turn2_response.model = "deepseek-v3"

    mock_router.acompletion = AsyncMock(side_effect=[turn1_response, turn2_response])

    # Mock dispatcher
    mock_dispatcher = MagicMock()
    mock_dispatcher.call_tool = AsyncMock(return_value="[]")

    queue = asyncio.Queue()
    finding, model_used = await run_agent_loop(
        router=mock_router,
        messages=[{"role": "user", "content": "Check collisions"}],
        tools=[{"type": "function", "function": {"name": "find_file_collisions"}}],
        dispatcher=mock_dispatcher,
        event_queue=queue,
        agent_name="dupe_agent",
    )

    assert finding.verdict == "GO"
    mock_dispatcher.call_tool.assert_awaited_once_with("find_file_collisions", "{}")


@pytest.mark.asyncio
async def test_run_agent_loop_json_repair():
    mock_router = MagicMock()

    # Turn 1: Malformed JSON
    turn1_choice = MagicMock()
    turn1_choice.message.tool_calls = None
    turn1_choice.message.content = "Here is the verdict: {verdict: STOP incomplete"

    turn1_response = MagicMock()
    turn1_response.choices = [turn1_choice]
    turn1_response.model = "deepseek-v3"

    # Turn 2: Repaired valid JSON
    turn2_finding = {
        "agent": "arch_agent",
        "verdict": "CAUTION",
        "confidence": 0.8,
        "summary": "Missing clang-format checks",
        "evidence": [],
        "file_collisions": [],
        "claim_finding": None,
    }
    turn2_choice = MagicMock()
    turn2_choice.message.tool_calls = None
    turn2_choice.message.content = json.dumps(turn2_finding)

    turn2_response = MagicMock()
    turn2_response.choices = [turn2_choice]
    turn2_response.model = "deepseek-v3"

    mock_router.acompletion = AsyncMock(side_effect=[turn1_response, turn2_response])

    finding, model_used = await run_agent_loop(
        router=mock_router,
        messages=[{"role": "user", "content": "Check architecture"}],
        agent_name="arch_agent",
    )

    assert finding.verdict == "CAUTION"
    assert finding.agent == "arch_agent"
    assert mock_router.acompletion.await_count == 2
