"use client";

import { startTransition, useState } from "react";
import { MyAgentControlRow } from "@/components/agents/definitions/my-agent-controls";
import { pauseAgentAction, requestAgentRunAction, resumeAgentAction } from "@/lib/agents/definitions/actions";

export function ConnectedAgentControls({ id, enabled, running = false }: { id: string; enabled: boolean; running?: boolean }) {
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<AgentAction | null>(null);

  function run(actionName: AgentAction, action: (agentId: string) => Promise<{ ok: true } | { ok: false; error: string }>) {
    if (pending) return;
    setMessage(null);
    setPending(actionName);
    startTransition(async () => {
      try {
        const result = await action(id);
        if (!result.ok) setMessage(firstLine(result.error));
      } finally {
        setPending(null);
      }
    });
  }

  return (
    <div className="space-y-2">
      <MyAgentControlRow
        id={id}
        enabled={enabled}
        running={running}
        pendingAction={pending}
        onPause={() => run("pause", pauseAgentAction)}
        onResume={() => run("resume", resumeAgentAction)}
        onRunNow={() => run("run", requestAgentRunAction)}
      />
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  );
}

type AgentAction = "pause" | "resume" | "run";

function firstLine(value: string): string {
  return value.split("\n")[0]?.trim() || "The agent action failed.";
}
