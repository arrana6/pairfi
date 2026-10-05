"use client";

import { startTransition, useState } from "react";
import { MyAgentControlRow } from "@/components/agents/definitions/my-agent-controls";
import { pauseAgentAction, requestAgentRunAction, resumeAgentAction } from "@/lib/agents/definitions/actions";

export function ConnectedAgentControls({ id, enabled }: { id: string; enabled: boolean }) {
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function run(action: (agentId: string) => Promise<{ ok: true } | { ok: false; error: string }>) {
    if (pending) return;
    setMessage(null);
    setPending(true);
    startTransition(async () => {
      try {
        const result = await action(id);
        if (!result.ok) setMessage(result.error);
      } finally {
        setPending(false);
      }
    });
  }

  return (
    <div className="space-y-2">
      <MyAgentControlRow
        id={id}
        enabled={enabled}
        pending={pending}
        onPause={() => run(pauseAgentAction)}
        onResume={() => run(resumeAgentAction)}
        onRunNow={() => run(requestAgentRunAction)}
      />
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  );
}
