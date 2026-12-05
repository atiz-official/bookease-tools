-- Additive; apply locally/staging first. No patient/appointment data.
CREATE TABLE IF NOT EXISTS directory_requests (
 id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, kind TEXT NOT NULL,
 clinic_id TEXT, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending_verification',
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 lead_status TEXT NOT NULL DEFAULT 'not_forwarded'
);
CREATE INDEX IF NOT EXISTS directory_requests_expiry ON directory_requests(expires_at);
CREATE TABLE IF NOT EXISTS directory_request_limits (key TEXT PRIMARY KEY, used INTEGER NOT NULL, expires_at INTEGER NOT NULL);
