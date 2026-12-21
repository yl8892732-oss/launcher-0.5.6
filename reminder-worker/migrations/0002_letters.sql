CREATE TABLE letters (
  device TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  minute INTEGER CHECK(minute BETWEEN 0 AND 1439),
  due INTEGER,
  last_day INTEGER
);
CREATE INDEX letters_ready ON letters(due);
