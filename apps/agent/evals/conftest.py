"""
Shared fixtures for the agent eval suite.

Mirrors the sys.modules stubs from tests/conftest.py so that agent modules
can be imported without a live Phoenix collector or real Anthropic key.
"""

import json
import os
import sys
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

# Load .env first so real credentials (e.g. ANTHROPIC_API_KEY) take precedence
# over the test-safe fallbacks below.
from dotenv import load_dotenv
load_dotenv()

# Fallbacks for vars not present in .env — keep tests runnable without a full env
os.environ.setdefault("ANTHROPIC_API_KEY", "sk-ant-test")
os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/test")
os.environ.setdefault("CORS_ORIGINS", "http://localhost:5173")
os.environ.setdefault("PHOENIX_COLLECTOR_ENDPOINT", "http://localhost:4317")

# Stub out Phoenix / OpenInference
for _mod in (
    "phoenix",
    "phoenix.otel",
    "openinference",
    "openinference.instrumentation",
    "openinference.instrumentation.langchain",
):
    sys.modules.setdefault(_mod, MagicMock())

import pytest
from langchain_core.messages import AIMessage, ToolMessage

from agent.agent import OwnerOutput
from agent.models import PaymentRow

# ---------------------------------------------------------------------------
# Golden dataset loader
# ---------------------------------------------------------------------------

FIXTURES_DIR = Path(__file__).parent / "fixtures"


def load_golden() -> list[dict]:
    """Load all labeled examples from golden.json."""
    with open(FIXTURES_DIR / "golden.json") as f:
        return json.load(f)


# ---------------------------------------------------------------------------
# LLM mock helpers
# ---------------------------------------------------------------------------

def _make_tool_call_message(tool_name: str, tool_args: dict, call_id: str | None = None) -> AIMessage:
    """Build an AIMessage that asks the agent to call one tool."""
    call_id = call_id or f"call_{tool_name}"
    return AIMessage(
        content="",
        tool_calls=[{"name": tool_name, "args": tool_args, "id": call_id}],
    )


def _make_stop_message() -> AIMessage:
    """Build an AIMessage with no tool calls — signals the agent to stop looping."""
    return AIMessage(content="I have enough information to make my determination.")


def _make_structured_mock(owner: str, confidence: str = "high", reasoning: str = "Test reasoning.") -> MagicMock:
    """Build a mock for structured_llm that returns the given OwnerOutput."""
    result = OwnerOutput(owner=owner, confidence=confidence, reasoning=reasoning)
    mock = MagicMock()
    mock.invoke = MagicMock(return_value=result)
    return mock


@contextmanager
def mock_llm(tool_call_sequence: list[AIMessage], expected_owner: str, confidence: str = "high"):
    """
    Context manager that patches agent.agent.llm and agent.agent.structured_llm.

    tool_call_sequence: list of AIMessage objects (with or without tool_calls).
        The last message should have no tool_calls to stop the loop.
    expected_owner: owner string for the structured LLM to return.
    """
    mock_tool_llm = MagicMock()
    mock_tool_llm.invoke = MagicMock(side_effect=tool_call_sequence)

    mock_struct_llm = _make_structured_mock(expected_owner, confidence)

    with (
        patch("agent.agent.llm", mock_tool_llm),
        patch("agent.agent.structured_llm", mock_struct_llm),
    ):
        yield mock_tool_llm, mock_struct_llm


# ---------------------------------------------------------------------------
# DB mock helpers
# ---------------------------------------------------------------------------

DB_PATCH_TARGETS = {
    "fetch_by_description": "agent.agent.fetch_by_description",
    "fetch_by_statement_name": "agent.agent.fetch_by_statement_name",
    "fetch_by_address": "agent.agent.fetch_by_address",
    "explore_by_category": "agent.agent.explore_by_category",
}


@contextmanager
def mock_db(history: dict[str, list[dict]] | None = None):
    """
    Context manager that patches all four DB fetch functions.

    history: mapping of function name → list of rows to return.
    Any function not listed returns an empty list.
    """
    history = history or {}
    patches = []
    mocks = {}
    for fn_name, patch_target in DB_PATCH_TARGETS.items():
        rows = history.get(fn_name, [])
        m = AsyncMock(return_value=rows)
        patches.append(patch(patch_target, m))
        mocks[fn_name] = m

    with patches[0], patches[1], patches[2], patches[3]:
        yield mocks


# ---------------------------------------------------------------------------
# pytest fixtures
# ---------------------------------------------------------------------------

@pytest.fixture
def golden_cases() -> list[dict]:
    return load_golden()


@pytest.fixture
def mock_db_empty():
    """Patch all DB functions to return empty lists."""
    with mock_db() as mocks:
        yield mocks


def extract_tool_names(messages: list) -> list[str]:
    """
    Extract the names of tools actually called from the agent message history.
    Returns them in call order (deduplication not applied).
    """
    names = []
    for msg in messages:
        if isinstance(msg, AIMessage) and msg.tool_calls:
            for tc in msg.tool_calls:
                names.append(tc["name"])
    return names
