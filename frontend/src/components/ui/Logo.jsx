// Logo SonChat: bong bóng chat gradient với chữ S
export function LogoMark({ size = 36 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="sonchat-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3b82f6" />
          <stop offset="0.55" stopColor="#8b5cf6" />
          <stop offset="1" stopColor="#ec4899" />
        </linearGradient>
      </defs>
      <path
        d="M32 4C16.5 4 4 15.6 4 30c0 8.2 4 15.5 10.4 20.3V60l9.5-5.2c2.6.7 5.3 1.2 8.1 1.2 15.5 0 28-11.6 28-26S47.5 4 32 4z"
        fill="url(#sonchat-logo)"
      />
      <path
        d="M39.6 21.5c-1.6-1.6-4.4-2.6-7.7-2.6-5.4 0-9 2.8-9 6.7 0 3.6 2.6 5.3 7.6 6.3l2.7.6c2.6.5 3.5 1.2 3.5 2.4 0 1.5-1.7 2.5-4.4 2.5-2.8 0-4.9-1-6.2-2.9l-3.6 2.9c1.9 2.8 5.5 4.4 9.8 4.4 5.8 0 9.6-2.9 9.6-7.1 0-3.6-2.4-5.4-7.6-6.4l-2.6-.5c-2.5-.5-3.4-1.1-3.4-2.3 0-1.3 1.5-2.2 3.8-2.2 2.2 0 4 .8 5.2 2.2z"
        fill="#fff"
      />
    </svg>
  );
}

export function Logo({ size = 36 }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      <LogoMark size={size} />
      <span style={{ fontWeight: 800, fontSize: size * 0.62, letterSpacing: '-0.03em' }} className="gradient-text">
        SonChat
      </span>
    </span>
  );
}
