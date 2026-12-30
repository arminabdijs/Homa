import React from "react";
import clsx from "clsx";
import homaMark from "../../assets/images/homa-mark.png";

interface BrandLogoProps {
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ className = "w-12 h-12" }) => {
  return (
    <img
      src={homaMark}
      alt="هَما"
      width={128}
      height={128}
      decoding="async"
      draggable={false}
      className={clsx(
        "object-contain select-none drop-shadow-[0_2px_6px_rgba(0,0,0,0.35)]",
        className
      )}
    />
  );
};
