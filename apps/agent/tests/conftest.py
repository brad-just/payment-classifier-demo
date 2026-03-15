"""
Global test configuration.

Mocks Phoenix/OTel modules before any agent code is imported so that tests
run without a live collector, and sets required environment variables so that
module-level code (ChatAnthropic, dotenv, etc.) does not fail.
"""

import os
import sys
from unittest.mock import MagicMock

# Required env vars — set before any agent module is imported
os.environ.setdefault("ANTHROPIC_API_KEY", "sk-ant-test")
os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/test")
os.environ.setdefault("CORS_ORIGINS", "http://localhost:5173")
os.environ.setdefault("PHOENIX_COLLECTOR_ENDPOINT", "http://localhost:4317")

# Stub out Phoenix / OpenInference so importing agent.main doesn't attempt
# an OTEL connection during collection.
for _mod in (
    "phoenix",
    "phoenix.otel",
    "openinference",
    "openinference.instrumentation",
    "openinference.instrumentation.langchain",
):
    sys.modules.setdefault(_mod, MagicMock())


# ---------------------------------------------------------------------------
# Shared fixtures
# ---------------------------------------------------------------------------

import pytest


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


@pytest.fixture
def sample_row():
    return dict(SAMPLE_ROW)
