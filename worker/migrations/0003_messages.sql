-- Short names and the venue, used in messages. home/away keep the full names, which results also uses.
ALTER TABLE matches ADD COLUMN home_short TEXT;
ALTER TABLE matches ADD COLUMN away_short TEXT;
ALTER TABLE matches ADD COLUMN venue TEXT;
