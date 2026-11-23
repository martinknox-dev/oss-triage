"""Forge API client for GitHub and GitLab REST v4 APIs."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import os
import urllib.parse
from typing import Any

import httpx

from oss_triage.config import settings
from oss_triage.llm.schemas import FileCollision, ForgeType


async def _run_subprocess(cmd: list[str]) -> tuple[int, str, str]:
    """Execute a local CLI tool asynchronously."""
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await proc.communicate()
        return (
            proc.returncode or 0,
            stdout.decode("utf-8", errors="replace"),
            stderr.decode("utf-8", errors="replace"),
        )
    except FileNotFoundError:
        return 1, "", f"Command {cmd[0]} not found"
    except Exception as e:
        return 1, "", str(e)


def _compute_age_days(iso_timestamp: str | None) -> int | None:
    """Calculate age in days from an ISO 8601 timestamp."""
    if not iso_timestamp:
        return None
    try:
        clean_ts = iso_timestamp.replace("Z", "+00:00")
        dt = datetime.fromisoformat(clean_ts)
        now = datetime.now(timezone.utc)
        return max(0, (now - dt).days)
    except Exception:
        return None


class ForgeClient:
    """Asynchronous client for interacting with GitHub and GitLab REST v4 APIs."""

    def __init__(
        self,
        token: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.token = token
        self.transport = transport

    async def resolve_token(
        self,
        forge: ForgeType,
        host: str,
        runtime_token: str | None = None,
    ) -> str | None:
        """Resolve authentication token in priority order:

        1. Explicit runtime PAT override
        2. Client-level default token
        3. Environment variable (GITHUB_TOKEN / GITLAB_TOKEN)
        4. Local CLI token via gh or glab
        5. Unauthenticated fallback (None)
        """
        if runtime_token:
            return runtime_token.strip()

        if self.token:
            return self.token.strip()

        # Check environment variables
        if forge == "github":
            env_token = os.getenv("GITHUB_TOKEN") or settings.github_token
            if env_token:
                return env_token.strip()
            # Try GitHub CLI
            code, out, _ = await _run_subprocess(["gh", "auth", "token"])
            if code == 0 and out.strip():
                return out.strip()
        else:
            env_token = os.getenv("GITLAB_TOKEN") or settings.gitlab_token
            if env_token:
                return env_token.strip()
            # Try GitLab CLI
            code, out, _ = await _run_subprocess(["glab", "config", "get", "token", "--host", host])
            if code == 0 and out.strip():
                return out.strip()

        return None

    def _get_http_client(self, forge: ForgeType, token: str | None = None) -> httpx.AsyncClient:
        """Create an httpx.AsyncClient with appropriate headers and transport."""
        headers = {
            "User-Agent": "oss-triage/0.1.0",
        }
        if forge == "github":
            headers["Accept"] = "application/vnd.github+json"
            if token:
                headers["Authorization"] = f"Bearer {token}"
        else:
            if token:
                headers["PRIVATE-TOKEN"] = token

        return httpx.AsyncClient(
            transport=self.transport,
            headers=headers,
            timeout=15.0,
        )

    async def find_file_collisions(
        self,
        forge: ForgeType,
        host: str,
        repo_path: str,
        touched_files: list[str],
    ) -> list[FileCollision]:
        """Fetch open PRs/MRs and detect overlapping modified file paths."""
        if not touched_files:
            return []

        touched_set = set(touched_files)
        token = await self.resolve_token(forge, host)
        collisions: list[FileCollision] = []

        async with self._get_http_client(forge, token) as client:
            if forge == "github":
                # GitHub REST API
                base_url = (
                    "https://api.github.com"
                    if host == "github.com"
                    else f"https://{host}/api/v3"
                )
                prs_url = f"{base_url}/repos/{repo_path}/pulls?state=open&sort=updated&direction=desc&per_page=15"
                res = await client.get(prs_url)
                if res.status_code != 200:
                    return []
                prs = res.json()
                for pr in prs:
                    pr_num = pr.get("number")
                    if not pr_num:
                        continue
                    files_url = f"{base_url}/repos/{repo_path}/pulls/{pr_num}/files"
                    f_res = await client.get(files_url)
                    if f_res.status_code != 200:
                        continue
                    files_data = f_res.json()
                    pr_files = [item.get("filename") for item in files_data if item.get("filename")]
                    overlap = sorted(touched_set.intersection(pr_files))
                    if overlap:
                        collisions.append(
                            FileCollision(
                                pr_mr_number=pr_num,
                                title=pr.get("title", f"PR #{pr_num}"),
                                url=pr.get("html_url", ""),
                                author=pr.get("user", {}).get("login", "unknown"),
                                overlapping_files=overlap,
                            )
                        )
            else:
                # GitLab REST API v4: URL-encode repo_path and use project-scoped iid
                encoded_path = urllib.parse.quote(repo_path, safe="")
                base_url = f"https://{host}/api/v4/projects/{encoded_path}"
                mrs_url = f"{base_url}/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=15"
                res = await client.get(mrs_url)
                if res.status_code != 200:
                    return []
                mrs = res.json()
                for mr in mrs:
                    mr_iid = mr.get("iid")
                    if not mr_iid:
                        continue
                    diffs_url = f"{base_url}/merge_requests/{mr_iid}/diffs"
                    d_res = await client.get(diffs_url)
                    if d_res.status_code != 200:
                        continue
                    diffs_data = d_res.json()
                    mr_files: set[str] = set()
                    for d in diffs_data:
                        if d.get("new_path"):
                            mr_files.add(d["new_path"])
                        if d.get("old_path"):
                            mr_files.add(d["old_path"])
                    overlap = sorted(touched_set.intersection(mr_files))
                    if overlap:
                        collisions.append(
                            FileCollision(
                                pr_mr_number=mr_iid,
                                title=mr.get("title", f"MR !{mr_iid}"),
                                url=mr.get("web_url", ""),
                                author=mr.get("author", {}).get("username", "unknown"),
                                overlapping_files=overlap,
                            )
                        )

        return collisions

    async def fetch_issue_with_comments(
        self,
        forge: ForgeType,
        host: str,
        repo_path: str,
        issue_number: int,
    ) -> dict[str, Any]:
        """Fetch issue metadata, assignees, and comments with comment_age_days."""
        token = await self.resolve_token(forge, host)
        async with self._get_http_client(forge, token) as client:
            if forge == "github":
                base_url = (
                    "https://api.github.com"
                    if host == "github.com"
                    else f"https://{host}/api/v3"
                )
                issue_res = await client.get(f"{base_url}/repos/{repo_path}/issues/{issue_number}")
                issue_data = issue_res.json() if issue_res.status_code == 200 else {}

                comments_res = await client.get(f"{base_url}/repos/{repo_path}/issues/{issue_number}/comments")
                raw_comments = comments_res.json() if comments_res.status_code == 200 else []

                assignees = [
                    a.get("login") for a in issue_data.get("assignees", []) if a.get("login")
                ]

                normalized_comments = []
                for c in raw_comments:
                    normalized_comments.append(
                        {
                            "id": c.get("id"),
                            "author": c.get("user", {}).get("login", "unknown"),
                            "body": c.get("body", ""),
                            "created_at": c.get("created_at", ""),
                            "comment_age_days": _compute_age_days(c.get("created_at")),
                            "url": c.get("html_url", ""),
                        }
                    )

                return {
                    "number": issue_data.get("number", issue_number),
                    "title": issue_data.get("title", ""),
                    "url": issue_data.get("html_url", ""),
                    "state": issue_data.get("state", ""),
                    "author": issue_data.get("user", {}).get("login", "unknown"),
                    "assignees": assignees,
                    "body": issue_data.get("body", ""),
                    "created_at": issue_data.get("created_at", ""),
                    "updated_at": issue_data.get("updated_at", ""),
                    "comments": normalized_comments,
                }
            else:
                encoded_path = urllib.parse.quote(repo_path, safe="")
                base_url = f"https://{host}/api/v4/projects/{encoded_path}"

                issue_res = await client.get(f"{base_url}/issues/{issue_number}")
                issue_data = issue_res.json() if issue_res.status_code == 200 else {}

                notes_res = await client.get(f"{base_url}/issues/{issue_number}/notes?sort=asc")
                raw_notes = notes_res.json() if notes_res.status_code == 200 else []

                assignees = [
                    a.get("username") for a in issue_data.get("assignees", []) if a.get("username")
                ]

                normalized_comments = []
                for n in raw_notes:
                    # Filter out system notes if needed, but preserve user comments
                    normalized_comments.append(
                        {
                            "id": n.get("id"),
                            "author": n.get("author", {}).get("username", "unknown"),
                            "body": n.get("body", ""),
                            "created_at": n.get("created_at", ""),
                            "comment_age_days": _compute_age_days(n.get("created_at")),
                            "url": f"{issue_data.get('web_url', '')}#note_{n.get('id')}",
                        }
                    )

                return {
                    "number": issue_data.get("iid", issue_number),
                    "title": issue_data.get("title", ""),
                    "url": issue_data.get("web_url", ""),
                    "state": issue_data.get("state", ""),
                    "author": issue_data.get("author", {}).get("username", "unknown"),
                    "assignees": assignees,
                    "body": issue_data.get("description", ""),
                    "created_at": issue_data.get("created_at", ""),
                    "updated_at": issue_data.get("updated_at", ""),
                    "comments": normalized_comments,
                }

    async def search_related_items(
        self,
        forge: ForgeType,
        host: str,
        repo_path: str,
        query: str,
    ) -> list[dict[str, Any]]:
        """Search top recent issues and PRs/MRs matching query string."""
        token = await self.resolve_token(forge, host)
        results: list[dict[str, Any]] = []
        q_lower = query.lower()

        async with self._get_http_client(forge, token) as client:
            if forge == "github":
                base_url = (
                    "https://api.github.com"
                    if host == "github.com"
                    else f"https://{host}/api/v3"
                )
                res = await client.get(
                    f"{base_url}/repos/{repo_path}/issues?state=all&sort=updated&direction=desc&per_page=30"
                )
                if res.status_code == 200:
                    items = res.json()
                    for item in items:
                        title = item.get("title", "")
                        body = item.get("body", "") or ""
                        if q_lower in title.lower() or q_lower in body.lower():
                            results.append(
                                {
                                    "number": item.get("number"),
                                    "title": title,
                                    "url": item.get("html_url", ""),
                                    "state": item.get("state", ""),
                                    "updated_at": item.get("updated_at", ""),
                                }
                            )
            else:
                encoded_path = urllib.parse.quote(repo_path, safe="")
                base_url = f"https://{host}/api/v4/projects/{encoded_path}"
                res = await client.get(
                    f"{base_url}/issues?order_by=updated_at&sort=desc&per_page=30"
                )
                if res.status_code == 200:
                    items = res.json()
                    for item in items:
                        title = item.get("title", "")
                        desc = item.get("description", "") or ""
                        if q_lower in title.lower() or q_lower in desc.lower():
                            results.append(
                                {
                                    "number": item.get("iid"),
                                    "title": title,
                                    "url": item.get("web_url", ""),
                                    "state": item.get("state", ""),
                                    "updated_at": item.get("updated_at", ""),
                                }
                            )

        return results
