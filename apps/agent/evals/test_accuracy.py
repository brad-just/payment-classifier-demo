"""
Tier 2: Accuracy Evals

These tests run the real agent against a labeled golden dataset.
Real Claude API calls are made. DB functions are mocked to return controlled
history where specified, or empty lists otherwise.

Run with:
    uv run pytest -m eval evals/test_accuracy.py -v

ANTHROPIC_API_KEY is loaded automatically from the project .env file.

These tests are excluded from the default CI run (no -m eval flag).
Target accuracy: ≥ 85% of golden cases classified correctly.
"""

import pytest

from agent.agent import classify_row
from agent.models import PaymentRow

from .conftest import load_golden, mock_db


# ---------------------------------------------------------------------------
# Per-case accuracy tests
# ---------------------------------------------------------------------------

def _golden_params():
    cases = load_golden()
    return [pytest.param(c, id=c["id"]) for c in cases]


@pytest.mark.eval
@pytest.mark.parametrize("case", _golden_params())
async def test_accuracy_per_case(case):
    """Each golden case must classify to the expected owner."""
    row = PaymentRow(**case["row"])
    history = case.get("history", {})

    with mock_db(history):
        result = await classify_row(row, row_index=0)

    assert result.suggested_category == case["expected_owner"], (
        f"[{case['id']}] Expected '{case['expected_owner']}', "
        f"got '{result.suggested_category}'. "
        f"Reasoning: {result.reasoning}"
    )


# ---------------------------------------------------------------------------
# Overall accuracy threshold (≥ 85%)
# ---------------------------------------------------------------------------

@pytest.mark.eval
async def test_overall_accuracy_threshold():
    """
    Run all golden cases and assert that at least 85% are correct.

    This test is intentionally separate from per-case tests so that a single
    wrong classification does not block CI — the threshold test gives a
    holistic pass/fail signal for the whole dataset.
    """
    cases = load_golden()
    correct = 0
    failures = []

    for case in cases:
        row = PaymentRow(**case["row"])
        history = case.get("history", {})

        with mock_db(history):
            result = await classify_row(row, row_index=0)

        if result.suggested_category == case["expected_owner"]:
            correct += 1
        else:
            failures.append(
                f"  [{case['id']}] expected={case['expected_owner']} "
                f"got={result.suggested_category}: {result.reasoning[:80]}"
            )

    accuracy = correct / len(cases)
    failure_report = "\n".join(failures)
    assert accuracy >= 0.85, (
        f"Accuracy {accuracy:.0%} ({correct}/{len(cases)}) below 85% threshold.\n"
        f"Failures:\n{failure_report}"
    )


# ---------------------------------------------------------------------------
# Tool coverage: tools_must_include assertions
# ---------------------------------------------------------------------------

@pytest.mark.eval
@pytest.mark.parametrize("case", _golden_params())
async def test_tool_coverage(case):
    """
    For cases that declare tools_must_include, verify the agent used each
    required tool at least once. This catches regression where the agent
    stops looking things up and just guesses from context.
    """
    required = case.get("tools_must_include")
    if not required:
        pytest.skip("No tools_must_include for this case")

    row = PaymentRow(**case["row"])
    history = case.get("history", {})

    from agent.agent import classifier_graph, AgentState
    from langchain_core.messages import HumanMessage, SystemMessage
    from agent.agent import SYSTEM_PROMPT

    user_message = HumanMessage(content=(
        f"Attribute this transaction to the correct owner:\n"
        f"- Date: {row.Date}\n"
        f"- Description: {row.Description}\n"
        f"- Statement name: {row.Appears_On_Your_Statement_As}\n"
        f"- Amount: {row.Amount}\n"
        f"- Address: {row.Address}, {row.City_State} {row.Zip_Code}, {row.Country}\n"
        f"- Category: {row.Category}\n"
        f"- Card_Member: {row.Card_Member}"
    ))

    initial_state = AgentState(
        messages=[SystemMessage(content=SYSTEM_PROMPT), user_message],
        row_index=0,
        original_category=row.Category,
    )

    with mock_db(history):
        final_state = await classifier_graph.ainvoke(
            initial_state, config={"recursion_limit": 10}
        )

    from .conftest import extract_tool_names
    used_tools = extract_tool_names(final_state["messages"])

    for tool_name in required:
        assert tool_name in used_tools, (
            f"[{case['id']}] Expected tool '{tool_name}' to be called. "
            f"Tools actually called: {used_tools}"
        )
