import React, { useId } from "react";

interface BrandLogoProps {
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ className = "w-8 h-8" }) => {
  const uid = useId().replace(/:/g, "");
  const bgId = `bordar-bg-${uid}`;
  const arcId = `bordar-arc-${uid}`;
  const faId = `bordar-fa-${uid}`;
  const fbId = `bordar-fb-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#171B24" />
          <stop offset="100%" stopColor="#0D1016" />
        </linearGradient>
        <linearGradient id={arcId} x1="12" y1="50" x2="50" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="55%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#60A5FA" />
        </linearGradient>
        <linearGradient id={faId} x1="28" y1="22" x2="48" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#E2E8F0" />
        </linearGradient>
        <linearGradient id={fbId} x1="34" y1="30" x2="48" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#60A5FA" />
          <stop offset="100%" stopColor="#BFDBFE" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${bgId})`} stroke="#283040" strokeWidth="1.75" />
      <path d="M 51.31 29.29 A 19.50 19.50 0 1 1 34.71 12.69" stroke={`url(#${arcId})`} strokeWidth="3.8" strokeLinecap="round" />
      <circle cx="23.5" cy="40.5" r="3.2" fill="#3B82F6" />
      <path d="M 47.40 16.60 L 24.06 25.80 L 34.31 29.69 Z" fill={`url(#${faId})`} />
      <path d="M 47.40 16.60 L 34.31 29.69 L 38.20 39.94 Z" fill={`url(#${fbId})`} />
    </svg>
  );
};
