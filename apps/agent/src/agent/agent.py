"""
LangGraph agent for attributing payment transactions to an owner.

Valid owners: "Alex" | "Sam" | "Shared"

Graph shape:
  analyse_row → (tool calls?) → analyse_row → ... → END
"""

import json
import re
from typing import Annotated, Any

from langgraph.errors import GraphRecursionError  # type: ignore[import-untyped]

from langchain_anthropic import ChatAnthropic
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import tool
from langgraph.graph import StateGraph
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode, tools_condition
from pydantic import BaseModel

from .db import (
    fetch_by_address,
    fetch_by_description,
    fetch_by_statement_name,
    explore_by_category,
)
from .models import ClassificationResult, PaymentRow


# ---------------------------------------------------------------------------
# State
# ---------------------------------------------------------------------------

class AgentState(BaseModel):
    messages: Annotated[list, add_messages] = []
    row_index: int = 0
    original_category: str = ""


# ---------------------------------------------------------------------------
# Tools
# ---------------------------------------------------------------------------

@tool
async def lookup_by_description(description: str) -> list[dict]:
    """
    Search past payment rows by Description using a partial, case-insensitive
    match. Returns rows including their recorded Owner. Use this first when
    you recognise the merchant or transaction description.
    """
    results = await fetch_by_description(description)
    return results or [{"message": f"No past rows found matching description '{description}'."}]


@tool
async def lookup_by_statement_name(statement_name: str) -> list[dict]:
    """
    Search past payment rows by the 'Appears On Your Statement As' field using
    a partial, case-insensitive match. Returns rows including their recorded
    Owner. Use this when the description alone is ambiguous.
    """
    results = await fetch_by_statement_name(statement_name)
    return results or [{"message": f"No past rows found matching statement name '{statement_name}'."}]


@tool
async def lookup_by_address(address: str) -> list[dict]:
    """
    Search past payment rows by merchant Address using a partial,
    case-insensitive match. Returns rows including their recorded Owner.
    Use this to distinguish between two merchants with similar names.
    """
    results = await fetch_by_address(address)
    return results or [{"message": f"No past rows found matching address '{address}'."}]


@tool
async def explore_owners_by_category(category: str) -> list[dict]:
    """
    Summarise how past payments in a given Category are distributed across
    owners (Alex, Sam, Shared). Use this when individual lookups are
    inconclusive and you want broader context about who typically owns costs
    in this category.
    """
    results = await explore_by_category(category)
    return results or [{"message": f"No past rows found for category '{category}'."}]


tools = [
    lookup_by_description,
    lookup_by_statement_name,
    lookup_by_address,
    explore_owners_by_category,
]

# ---------------------------------------------------------------------------
# LLM
# ---------------------------------------------------------------------------

llm = ChatAnthropic(model="claude-sonnet-4-6", temperature=0).bind_tools(tools)

SYSTEM_PROMPT = """You are a financial transaction attribution assistant. Your job is to determine who a payment should be attributed to.

Valid owners are exactly: "Alex", "Sam", or "Shared".
- Alex: a personal expense attributable to Alex
- Sam: a business expense attributable to Sam
- Shared: an expense shared between Alex and Sam

You have four tools to query a database of past categorised payments:
- lookup_by_description: search past rows by transaction description
- lookup_by_statement_name: search past rows by the name on the statement
- lookup_by_address: search past rows by merchant address
- explore_owners_by_category: see owner distribution for a spending category

Strategy:
1. Start with lookup_by_description using the transaction description.
2. If results are ambiguous or absent, try lookup_by_statement_name.
3. If still ambiguous, try lookup_by_address to distinguish between merchants.
4. If individual lookups are inconclusive, call explore_owners_by_category.
5. Once you have enough evidence, return your final answer.

When past rows agree on an owner, use that owner with high confidence.
When past rows are mixed or absent, reason from the merchant type and context.

Return your final answer as a JSON object with exactly these fields — no other text:
{
  "owner": "<Alex | Sam | Shared>",
  "confidence": "<high | medium | low>",
  "reasoning": "<one sentence explanation>"
}"""


# ---------------------------------------------------------------------------
# Graph nodes
# ---------------------------------------------------------------------------

def analyse_row(state: AgentState) -> dict[str, Any]:
    return {"messages": [llm.invoke(state.messages)]}


tool_node = ToolNode(tools)


# ---------------------------------------------------------------------------
# Build graph
# ---------------------------------------------------------------------------

def build_graph() -> Any:
    graph = StateGraph(AgentState)

    graph.add_node("analyse_row", analyse_row)
    graph.add_node("tools", tool_node)

    graph.set_entry_point("analyse_row")
    graph.add_conditional_edges("analyse_row", tools_condition)
    graph.add_edge("tools", "analyse_row")

    return graph.compile()


classifier_graph = build_graph()


# ---------------------------------------------------------------------------
# Public interface
# ---------------------------------------------------------------------------

async def classify_row(row: PaymentRow, row_index: int) -> ClassificationResult:
    """Run the agent on a single payment row and return a ClassificationResult."""
    user_message = HumanMessage(content=(
        f"Attribute this transaction to the correct owner:\n"
        f"- Date: {row.Date}\n"
        f"- Description: {row.Description}\n"
        f"- Statement name: {row.Appears_On_Your_Statement_As}\n"
        f"- Amount: {row.Amount}\n"
        f"- Address: {row.Address}, {row.City_State} {row.Zip_Code}, {row.Country}\n"
        f"- Category: {row.Category}"
    ))

    initial_state = AgentState(
        messages=[SystemMessage(content=SYSTEM_PROMPT), user_message],
        row_index=row_index,
        original_category=row.Category,
    )

    try:
        final_state = await classifier_graph.ainvoke(
            initial_state, config={"recursion_limit": 10}
        )
    except GraphRecursionError:
        return ClassificationResult(
            row_index=row_index,
            original_category=row.Category,
            suggested_category="Shared",
            confidence="low",
            reasoning="Agent exceeded maximum tool calls without reaching a conclusion.",
        )

    last_message = final_state["messages"][-1]
    content = last_message.content if hasattr(last_message, "content") else str(last_message)

    json_match = re.search(r"\{.*\}", content, re.DOTALL)
    if json_match:
        data = json.loads(json_match.group())
    else:
        data = {
            "owner": "Shared",
            "confidence": "low",
            "reasoning": "Could not parse agent response.",
        }

    return ClassificationResult(
        row_index=row_index,
        original_category=row.Category,
        suggested_category=data.get("owner", "Shared"),
        confidence=data.get("confidence", "low"),
        reasoning=data.get("reasoning", ""),
    )
