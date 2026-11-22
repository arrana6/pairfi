"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  FEEDBACK_PRIVACY_COPY,
  emptyOwnerFeedback,
  isFeedbackLogicVersion,
  type FeedbackAction,
  type OwnerFeedback,
} from "@/lib/agents/feedback-model";

export function SuggestionFeedback({
  agentId,
  suggestionId,
  logicVersion,
  feedback,
  showPrivacy = true,
}: {
  agentId: string;
  suggestionId: string;
  logicVersion?: string | null;
  feedback?: OwnerFeedback;
  showPrivacy?: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState(feedback ?? emptyOwnerFeedback());
  const [pending, setPending] = useState<FeedbackAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mark = state.marks[suggestionId] ?? null;
  const signalMuted = isFeedbackLogicVersion(logicVersion) && state.mutedLogicVersions.includes(logicVersion);

  async function send(action: FeedbackAction) {
    if (pending) return;
    setPending(action);
    setError(null);
    try {
      const response = await fetch(`/api/agents/my/${encodeURIComponent(agentId)}/feedback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ suggestionId, action }),
      });
      const body = await response.json().catch(() => null) as { error?: string; ownerFeedback?: OwnerFeedback } | null;
      if (!response.ok || !body?.ownerFeedback) {
        setError(body?.error || "Feedback could not be saved.");
        return;
      }
      setState(body.ownerFeedback);
      router.refresh();
    } catch {
      setError("Feedback could not be saved.");
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="space-y-2" data-suggestion-feedback={suggestionId}>
      <div className="flex flex-wrap gap-2">
        <FeedbackButton label="Useful" pressed={mark === "useful"} pending={pending === "useful"} disabled={pending != null} onClick={() => void send("useful")} />
        <FeedbackButton label="Not useful" pressed={mark === "not_useful"} pending={pending === "not_useful"} disabled={pending != null} onClick={() => void send("not_useful")} />
        <FeedbackButton
          label="Mute this agent"
          pressed={state.muteAgent}
          pending={pending === "mute_agent" || pending === "unmute_agent"}
          disabled={pending != null}
          onClick={() => void send(state.muteAgent ? "unmute_agent" : "mute_agent")}
        />
        {isFeedbackLogicVersion(logicVersion) ? (
          <FeedbackButton
            label="Mute this signal"
            pressed={signalMuted}
            pending={pending === "mute_signal" || pending === "unmute_signal"}
            disabled={pending != null}
            onClick={() => void send(signalMuted ? "unmute_signal" : "mute_signal")}
          />
        ) : null}
      </div>
      {showPrivacy ? <p className="text-xs text-muted-foreground" data-feedback-privacy="true">{FEEDBACK_PRIVACY_COPY}</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

function FeedbackButton({
  label,
  pressed,
  pending,
  disabled,
  onClick,
}: {
  label: string;
  pressed: boolean;
  pending: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="inline-flex h-9 items-center justify-center rounded-lg border px-3 text-sm disabled:opacity-50 data-[pressed=true]:bg-muted"
      data-feedback-action={label}
      data-pressed={pressed ? "true" : "false"}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {pending ? "Saving…" : label}
    </button>
  );
}
