/** The Atlas mark: a folded map with one place marked. Yellow means "evidence" everywhere in Atlas. Decorative. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path className="mark-side" d="M3 8 11.5 5v20L3 28zM20.500 8 29 5v20l-8.500 3z" />
      <path className="mark-fold" d="M11.500 5l9 3v20l-9-3z" />
      <circle className="mark-pin" cx="21" cy="13" r="5" />
    </svg>
  );
}
