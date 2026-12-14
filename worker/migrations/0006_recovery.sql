-- New status in posted_events: checking = Telegram gave no clear answer; the sender finds out whether the message exists.
-- unknown now means: it could not be found out, so it was not sent again. Its text stays in payload.
-- late: the message was posted late after a sending problem and starts with the late sign, which later edits must keep.
ALTER TABLE posted_events ADD COLUMN late INTEGER NOT NULL DEFAULT 0;
