import Link from "next/link"

const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.synapy.app"

function GooglePlayIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
      <path
        fill="#32BBFF"
        d="M47.962,1.93C36.9,7.95,28.816,19.42,28.816,34.33v443.34c0,14.91,8.084,26.38,19.146,32.4l1.654,0.81L302.012,256L49.616,1.12L47.962,1.93z"
      />
      <path
        fill="#00E093"
        d="M381.79,340.78l-79.778-84.8L381.79,171.18l1.692,0.96c30.265,17.196,30.265,45.336,0,62.532l-99.692,56.624L381.79,340.78z"
      />
      <path
        fill="#FFBF00"
        d="M383.482,339.82l-81.47-83.84L49.616,510.88c9.974,10.555,26.422,11.86,40.526,3.872L383.482,339.82z"
      />
      <path
        fill="#FF4332"
        d="M383.482,172.14L90.142,4.13C76.038-3.86,59.59-2.555,49.616,8L302.012,255.98L383.482,172.14z"
      />
    </svg>
  )
}

interface PlayStoreBadgeProps {
  variant?: "default" | "compact"
  className?: string
}

export function PlayStoreBadge({ variant = "default", className = "" }: PlayStoreBadgeProps) {
  if (variant === "compact") {
    return (
      <Link
        href={PLAY_STORE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className={`inline-flex items-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 hover:border-gray-300 transition-colors ${className}`}
      >
        <GooglePlayIcon className="h-4 w-4" />
        <span>Get the Android app</span>
      </Link>
    )
  }

  return (
    <Link
      href={PLAY_STORE_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex h-11 items-center gap-3 rounded-md bg-black px-5 text-white hover:bg-gray-900 transition-colors ${className}`}
    >
      <GooglePlayIcon className="h-6 w-6" />
      <span className="flex flex-col items-start leading-none">
        <span className="text-[10px] uppercase tracking-wider text-gray-300">Get it on</span>
        <span className="text-sm font-semibold mt-0.5">Google Play</span>
      </span>
    </Link>
  )
}
