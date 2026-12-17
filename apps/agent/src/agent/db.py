"""
Postgres connection pool and query helpers used by the agent tools.

The pool is initialised lazily on first use and reused across requests.
Set DATABASE_URL in .env, e.g.:
  DATABASE_URL=postgresql://user:password@localhost:5432/payments
"""

import os
from typing import Any

import asyncpg

_pool: asyncpg.Pool | None = None


async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        url = os.environ.get("DATABASE_URL")
        if not url:
            raise RuntimeError("DATABASE_URL environment variable is not set.")
        _pool = await asyncpg.create_pool(url)
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


# ---------------------------------------------------------------------------
# Query helpers
# ---------------------------------------------------------------------------


async def fetch_by_description(
    description: str, limit: int = 10
) -> list[dict[str, Any]]:
    """
    Return past rows whose Description is similar to the supplied value.
    Uses ILIKE for a case-insensitive substring match.
    """
    pool = await get_pool()
    rows = await pool.fetch(
        """
        SELECT "Description", "Appears_On_Your_Statement_As", "Address",
               "City_State", "Category", "Owner", COUNT(*) AS occurrences
        FROM   payments
        WHERE  "Description" ILIKE $1
        GROUP  BY "Description", "Appears_On_Your_Statement_As", "Address",
                  "City_State", "Category", "Owner"
        ORDER  BY occurrences DESC
        LIMIT  $2
        """,
        f"%{description}%",
        limit,
    )
    return [dict(r) for r in rows]


async def fetch_by_statement_name(
    statement_name: str, limit: int = 10
) -> list[dict[str, Any]]:
    """
    Return past rows whose Appears_On_Your_Statement_As is similar to
    the supplied value.
    """
    pool = await get_pool()
    rows = await pool.fetch(
        """
        SELECT "Description", "Appears_On_Your_Statement_As", "Address",
               "City_State", "Category", "Owner", COUNT(*) AS occurrences
        FROM   payments
        WHERE  "Appears_On_Your_Statement_As" ILIKE $1
        GROUP  BY "Description", "Appears_On_Your_Statement_As", "Address",
                  "City_State", "Category", "Owner"
        ORDER  BY occurrences DESC
        LIMIT  $2
        """,
        f"%{statement_name}%",
        limit,
    )
    return [dict(r) for r in rows]


async def fetch_by_address(address: str, limit: int = 10) -> list[dict[str, Any]]:
    """
    Return past rows whose Address is similar to the supplied value.
    """
    pool = await get_pool()
    rows = await pool.fetch(
        """
        SELECT "Description", "Appears_On_Your_Statement_As", "Address",
               "City_State", "Category", "Owner", COUNT(*) AS occurrences
        FROM   payments
        WHERE  "Address" ILIKE $1
        GROUP  BY "Description", "Appears_On_Your_Statement_As", "Address",
                  "City_State", "Category", "Owner"
        ORDER  BY occurrences DESC
        LIMIT  $2
        """,
        f"%{address}%",
        limit,
    )
    return [dict(r) for r in rows]


async def insert_payments(rows: list[dict[str, Any]]) -> tuple[int, int]:
    """
    Insert payment rows into the database.
    Rows whose Reference already exists have their Owner updated
    (ON CONFLICT DO UPDATE) and are counted as skipped rather than inserted.
    Returns (inserted_count, skipped_count).
    """
    pool = await get_pool()
    inserted = 0
    skipped = 0
    async with pool.acquire() as conn:
        for row in rows:
            was_inserted = await conn.fetchval(
                """
                INSERT INTO payments (
                    "Date", "Owner", "Description", "Card_Member", "Account_Number",
                    "Amount", "Extended_Details", "Appears_On_Your_Statement_As",
                    "Address", "City_State", "Zip_Code", "Country",
                    "Reference", "Category",
                    created_ts, updated_ts
                ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, NOW(), NOW())
                ON CONFLICT ("Reference") DO UPDATE
                    SET "Owner"      = EXCLUDED."Owner",
                        updated_ts   = NOW()
                RETURNING (xmax = 0)
                """,
                row.get("Date"),
                row.get("Owner"),
                row.get("Description"),
                row.get("Card_Member"),
                row.get("Account_Number"),
                row.get("Amount"),
                row.get("Extended_Details"),
                row.get("Appears_On_Your_Statement_As"),
                row.get("Address"),
                row.get("City_State"),
                row.get("Zip_Code"),
                row.get("Country"),
                row.get("Reference"),
                row.get("Category"),
            )
            # RETURNING (xmax = 0) is true for a fresh insert, false for an update
            if was_inserted:
                inserted += 1
            else:
                skipped += 1
    return inserted, skipped


async def explore_by_category(category: str, limit: int = 20) -> list[dict[str, Any]]:
    """
    Return a summary of Owner distribution for a given Category.
    Useful for understanding broad ownership patterns (e.g. all 'Travel' rows).
    """
    pool = await get_pool()
    rows = await pool.fetch(
        """
        SELECT "Owner",
               COUNT(*) AS occurrences,
               ROUND(AVG("Amount")::numeric, 2) AS avg_amount
        FROM   payments
        WHERE  "Category" ILIKE $1
        GROUP  BY "Owner"
        ORDER  BY occurrences DESC
        LIMIT  $2
        """,
        f"%{category}%",
        limit,
    )
    return [dict(r) for r in rows]
