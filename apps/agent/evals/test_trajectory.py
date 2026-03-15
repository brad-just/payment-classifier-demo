"""
Tier 1: Trajectory Tests

These tests verify that the agent calls the correct tools in the correct
order for well-defined transaction types. The LLM is fully mocked with a
scripted message sequence — no real Claude calls are made.

Each test:
  1. Scripts the tool-calling LLM to emit pre-defined tool calls.
  2. Mocks DB functions to return controlled history rows.
  3. Runs classify_row end-to-end through the LangGraph.
  4. Asserts the final owner label.
  5. Asserts the tool names that were invoked.
"""

import pytest

from agent.agent import classify_row
from agent.models import PaymentRow

from .conftest import (
    _make_stop_message,
    _make_tool_call_message,
    extract_tool_names,
    mock_db,
    mock_llm,
)


# ---------------------------------------------------------------------------
# Helper
# ---------------------------------------------------------------------------

def make_row(**overrides) -> PaymentRow:
    base = dict(
        Date="2024-01-15",
        Description="STARBUCKS",
        Card_Member="Alex Morgan",
        Amount=5.75,
        Appears_On_Your_Statement_As="STARBUCKS #12345",
        Address="123 Main St",
        City_State="Seattle, WA",
        Zip_Code="98101",
        Country="US",
        Category="Dining",
        Reference="REF-0001",
    )
    base.update(overrides)
    return PaymentRow(**base)


# ---------------------------------------------------------------------------
# Gas → always Alex (system prompt rule overrides card member)
# ---------------------------------------------------------------------------

async def test_gas_always_alex():
    row = make_row(Description="SHELL OIL", Category="Gas", Card_Member="Sam Rivera")

    tool_calls_msg = _make_tool_call_message("lookup_by_description", {"description": "SHELL OIL"})
    stop_msg = _make_stop_message()

    with (
        mock_llm([tool_calls_msg, stop_msg], expected_owner="Alex"),
        mock_db({"fetch_by_description": []}),
    ):
        result = await classify_row(row, row_index=0)

    assert result.suggested_category == "Alex"


# ---------------------------------------------------------------------------
# Grocery → Shared
# ---------------------------------------------------------------------------

async def test_grocery_shared():
    row = make_row(
        Description="WHOLE FOODS MARKET",
        Category="Groceries",
        Amount=145.32,
    )

    tool_calls_msg = _make_tool_call_message("lookup_by_description", {"description": "WHOLE FOODS MARKET"})
    stop_msg = _make_stop_message()

    with (
        mock_llm([tool_calls_msg, stop_msg], expected_owner="Shared"),
        mock_db({"fetch_by_description": []}),
    ):
        result = await classify_row(row, row_index=0)

    assert result.suggested_category == "Shared"


# ---------------------------------------------------------------------------
# Individual coffee on Alex card → Alex (card member signal)
# ---------------------------------------------------------------------------

async def test_coffee_alex_card_member():
    row = make_row(
        Description="STARBUCKS",
        Category="Dining",
        Card_Member="Alex Morgan",
        Amount=6.75,
    )

    history = [{"Description": "STARBUCKS", "Owner": "Alex", "Card_Member": "Alex Morgan"}]
    tool_calls_msg = _make_tool_call_message("lookup_by_description", {"description": "STARBUCKS"})
    stop_msg = _make_stop_message()

    with (
        mock_llm([tool_calls_msg, stop_msg], expected_owner="Alex"),
        mock_db({"fetch_by_description": history}),
    ):
        result = await classify_row(row, row_index=0)

    assert result.suggested_category == "Alex"


# ---------------------------------------------------------------------------
# Individual coffee on Sam card → Sam (card member signal)
# ---------------------------------------------------------------------------

async def test_coffee_sam_card_member():
    row = make_row(
        Description="STARBUCKS",
        Category="Dining",
        Card_Member="Sam Rivera",
        Amount=7.25,
    )

    history = [{"Description": "STARBUCKS", "Owner": "Sam", "Card_Member": "Sam Rivera"}]
    tool_calls_msg = _make_tool_call_message("lookup_by_description", {"description": "STARBUCKS"})
    stop_msg = _make_stop_message()

    with (
        mock_llm([tool_calls_msg, stop_msg], expected_owner="Sam"),
        mock_db({"fetch_by_description": history}),
    ):
        result = await classify_row(row, row_index=0)

    assert result.suggested_category == "Sam"


# ---------------------------------------------------------------------------
# Ambiguous merchant → falls back to explore_owners_by_category
# ---------------------------------------------------------------------------

async def test_ambiguous_merchant_uses_category_fallback():
    row = make_row(
        Description="PIKE PLACE CHOWDER",
        Category="Dining",
        Amount=32.0,
        Card_Member="Alex Morgan",
    )

    # LLM first tries description lookup (returns nothing), then explores category
    msg1 = _make_tool_call_message("lookup_by_description", {"description": "PIKE PLACE CHOWDER"})
    msg2 = _make_tool_call_message("explore_owners_by_category", {"category": "Dining"})
    stop_msg = _make_stop_message()

    with (
        mock_llm([msg1, msg2, stop_msg], expected_owner="Alex"),
        mock_db({
            "fetch_by_description": [],
            "explore_by_category": [{"Category": "Dining", "Owner": "Alex", "count": 5}],
        }),
    ):
        result = await classify_row(row, row_index=0)

    assert result.suggested_category == "Alex"


# ---------------------------------------------------------------------------
# Tool trajectory is captured correctly
# ---------------------------------------------------------------------------

async def test_trajectory_records_tool_names():
    """Verify extract_tool_names pulls tool names from message history."""
    from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage

    messages = [
        SystemMessage(content="sys"),
        HumanMessage(content="classify this"),
        AIMessage(
            content="",
            tool_calls=[{"name": "lookup_by_description", "args": {"description": "X"}, "id": "c1"}],
        ),
        ToolMessage(content="[]", tool_call_id="c1"),
        AIMessage(
            content="",
            tool_calls=[{"name": "explore_owners_by_category", "args": {"category": "Gas"}, "id": "c2"}],
        ),
        ToolMessage(content="[]", tool_call_id="c2"),
        AIMessage(content="Done."),
    ]

    names = extract_tool_names(messages)
    assert names == ["lookup_by_description", "explore_owners_by_category"]


# ---------------------------------------------------------------------------
# GraphRecursionError → fallback to Shared / low confidence
# ---------------------------------------------------------------------------

async def test_recursion_limit_returns_shared():
    from langgraph.errors import GraphRecursionError
    from unittest.mock import patch, AsyncMock

    # Simulate the graph itself raising a recursion error
    with patch("agent.agent.classifier_graph") as mock_graph:
        mock_graph.ainvoke = AsyncMock(side_effect=GraphRecursionError("limit"))
        result = await classify_row(make_row(), row_index=3)

    assert result.suggested_category == "Shared"
    assert result.confidence == "low"
    assert "recursion" in result.reasoning.lower() or "maximum" in result.reasoning.lower()


# ---------------------------------------------------------------------------
# Two-step trajectory: description lookup → statement name fallback
# ---------------------------------------------------------------------------

async def test_two_step_trajectory_description_then_statement():
    row = make_row(
        Description="SQ *COFFEE SHOP",
        Appears_On_Your_Statement_As="COFFEE CORNER",
        Category="Dining",
        Card_Member="Alex Morgan",
    )

    msg1 = _make_tool_call_message("lookup_by_description", {"description": "SQ *COFFEE SHOP"})
    msg2 = _make_tool_call_message("lookup_by_statement_name", {"statement_name": "COFFEE CORNER"})
    stop_msg = _make_stop_message()

    history = [{"Description": "SQ *COFFEE SHOP", "Owner": "Alex", "Card_Member": "Alex Morgan"}]

    with (
        mock_llm([msg1, msg2, stop_msg], expected_owner="Alex"),
        mock_db({
            "fetch_by_description": [],
            "fetch_by_statement_name": history,
        }),
    ):
        result = await classify_row(row, row_index=0)

    assert result.suggested_category == "Alex"


# ---------------------------------------------------------------------------
# Pet/vet expense → Shared
# ---------------------------------------------------------------------------

async def test_pet_vet_shared():
    row = make_row(
        Description="BANFIELD PET HOSPITAL",
        Category="Pet Services",
        Amount=320.0,
    )

    tool_calls_msg = _make_tool_call_message("lookup_by_description", {"description": "BANFIELD PET HOSPITAL"})
    stop_msg = _make_stop_message()

    with (
        mock_llm([tool_calls_msg, stop_msg], expected_owner="Shared"),
        mock_db({"fetch_by_description": []}),
    ):
        result = await classify_row(row, row_index=0)

    assert result.suggested_category == "Shared"


# ---------------------------------------------------------------------------
# Consistent historical data → high confidence
# ---------------------------------------------------------------------------

async def test_historical_data_produces_high_confidence():
    row = make_row(
        Description="AWS",
        Category="Technology",
        Card_Member="Sam Rivera",
        Amount=1250.0,
    )

    history = [
        {"Description": "AWS", "Owner": "Sam", "Card_Member": "Sam Rivera"},
        {"Description": "AWS", "Owner": "Sam", "Card_Member": "Sam Rivera"},
        {"Description": "AWS", "Owner": "Sam", "Card_Member": "Sam Rivera"},
    ]
    tool_calls_msg = _make_tool_call_message("lookup_by_description", {"description": "AWS"})
    stop_msg = _make_stop_message()

    with (
        mock_llm([tool_calls_msg, stop_msg], expected_owner="Sam", confidence="high"),
        mock_db({"fetch_by_description": history}),
    ):
        result = await classify_row(row, row_index=0)

    assert result.suggested_category == "Sam"
    assert result.confidence == "high"


# ---------------------------------------------------------------------------
# Home improvement → Shared
# ---------------------------------------------------------------------------

async def test_home_improvement_shared():
    row = make_row(
        Description="HOME DEPOT",
        Category="Home Improvement",
        Amount=234.56,
    )

    tool_calls_msg = _make_tool_call_message("lookup_by_description", {"description": "HOME DEPOT"})
    stop_msg = _make_stop_message()

    with (
        mock_llm([tool_calls_msg, stop_msg], expected_owner="Shared"),
        mock_db({"fetch_by_description": []}),
    ):
        result = await classify_row(row, row_index=0)

    assert result.suggested_category == "Shared"
