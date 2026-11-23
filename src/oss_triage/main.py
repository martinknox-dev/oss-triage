"""CLI entrypoint for oss-triage."""

import argparse
import sys


def cli() -> None:
    parser = argparse.ArgumentParser(
        prog="triage",
        description="oss-triage: Context-aware multi-agent triage tool for OSS repositories.",
    )
    parser.add_argument(
        "target",
        nargs="?",
        default=None,
        help="Optional issue/PR/MR URL or issue number to triage against (e.g. /check <url> or 142).",
    )
    parser.add_argument(
        "--web",
        action="store_true",
        help="Launch Textual app in web serving mode.",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=8000,
        help="Port for Textual web serving mode (default: 8000).",
    )
    args = parser.parse_args()

    # Placeholder for Milestone 2 TUI launch
    print(f"oss-triage v0.1.0: target={args.target}, web={args.web}")


if __name__ == "__main__":
    cli()
