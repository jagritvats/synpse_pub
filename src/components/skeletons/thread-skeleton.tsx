import { Skeleton } from "@/components/ui/skeleton";

const THREAD_WIDTHS = [180, 140, 160, 120, 150];
const SUBTITLE_WIDTHS = [120, 100, 110, 90, 105];

export function ThreadListSkeleton() {
  return (
    <div className="space-y-0">
      {THREAD_WIDTHS.map((titleW, i) => (
        <div key={i} className="p-2 rounded-md mb-1">
          <Skeleton
            className="bg-amber-100/50"
            style={{ height: 14, width: titleW }}
          />
          <Skeleton
            className="mt-1 bg-amber-100/30"
            style={{ height: 10, width: SUBTITLE_WIDTHS[i] }}
          />
        </div>
      ))}
    </div>
  );
}
