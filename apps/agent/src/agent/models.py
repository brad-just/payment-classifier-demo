from typing import Literal

from pydantic import BaseModel


class PaymentRow(BaseModel):
    Date: str
    Description: str
    Card_Member: str = ""
    Account_Number: str = ""
    Amount: float
    Extended_Details: str = ""
    Appears_On_Your_Statement_As: str = ""
    Address: str = ""
    City_State: str = ""
    Zip_Code: str = ""
    Country: str = ""
    Reference: str = ""
    Category: str = ""

    model_config = {"populate_by_name": True, "extra": "allow"}


class ClassifyRequest(BaseModel):
    rows: list[PaymentRow]


class ClassificationResult(BaseModel):
    row_index: int
    original_category: str
    suggested_category: str  # "Alex" | "Sam" | "Shared"
    confidence: str  # "high" | "medium" | "low"
    reasoning: str


class InsertRow(BaseModel):
    row: dict
    owner: Literal["Alex", "Sam", "Shared"]


class InsertRequest(BaseModel):
    rows: list[InsertRow]


class InsertResult(BaseModel):
    inserted: int
    skipped: int
