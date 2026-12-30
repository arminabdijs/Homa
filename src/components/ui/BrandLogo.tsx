import React from "react";
import clsx from "clsx";
import homaMark from "../../assets/images/homa-mark.png";

interface BrandLogoProps {
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ className = "w-11 h-11" }) => {
  return (
    <img
      src={homaMark}
      alt="هَما"
      width={96}
      height={96}
      decoding="async"
      draggable={false}
      className={clsx(
        "rounded-xl object-cover select-none bg-[#0F1014] ring-1 ring-[#E0B963]/35 shadow-sm",
        className
      )}
    />
  );
};
