/** Logo Kit Studio : le K en trois pièces et le nom. La taille suit celle du texte. */
export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-[0.4em] font-display font-bold text-white ${className}`}>
      <LogoMark className="h-[0.95em] w-auto" />
      Kit Studio
    </span>
  );
}

export function LogoMark({ className, height }: { className?: string; height?: number }) {
  return (
    <svg viewBox="14 14 74 72" height={height} className={className} aria-hidden="true">
      <path fill="#FFFFFF" d="M14 14h21v72H14z" />
      <path fill="#7A4DFF" d="M40 47.5 64 14h24L64 47.5z" />
      <path fill="#3F7DFF" d="M40 52.5h24L88 86H64z" />
    </svg>
  );
}
