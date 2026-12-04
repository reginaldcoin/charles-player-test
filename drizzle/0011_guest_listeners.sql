ALTER TABLE listeners ADD COLUMN is_guest INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS guest_counter (id INTEGER PRIMARY KEY, next_n INTEGER NOT NULL);
--> statement-breakpoint
INSERT OR IGNORE INTO guest_counter (id, next_n) VALUES (1, 1);
