"""
Unit tests for LangGraph agent tools.

All database calls are mocked so these tests run without a Postgres connection
or Anthropic API key.
"""

from unittest.mock import AsyncMock, patch

from agent.agent import (
    explore_owners_by_category,
    get_day_of_week,
    lookup_by_address,
    lookup_by_description,
    lookup_by_statement_name,
)


# ---------------------------------------------------------------------------
# get_day_of_week — pure function, no mocking required
# ---------------------------------------------------------------------------

class TestGetDayOfWeek:
    def test_iso_format_weekday(self):
        assert get_day_of_week.invoke({"date": "2024-01-15"}) == "Monday"

    def test_iso_format_weekend(self):
        assert get_day_of_week.invoke({"date": "2024-01-13"}) == "Saturday"

    def test_us_slash_format(self):
        assert get_day_of_week.invoke({"date": "01/15/2024"}) == "Monday"

    def test_day_month_year_format(self):
        assert get_day_of_week.invoke({"date": "15/01/2024"}) == "Monday"

    def test_year_slash_month_slash_day_format(self):
        assert get_day_of_week.invoke({"date": "2024/01/15"}) == "Monday"

    def test_sunday(self):
        assert get_day_of_week.invoke({"date": "2024-01-14"}) == "Sunday"

    def test_invalid_date_returns_error_message(self):
        result = get_day_of_week.invoke({"date": "not-a-date"})
        assert "Could not parse date" in result

    def test_empty_string_returns_error_message(self):
        result = get_day_of_week.invoke({"date": ""})
        assert "Could not parse date" in result


# ---------------------------------------------------------------------------
# lookup_by_description
# ---------------------------------------------------------------------------

class TestLookupByDescription:
    async def test_returns_db_results(self):
        mock_rows = [{"Description": "STARBUCKS", "Owner": "Alex", "occurrences": 5}]
        with patch("agent.agent.fetch_by_description", new=AsyncMock(return_value=mock_rows)):
            result = await lookup_by_description.ainvoke({"description": "starbucks"})
        assert result == mock_rows

    async def test_empty_result_returns_no_rows_message(self):
        with patch("agent.agent.fetch_by_description", new=AsyncMock(return_value=[])):
            result = await lookup_by_description.ainvoke({"description": "unknown merchant"})
        assert len(result) == 1
        assert "No past rows found" in result[0]["message"]
        assert "unknown merchant" in result[0]["message"]

    async def test_none_result_returns_no_rows_message(self):
        with patch("agent.agent.fetch_by_description", new=AsyncMock(return_value=None)):
            result = await lookup_by_description.ainvoke({"description": "xyz"})
        assert "No past rows found" in result[0]["message"]

    async def test_passes_description_to_db(self):
        mock_fetch = AsyncMock(return_value=[])
        with patch("agent.agent.fetch_by_description", new=mock_fetch):
            await lookup_by_description.ainvoke({"description": "whole foods"})
        mock_fetch.assert_called_once_with("whole foods")

    async def test_multiple_results_returned_intact(self):
        mock_rows = [
            {"Description": "AMZN", "Owner": "Alex", "occurrences": 3},
            {"Description": "AMZN", "Owner": "Sam", "occurrences": 1},
        ]
        with patch("agent.agent.fetch_by_description", new=AsyncMock(return_value=mock_rows)):
            result = await lookup_by_description.ainvoke({"description": "AMZN"})
        assert len(result) == 2


# ---------------------------------------------------------------------------
# lookup_by_statement_name
# ---------------------------------------------------------------------------

class TestLookupByStatementName:
    async def test_returns_db_results(self):
        mock_rows = [{"Appears_On_Your_Statement_As": "AMZN*123", "Owner": "Sam", "occurrences": 2}]
        with patch("agent.agent.fetch_by_statement_name", new=AsyncMock(return_value=mock_rows)):
            result = await lookup_by_statement_name.ainvoke({"statement_name": "AMZN"})
        assert result == mock_rows

    async def test_empty_result_returns_message(self):
        with patch("agent.agent.fetch_by_statement_name", new=AsyncMock(return_value=[])):
            result = await lookup_by_statement_name.ainvoke({"statement_name": "unknown"})
        assert "No past rows found" in result[0]["message"]
        assert "unknown" in result[0]["message"]

    async def test_passes_statement_name_to_db(self):
        mock_fetch = AsyncMock(return_value=[])
        with patch("agent.agent.fetch_by_statement_name", new=mock_fetch):
            await lookup_by_statement_name.ainvoke({"statement_name": "WHOLEFDS"})
        mock_fetch.assert_called_once_with("WHOLEFDS")


# ---------------------------------------------------------------------------
# lookup_by_address
# ---------------------------------------------------------------------------

class TestLookupByAddress:
    async def test_returns_db_results(self):
        mock_rows = [{"Address": "123 Main St", "Owner": "Shared", "occurrences": 1}]
        with patch("agent.agent.fetch_by_address", new=AsyncMock(return_value=mock_rows)):
            result = await lookup_by_address.ainvoke({"address": "123 Main"})
        assert result == mock_rows

    async def test_empty_result_returns_message(self):
        with patch("agent.agent.fetch_by_address", new=AsyncMock(return_value=[])):
            result = await lookup_by_address.ainvoke({"address": "unknown street"})
        assert "No past rows found" in result[0]["message"]
        assert "unknown street" in result[0]["message"]

    async def test_passes_address_to_db(self):
        mock_fetch = AsyncMock(return_value=[])
        with patch("agent.agent.fetch_by_address", new=mock_fetch):
            await lookup_by_address.ainvoke({"address": "Pike Place"})
        mock_fetch.assert_called_once_with("Pike Place")


# ---------------------------------------------------------------------------
# explore_owners_by_category
# ---------------------------------------------------------------------------

class TestExploreOwnersByCategory:
    async def test_returns_owner_distribution(self):
        mock_rows = [
            {"Owner": "Alex", "occurrences": 10, "avg_amount": 45.50},
            {"Owner": "Sam", "occurrences": 3, "avg_amount": 120.00},
        ]
        with patch("agent.agent.explore_by_category", new=AsyncMock(return_value=mock_rows)):
            result = await explore_owners_by_category.ainvoke({"category": "Dining"})
        assert len(result) == 2
        assert result[0]["Owner"] == "Alex"
        assert result[1]["Owner"] == "Sam"

    async def test_empty_result_returns_message(self):
        with patch("agent.agent.explore_by_category", new=AsyncMock(return_value=[])):
            result = await explore_owners_by_category.ainvoke({"category": "Unknown"})
        assert "No past rows found" in result[0]["message"]
        assert "Unknown" in result[0]["message"]

    async def test_passes_category_to_db(self):
        mock_fetch = AsyncMock(return_value=[])
        with patch("agent.agent.explore_by_category", new=mock_fetch):
            await explore_owners_by_category.ainvoke({"category": "Travel"})
        mock_fetch.assert_called_once_with("Travel")
