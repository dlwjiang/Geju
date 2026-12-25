export const schema = [
  'CREATE TABLE IF NOT EXISTS lease(singleton INTEGER PRIMARY KEY CHECK(singleton=1), epoch TEXT NOT NULL, gen TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tickets('+[
    'id TEXT PRIMARY KEY','workspace TEXT NOT NULL','surface TEXT NOT NULL','incarnation TEXT NOT NULL',
    'binding TEXT UNIQUE','session TEXT','agent TEXT NOT NULL','title TEXT NOT NULL','note TEXT NOT NULL',
    'fact TEXT NOT NULL','title_override TEXT','status_override TEXT','revision INTEGER NOT NULL DEFAULT 1',
    "summary TEXT NOT NULL DEFAULT ''",'enriched INTEGER NOT NULL DEFAULT 0','updated INTEGER NOT NULL','live INTEGER NOT NULL'
  ].join(',')+')',
  'CREATE INDEX IF NOT EXISTS tickets_workspace ON tickets(workspace,updated DESC)',
  'CREATE INDEX IF NOT EXISTS tickets_session ON tickets(session,live)',
  'CREATE TABLE IF NOT EXISTS chat(id TEXT PRIMARY KEY, workspace TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS chat_workspace ON chat(workspace,created DESC)',
  'CREATE TABLE IF NOT EXISTS approvals('+[
    'id TEXT PRIMARY KEY','workspace TEXT NOT NULL','target TEXT NOT NULL','incarnation TEXT NOT NULL',
    'epoch TEXT NOT NULL','policy TEXT NOT NULL','digest TEXT NOT NULL','revision TEXT NOT NULL',
    'text TEXT NOT NULL','expires INTEGER NOT NULL','state TEXT NOT NULL','nonce TEXT UNIQUE NOT NULL'
  ].join(',')+')',
  'CREATE INDEX IF NOT EXISTS approvals_ttl ON approvals(state,expires)',
  'CREATE TABLE IF NOT EXISTS budgets(id TEXT PRIMARY KEY, remaining INTEGER NOT NULL, deadline INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tasks('+[
    'id TEXT PRIMARY KEY','workspace TEXT NOT NULL','epoch TEXT NOT NULL','sender TEXT NOT NULL',
    'source TEXT NOT NULL','target TEXT NOT NULL','incarnation TEXT NOT NULL','root TEXT NOT NULL',
    'parent TEXT','depth INTEGER NOT NULL','tainted INTEGER NOT NULL','text TEXT NOT NULL','state TEXT NOT NULL',
    "result TEXT NOT NULL DEFAULT ''",'created INTEGER NOT NULL','expires INTEGER NOT NULL','nonce TEXT NOT NULL UNIQUE'
  ].join(',')+')',
  'CREATE INDEX IF NOT EXISTS tasks_target ON tasks(target,state,created)',
  'CREATE INDEX IF NOT EXISTS tasks_ttl ON tasks(state,expires)',
  'CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, state TEXT NOT NULL, updated INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS receipts(key TEXT PRIMARY KEY, digest TEXT NOT NULL, response TEXT NOT NULL, updated INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS audit(at INTEGER NOT NULL, workspace TEXT NOT NULL, event TEXT NOT NULL, digest TEXT NOT NULL)',
  'PRAGMA user_version=1'
].join(';\n')
