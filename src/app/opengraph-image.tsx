import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "Synpse — meet Synapy, an AI companion that actually remembers you";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px",
          background:
            "linear-gradient(135deg, #FFFDF7 0%, #FEF3C7 60%, #FDE68A 100%)",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
          <div
            style={{
              width: "56px",
              height: "56px",
              borderRadius: "16px",
              background: "#92400E",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#FFFDF7",
              fontSize: "32px",
              fontWeight: 700,
            }}
          >
            S
          </div>
          <div
            style={{
              fontSize: "44px",
              fontWeight: 700,
              color: "#92400E",
              letterSpacing: "-0.02em",
            }}
          >
            Synpse
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
          <div
            style={{
              fontSize: "76px",
              fontWeight: 800,
              color: "#1F2937",
              lineHeight: 1.05,
              letterSpacing: "-0.03em",
              maxWidth: "920px",
            }}
          >
            Meet Synapy.
          </div>
          <div
            style={{
              fontSize: "44px",
              fontWeight: 500,
              color: "#92400E",
              lineHeight: 1.2,
              letterSpacing: "-0.02em",
              maxWidth: "920px",
            }}
          >
            A companion that actually remembers you.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: "22px",
            color: "#78716C",
          }}
        >
          <span>synpse.app</span>
          <span>Synapy on Google Play · com.synapy.app</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
