INSERT INTO "workspaces" ("id", "slug", "name")
VALUES ('00000000-0000-4000-8000-000000000001', 'default', 'Company workspace')
ON CONFLICT DO NOTHING;
