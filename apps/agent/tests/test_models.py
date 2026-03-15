"""
Unit tests for Pydantic models — no I/O, no mocking required.
"""

import pytest
from pydantic import ValidationError

from agent.models import (
    ClassificationResult,
    ClassifyRequest,
    InsertRequest,
    InsertResult,
    InsertRow,
    PaymentRow,
)


# ---------------------------------------------------------------------------
# PaymentRow
# ---------------------------------------------------------------------------

class TestPaymentRow:
    def test_valid_full_row(self, sample_row):
        row = PaymentRow(**sample_row)
        assert row.Description == "STARBUCKS"
        assert row.Amount == 5.75
        assert row.Card_Member == "Alex Morgan"

    def test_minimal_required_fields(self):
        row = PaymentRow(Date="2024-01-15", Description="TEST", Amount=10.0)
        assert row.Date == "2024-01-15"

    def test_missing_date_raises(self, sample_row):
        del sample_row["Date"]
        with pytest.raises(ValidationError, match="Date"):
            PaymentRow(**sample_row)

    def test_missing_description_raises(self, sample_row):
        del sample_row["Description"]
        with pytest.raises(ValidationError, match="Description"):
            PaymentRow(**sample_row)

    def test_missing_amount_raises(self, sample_row):
        del sample_row["Amount"]
        with pytest.raises(ValidationError, match="Amount"):
            PaymentRow(**sample_row)

    def test_optional_fields_default_to_empty_string(self):
        row = PaymentRow(Date="2024-01-15", Description="TEST", Amount=0.0)
        assert row.Card_Member == ""
        assert row.Account_Number == ""
        assert row.Extended_Details == ""
        assert row.Appears_On_Your_Statement_As == ""
        assert row.Address == ""
        assert row.City_State == ""
        assert row.Zip_Code == ""
        assert row.Country == ""
        assert row.Reference == ""
        assert row.Category == ""

    def test_extra_fields_are_allowed(self, sample_row):
        row = PaymentRow(**sample_row, SomeNewColumn="extra value")
        assert row.Description == "STARBUCKS"

    def test_amount_coerced_from_string(self, sample_row):
        sample_row["Amount"] = "42.50"
        row = PaymentRow(**sample_row)
        assert row.Amount == 42.50

    def test_invalid_amount_raises(self, sample_row):
        sample_row["Amount"] = "not-a-number"
        with pytest.raises(ValidationError, match="Amount"):
            PaymentRow(**sample_row)

    def test_zero_amount_is_valid(self, sample_row):
        sample_row["Amount"] = 0.0
        row = PaymentRow(**sample_row)
        assert row.Amount == 0.0

    def test_negative_amount_is_valid(self, sample_row):
        # Refunds / credits can be negative
        sample_row["Amount"] = -12.50
        row = PaymentRow(**sample_row)
        assert row.Amount == -12.50


# ---------------------------------------------------------------------------
# ClassifyRequest
# ---------------------------------------------------------------------------

class TestClassifyRequest:
    def test_valid_single_row(self, sample_row):
        req = ClassifyRequest(rows=[PaymentRow(**sample_row)])
        assert len(req.rows) == 1

    def test_valid_multiple_rows(self, sample_row):
        req = ClassifyRequest(rows=[PaymentRow(**sample_row)] * 3)
        assert len(req.rows) == 3

    def test_empty_rows_allowed_by_model(self):
        # Validation of empty rows is the API's responsibility, not the model's
        req = ClassifyRequest(rows=[])
        assert req.rows == []


# ---------------------------------------------------------------------------
# ClassificationResult
# ---------------------------------------------------------------------------

class TestClassificationResult:
    def test_valid(self):
        result = ClassificationResult(
            row_index=0,
            original_category="Dining",
            suggested_category="Alex",
            confidence="high",
            reasoning="Past rows consistently show Alex.",
        )
        assert result.suggested_category == "Alex"
        assert result.confidence == "high"

    def test_all_valid_owners(self):
        for owner in ("Alex", "Sam", "Shared"):
            r = ClassificationResult(
                row_index=0,
                original_category="Dining",
                suggested_category=owner,
                confidence="medium",
                reasoning="test",
            )
            assert r.suggested_category == owner

    def test_all_valid_confidence_levels(self):
        for level in ("high", "medium", "low"):
            r = ClassificationResult(
                row_index=0,
                original_category="x",
                suggested_category="Shared",
                confidence=level,
                reasoning="test",
            )
            assert r.confidence == level


# ---------------------------------------------------------------------------
# Insert models
# ---------------------------------------------------------------------------

class TestInsertRow:
    def test_valid(self):
        row = InsertRow(row={"Description": "TEST", "Amount": 10.0}, owner="Alex")
        assert row.owner == "Alex"
        assert row.row["Description"] == "TEST"

    def test_any_owner_string_accepted(self):
        # The model accepts free-form strings; business logic validates in the API
        row = InsertRow(row={}, owner="Sam")
        assert row.owner == "Sam"


class TestInsertRequest:
    def test_valid(self):
        req = InsertRequest(rows=[InsertRow(row={"Description": "T"}, owner="Shared")])
        assert len(req.rows) == 1

    def test_empty_rows_allowed_by_model(self):
        req = InsertRequest(rows=[])
        assert req.rows == []


class TestInsertResult:
    def test_valid(self):
        result = InsertResult(inserted=5, skipped=2)
        assert result.inserted == 5
        assert result.skipped == 2

    def test_zero_values(self):
        result = InsertResult(inserted=0, skipped=0)
        assert result.inserted == 0
