export default function Loading() {
  return (
    <div className="space-y-6" role="status" aria-live="polite">
      <p className="text-sm text-muted-foreground">Loading pairs…</p>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-40 rounded-md border" />
        ))}
      </div>
    </div>
  );
}
