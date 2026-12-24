-- Per-app AI switch. Run ONCE by the database owner, after 003. Safe to run many times.
-- Until it has run, every app counts as off and keeps working; only turning the switch on answers 503.
-- Touches ai.tenants only. false (the default) means: this app's text is never sent to a model provider, answers are quoted
-- word for word. An admin turns it on per app on the Apps page.
alter table ai.tenants add column if not exists ai_model boolean not null default false;
