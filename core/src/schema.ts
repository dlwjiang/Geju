// An open ticket or a live session ranks ahead of archived history.
export const closedTickets = "coalesce(status_override,fact) IN ('Done','Interrupted')"
export const openTickets = '('+closedTickets+')=0'
export const priorityTickets = 'live=1 OR '+openTickets

export const schema = [
  'CREATE TABLE IF NOT EXISTS lease(singleton INTEGER PRIMARY KEY CHECK(singleton=1), epoch TEXT NOT NULL, gen TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tickets('+[
    'id TEXT PRIMARY KEY','workspace TEXT NOT NULL','surface TEXT NOT NULL','incarnation TEXT NOT NULL',
    'binding TEXT UNIQUE','session TEXT','agent TEXT NOT NULL','title TEXT NOT NULL','note TEXT NOT NULL',
    'fact TEXT NOT NULL','title_override TEXT','status_override TEXT','revision INTEGER NOT NULL DEFAULT 1',
    "summary TEXT NOT NULL DEFAULT ''",'enriched INTEGER NOT NULL DEFAULT 0','updated INTEGER NOT NULL','live INTEGER NOT NULL'
  ].join(',')+')',
  'CREATE INDEX IF NOT EXISTS tickets_workspace ON tickets(workspace,updated DESC)',
  // The leading live flag lets a snapshot find all active sessions across
  // workspaces. A single board can seek both flags in display order.
  `CREATE INDEX IF NOT EXISTS tickets_priority ON tickets(live DESC,workspace,(${closedTickets}),updated DESC) WHERE ${priorityTickets}`,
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
  'CREATE INDEX IF NOT EXISTS tasks_sender_rate ON tasks(workspace,epoch,sender,created)',
  "CREATE INDEX IF NOT EXISTS tasks_active_space ON tasks(workspace) WHERE state IN ('Pending','Claimed')",
  'CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, state TEXT NOT NULL, updated INTEGER NOT NULL)',
  // Keep a stable order even when tasks finish in the same millisecond. The
  // trigger also covers older v3 writers. Result text stays on the task.
  'CREATE TABLE IF NOT EXISTS task_completions('+[
    'seq INTEGER PRIMARY KEY AUTOINCREMENT','task TEXT NOT NULL UNIQUE REFERENCES tasks(id) ON DELETE CASCADE',
    'workspace TEXT NOT NULL','epoch TEXT NOT NULL','sender TEXT NOT NULL','source TEXT NOT NULL'
  ].join(',')+')',
  'CREATE INDEX IF NOT EXISTS completions_sender ON task_completions(workspace,epoch,sender,source,seq DESC)',
  'CREATE TRIGGER IF NOT EXISTS record_completion AFTER UPDATE OF state ON tasks '+
    "WHEN OLD.state IN ('Pending','Claimed') AND NEW.state NOT IN ('Pending','Claimed') BEGIN "+
    'INSERT INTO task_completions(task,workspace,epoch,sender,source) VALUES(NEW.id,NEW.workspace,NEW.epoch,NEW.sender,NEW.source); END',
  'CREATE TABLE IF NOT EXISTS receipts(key TEXT PRIMARY KEY, digest TEXT NOT NULL, response TEXT NOT NULL, updated INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS audit(at INTEGER NOT NULL, workspace TEXT NOT NULL, event TEXT NOT NULL, digest TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS memory_meta(workspace TEXT PRIMARY KEY, next_seq INTEGER NOT NULL, revision INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS memory_leaves('+[
    'workspace TEXT NOT NULL','seq INTEGER NOT NULL','kind TEXT NOT NULL','origin TEXT NOT NULL',
    'text TEXT NOT NULL','tickets TEXT NOT NULL','surfaces TEXT NOT NULL','agents TEXT NOT NULL',
    'tainted INTEGER NOT NULL','redacted INTEGER NOT NULL DEFAULT 0','edited INTEGER NOT NULL DEFAULT 0',
    'revision INTEGER NOT NULL DEFAULT 1','digest TEXT NOT NULL','created_at INTEGER NOT NULL',
    'updated_at INTEGER NOT NULL','PRIMARY KEY(workspace,seq)'
  ].join(',')+')',
  'CREATE INDEX IF NOT EXISTS memory_leaves_digest ON memory_leaves(workspace,digest,seq DESC)',
  'CREATE TABLE IF NOT EXISTS memory_tree('+[
    'workspace TEXT NOT NULL','level INTEGER NOT NULL','lo INTEGER NOT NULL','hi INTEGER NOT NULL',
    'summary TEXT NOT NULL','tickets TEXT NOT NULL','surfaces TEXT NOT NULL','agents TEXT NOT NULL',
    'tainted INTEGER NOT NULL','redacted_count INTEGER NOT NULL','leaf_count INTEGER NOT NULL',
    'pinned INTEGER NOT NULL DEFAULT 0','enriched_rev INTEGER NOT NULL DEFAULT 0',
    'subtree_rev INTEGER NOT NULL DEFAULT 1','revision INTEGER NOT NULL DEFAULT 1',
    'updated_at INTEGER NOT NULL','PRIMARY KEY(workspace,level,lo)'
  ].join(',')+')',
  'CREATE TABLE IF NOT EXISTS pane_activity('+[
    'id INTEGER PRIMARY KEY AUTOINCREMENT','workspace TEXT NOT NULL','surface TEXT NOT NULL',
    'agent TEXT NOT NULL','status TEXT NOT NULL','title TEXT NOT NULL','note TEXT NOT NULL','at INTEGER NOT NULL'
  ].join(',')+')',
  'CREATE INDEX IF NOT EXISTS pane_activity_at ON pane_activity(at DESC)',
  'CREATE INDEX IF NOT EXISTS pane_activity_ws ON pane_activity(workspace,at DESC)',
  'PRAGMA user_version=3'
].join(';\n')
