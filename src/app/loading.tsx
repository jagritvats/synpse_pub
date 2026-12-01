import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="flex flex-col h-screen bg-[#FFFDF7]">
      <div className="bg-white p-4 shadow-sm flex justify-between items-center border-b border-amber-100">
        <div className="flex items-center space-x-2">
          <Skeleton className="h-10 w-10 rounded-full bg-amber-100/50" />
          <div>
            <Skeleton className="h-4 w-24 bg-amber-100/50" />
            <Skeleton className="h-2.5 w-16 mt-1 bg-amber-100/30" />
          </div>
        </div>
        <div className="flex items-center space-x-2">
          <Skeleton className="h-8 w-8 rounded-full bg-amber-100/30" />
          <Skeleton className="h-8 w-8 rounded-full bg-amber-100/30" />
        </div>
      </div>
      <div className="flex-1 p-4">
        <Skeleton className="h-8 w-48 bg-amber-100/30 mb-4" />
        <Skeleton className="h-4 w-full bg-amber-100/20 mb-2" />
        <Skeleton className="h-4 w-3/4 bg-amber-100/20 mb-2" />
        <Skeleton className="h-4 w-1/2 bg-amber-100/20" />
      </div>
    </div>
  );
}
