import React, { useId } from "react";

interface BrandLogoProps {
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ className = "w-8 h-8" }) => {
  const uid = useId().replace(/:/g, "");
  const bgId = `gah-bg-${uid}`;
  const ivoryId = `gah-ivory-${uid}`;
  const slateId = `gah-slate-${uid}`;
  const vermId = `gah-verm-${uid}`;
  const clipUlId = `gah-ul-${uid}`;
  const clipLrId = `gah-lr-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#17181C" />
          <stop offset="100%" stopColor="#0D0E11" />
        </linearGradient>
        <linearGradient id={ivoryId} x1="12" y1="12" x2="46" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FAF7F0" />
          <stop offset="100%" stopColor="#EAE4D7" />
        </linearGradient>
        <linearGradient id={slateId} x1="20" y1="20" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#323640" />
          <stop offset="100%" stopColor="#22252C" />
        </linearGradient>
        <linearGradient id={vermId} x1="38" y1="14" x2="50" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF5E36" />
          <stop offset="100%" stopColor="#E6421B" />
        </linearGradient>
        <clipPath id={clipUlId}>
          <rect x="-40" y="-40" width="144" height="69.9" transform="rotate(-45 32 32)" />
        </clipPath>
        <clipPath id={clipLrId}>
          <rect x="-40" y="34.1" width="144" height="69.9" transform="rotate(-45 32 32)" />
        </clipPath>
      </defs>
      <rect x="1.5" y="1.5" width="61" height="61" rx="16.5" fill={`url(#${bgId})`} stroke="#262830" strokeWidth="1.25" />
      <circle cx="32" cy="32" r="22.5" stroke="#24272F" strokeWidth="0.9" />
      <circle cx="32" cy="32" r="18.2" fill={`url(#${ivoryId})`} clipPath={`url(#${clipUlId})`} />
      <circle cx="32" cy="32" r="18.2" fill={`url(#${slateId})`} clipPath={`url(#${clipLrId})`} />
      <circle cx="32" cy="32" r="11.2" fill="#131418" clipPath={`url(#${clipLrId})`} />
      <circle cx="32" cy="32" r="6.8" fill={`url(#${slateId})`} clipPath={`url(#${clipLrId})`} />
      <circle cx="44.2" cy="19.8" r="5.3" fill={`url(#${vermId})`} />
    </svg>
  );
};
