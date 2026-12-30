import React from "react";
import clsx from "clsx";
import homaMark from "../../assets/images/homa-mark.png";

interface BrandLogoProps {
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ className = "w-8 h-8" }) => {
  return (
    <img
      src={homaMark}
      alt="هَما"
      width={64}
      height={64}
      decoding="async"
      draggable={false}
      className={clsx(
        "rounded-[24%] object-cover select-none bg-[#0F1014] ring-1 ring-[#E0B963]/28",
        className
      )}
    />
  );
};
