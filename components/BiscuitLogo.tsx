/** The biscuit tin logo, in its colours for dark screens. Decorative: the name always sits beside it. */
export default function BiscuitLogo({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg width="32" height="32" viewBox="102 92 820 840" className={`shrink-0 ${className}`} aria-hidden="true" focusable="false">
      <g fill="#F59E0B"><circle cx="512" cy="165" r="63"/><path d="M205 277v-22a40 40 0 0 1 40-40h534a40 40 0 0 1 40 40v22h8a13 13 0 0 1 0 26H197a13 13 0 0 1 0-26z"/><path d="M205 323h614v558a40 40 0 0 1-40 40H245a40 40 0 0 1-40-40z"/></g>
      <g fill="#FDE9C4"><rect x="332" y="443" width="360" height="359"/><circle cx="362" cy="473" r="45.5"/><circle cx="362" cy="548" r="45.5"/><circle cx="362" cy="622.5" r="45.5"/><circle cx="362" cy="697" r="45.5"/><circle cx="362" cy="772" r="45.5"/><circle cx="437" cy="473" r="45.5"/><circle cx="437" cy="772" r="45.5"/><circle cx="512" cy="473" r="45.5"/><circle cx="512" cy="772" r="45.5"/><circle cx="587" cy="473" r="45.5"/><circle cx="587" cy="772" r="45.5"/><circle cx="662" cy="473" r="45.5"/><circle cx="662" cy="548" r="45.5"/><circle cx="662" cy="622.5" r="45.5"/><circle cx="662" cy="697" r="45.5"/><circle cx="662" cy="772" r="45.5"/></g>
      <g fill="#0B0F17"><circle cx="419" cy="529.5" r="14"/><circle cx="419" cy="622.5" r="14"/><circle cx="419" cy="715.5" r="14"/><circle cx="512" cy="529.5" r="14"/><circle cx="512" cy="622.5" r="14"/><circle cx="512" cy="715.5" r="14"/><circle cx="605" cy="529.5" r="14"/><circle cx="605" cy="622.5" r="14"/><circle cx="605" cy="715.5" r="14"/></g>
    </svg>
  );
}
