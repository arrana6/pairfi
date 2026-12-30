-- Fail rather than silently discard existing overlapping work. Resolve pre-existing
-- RUNNING duplicates in a planned maintenance window before applying this index.
CREATE UNIQUE INDEX "AgentRun_one_running_per_agent"
ON "AgentRun" ("agentId") WHERE "status" = 'RUNNING';
