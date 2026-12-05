-- Additive; apply locally/staging first. No patient/appointment data.
CREATE TABLE IF NOT EXISTS directory_requests (
 id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, kind TEXT NOT NULL,
 clinic_id TEXT, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending_verification',
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 lead_status TEXT NOT NULL DEFAULT 'not_forwarded'
);
CREATE INDEX IF NOT EXISTS directory_requests_expiry ON directory_requests(expires_at);
CREATE TABLE IF NOT EXISTS directory_request_limits (key TEXT PRIMARY KEY, used INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS directory_registry (clinic_id TEXT PRIMARY KEY, record_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS directory_registry_identity ON directory_registry(json_extract(record_json,'$._identityKey')) WHERE json_extract(record_json,'$._identityKey') IS NOT NULL;
CREATE TABLE IF NOT EXISTS directory_reviews (request_id TEXT PRIMARY KEY, decision TEXT NOT NULL, proof_method TEXT NOT NULL, evidence_ref TEXT NOT NULL, reviewed_at INTEGER NOT NULL);
