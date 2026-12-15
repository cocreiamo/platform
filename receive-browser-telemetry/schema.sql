CREATE TABLE IF NOT EXISTS records (
    time INTEGER NOT NULL,
    site TEXT NOT NULL,
    kind TEXT NOT NULL,
    page TEXT NOT NULL,
    name TEXT NOT NULL,
    value REAL,
    place TEXT,
    browser TEXT NOT NULL,
    mobile INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS records_by_site ON records (site, kind, time);
CREATE INDEX IF NOT EXISTS records_by_time ON records (time);
