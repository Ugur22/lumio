export function Counter({ n, max }: { n: number; max: number }) {
  return (
    <span className={`text-[12px] tabular-nums ${n >= max ? "text-warn-bar" : "text-muted"}`}>
      {n.toLocaleString()} / {max.toLocaleString()}
    </span>
  );
}
