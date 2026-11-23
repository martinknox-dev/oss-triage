# Milestone 2: Refined Zero-Friction UX Flow & 6 Atomic Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a zero-friction, CLI-first triage experience in `oss-triage` across 6 atomic features: invisible auth resolving via `gh`/`glab` CLI with just-in-time PAT recovery, automatic repo discovery with intent prompt on clean clones, LiteLLM router with fallback, OpenAI-compatible tool registry, 3 parallel sub-agents, 3-pane Textual TUI, and seamless CLI entrypoints.

**Architecture:**
- `schemas.py` & `local_git.py`: `RepoContext.user_intent` enables pre-code triage; `needs_user_intent` determines whether to prompt or auto-run.
- `forge_api.py`: Silent auth resolution (`runtime_pat` -> `gh`/`glab` CLI -> env -> unauthenticated); raises `ForgeAuthRequiredError` strictly on HTTP 401/403/unauth-429.
- `llm/router.py`: LiteLLM Router with SiliconFlow -> Groq -> OpenRouter fallbacks and tool-calling agent loop.
- `tools/registry.py`: `TOOL_SCHEMAS` and `ToolDispatcher` propagating `ForgeAuthRequiredError` and handling filesystem inspection.
- `agents/`: `dupe_agent`, `claim_agent`, `arch_agent` with deterministic pre-seeding and `orchestrator.py` parallel execution and rollup.
- `tui/`: Textual app displaying intent prompt on clean repos, inline PAT recovery on auth failure, and live 3-pane dashboard.
- `main.py`: Clean CLI entrypoint supporting positional intent/issue, `--mock`, and `--web`.

**Tech Stack:** Python 3.12, Textual, LiteLLM, HTTPX, Pydantic v2, Pytest, Pytest-asyncio.

## Global Constraints
- Follow `AGENT.md`: **NEVER run `git push`**.
- 6 atomic commits on top of Milestone 1 (`abb2f2e`) with VLC-style commit messages.
- Run `pytest -v` before every commit.

---

### Task 1: Zero-Friction Intent & Progressive Auth Plumbing

**Files:**
- Modify: `src/oss_triage/llm/schemas.py`
- Modify: `src/oss_triage/tools/local_git.py`
- Modify: `src/oss_triage/tools/forge_api.py`
- Modify: `.env.example`
- Modify: `tests/test_schemas.py`
- Modify: `tests/test_local_git.py`
- Modify: `tests/test_forge_api.py`

- [ ] **Step 1: Write failing tests in `tests/test_schemas.py`, `tests/test_local_git.py`, and `tests/test_forge_api.py` for `user_intent`, `needs_user_intent`, target override parsing (issue ID, URL, intent string), CLI-first token resolution, and `ForgeAuthRequiredError`**
- [ ] **Step 2: Run tests to verify RED failure**
- [ ] **Step 3: Implement `user_intent` in `schemas.py`, `needs_user_intent` and target resolution in `local_git.py`, `ForgeAuthRequiredError` in `forge_api.py`, and clean `.env.example`**
- [ ] **Step 4: Run tests to verify GREEN**
- [ ] **Step 5: Run full pytest suite and commit Feature 1 (`forge/ux: hide PAT setup behind gh/glab CLI and add intent-first discovery`)**

---

### Task 2: LiteLLM Router & Structured Output Parser

**Files:**
- Modify: `src/oss_triage/config.py`
- Modify: `src/oss_triage/llm/router.py`
- Modify: `tests/test_router.py`

- [ ] **Step 1: Write/verify failing tests in `tests/test_router.py`**
- [ ] **Step 2: Implement LiteLLM router and `run_agent_loop` with streaming events and JSON repair**
- [ ] **Step 3: Run `pytest tests/test_router.py` to verify GREEN**
- [ ] **Step 4: Commit Feature 2 (`llm/router: implement LiteLLM Router with multi-provider fallback`)**

---

### Task 3: OpenAI-Compatible Tool Registry & Dispatcher

**Files:**
- Modify: `src/oss_triage/tools/registry.py`
- Modify: `tests/test_registry.py`

- [ ] **Step 1: Write/verify failing tests in `tests/test_registry.py` including `ForgeAuthRequiredError` propagation**
- [ ] **Step 2: Implement `TOOL_SCHEMAS` and `ToolDispatcher`**
- [ ] **Step 3: Run `pytest tests/test_registry.py` to verify GREEN**
- [ ] **Step 4: Commit Feature 3 (`tools/registry: add tool schemas and async forge/git dispatcher`)**

---

### Task 4: Prompts, 3 Parallel Sub-Agents & Orchestrator

**Files:**
- Modify: `src/oss_triage/llm/prompts.py`
- Modify: `src/oss_triage/agents/dupe_agent.py`
- Modify: `src/oss_triage/agents/claim_agent.py`
- Modify: `src/oss_triage/agents/arch_agent.py`
- Modify: `src/oss_triage/agents/orchestrator.py`
- Modify: `tests/test_agents.py`

- [ ] **Step 1: Write failing tests in `tests/test_agents.py` covering planned `user_intent` handling and deterministic signals**
- [ ] **Step 2: Implement prompts and specialist sub-agents**
- [ ] **Step 3: Run `pytest tests/test_agents.py` to verify GREEN**
- [ ] **Step 4: Commit Feature 4 (`agents: implement dupe, claim, and arch agents with orchestrator`)**

---

### Task 5: Zero-Friction 3-Pane Textual TUI

**Files:**
- Modify: `src/oss_triage/tui/styles.tcss`
- Modify: `src/oss_triage/tui/widgets/header_bar.py`
- Modify: `src/oss_triage/tui/widgets/agent_pane.py`
- Modify: `src/oss_triage/tui/widgets/verdict_view.py`
- Modify: `src/oss_triage/tui/widgets/diff_view.py`
- Modify: `src/oss_triage/tui/widgets/trace_view.py`
- Modify: `src/oss_triage/tui/widgets/command_bar.py`
- Modify: `src/oss_triage/tui/app.py`
- Modify: `tests/test_tui.py`

- [ ] **Step 1: Write failing tests in `tests/test_tui.py` for intent prompt card on clean repo, inline auth recovery on `ForgeAuthRequiredError`, and live dashboard rendering**
- [ ] **Step 2: Implement TUI widgets and `TriageApp`**
- [ ] **Step 3: Run `pytest tests/test_tui.py` to verify GREEN**
- [ ] **Step 4: Commit Feature 5 (`tui: build zero-friction 3-pane Textual dashboard with intent prompt`)**

---

### Task 6: Wire Production CLI Entrypoint

**Files:**
- Modify: `src/oss_triage/main.py`
- Modify: `tests/test_cli.py`

- [ ] **Step 1: Write failing tests in `tests/test_cli.py` for zero-friction CLI arguments**
- [ ] **Step 2: Implement clean CLI in `main.py`**
- [ ] **Step 3: Run `pytest tests/test_cli.py` and full suite `pytest -v`**
- [ ] **Step 4: Commit Feature 6 (`cli: wire zero-input triage entrypoint, --mock preview, and --web mode`)**
- [ ] **Step 5: Run final verification (`git status`, `git log -n 7 --stat`, full pytest suite)**
