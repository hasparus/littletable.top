-- Usernames are chosen in Little Table. Legacy provider names are never used as usernames.
ALTER TABLE accounts ADD COLUMN username TEXT;
