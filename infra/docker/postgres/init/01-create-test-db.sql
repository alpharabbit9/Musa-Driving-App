-- Runs once, when the Postgres volume is first created.
-- A separate database for automated tests so they never touch development data.
CREATE DATABASE musa_test OWNER musa;
ALTER DATABASE musa_dev SET timezone TO 'UTC';
ALTER DATABASE musa_test SET timezone TO 'UTC';
