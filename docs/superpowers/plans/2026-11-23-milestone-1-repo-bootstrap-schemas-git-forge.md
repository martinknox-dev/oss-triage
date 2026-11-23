# Milestone 1: Repo Bootstrap, Locked Schemas, and Deterministic Git/Forge Plumbing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bootstrap the `oss-triage` Python package, lock the Pydantic data schemas and mock test fixtures, implement the deterministic local Git and forge API tools using strict TDD, verify CLI entrypoint and tests, commit to `main`, push to `origin`, and cut 4 teammate feature branches.

**Architecture:** A modular Python CLI/TUI application (`src/oss_triage/`) structured around deterministic git and forge inspection (`tools/`), Pydantic contract definitions (`llm/schemas.py`), configuration management (`config.py`), and a Textual TUI (`tui/`). Async subprocess execution for Git ensures zero blocking I/O and zero shell injection; `httpx.AsyncClient` with custom token resolution and URL-encoded GitLab paths guarantees robust cross-forge REST v4 integration.

**Tech Stack:** Python 3.12+, Textual, LiteLLM, HTTPX, Pydantic v2, python-dotenv, Pytest, Pytest-asyncio, Git CLI, GitHub/GitLab REST v4.

## Global Constraints
- Target package layout in `src/oss_triage/` with editable install entrypoint `triage = "oss_triage.main:cli"`.
- Asynchronous subprocess execution (`asyncio.create_subprocess_exec`) with argument lists—no `shell=True` or shell injection risks.
- GitLab project paths must be URL-encoded (`urllib.parse.quote(repo_path, safe="")`) and use project-scoped `iid`.
- Strict TDD: tests must fail first before minimal implementation code is written.
- Evidence before assertions: every test and verification command must be executed and verified before claiming completion.

---

### Task 1: Bootstrap Project Layout, `pyproject.toml`, and Virtual Environment

**Files:**
- Create: `pyproject.toml`
- Create: `.env.example`
- Create: `.gitignore`
- Create: `README.md`
- Create: `src/oss_triage/__init__.py`
- Create: `src/oss_triage/main.py`
- Create: `src/oss_triage/config.py`
- Create: `src/oss_triage/llm/__init__.py`
- Create: `src/oss_triage/llm/router.py`
- Create: `src/oss_triage/llm/schemas.py`
- Create: `src/oss_triage/llm/prompts.py`
- Create: `src/oss_triage/tools/__init__.py`
- Create: `src/oss_triage/tools/registry.py`
- Create: `src/oss_triage/tools/forge_api.py`
- Create: `src/oss_triage/tools/local_git.py`
- Create: `src/oss_triage/agents/__init__.py`
- Create: `src/oss_triage/agents/orchestrator.py`
- Create: `src/oss_triage/agents/dupe_agent.py`
- Create: `src/oss_triage/agents/claim_agent.py`
- Create: `src/oss_triage/agents/arch_agent.py`
- Create: `src/oss_triage/tui/__init__.py`
- Create: `src/oss_triage/tui/app.py`
- Create: `src/oss_triage/tui/styles.tcss`
- Create: `src/oss_triage/tui/widgets/__init__.py`
- Create: `src/oss_triage/tui/widgets/header_bar.py`
- Create: `src/oss_triage/tui/widgets/agent_pane.py`
- Create: `src/oss_triage/tui/widgets/verdict_view.py`
- Create: `src/oss_triage/tui/widgets/diff_view.py`
- Create: `src/oss_triage/tui/widgets/trace_view.py`
- Create: `src/oss_triage/tui/widgets/command_bar.py`
- Create: `tests/__init__.py`
- Create: `tests/fixtures/__init__.py`

**Interfaces:**
- CLI entrypoint: `oss_triage.main:cli`
- Config settings: `src/oss_triage/config.py`

- [ ] **Step 1: Create directory skeleton and package scaffolding files**
- [ ] **Step 2: Create `pyproject.toml`, `.env.example`, `.gitignore`, and `README.md`**
- [ ] **Step 3: Create minimal placeholder `src/oss_triage/main.py` with `cli()` function**
- [ ] **Step 4: Install package in editable mode via `uv pip install -e ".[dev]"`**
- [ ] **Step 5: Verify CLI execution via `.\.venv\Scripts\triage.exe --help`**

---

### Task 2: Lock Schemas and Mock Report Fixture

**Files:**
- Modify: `src/oss_triage/llm/schemas.py`
- Create: `tests/fixtures/mock_report.json`
- Create: `tests/test_schemas.py`

**Interfaces:**
- Produces: `VerdictLevel`, `ForgeType`, `AgentName`, `AgentStatus`, `RepoContext`, `EvidenceLink`, `FileCollision`, `ClaimFinding`, `AgentFinding`, `TriageReport`, `AgentEvent`

- [ ] **Step 1: Write failing test `tests/test_schemas.py` verifying schema validation and mock_report.json fixture loading**
- [ ] **Step 2: Run test to confirm it fails (missing schemas and fixture file)**
- [ ] **Step 3: Implement exact Pydantic models in `src/oss_triage/llm/schemas.py` and create realistic `tests/fixtures/mock_report.json` for `videolan/vlc` (`code.videolan.org`) with STOP verdict and file collisions**
- [ ] **Step 4: Run test to verify it passes**

---

### Task 3: Configuration & Local Git Plumbing (`local_git.py`) (TDD)

**Files:**
- Create: `src/oss_triage/config.py`
- Create: `tests/test_local_git.py`
- Modify: `src/oss_triage/tools/local_git.py`

**Interfaces:**
- Produces:
  - `parse_remote_url(remote_url: str) -> tuple[ForgeType, str, str]`
  - `extract_issue_from_branch(branch: str) -> int | None`
  - `parse_forge_url(url: str) -> tuple[ForgeType, str, str, int | None, str | None]`
  - `async def get_remote_info(cwd: str | None = None) -> tuple[ForgeType, str, str]`
  - `async def get_current_branch(cwd: str | None = None) -> str`
  - `async def get_local_diff(cwd: str | None = None, max_diff_chars: int = 25000) -> tuple[str, list[str]]`
  - `async def get_recent_commits_for_files(files: list[str], count: int = 5, cwd: str | None = None) -> list[str]`
  - `async def collect_repo_rules_excerpt(cwd: str | None = None) -> str`
  - `async def gather_local_repo_context(cwd: str | None = None) -> RepoContext`

- [ ] **Step 1: Write failing tests in `tests/test_local_git.py` covering remote URL parsing, issue extraction from branch, forge URL override parsing, local diff truncation with headers, git log commit history, and rules collection**
- [ ] **Step 2: Run `pytest tests/test_local_git.py` to verify tests fail**
- [ ] **Step 3: Implement `src/oss_triage/config.py` and `src/oss_triage/tools/local_git.py` using `asyncio.create_subprocess_exec`**
- [ ] **Step 4: Run `pytest tests/test_local_git.py` to verify all tests pass**

---

### Task 4: Forge API Client (`forge_api.py`) (TDD)

**Files:**
- Create: `tests/test_forge_api.py`
- Modify: `src/oss_triage/tools/forge_api.py`

**Interfaces:**
- Produces:
  - `class ForgeClient`:
    - `__init__(token: str | None = None)`
    - `async def resolve_token(forge: ForgeType, host: str, runtime_token: str | None = None) -> str | None`
    - `async def find_file_collisions(forge: ForgeType, host: str, repo_path: str, touched_files: list[str]) -> list[FileCollision]`
    - `async def fetch_issue_with_comments(forge: ForgeType, host: str, repo_path: str, issue_number: int) -> dict`
    - `async def search_related_items(forge: ForgeType, host: str, repo_path: str, query: str) -> list[dict]`

- [ ] **Step 1: Write failing tests in `tests/test_forge_api.py` using `httpx.MockTransport` covering token resolution (PAT, env, gh/glab CLI fallback), GitLab URL-encoding and project `iid` usage, GitHub and GitLab file collision detection against open PRs/MRs, and issue/comment fetching with `comment_age_days`**
- [ ] **Step 2: Run `pytest tests/test_forge_api.py` to verify tests fail**
- [ ] **Step 3: Implement `src/oss_triage/tools/forge_api.py` with `httpx.AsyncClient`**
- [ ] **Step 4: Run `pytest tests/test_forge_api.py` to verify all tests pass**

---

### Task 5: Full Verification, Main Commit, Push, and Branch Cuts

**Files:**
- All created and modified files
- Git branch management

- [ ] **Step 1: Run complete test suite (`pytest -v`) and verify 100% tests pass with zero warnings/errors**
- [ ] **Step 2: Verify `triage --help` CLI entrypoint output**
- [ ] **Step 3: Stage and commit to `main` with conventional commit `feat: bootstrap oss-triage schemas, local git discovery, and forge API client`**
- [ ] **Step 4: Push `main` to `origin`**
- [ ] **Step 5: Create and push the 4 teammate feature branches: `feat/core-router`, `feat/forge-tools`, `feat/agents`, `feat/tui`**
- [ ] **Step 6: Switch back to `main` and output Milestone 1 summary**
