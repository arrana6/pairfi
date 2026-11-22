export default function Loading() {
  return (
    <div className="space-y-6" role="status" aria-live="polite">
      <p className="text-sm text-muted-foreground">Loading transactions…</p>
      <div className="h-40 rounded-md border" />
    </div>
  );
}
