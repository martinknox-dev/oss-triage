"""Production CLI entrypoint for oss-triage."""

from __future__ import annotations

import argparse
from pathlib import Path
import subprocess
import sys

from oss_triage.llm.schemas import TriageReport
from oss_triage.tui.app import TriageApp


def parse_cli_args(args: list[str] | None = None) -> argparse.Namespace:
    """Parse command line arguments with zero-friction intent discovery."""
    parser = argparse.ArgumentParser(
        prog="triage",
        description="oss-triage: Zero-friction multi-agent triage tool for OSS repositories.",
    )
    parser.add_argument(
        "target",
        nargs="?",
        default=None,
        help="Optional planned intent, issue/PR URL, or issue number (e.g. 'fix tooltip clamping', #27337, or <url>).",
    )
    parser.add_argument(
        "--mock",
        action="store_true",
        help="Launch TUI immediately with realistic mock fixture for offline inspection.",
    )
    parser.add_argument(
        "--web",
        action="store_true",
        help="Launch Textual app in web serving mode (textual serve).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=8000,
        help="Port for Textual web serving mode (default: 8000).",
    )
    return parser.parse_args(args if args is not None else sys.argv[1:])


def load_mock_report() -> TriageReport:
    """Load mock report fixture from package or tests directory."""
    fixture_paths = [
        Path(__file__).parent.parent.parent / "tests" / "fixtures" / "mock_report.json",
        Path.cwd() / "tests" / "fixtures" / "mock_report.json",
    ]
    for p in fixture_paths:
        if p.is_file():
            return TriageReport.model_validate_json(p.read_text(encoding="utf-8"))

    from oss_triage.llm.schemas import RepoContext

    return TriageReport(
        repo=RepoContext(
            forge="gitlab",
            host="code.videolan.org",
            repo_path="videolan/vlc",
            branch="main",
        ),
        final_verdict="GO",
        headline="Mock Report Preview",
        findings=[],
        recommended_next_step="Proceed with changes",
        model_used="mock",
        elapsed_seconds=0.1,
    )


def create_web_app() -> TriageApp:
    """Factory function for Textual web serving mode."""
    return TriageApp()


def run_cli(raw_args: list[str] | None = None) -> None:
    """Execute triage CLI application."""
    args = parse_cli_args(raw_args)

    if args.mock:
        report = load_mock_report()
        app = TriageApp(mock_report=report)
        app.run()
        return

    if args.web:
        print(f"Starting Textual web server on port {args.port}...")
        subprocess.run(
            [sys.executable, "-m", "textual", "serve", "-p", str(args.port), "oss_triage.main:create_web_app"],
            check=False,
        )
        return

    app = TriageApp()
    if args.target:
        app.target_override = args.target

    app.run()


def cli() -> None:
    run_cli()


if __name__ == "__main__":
    cli()
