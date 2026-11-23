"""Configuration management for oss-triage."""

from __future__ import annotations

import os
from pydantic import BaseModel, Field
from dotenv import load_dotenv

load_dotenv()


class Settings(BaseModel):
    siliconflow_api_key: str | None = Field(default_factory=lambda: os.getenv("SILICONFLOW_API_KEY"))
    groq_api_key: str | None = Field(default_factory=lambda: os.getenv("GROQ_API_KEY"))
    openrouter_api_key: str | None = Field(default_factory=lambda: os.getenv("OPENROUTER_API_KEY"))
    github_token: str | None = Field(default_factory=lambda: os.getenv("GITHUB_TOKEN"))
    gitlab_token: str | None = Field(default_factory=lambda: os.getenv("GITLAB_TOKEN"))

    siliconflow_model: str = Field(default_factory=lambda: os.getenv("SILICONFLOW_MODEL", "openai/deepseek-ai/DeepSeek-V3"))
    siliconflow_api_base: str = Field(default_factory=lambda: os.getenv("SILICONFLOW_API_BASE", "https://api.siliconflow.com/v1"))
    groq_model: str = Field(default_factory=lambda: os.getenv("GROQ_MODEL", "groq/llama-3.3-70b-versatile"))
    openrouter_model: str = Field(default_factory=lambda: os.getenv("OPENROUTER_MODEL", "openrouter/deepseek/deepseek-chat"))

    primary_model: str = "triage-fast"
    max_diff_chars: int = 25000


settings = Settings()
