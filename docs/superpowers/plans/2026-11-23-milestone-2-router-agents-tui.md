# Milestone 2: LLM Router, Tool Registry, 3 Parallel Sub-Agents, and Textual TUI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the complete multi-agent orchestration and UI stack for `oss-triage`, consisting of a LiteLLM router with fallback, an OpenAI-compatible tool registry, 3 parallel specialist sub-agents (`dupe`, `claim`, `arch`), an orchestrator with deterministic rollup, a 3-pane Textual TUI dashboard, and an integrated CLI entrypoint.

**Architecture:** 
- `llm/router.py`: Configures `litellm.Router` with priority groups and provider fallbacks (SiliconFlow -> Groq -> OpenRouter), retries, and an agent loop that runs tool calls, repairs malformed JSON, and parses structured `AgentFinding` models.
- `tools/registry.py`: OpenAI function-calling schemas and `ToolDispatcher` executing forge/git operations safely with path-traversal prevention and `AgentEvent` emission.
- `agents/`: Deterministic signal pre-seeding (`FileCollision`, `fetch_issue_with_comments`), specialized prompts (`dupe`, `claim`, `arch`), and an `orchestrator.py` executing all 3 agents concurrently via `asyncio.gather` with deterministic `STOP`/`CAUTION`/`GO` rollup.
- `tui/`: High-contrast 3-pane Textual dashboard (`HeaderBar`, `AgentPane`, `VerdictView`, `DiffView`, `TraceView`, `CommandBar`) streaming live `AgentEvent` telemetry and supporting slash commands (`/audit`, `/check`, `/token`).
- `main.py`: CLI entrypoint handling local repo auto-discovery, URL/issue targets, `--mock` offline preview mode, and `--web` mode.

**Tech Stack:** Python 3.12, Textual, LiteLLM Router, HTTPX, Pydantic v2, python-dotenv, Pytest, Pytest-asyncio.

## Global Constraints
- Strictly follow `AGENT.md` commit hygiene: **NEVER run `git push`**.
- 5 atomic commits total with VLC-style commit messages (`<scope>: <imperative summary in lowercase, max 72 chars, no period>` + wrapped explanation body).
- Every commit must pass `pytest -v` with zero errors.
- Strict TDD: failing tests first before minimal implementation.

---

### Task 1: LiteLLM Router & Structured Output Parser (`llm/router.py`)

**Files:**
- Create: `tests/test_router.py`
- Modify: `src/oss_triage/config.py`
- Modify: `src/oss_triage/llm/router.py`

**Interfaces:**
- Produces:
  - `create_router(settings: Settings | None = None) -> litellm.Router`
  - `async def run_agent_loop(router: litellm.Router, messages: list[dict], tools: list[dict] | None = None, dispatcher: Any = None, event_queue: asyncio.Queue[AgentEvent] | None = None, agent_name: AgentName = "dupe_agent", max_turns: int = 4) -> tuple[AgentFinding, str]`

- [ ] **Step 1: Write failing tests in `tests/test_router.py` for router initialization, provider list, fallback configuration, tool-calling execution loop, JSON repair retry, and `AgentFinding` validation**
- [ ] **Step 2: Run `pytest tests/test_router.py` and confirm failure (RED)**
- [ ] **Step 3: Update `config.py` and implement `router.py` with `create_router` and `run_agent_loop`**
- [ ] **Step 4: Run `pytest tests/test_router.py` to verify GREEN**
- [ ] **Step 5: Run full suite `pytest -v` and commit Feature 1 (`llm/router: implement LiteLLM Router with multi-provider fallback`)**

---

### Task 2: OpenAI-Compatible Tool Registry & Dispatcher (`tools/registry.py`)

**Files:**
- Create: `tests/test_registry.py`
- Modify: `src/oss_triage/tools/registry.py`

**Interfaces:**
- Produces:
  - `TOOL_SCHEMAS: list[dict]`
  - `class ToolDispatcher`:
    - `__init__(repo_context: RepoContext, forge_client: ForgeClient, base_path: Path | None = None, event_queue: asyncio.Queue[AgentEvent] | None = None, agent_name: AgentName | None = None)`
    - `async def call_tool(name: str, arguments: dict | str) -> str`
    - `async def search_related_items(query: str, state: str = "all") -> str`
    - `async def fetch_issue_with_comments(issue_number: int) -> str`
    - `async def find_file_collisions() -> str`
    - `async def read_repo_file(relative_path: str) -> str`

- [ ] **Step 1: Write failing tests in `tests/test_registry.py` testing schema validity, path traversal protection, tool dispatching, exception encapsulation, and event emission**
- [ ] **Step 2: Run `pytest tests/test_registry.py` and confirm failure (RED)**
- [ ] **Step 3: Implement `TOOL_SCHEMAS` and `ToolDispatcher` in `src/oss_triage/tools/registry.py`**
- [ ] **Step 4: Run `pytest tests/test_registry.py` to verify GREEN**
- [ ] **Step 5: Run full suite `pytest -v` and commit Feature 2 (`tools/registry: add tool schemas and async forge/git dispatcher`)**

---

### Task 3: Prompts, 3 Parallel Sub-Agents & Orchestrator (`prompts.py`, `agents/*`)

**Files:**
- Create: `tests/test_agents.py`
- Modify: `src/oss_triage/llm/prompts.py`
- Modify: `src/oss_triage/agents/dupe_agent.py`
- Modify: `src/oss_triage/agents/claim_agent.py`
- Modify: `src/oss_triage/agents/arch_agent.py`
- Modify: `src/oss_triage/agents/orchestrator.py`

**Interfaces:**
- Produces:
  - `DUPE_AGENT_PROMPT`, `CLAIM_AGENT_PROMPT`, `ARCH_AGENT_PROMPT`
  - `async def run_dupe_agent(...) -> AgentFinding`
  - `async def run_claim_agent(...) -> AgentFinding`
  - `async def run_arch_agent(...) -> AgentFinding`
  - `class Orchestrator`:
    - `async def triage(repo_context: RepoContext, event_queue: asyncio.Queue[AgentEvent] | None = None) -> TriageReport`

- [ ] **Step 1: Write failing tests in `tests/test_agents.py` covering prompt formatting, deterministic pre-seeding, temporal claim calculation (14-day STOP vs 21-day stale CAUTION), parallel agent execution, and deterministic verdict rollup**
- [ ] **Step 2: Run `pytest tests/test_agents.py` and confirm failure (RED)**
- [ ] **Step 3: Implement prompts in `prompts.py`, sub-agents in `dupe_agent.py`, `claim_agent.py`, `arch_agent.py`, and `Orchestrator` in `orchestrator.py`**
- [ ] **Step 4: Run `pytest tests/test_agents.py` to verify GREEN**
- [ ] **Step 5: Run full suite `pytest -v` and commit Feature 3 (`agents: implement dupe, claim, and arch agents with orchestrator`)**

---

### Task 4: 3-Pane Textual Mission Control TUI (`tui/*`)

**Files:**
- Create: `tests/test_tui.py`
- Modify: `src/oss_triage/tui/styles.tcss`
- Modify: `src/oss_triage/tui/widgets/header_bar.py`
- Modify: `src/oss_triage/tui/widgets/agent_pane.py`
- Modify: `src/oss_triage/tui/widgets/verdict_view.py`
- Modify: `src/oss_triage/tui/widgets/diff_view.py`
- Modify: `src/oss_triage/tui/widgets/trace_view.py`
- Modify: `src/oss_triage/tui/widgets/command_bar.py`
- Modify: `src/oss_triage/tui/app.py`

**Interfaces:**
- Produces:
  - `class HeaderBar(Widget)`
  - `class AgentPane(Widget)`
  - `class VerdictView(Widget)`
  - `class DiffView(Widget)`
  - `class TraceView(Widget)`
  - `class CommandBar(Widget)`
  - `class TriageApp(App)`

- [ ] **Step 1: Write failing tests in `tests/test_tui.py` using Textual `Pilot` to test mounting with `mock_report.json`, tab switching, widget rendering, event queue streaming, and command bar commands (`/audit`, `/check`, `/token`)**
- [ ] **Step 2: Run `pytest tests/test_tui.py` and confirm failure (RED)**
- [ ] **Step 3: Implement `styles.tcss`, widgets, and `TriageApp` in `src/oss_triage/tui/`**
- [ ] **Step 4: Run `pytest tests/test_tui.py` to verify GREEN**
- [ ] **Step 5: Run full suite `pytest -v` and commit Feature 4 (`tui: build 3-pane Textual dashboard with verdict, diff, and trace views`)**

---

### Task 5: Wire Production CLI Entrypoint (`main.py`)

**Files:**
- Create: `tests/test_cli.py`
- Modify: `src/oss_triage/main.py`

**Interfaces:**
- Produces:
  - CLI arguments: `target` (optional), `--mock`, `--web`, `--port`, `--token`
  - `cli()` entrypoint launching live TUI, mock preview, or `textual serve`

- [ ] **Step 1: Write failing tests in `tests/test_cli.py` testing argument parsing, `--mock` flag behavior, and target parsing**
- [ ] **Step 2: Run `pytest tests/test_cli.py` and confirm failure (RED)**
- [ ] **Step 3: Implement live CLI runner and web mode launcher in `src/oss_triage/main.py`**
- [ ] **Step 4: Run `pytest tests/test_cli.py` and full suite `pytest -v` to verify GREEN**
- [ ] **Step 5: Commit Feature 5 (`cli: wire live triage orchestrator, --mock preview, and --web mode`)**
- [ ] **Step 6: Run final verification checks (`git status`, `git log -n 6 --stat`, `pytest -v`) and present report without pushing**
