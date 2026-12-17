"""
LangGraph agent for attributing payment transactions to an owner.

Valid owners: "Alex" | "Sam" | "Shared"

Graph shape:
  analyse_row → tools_condition → tools → analyse_row (loop)
                                ↓
                         format_response → END
"""

from typing import Annotated, Any, Literal

import anthropic
from langchain_anthropic import ChatAnthropic
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.rate_limiters import InMemoryRateLimiter
from langchain_core.tools import tool
from langgraph.errors import GraphRecursionError  # type: ignore[import-untyped]
from langgraph.graph import END, StateGraph
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode, tools_condition
from pydantic import BaseModel
from tenacity import (
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential_jitter,
)

from .db import (
    explore_by_category,
    fetch_by_address,
    fetch_by_description,
    fetch_by_statement_name,
)
from .models import ClassificationResult, PaymentRow

# ---------------------------------------------------------------------------
# State
# ---------------------------------------------------------------------------


class OwnerOutput(BaseModel):
    owner: Literal["Alex", "Sam", "Shared"]
    confidence: Literal["high", "medium", "low"]
    reasoning: str


class AgentState(BaseModel):
    messages: Annotated[list, add_messages] = []
    row_index: int = 0
    original_category: str = ""
    result: OwnerOutput | None = None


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
    return results or [
        {"message": f"No past rows found matching description '{description}'."}
    ]


@tool
async def lookup_by_statement_name(statement_name: str) -> list[dict]:
    """
    Search past payment rows by the 'Appears On Your Statement As' field using
    a partial, case-insensitive match. Returns rows including their recorded
    Owner. Use this when the description alone is ambiguous.
    """
    results = await fetch_by_statement_name(statement_name)
    return results or [
        {"message": f"No past rows found matching statement name '{statement_name}'."}
    ]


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
def get_day_of_week(date: str) -> str:
    """
    Return the day of the week for a given date string (e.g. "2024-01-15").
    Useful for identifying whether a transaction occurred on a weekday or weekend,
    which can help distinguish personal from business expenses.
    """
    from datetime import datetime

    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(date, fmt).strftime("%A")
        except ValueError:
            continue
    return f"Could not parse date: {date}"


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
    get_day_of_week,
]

# ---------------------------------------------------------------------------
# LLMs
# ---------------------------------------------------------------------------

# Aggressive rate limiting for use with Anthropic API.
# Shared rate limiter — throttles all LLM calls to stay within the 30k TPM budget.
# Each call consumes ~1,500 input tokens on average (system prompt + growing history
# + tool results), so 0.25 req/s ≈ 15 calls/min ≈ 22,500 tokens/min.
# The limiter waits *before* each call, so the graph never restarts mid-execution.
_rate_limiter = InMemoryRateLimiter(
    requests_per_second=0.25,
    check_every_n_seconds=0.1,
    max_bucket_size=3,
)

# Tool-calling LLM drives the research loop
llm = ChatAnthropic(
    model="claude-sonnet-4-6", temperature=0, rate_limiter=_rate_limiter
).bind_tools(tools)

# Structured output LLM produces the final answer — guaranteed typed response
structured_llm = ChatAnthropic(
    model="claude-sonnet-4-6", temperature=0, rate_limiter=_rate_limiter
).with_structured_output(OwnerOutput)

SYSTEM_PROMPT = """You are a financial transaction attribution assistant.
Your job is to determine who a payment should be attributed to.

Valid owners are exactly: "Alex", "Sam", or "Shared".
- Alex: a personal expense attributable to Alex
- Sam: a personal expense attributable to Sam
- Shared: an expense shared between Alex and Sam

You have five tools available:
- lookup_by_description: search past rows by transaction description
- lookup_by_statement_name: search past rows by the name on the statement
- lookup_by_address: search past rows by merchant address
- explore_owners_by_category: see owner distribution for a spending category
- get_day_of_week: get the day of the week for the transaction date — weekday
  vs weekend can help distinguish the expense owner personal expenses

A couple of additional rules of thumb figuring out cost owner are:
- If a meal for two (cost over $30) happened on the weekend it is probably
  a shared meal -> "Shared"
- Grocery shopping for the week is usually shared -> "Shared"
- Target shopping is generally shared -> "Shared"
- Home depo and home improvement expenses are generally shared -> "Shared"
- Pet expenses and vet bills are shared -> "Shared"
- Individual shopping trips, coffee shops, and amazon shopping are usually
  owned by an either "Alex" or "Sam"
- Individual subscription like apple.com, spotify, google, and medium are
  individual expenses -> "Alex" or "Sam"
- Gas is always paid for by Alex

Card_Member attribution:
- Each transaction includes a Card_Member field indicating whose card was used.
- Once you have determined that an expense is individual (not Shared), use
  Card_Member as the primary signal for which owner to attribute it to.
- Use lookup_by_description to find past rows for the same merchant — pay
  attention to which Card_Member values map to which Owner in the historical
  data to learn the correct mapping.
- If past rows consistently show a particular Card_Member attributed to a
  specific owner, apply that mapping with high confidence.

Strategy:
1. Start with lookup_by_description using the transaction description.
2. If results are ambiguous or absent, try lookup_by_statement_name.
3. If still ambiguous, try lookup_by_address to distinguish between merchants.
4. If individual lookups are inconclusive, call explore_owners_by_category.
5. For individual (non-Shared) expenses, use the Card_Member field and
   historical Card_Member→Owner mappings to make the final attribution.
6. Once you have enough evidence, stop calling tools — the final answer will
   be collected separately.

When past rows agree on an owner, use that owner with high confidence.
When past rows are mixed or absent, reason from the merchant type and context."""


# ---------------------------------------------------------------------------
# Graph nodes
# ---------------------------------------------------------------------------


def analyse_row(state: AgentState) -> dict[str, Any]:
    return {"messages": [llm.invoke(state.messages)]}


def format_response(state: AgentState) -> dict[str, Any]:
    """
    Invoke the structured output LLM with the full conversation history to
    produce a guaranteed typed OwnerOutput — no regex parsing needed.
    """
    messages = [
        *state.messages,
        HumanMessage(
            content="Based on your research above, provide your final attribution."
        ),
    ]
    result = structured_llm.invoke(messages)
    return {"result": result}


tool_node = ToolNode(tools)


# ---------------------------------------------------------------------------
# Build graph
# ---------------------------------------------------------------------------


def build_graph() -> Any:
    graph = StateGraph(AgentState)

    graph.add_node("analyse_row", analyse_row)
    graph.add_node("tools", tool_node)
    graph.add_node("format_response", format_response)

    graph.set_entry_point("analyse_row")
    # When the LLM stops calling tools, go to format_response instead of END
    graph.add_conditional_edges(
        "analyse_row",
        tools_condition,
        {"tools": "tools", END: "format_response"},
    )
    graph.add_edge("tools", "analyse_row")
    graph.add_edge("format_response", END)

    return graph.compile()


classifier_graph = build_graph()


# ---------------------------------------------------------------------------
# Public interface
# ---------------------------------------------------------------------------


@retry(
    retry=retry_if_exception_type(anthropic.RateLimitError),
    wait=wait_exponential_jitter(initial=2, max=60),
    stop=stop_after_attempt(4),
    reraise=True,
)
async def _invoke_with_retry(initial_state: AgentState) -> dict:
    return await classifier_graph.ainvoke(initial_state, config={"recursion_limit": 10})


async def classify_row(row: PaymentRow, row_index: int) -> ClassificationResult:
    """Run the agent on a single payment row and return a ClassificationResult."""
    user_message = HumanMessage(
        content=(
            f"Attribute this transaction to the correct owner:\n"
            f"- Date: {row.Date}\n"
            f"- Description: {row.Description}\n"
            f"- Statement name: {row.Appears_On_Your_Statement_As}\n"
            f"- Amount: {row.Amount}\n"
            f"- Address: {row.Address},"
            f" {row.City_State} {row.Zip_Code}, {row.Country}\n"
            f"- Category: {row.Category}\n"
            f"- Card_Member: {row.Card_Member}"
        )
    )

    initial_state = AgentState(
        messages=[SystemMessage(content=SYSTEM_PROMPT), user_message],
        row_index=row_index,
        original_category=row.Category,
    )

    try:
        final_state = await _invoke_with_retry(initial_state)
    except GraphRecursionError:
        return ClassificationResult(
            row_index=row_index,
            original_category=row.Category,
            suggested_category="Shared",
            confidence="low",
            reasoning=(
                "Agent exceeded maximum tool calls without reaching a conclusion."
            ),
        )

    result: OwnerOutput = final_state["result"]

    return ClassificationResult(
        row_index=row_index,
        original_category=row.Category,
        suggested_category=result.owner,
        confidence=result.confidence,
        reasoning=result.reasoning,
    )
