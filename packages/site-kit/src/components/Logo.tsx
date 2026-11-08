interface LogoProps { size?: number; className?: string; }

/** Decorative product mark; the adjacent site name gives the link its accessible name. */
export function Logo({ size = 40, className = '' }: LogoProps) {
  return (
    <img
      src="/logo.svg"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className={className}
    />
  );
}
