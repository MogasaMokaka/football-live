-- Generated from topics.json. Safe to run again.
INSERT INTO settings (key, value) VALUES ('topic:eng.1:main', '8') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:eng.1:live', '9') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:esp.1:main', '10') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:esp.1:live', '11') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:ita.1:main', '12') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:ita.1:live', '13') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:ger.1:main', '14') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:ger.1:live', '15') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:fra.1:main', '16') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:fra.1:live', '17') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:uefa.champions:main', '1591') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:uefa.champions:live', '1592') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:uefa.europa:main', '1593') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:uefa.europa:live', '1594') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:international:main', '1595') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('topic:international:live', '1596') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
INSERT INTO settings (key, value) VALUES ('pinned:guide', '30') ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value;
