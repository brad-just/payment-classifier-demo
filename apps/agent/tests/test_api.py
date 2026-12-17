"""
Integration tests for FastAPI endpoints.

classify_row and insert_payments are mocked so no LLM or database
calls are made. Uses httpx.AsyncClient with the ASGI transport.
"""

import asyncio
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from agent.main import app
from agent.models import ClassificationResult


@pytest.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac


SAMPLE_ROW = {
    "Date": "2024-01-15",
    "Description": "STARBUCKS",
    "Card_Member": "Alex Morgan",
    "Amount": 5.75,
    "Appears_On_Your_Statement_As": "STARBUCKS #12345",
    "Address": "123 Main St",
    "City_State": "Seattle, WA",
    "Zip_Code": "98101",
    "Country": "US",
    "Category": "Dining",
    "Reference": "REF-0001",
}


def make_result(row_index=0, owner="Alex", confidence="high", category="Dining"):
    return ClassificationResult(
        row_index=row_index,
        original_category=category,
        suggested_category=owner,
        confidence=confidence,
        reasoning="Test reasoning.",
    )


# ---------------------------------------------------------------------------
# GET /health
# ---------------------------------------------------------------------------

class TestHealthEndpoint:
    async def test_returns_200(self, client):
        response = await client.get("/health")
        assert response.status_code == 200

    async def test_returns_ok_status(self, client):
        response = await client.get("/health")
        assert response.json() == {"status": "ok"}


# ---------------------------------------------------------------------------
# POST /classify
# ---------------------------------------------------------------------------

class TestClassifyEndpoint:
    async def test_single_row_success(self, client):
        with patch("agent.main.classify_row", new=AsyncMock(return_value=make_result())):
            response = await client.post("/classify", json={"rows": [SAMPLE_ROW]})
        assert response.status_code == 200
        data = response.json()
        assert len(data) == 1
        assert data[0]["suggested_category"] == "Alex"
        assert data[0]["confidence"] == "high"
        assert data[0]["row_index"] == 0

    async def test_empty_rows_returns_400(self, client):
        response = await client.post("/classify", json={"rows": []})
        assert response.status_code == 400
        assert "No rows provided" in response.json()["detail"]

    async def test_exception_in_classify_row_returns_fallback(self, client):
        with patch("agent.main.classify_row", new=AsyncMock(side_effect=RuntimeError("LLM unavailable"))):
            response = await client.post("/classify", json={"rows": [SAMPLE_ROW]})
        assert response.status_code == 200
        data = response.json()
        assert data[0]["suggested_category"] == "Shared"
        assert data[0]["confidence"] == "low"
        assert "Classification failed" in data[0]["reasoning"]
        assert "LLM unavailable" not in data[0]["reasoning"]

    async def test_multiple_rows_returned_in_order(self, client):
        results = [make_result(row_index=i, owner=o) for i, o in enumerate(["Alex", "Sam", "Shared"])]
        with patch("agent.main.classify_row", new=AsyncMock(side_effect=results)):
            response = await client.post("/classify", json={"rows": [SAMPLE_ROW] * 3})
        data = response.json()
        assert len(data) == 3
        assert data[0]["suggested_category"] == "Alex"
        assert data[1]["suggested_category"] == "Sam"
        assert data[2]["suggested_category"] == "Shared"

    async def test_partial_failure_fills_remaining_with_fallback(self, client):
        good = make_result(row_index=0)
        with patch("agent.main.classify_row", new=AsyncMock(side_effect=[good, ValueError("fail")])):
            response = await client.post("/classify", json={"rows": [SAMPLE_ROW, SAMPLE_ROW]})
        data = response.json()
        assert data[0]["suggested_category"] == "Alex"
        assert data[1]["suggested_category"] == "Shared"
        assert data[1]["confidence"] == "low"

    async def test_original_category_preserved_on_fallback(self, client):
        with patch("agent.main.classify_row", new=AsyncMock(side_effect=RuntimeError("fail"))):
            response = await client.post("/classify", json={"rows": [SAMPLE_ROW]})
        assert response.json()[0]["original_category"] == "Dining"

    async def test_invalid_body_returns_422(self, client):
        response = await client.post("/classify", json={"rows": [{"Amount": "not-a-number"}]})
        assert response.status_code == 422

    async def test_semaphore_caps_concurrency_at_five(self, client):
        concurrent = 0
        peak = 0

        async def slow_classify(row, index):
            nonlocal concurrent, peak
            concurrent += 1
            peak = max(peak, concurrent)
            await asyncio.sleep(0.02)
            concurrent -= 1
            return make_result(row_index=index)

        with patch("agent.main.classify_row", new=slow_classify):
            response = await client.post("/classify", json={"rows": [SAMPLE_ROW] * 10})

        assert response.status_code == 200
        assert len(response.json()) == 10
        assert peak <= 5

    async def test_retries_on_rate_limit_and_succeeds(self, client):
        import anthropic
        import httpx

        call_count = 0
        mock_http_response = httpx.Response(
            429, request=httpx.Request("POST", "https://api.anthropic.com")
        )

        async def flaky_invoke(state, config):
            nonlocal call_count
            call_count += 1
            if call_count < 3:
                raise anthropic.RateLimitError(
                    "rate limited", response=mock_http_response, body={}
                )
            from agent.agent import OwnerOutput
            return {"result": OwnerOutput(owner="Alex", confidence="high", reasoning="retried ok")}

        with patch("asyncio.sleep", new=AsyncMock()):  # skip tenacity backoff waits
            with patch("agent.agent.classifier_graph.ainvoke", new=flaky_invoke):
                response = await client.post("/classify", json={"rows": [SAMPLE_ROW]})

        assert response.status_code == 200
        assert response.json()[0]["suggested_category"] == "Alex"
        assert call_count == 3


# ---------------------------------------------------------------------------
# POST /insert
# ---------------------------------------------------------------------------

class TestInsertEndpoint:
    async def test_insert_success(self, client):
        with patch("agent.main.insert_payments", new=AsyncMock(return_value=(3, 1))):
            response = await client.post("/insert", json={
                "rows": [
                    {"row": SAMPLE_ROW, "owner": "Alex"},
                    {"row": SAMPLE_ROW, "owner": "Sam"},
                    {"row": SAMPLE_ROW, "owner": "Shared"},
                    {"row": SAMPLE_ROW, "owner": "Alex"},
                ]
            })
        assert response.status_code == 200
        data = response.json()
        assert data["inserted"] == 3
        assert data["skipped"] == 1

    async def test_empty_rows_returns_400(self, client):
        response = await client.post("/insert", json={"rows": []})
        assert response.status_code == 400
        assert "No rows provided" in response.json()["detail"]

    async def test_owner_is_merged_into_row(self, client):
        captured = []

        async def capture(rows):
            captured.extend(rows)
            return (len(rows), 0)

        with patch("agent.main.insert_payments", new=capture):
            await client.post("/insert", json={
                "rows": [{"row": {"Description": "TEST", "Reference": "R1"}, "owner": "Sam"}]
            })

        assert captured[0]["Owner"] == "Sam"
        assert captured[0]["Description"] == "TEST"
        assert captured[0]["Reference"] == "R1"

    async def test_all_rows_passed_to_insert(self, client):
        captured = []

        async def capture(rows):
            captured.extend(rows)
            return (len(rows), 0)

        rows_payload = [{"row": {**SAMPLE_ROW, "Reference": f"REF-{i}"}, "owner": "Alex"} for i in range(5)]
        with patch("agent.main.insert_payments", new=capture):
            response = await client.post("/insert", json={"rows": rows_payload})

        assert len(captured) == 5

    async def test_invalid_body_returns_422(self, client):
        response = await client.post("/insert", json={"rows": "not-a-list"})
        assert response.status_code == 422

    async def test_invalid_owner_returns_422(self, client):
        response = await client.post(
            "/insert", json={"rows": [{"row": SAMPLE_ROW, "owner": "Nobody"}]}
        )
        assert response.status_code == 422
