import json
import os

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sse_starlette.sse import EventSourceResponse

from .agent import classify_row
from .db import close_pool
from .models import ClassifyRequest

load_dotenv()

app = FastAPI(title="Payment Classifier Agent", version="0.1.0")


@app.on_event("shutdown")
async def shutdown():
    await close_pool()


def run():
    import uvicorn
    uvicorn.run("agent.main:app", host="0.0.0.0", port=8000, reload=True)

app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/classify")
async def classify(request: ClassifyRequest):
    """
    Stream classification results for each payment row as Server-Sent Events.

    Each event is a JSON-encoded ClassificationResult. A final event with
    data={"done": true} signals completion.
    """
    if not request.rows:
        raise HTTPException(status_code=400, detail="No rows provided.")

    async def event_stream():
        for index, row in enumerate(request.rows):
            try:
                result = await classify_row(row, index)
                yield {
                    "event": "result",
                    "data": result.model_dump_json(),
                }
            except Exception as exc:
                yield {
                    "event": "error",
                    "data": json.dumps({"row_index": index, "error": str(exc)}),
                }

        yield {"event": "done", "data": json.dumps({"done": True})}

    return EventSourceResponse(event_stream())
