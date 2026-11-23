# oss-triage

A context-aware, multi-agent Python Textual TUI (`triage` CLI + `textual serve` web mode) that developers launch inside any cloned open-source repository to detect duplicate issues/PRs, active vs. stale comment "dibs", and architectural/style conflicts before writing or submitting a PR/MR.

## Key Engineering Principle
Back LLM agents with hard deterministic signals (file-path overlap against open PRs/MRs, git commit history on touched files, linter/build configs, and temporal claim ages) so the tool never relies on fragile keyword search or generic LLM guesswork.

## Quick Start
```bash
# Editable install
uv pip install -e ".[dev]"

# Launch triage CLI
triage --help
```
