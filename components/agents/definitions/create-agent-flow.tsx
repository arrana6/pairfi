"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import {
  browserDraftStorage,
  clearCreateDraft,
  readCreateDraftSnapshot,
  subscribeCreateDraft,
  writeCreateDraft,
  type CreateDraftRecord,
} from "@/lib/agents/create-draft-store";
import { parseDraft, parseInstructions, parseName } from "@/lib/agents/definitions/draft";
import { SCHEDULE_PRESETS, type SchedulePresetId } from "@/lib/agents/definitions/schedule";
import {
  ASSET_CATEGORY_OPTIONS,
  PAIR_AVAILABILITY_OPTIONS,
  PAIRFI_MARKET_OPTIONS,
  describeStrategy,
  type StrategyConfig,
} from "@/lib/agents/definitions/strategy";
import { AGENT_TEMPLATES, getTemplate } from "@/lib/agents/definitions/templates";
import { SIGNAL_LABELS, type TemplateId } from "@/lib/agents/definitions/types";
import { AttachedMarketSnapshotPanel } from "@/components/agents/attached-market-snapshot";
import type { AttachedMarketSnapshot } from "@/lib/agents/attached-market-read";

const STEPS = [
  { id: 1, title: "Template" },
  { id: 2, title: "Name + Instructions" },
  { id: 3, title: "Strategy Configuration" },
  { id: 4, title: "Schedule" },
  { id: 5, title: "Review" },
] as const;

type Step = (typeof STEPS)[number]["id"];

type FlowState = {
  step: Step;
  templateId: TemplateId | "";
  name: string;
  instructions: string;
  strategy: StrategyConfig;
  schedulePreset: SchedulePresetId | "";
  enabled: boolean;
};

const primary =
  "inline-flex h-10 w-full items-center justify-center rounded-lg bg-white hover:bg-[#E7E9ED] px-3 text-sm text-[#07090D] disabled:opacity-50 sm:w-auto";
const secondary = "inline-flex h-10 w-full items-center justify-center rounded-lg border px-3 text-sm sm:w-auto";
const fieldClass = "h-10 w-full rounded-lg border bg-transparent px-2.5 text-base md:text-sm";

export function CreateAgentFlow({
  mode = "create",
  initialStep = 1,
  initial,
  submit,
  notice = null,
  persistenceNotice = null,
  marketSnapshot = null,
}: {
  mode?: "create" | "edit";
  initialStep?: Step;
  initial?: Partial<FlowState>;
  submit?: (draft: unknown) => Promise<{ ok: false; error: string } | void>;
  notice?: string | null;
  persistenceNotice?: string | null;
  marketSnapshot?: AttachedMarketSnapshot | null;
}) {
  const seededState = (): FlowState => {
    const seeded = initial?.templateId ? getTemplate(initial.templateId) : null;
    return {
      step: initialStep,
      templateId: initial?.templateId ?? "",
      name: initial?.name ?? seeded?.title ?? "",
      instructions: initial?.instructions ?? seeded?.instructions ?? "",
      strategy: initial?.strategy ?? seeded?.strategyConfig ?? getTemplate("custom").strategyConfig,
      schedulePreset: initial?.schedulePreset ?? seeded?.schedulePreset ?? "",
      enabled: initial?.enabled ?? true,
    };
  };
  const [override, setOverride] = useState<FlowState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const urlSeeded = Boolean(initial?.templateId);
  const restored = useSyncExternalStore(
    subscribeCreateDraft,
    () => (mode === "create" && !urlSeeded ? readCreateDraftSnapshot() : null),
    () => null,
  );
  const state = override ?? (restored ? flowFromDraft(restored) : seededState());
  const draftNotice =
    !override && restored
      ? "Restored an unfinished create draft from this browser session. Saving still requires sign-in and does not start a scan."
      : null;
  const step = STEPS.find((item) => item.id === state.step) ?? STEPS[0];

  function setState(update: FlowState | ((current: FlowState) => FlowState)) {
    setOverride((current) => {
      const base = current ?? (restored ? flowFromDraft(restored) : seededState());
      return typeof update === "function" ? update(base) : update;
    });
  }

  useEffect(() => {
    if (mode !== "create" || urlSeeded || !state.templateId || !state.schedulePreset) return;
    writeCreateDraft(browserDraftStorage(), {
      version: 1,
      step: state.step,
      templateId: state.templateId,
      name: state.name,
      instructions: state.instructions,
      strategy: state.strategy,
      schedulePreset: state.schedulePreset,
      enabled: state.enabled,
    });
  }, [mode, urlSeeded, state.step, state.templateId, state.name, state.instructions, state.strategy, state.schedulePreset, state.enabled]);

  function chooseTemplate(id: TemplateId) {
    const template = getTemplate(id);
    const titles = new Set(AGENT_TEMPLATES.map((item) => item.title));
    setState((current) => ({
      ...current,
      templateId: id,
      name: current.name.trim() === "" || titles.has(current.name.trim()) ? template.title : current.name,
      instructions: template.instructions,
      strategy: template.strategyConfig,
      schedulePreset: template.schedulePreset,
    }));
    setError(null);
  }

  function issueForStep(): string | null {
    if (state.step === 1 && !state.templateId) return "Choose a template.";
    if (state.step === 2) {
      const name = parseName(state.name);
      if (!name.ok) return name.issues[0] ?? "Enter a name.";
      const instructions = parseInstructions(state.instructions);
      if (!instructions.ok) return instructions.issues[0] ?? "Enter instructions.";
    }
    if (state.step === 4 && !state.schedulePreset) return "Choose a schedule preset.";
    if (state.step === 5 || state.step === 3) {
      const parsed = currentDraft();
      if (!parsed.ok) return parsed.issues[0] ?? "Agent configuration is invalid.";
    }
    return null;
  }

  function currentDraft() {
    return parseDraft({
      templateId: state.templateId,
      name: state.name,
      instructions: state.instructions,
      strategyConfig: state.strategy,
      schedulePreset: state.schedulePreset,
      enabled: state.enabled,
    });
  }

  function goNext() {
    const issue = issueForStep();
    if (issue) {
      setError(issue);
      return;
    }
    setError(null);
    setState((current) => ({ ...current, step: Math.min(5, current.step + 1) as Step }));
  }

  function save() {
    const parsed = currentDraft();
    if (!parsed.ok) {
      setError(parsed.issues[0] ?? "Agent configuration is invalid.");
      return;
    }
    if (!submit) {
      setError("Unable to save this agent.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await submit(parsed.value);
      if (result && result.ok === false) setError(result.error);
      else clearCreateDraft(browserDraftStorage());
    });
  }

  const template = state.templateId ? getTemplate(state.templateId) : null;

  return (
    <form
      className="mx-auto w-full min-w-0 max-w-xl space-y-6 pb-36 lg:pb-0"
      data-create-step={state.step}
      onSubmit={(event) => {
        event.preventDefault();
        if (state.step < 5) goNext();
        else save();
      }}
    >
      <p className="text-sm">
        <Link href="/agents" className="text-muted-foreground hover:text-foreground">
          All agents
        </Link>
      </p>
      <header className="space-y-2">
        <p className="kicker text-primary">{mode === "edit" ? "Edit agent" : "Create agent"}</p>
        <p className="text-xs uppercase tracking-wider text-muted-foreground">
          Step {state.step} of {STEPS.length}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{step.title}</h1>
        {notice ? <p className="text-sm text-muted-foreground" data-pool-watcher-notice="true">{notice}</p> : null}
        {persistenceNotice ? <p className="text-sm text-amber-200" data-agents-persistence="notice">{persistenceNotice}</p> : null}
        {draftNotice ? <p className="text-sm text-muted-foreground" data-create-draft-notice="true">{draftNotice}</p> : null}
      </header>
      {marketSnapshot ? (
        <AttachedMarketSnapshotPanel
          snapshot={marketSnapshot}
          caption="Read-only Discovery figures for the market this create link would attach. Missing or incomplete metrics stay unavailable. This panel does not scan, sign, or start a worker."
        />
      ) : null}

      {state.step === 1 ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Choosing a template fills recommended instructions, filters, and a schedule. You can edit them on the next steps.</p>
          <div className="grid grid-cols-1 gap-3">
            {AGENT_TEMPLATES.map((item) => {
              const selected = state.templateId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-template-option={item.id}
                  aria-pressed={selected}
                  onClick={() => chooseTemplate(item.id)}
                  className={`w-full rounded-md border p-4 text-left ${selected ? "border-primary bg-card" : "border-white/10 bg-background"}`}
                >
                  <span className="block text-base font-medium">{item.title}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">{item.description}</span>
                  <span className="mt-2 block text-xs text-muted-foreground">Signals: {item.signalCategories.map((signal) => SIGNAL_LABELS[signal]).join(", ")}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {state.step === 2 ? (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Example name: Early RWA Hunter. Example instructions: Find Robinhood Chain RWA/tokenized-stock assets showing increasing volume, holder growth, healthy liquidity and unusual wallet accumulation.
          </p>
          <label className="block space-y-1 text-sm" htmlFor="agent-name">
            <span>Name</span>
            <input
              id="agent-name"
              value={state.name}
              maxLength={80}
              onChange={(event) => setState((current) => ({ ...current, name: event.target.value }))}
              className={fieldClass}
              placeholder="Early RWA Hunter"
            />
          </label>
          <label className="block space-y-1 text-sm" htmlFor="agent-instructions">
            <span>Instructions</span>
            <textarea
              id="agent-instructions"
              value={state.instructions}
              maxLength={4000}
              rows={6}
              onChange={(event) => setState((current) => ({ ...current, instructions: event.target.value }))}
              className="min-h-32 w-full rounded-lg border bg-transparent px-2.5 py-2 text-base md:text-sm"
            />
          </label>
        </div>
      ) : null}

      {state.step === 3 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField
            id="asset-category"
            label="Asset category"
            value={state.strategy.assetCategory}
            options={ASSET_CATEGORY_OPTIONS}
            onChange={(assetCategory) => setState((current) => ({ ...current, strategy: { ...current.strategy, assetCategory } }))}
          />
          <NumberField
            id="minimum-liquidity"
            label="Minimum liquidity"
            value={state.strategy.minimumLiquidityUsd}
            onChange={(minimumLiquidityUsd) => setState((current) => ({ ...current, strategy: { ...current.strategy, minimumLiquidityUsd } }))}
          />
          <NumberField
            id="minimum-volume"
            label="Minimum volume"
            value={state.strategy.minimumVolumeUsd}
            onChange={(minimumVolumeUsd) => setState((current) => ({ ...current, strategy: { ...current.strategy, minimumVolumeUsd } }))}
          />
          <NumberField
            id="volume-growth"
            label="Volume growth"
            value={state.strategy.volumeGrowthPercent}
            onChange={(volumeGrowthPercent) => setState((current) => ({ ...current, strategy: { ...current.strategy, volumeGrowthPercent } }))}
          />
          <NumberField
            id="holder-growth"
            label="Holder growth"
            value={state.strategy.holderGrowthPercent}
            onChange={(holderGrowthPercent) => setState((current) => ({ ...current, strategy: { ...current.strategy, holderGrowthPercent } }))}
          />
          <label className="flex items-center gap-2 self-end text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={state.strategy.walletAccumulation}
              onChange={(event) =>
                setState((current) => ({ ...current, strategy: { ...current.strategy, walletAccumulation: event.target.checked } }))
              }
            />
            Wallet accumulation
          </label>
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="text-sm">Age range</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <NumberField
                id="age-min"
                label="Minimum hours"
                value={state.strategy.ageRange.minHours}
                onChange={(minHours) =>
                  setState((current) => ({ ...current, strategy: { ...current.strategy, ageRange: { ...current.strategy.ageRange, minHours } } }))
                }
              />
              <NumberField
                id="age-max"
                label="Maximum hours"
                value={state.strategy.ageRange.maxHours}
                onChange={(maxHours) =>
                  setState((current) => ({ ...current, strategy: { ...current.strategy, ageRange: { ...current.strategy.ageRange, maxHours } } }))
                }
              />
            </div>
          </fieldset>
          <SelectField
            id="pair-availability"
            label="Pair availability"
            value={state.strategy.pairAvailability}
            options={PAIR_AVAILABILITY_OPTIONS}
            onChange={(pairAvailability) => setState((current) => ({ ...current, strategy: { ...current.strategy, pairAvailability } }))}
          />
          <SelectField
            id="pairfi-market"
            label="DEXOMO market existence"
            value={state.strategy.pairFiMarket}
            options={PAIRFI_MARKET_OPTIONS}
            onChange={(pairFiMarket) => setState((current) => ({ ...current, strategy: { ...current.strategy, pairFiMarket } }))}
          />
          <NumberField
            id="confidence-threshold"
            label="Confidence threshold"
            value={state.strategy.confidenceThreshold}
            onChange={(confidenceThreshold) =>
              setState((current) => ({
                ...current,
                strategy: { ...current.strategy, confidenceThreshold: confidenceThreshold ?? current.strategy.confidenceThreshold },
              }))
            }
          />
        </div>
      ) : null}

      {state.step === 4 ? (
        <fieldset className="space-y-3">
          <legend className="text-sm text-muted-foreground">
            {template ? `Recommended for this template: ${SCHEDULE_PRESETS.find((preset) => preset.id === template.schedulePreset)?.label}.` : "Choose a preset."}
          </legend>
          <div className="grid grid-cols-1 gap-2">
            {SCHEDULE_PRESETS.map((preset) => (
              <label key={preset.id} data-schedule-option={preset.id} className="flex items-center gap-3 rounded-md border px-3 py-3 text-sm">
                <input
                  type="radio"
                  name="schedulePreset"
                  value={preset.id}
                  checked={state.schedulePreset === preset.id}
                  onChange={() => setState((current) => ({ ...current, schedulePreset: preset.id }))}
                />
                <span>{preset.label}</span>
                {template?.schedulePreset === preset.id ? <span className="text-xs text-muted-foreground">Recommended</span> : null}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {state.step === 5 && template ? (
        <div className="space-y-4" data-review="true">
          <ReviewRow label="Name" value={state.name} />
          <ReviewRow label="Template" value={template.title} />
          <div>
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Instructions</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">{state.instructions}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Strategy filters</p>
            <dl className="mt-2 space-y-1 text-sm">
              {describeStrategy(state.strategy).map((row) => (
                <div key={row.label} className="flex flex-col gap-0.5 sm:flex-row sm:justify-between">
                  <dt className="text-muted-foreground">{row.label}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <ReviewRow label="Schedule" value={SCHEDULE_PRESETS.find((preset) => preset.id === state.schedulePreset)?.label ?? ""} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={state.enabled} onChange={(event) => setState((current) => ({ ...current, enabled: event.target.checked }))} />
            {state.enabled ? "Enabled" : "Paused"}
          </label>
          <p className="text-sm text-muted-foreground">
            {mode === "edit" ? "Save changes stores application state." : "Create Agent saves application state."} It does not submit a transaction.
          </p>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="fixed inset-x-0 bottom-16 z-40 border-t bg-background/95 px-4 py-3 backdrop-blur lg:static lg:inset-auto lg:z-auto lg:border-0 lg:bg-transparent lg:px-0 lg:py-0 lg:backdrop-blur-none">
        <div className="mx-auto flex w-full max-w-xl flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {state.step > 1 ? (
          <button
            type="button"
            className={secondary}
            onClick={() => {
              setError(null);
              setState((current) => ({ ...current, step: Math.max(1, current.step - 1) as Step }));
            }}
          >
            Back
          </button>
        ) : null}
        {state.step < 5 ? (
          <button type="submit" className={primary}>
            Continue
          </button>
        ) : (
          <button type="submit" className={primary} disabled={pending} data-create-agent="true">
            {pending ? (mode === "edit" ? "Saving…" : "Creating…") : mode === "edit" ? "Save changes" : "Create Agent"}
          </button>
        )}
        </div>
      </div>
    </form>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-1 break-words text-sm">{value}</p>
    </div>
  );
}

function NumberField({ id, label, value, onChange }: { id: string; label: string; value: number | null; onChange: (value: number | null) => void }) {
  return (
    <label className="block space-y-1 text-sm" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id}
        inputMode="decimal"
        min={0}
        placeholder="Any"
        value={value ?? ""}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next.trim() === "" ? null : Number(next));
        }}
        className={fieldClass}
      />
    </label>
  );
}

function flowFromDraft(draft: CreateDraftRecord): FlowState {
  return {
    step: draft.step,
    templateId: draft.templateId,
    name: draft.name,
    instructions: draft.instructions,
    strategy: draft.strategy,
    schedulePreset: draft.schedulePreset,
    enabled: draft.enabled,
  };
}

function SelectField<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="block space-y-1 text-sm" htmlFor={id}>
      <span>{label}</span>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value as T)} className={fieldClass}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
