CREATE INDEX IF NOT EXISTS idx_events_session ON shipsite_events (session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_funnel_session ON shipsite_funnel (session_id, created_at);
