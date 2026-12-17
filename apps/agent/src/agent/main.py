import asyncio
import logging
import os

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from openinference.instrumentation.langchain import LangChainInstrumentor
from phoenix.otel import register

from .agent import classify_row
from .db import close_pool, insert_payments
from .models import ClassificationResult, ClassifyRequest, InsertRequest, InsertResult

load_dotenv()

logger = logging.getLogger(__name__)

_semaphore = asyncio.Semaphore(
    5
)  # cap concurrent Claude API calls to avoid rate limits

_endpoint = os.getenv("PHOENIX_COLLECTOR_ENDPOINT", "http://localhost:4317")
tracer_provider = register(project_name="payment-classifier", endpoint=_endpoint)
LangChainInstrumentor().instrument(tracer_provider=tracer_provider)

app = FastAPI(title="Payment Classifier Agent", version="0.1.0")


@app.on_event("shutdown")
async def shutdown():
    await close_pool()


def run():
    import uvicorn

    uvicorn.run("agent.main:app", host="0.0.0.0", port=8000, reload=True)  # nosec B104


app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/classify", response_model=list[ClassificationResult])
async def classify(request: ClassifyRequest):
    """
    Classify all rows concurrently and return the full list of results.
    At most 5 rows are classified simultaneously to stay within API rate limits.
    """
    if not request.rows:
        raise HTTPException(status_code=400, detail="No rows provided.")

    async def _limited_classify(row, index):
        async with _semaphore:
            return await classify_row(row, index)

    results = await asyncio.gather(
        *[_limited_classify(row, index) for index, row in enumerate(request.rows)],
        return_exceptions=True,
    )

    response: list[ClassificationResult] = []
    for index, result in enumerate(results):
        if isinstance(result, Exception):
            logger.error("Classification failed for row %d", index, exc_info=result)
            response.append(
                ClassificationResult(
                    row_index=index,
                    original_category=request.rows[index].Category,
                    suggested_category="Shared",
                    confidence="low",
                    reasoning="Classification failed; see the agent logs for details.",
                )
            )
        else:
            response.append(result)

    return response


@app.post("/insert", response_model=InsertResult)
async def insert(request: InsertRequest):
    """
    Insert classified payment rows into the database.
    Each row includes the payment data and its resolved Owner.
    Rows whose Reference already exists have their Owner updated and are
    counted as skipped.
    """
    if not request.rows:
        raise HTTPException(status_code=400, detail="No rows provided.")

    rows_with_owner = [{**item.row, "Owner": item.owner} for item in request.rows]

    inserted, skipped = await insert_payments(rows_with_owner)
    return InsertResult(inserted=inserted, skipped=skipped)
