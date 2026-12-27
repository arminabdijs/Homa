import React from "react";

interface BrandLogoProps {
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ className = "w-8 h-8" }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="madar-bg" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#1E293B" />
        <stop offset="100%" stopColor="#0F172A" />
      </linearGradient>
      <linearGradient id="madar-ring" x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#38BDF8" />
        <stop offset="52%" stopColor="#60A5FA" />
        <stop offset="100%" stopColor="#818CF8" />
      </linearGradient>
      <linearGradient id="madar-core" x1="25" y1="22" x2="43" y2="42" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#E0F2FE" />
        <stop offset="100%" stopColor="#93C5FD" />
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="18" fill="url(#madar-bg)" stroke="#334155" strokeWidth="2" />
    <circle
      cx="32"
      cy="32"
      r="20"
      stroke="url(#madar-ring)"
      strokeWidth="3.8"
      strokeLinecap="round"
      strokeDasharray="96 28"
      transform="rotate(-35 32 32)"
    />
    <circle cx="48.5" cy="20.5" r="3.6" fill="#38BDF8" />
    <path
      d="M27.5 23.8C27.5 22.3 29.1 21.4 30.4 22.1L42.2 29.3C43.4 30 43.4 31.8 42.2 32.5L30.4 39.7C29.1 40.4 27.5 39.5 27.5 38V23.8Z"
      fill="url(#madar-core)"
    />
  </svg>
);
