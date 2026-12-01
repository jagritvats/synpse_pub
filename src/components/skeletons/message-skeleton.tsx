import { Skeleton } from "@/components/ui/skeleton";

function AssistantBubbleSkeleton({
  bubbleWidth,
  lines,
}: {
  bubbleWidth: string;
  lines: { width: string }[];
}) {
  return (
    <div className="flex mb-4 w-full justify-start">
      <Skeleton className="h-8 w-8 mr-2 flex-shrink-0 rounded-full bg-amber-100/50" />
      <div className={`flex flex-col items-start max-w-[75%] ${bubbleWidth}`}>
        <div className="rounded-lg px-3 py-2 bg-amber-50 w-full space-y-2">
          {lines.map((line, i) => (
            <Skeleton
              key={i}
              className={`h-3.5 ${line.width} bg-amber-200/40`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function UserBubbleSkeleton({
  bubbleWidth,
  lines,
}: {
  bubbleWidth: string;
  lines: { width: string }[];
}) {
  return (
    <div className="flex mb-4 w-full justify-end">
      <div className={`flex flex-col items-end max-w-[75%] ${bubbleWidth}`}>
        <div className="rounded-lg px-3 py-2 bg-blue-50 w-full space-y-2">
          {lines.map((line, i) => (
            <Skeleton
              key={i}
              className={`h-3.5 ${line.width} bg-blue-200/40`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function MessageListSkeleton() {
  return (
    <div className="flex-1 flex flex-col justify-end">
      <AssistantBubbleSkeleton
        bubbleWidth="w-[60%]"
        lines={[{ width: "w-full" }, { width: "w-3/4" }]}
      />
      <UserBubbleSkeleton
        bubbleWidth="w-[40%]"
        lines={[{ width: "w-full" }]}
      />
      <AssistantBubbleSkeleton
        bubbleWidth="w-[70%]"
        lines={[{ width: "w-full" }, { width: "w-full" }, { width: "w-1/2" }]}
      />
      <UserBubbleSkeleton
        bubbleWidth="w-[50%]"
        lines={[{ width: "w-full" }]}
      />
      <AssistantBubbleSkeleton
        bubbleWidth="w-[55%]"
        lines={[{ width: "w-full" }, { width: "w-2/3" }]}
      />
    </div>
  );
}
