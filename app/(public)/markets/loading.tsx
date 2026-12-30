export default function Loading() {
  return (
    <div className="space-y-6" role="status" aria-live="polite">
      <p className="text-sm text-muted-foreground">Loading DEXOMO markets…</p>
      <div className="grid gap-3 md:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-24 rounded-md border" />
        ))}
      </div>
    </div>
  );
}
