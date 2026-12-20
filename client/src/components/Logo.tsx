interface LogoProps {
  className?: string;
}

/** DeepDiver mark: sonar ring + dive needle in the brand mint→orchid gradient. */
export default function Logo({ className = "h-9 w-9" }: LogoProps) {
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="DeepDiver logo">
      <defs>
        <linearGradient id="dd-logo-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FF7AE0" />
          <stop offset="0.55" stopColor="#90FFCB" />
          <stop offset="1" stopColor="#5FE6AE" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#0A0A0F" stroke="rgba(255,255,255,0.08)" />
      <circle cx="32" cy="29" r="13" fill="none" stroke="url(#dd-logo-grad)" strokeWidth="3.5" />
      <circle cx="32" cy="29" r="4.5" fill="url(#dd-logo-grad)" />
      <path d="M32 42v9M24.5 51h15" stroke="url(#dd-logo-grad)" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M44 17l4-4M20 17l-4-4" stroke="#FF7AE0" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}
