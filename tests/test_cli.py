"""Tests for zero-friction CLI arguments and main entrypoint."""

import sys
from pathlib import Path
from unittest.mock import MagicMock, patch
import pytest

from oss_triage.main import parse_cli_args, run_cli


def test_parse_cli_args_defaults():
    args = parse_cli_args([])
    assert args.target is None
    assert args.mock is False
    assert args.web is False
    assert args.port == 8000


def test_parse_cli_args_positional_intent_and_web():
    args = parse_cli_args([
        "fix tooltip position clamping",
        "--web",
        "--port", "9000",
    ])
    assert args.target == "fix tooltip position clamping"
    assert args.web is True
    assert args.port == 9000


def test_parse_cli_args_issue_target():
    args = parse_cli_args(["#27337"])
    assert args.target == "#27337"


@pytest.mark.asyncio
async def test_run_cli_mock_flag():
    with patch("oss_triage.main.TriageApp.run") as mock_run:
        run_cli(["--mock"])
        assert mock_run.called
