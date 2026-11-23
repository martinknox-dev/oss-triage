# GEMINI.md — Git & Commit Hygiene Rules

All coding agents (`agy`, OpenCode, Claude Code) and contributors working in this repository must follow these rules strictly.

---

## 1. Push Policy (Hard Rule)
- **NEVER run `git push` automatically.** Leave all commits local until the user explicitly instructs you to push.
- **NEVER run `git push --force` or rewrite shared history** (`git rebase`, `git commit --amend` on already-pushed commits) unless explicitly asked.

---

## 2. Commit Granularity (Atomic & Per-Feature)
- **One logical feature or complete fix per commit.** Group all related implementation files and unit tests for a single capability into one clean commit.
- **No micro-commits:** Do not create separate commits for single-line edits, typo fixes to code you just wrote in the same task, or half-finished steps.
- **No kitchen-sink commits:** Never bundle unrelated changes (e.g., TUI styling + GitLab API logic + dependency updates) into a single commit.
- **Verify before committing:** Every commit must pass `pytest` and leave the working tree runnable. Never commit broken code, `.env` files, or debug print statements.
- **Stage intentionally:** Use `git add <specific-paths>` instead of blind `git add .` so untracked scratch files never leak into history.

---

## 3. Commit Message Format (VLC Style)
Format every commit message using `<module>: <imperative summary>` followed by a blank line and a concise body:

    <scope>: <imperative summary in lowercase, max 72 chars, no period>

    <Body wrapped at 72 characters explaining WHY the change is needed and
    any non-obvious trade-offs. Focus on intent, not a line-by-line
    recap of the diff.>

### Rules
1. **Prefix with the module/subsystem:**
   - `schemas:` (`src/oss_triage/llm/schemas.py`)
   - `llm/router:` (`src/oss_triage/llm/router.py`, `prompts.py`)
   - `tools/local_git:` (`src/oss_triage/tools/local_git.py`)
   - `tools/forge_api:` (`src/oss_triage/tools/forge_api.py`)
   - `agents:` or `agents/<name>:` (`orchestrator.py`, `dupe_agent.py`, etc.)
   - `tui:` or `tui/<widget>:` (`app.py`, `styles.tcss`, `verdict_view.py`, etc.)
   - `build:` / `docs:` / `tests:` (`pyproject.toml`, `README.md`, fixtures)
2. **Subject line:** Use imperative mood (`add`, `fix`, `implement`, `enforce`, `extract`), lowercase after the colon (except proper nouns/acronyms like `GitLab`, `PAT`, `TUI`), under 72 characters, and **no trailing period**.
3. **Body:** Separate from the subject with one blank line. Wrap lines at 72 characters. Omit the body only for trivial single-file doc/config updates.
4. **No bot trailers:** Do not append `Co-authored-by:` or auto-generated tool signatures.

### Good Examples
    tools/local_git: detect upstream remote and extract branch issue ID

    Prefer `upstream` over `origin` when resolving target repositories so
    forked clones triage against the canonical project. Parse issue numbers
    from common branch naming patterns (e.g., fix/issue-142, bug/27337).

    tools/forge_api: add deterministic file-path collision detection

    Compare local `git diff --name-only` paths against modified files in
    the 15 most recently updated open PRs/MRs to catch overlapping work
    without relying on keyword search.

    agents/claim: distinguish active claims from stale dibs

    Mark comments within 14 days or linked to an open PR/MR as STOP, and
    downgrade unlinked claims older than 21 days to CAUTION so abandoned
    threads do not block contributors.

### Bad Examples (Do Not Write These)
- `update local_git.py` (missing scope, vague)
- `tools/local_git: Fixed bug in remote parser.` (past tense, capitalized, trailing period)
- `wip` / `fix typo` / `minor changes` (non-atomic noise)

---

## 4. Branch Workflow
- Keep `main` clean and releasable at all times.
- Do active feature work on dedicated branches (`feat/<area>`, `fix/<issue>`).
- Before finishing any task, run `git status` and `git log -n 3` to verify commit boundaries and message formatting, then report the local commit summary to the user and wait for push instructions.