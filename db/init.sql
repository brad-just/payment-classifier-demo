CREATE TABLE IF NOT EXISTS payments (
    id                              SERIAL PRIMARY KEY,
    "Date"                          TEXT,
    "Owner"                         TEXT,
    "Description"                   TEXT,
    "Card_Member"                   TEXT,
    "Account_Number"                TEXT,
    "Amount"                        NUMERIC,
    "Extended_Details"              TEXT,
    "Appears_On_Your_Statement_As"  TEXT,
    "Address"                       TEXT,
    "City_State"                    TEXT,
    "Zip_Code"                      TEXT,
    "Country"                       TEXT,
    "Reference"                     TEXT UNIQUE,
    "Category"                      TEXT,
    created_ts                      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_ts                      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index the columns the agent queries against for fast lookups
CREATE INDEX IF NOT EXISTS idx_payments_description
    ON payments ("Description");

CREATE INDEX IF NOT EXISTS idx_payments_statement_name
    ON payments ("Appears_On_Your_Statement_As");

CREATE INDEX IF NOT EXISTS idx_payments_address
    ON payments ("Address");

CREATE INDEX IF NOT EXISTS idx_payments_category
    ON payments ("Category");
