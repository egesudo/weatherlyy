export function PaperTextureLayer() {
  return (
    <>
      {/* Shared SVG watercolor & paper grain filters (zero visual clutter) */}
      <svg aria-hidden="true" className="pointer-events-none fixed h-0 w-0 overflow-hidden">
        <defs>
          <filter id="cold-press-paper" x="0%" y="0%" width="100%" height="100%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.72"
              numOctaves="4"
              seed="14"
              result="noise"
            />
            <feColorMatrix
              type="matrix"
              values="0 0 0 0 0.42  0 0 0 0 0.36  0 0 0 0 0.30  0 0 0 0.055 0"
            />
          </filter>

          <filter id="watercolor-bleed" x="-25%" y="-25%" width="150%" height="150%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.025"
              numOctaves="3"
              seed="7"
              result="turbulence"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="turbulence"
              scale="16"
              xChannelSelector="R"
              yChannelSelector="G"
              result="displaced"
            />
            <feGaussianBlur in="displaced" stdDeviation="2.5" />
          </filter>

          <filter id="watercolor-glyph-soft" x="-20%" y="-20%" width="140%" height="140%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.09"
              numOctaves="2"
              seed="3"
              result="turb"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="turb"
              scale="2.4"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>

      {/* Cold-press cotton rag paper grain across viewport */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-75"
        style={{
          backgroundImage:
            'radial-gradient(circle at 12% 10%, rgba(239, 230, 213, 0.42) 0%, transparent 48%), radial-gradient(circle at 88% 88%, rgba(239, 230, 213, 0.45) 0%, transparent 45%)',
        }}
      />
      <svg
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 h-full w-full opacity-90"
      >
        <rect width="100%" height="100%" filter="url(#cold-press-paper)" />
      </svg>
    </>
  );
}
