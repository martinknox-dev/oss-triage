"""Configuration management for oss-triage."""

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

    primary_model: str = "deepseek-ai/DeepSeek-V3"
    fallback_model: str = "groq/llama-3.3-70b-versatile"
    max_diff_chars: int = 25000


settings = Settings()
