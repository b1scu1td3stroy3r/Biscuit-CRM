/** The Biscuit CRM logo. The holes are cut out, so it works on any background. Decorative: the name always sits beside it. */
export default function BiscuitLogo({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg width="32" height="32" viewBox="5 5 90 90" className={`shrink-0 ${className}`} aria-hidden="true" focusable="false">
      <path fill="#F59E0B" fillRule="evenodd" d="M26 11.2A10.5 10.5 0 0 1 42 11.2A10.5 10.5 0 0 1 58 11.2A10.5 10.5 0 0 1 74 11.2A10.5 10.5 0 1 1 88.8 26A10.5 10.5 0 0 1 88.8 42A10.5 10.5 0 0 1 88.8 58A10.5 10.5 0 0 1 88.8 74A10.5 10.5 0 1 1 74 88.8A10.5 10.5 0 0 1 58 88.8A10.5 10.5 0 0 1 42 88.8A10.5 10.5 0 0 1 26 88.8A10.5 10.5 0 1 1 11.2 74A10.5 10.5 0 0 1 11.2 58A10.5 10.5 0 0 1 11.2 42A10.5 10.5 0 0 1 11.2 26A10.5 10.5 0 1 1 26 11.2zM26.4 31a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0 -9.2 0zM45.4 31a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0 -9.2 0zM64.4 31a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0 -9.2 0zM26.4 50a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0 -9.2 0zM45.4 50a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0 -9.2 0zM64.4 50a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0 -9.2 0zM26.4 69a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0 -9.2 0zM45.4 69a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0 -9.2 0zM64.4 69a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0 -9.2 0z" />
    </svg>
  );
}
