"""
Unit tests for db.insert_payments.

The asyncpg pool is fully mocked — no database connection required.
"""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from agent.db import insert_payments


def make_mock_pool(execute_results):
    """
    Build a mock asyncpg pool whose connection's execute() returns the given
    sequence of result strings (e.g. ["INSERT 0 1", "INSERT 0 0"]).
    """
    conn = AsyncMock()
    if isinstance(execute_results, list):
        conn.execute.side_effect = execute_results
    else:
        conn.execute.return_value = execute_results

    pool = MagicMock()
    pool.acquire.return_value.__aenter__ = AsyncMock(return_value=conn)
    pool.acquire.return_value.__aexit__ = AsyncMock(return_value=False)
    return pool, conn


SAMPLE_DB_ROW = {
    "Date": "2024-01-15",
    "Owner": "Alex",
    "Description": "STARBUCKS",
    "Card_Member": "Alex Morgan",
    "Account_Number": "",
    "Amount": 5.75,
    "Extended_Details": "",
    "Appears_On_Your_Statement_As": "STARBUCKS #12345",
    "Address": "123 Main St",
    "City_State": "Seattle, WA",
    "Zip_Code": "98101",
    "Country": "US",
    "Reference": "REF-0001",
    "Category": "Dining",
}


class TestInsertPayments:
    async def test_new_row_is_inserted(self):
        pool, conn = make_mock_pool("INSERT 0 1")
        with patch("agent.db.get_pool", new=AsyncMock(return_value=pool)):
            inserted, skipped = await insert_payments([SAMPLE_DB_ROW])
        assert inserted == 1
        assert skipped == 0

    async def test_duplicate_reference_is_counted_as_skipped(self):
        # ON CONFLICT DO UPDATE returns "INSERT 0 0" when row already existed
        pool, conn = make_mock_pool("INSERT 0 0")
        with patch("agent.db.get_pool", new=AsyncMock(return_value=pool)):
            inserted, skipped = await insert_payments([SAMPLE_DB_ROW])
        assert inserted == 0
        assert skipped == 1

    async def test_mixed_inserts_and_updates(self):
        pool, conn = make_mock_pool(["INSERT 0 1", "INSERT 0 0", "INSERT 0 1"])
        with patch("agent.db.get_pool", new=AsyncMock(return_value=pool)):
            inserted, skipped = await insert_payments([
                {**SAMPLE_DB_ROW, "Reference": "REF-001"},
                {**SAMPLE_DB_ROW, "Reference": "REF-002"},
                {**SAMPLE_DB_ROW, "Reference": "REF-003"},
            ])
        assert inserted == 2
        assert skipped == 1

    async def test_empty_list_returns_zeros_without_db_call(self):
        pool, conn = make_mock_pool("INSERT 0 1")
        with patch("agent.db.get_pool", new=AsyncMock(return_value=pool)):
            inserted, skipped = await insert_payments([])
        assert inserted == 0
        assert skipped == 0
        conn.execute.assert_not_called()

    async def test_all_rows_inserted(self):
        pool, conn = make_mock_pool(["INSERT 0 1"] * 5)
        with patch("agent.db.get_pool", new=AsyncMock(return_value=pool)):
            inserted, skipped = await insert_payments([SAMPLE_DB_ROW] * 5)
        assert inserted == 5
        assert skipped == 0

    async def test_all_rows_skipped(self):
        pool, conn = make_mock_pool(["INSERT 0 0"] * 3)
        with patch("agent.db.get_pool", new=AsyncMock(return_value=pool)):
            inserted, skipped = await insert_payments([SAMPLE_DB_ROW] * 3)
        assert inserted == 0
        assert skipped == 3

    async def test_execute_called_once_per_row(self):
        pool, conn = make_mock_pool(["INSERT 0 1", "INSERT 0 1"])
        with patch("agent.db.get_pool", new=AsyncMock(return_value=pool)):
            await insert_payments([SAMPLE_DB_ROW, SAMPLE_DB_ROW])
        assert conn.execute.call_count == 2

    async def test_owner_is_passed_to_execute(self):
        pool, conn = make_mock_pool("INSERT 0 1")
        row = {**SAMPLE_DB_ROW, "Owner": "Sam"}
        with patch("agent.db.get_pool", new=AsyncMock(return_value=pool)):
            await insert_payments([row])
        call_args = conn.execute.call_args
        # Owner is the second positional arg ($2)
        assert call_args.args[2] == "Sam"

    async def test_missing_fields_default_to_none(self):
        pool, conn = make_mock_pool("INSERT 0 1")
        with patch("agent.db.get_pool", new=AsyncMock(return_value=pool)):
            await insert_payments([{"Owner": "Alex"}])
        # Should not raise — missing keys return None via dict.get()
        assert conn.execute.call_count == 1
