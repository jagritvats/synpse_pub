"use client";

import { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { apiClient } from "@/lib/api-client";

export default function VerifyDeletionPage() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const [status, setStatus] = useState<"loading" | "success" | "error">(
    "loading"
  );
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("Invalid verification link. No token provided.");
      return;
    }

    const verify = async () => {
      try {
        const res = await apiClient<{ success: boolean; message: string }>(
          `/account-deletion/verify/${token}`,
          { method: "GET", includeAuth: false }
        );
        if (res.success) {
          setStatus("success");
        } else {
          setStatus("error");
        }
        setMessage(res.message);
      } catch (err: any) {
        setStatus("error");
        setMessage(
          err.message || "Failed to verify. The link may have expired."
        );
      }
    };

    verify();
  }, [token]);

  return (
    <div className="min-h-screen bg-[#FFFDF7]">
      <div className="max-w-xl mx-auto px-6 py-16 text-center">
        <Link
          href="/"
          className="text-sm text-amber-600 hover:underline inline-block mb-8"
        >
          &larr; Back to Synpse
        </Link>

        {status === "loading" && (
          <div>
            <h1 className="text-2xl font-bold text-gray-900 mb-4">
              Verifying your request...
            </h1>
            <div className="inline-block h-8 w-8 animate-spin rounded-full border-4 border-amber-200 border-t-amber-600" />
          </div>
        )}

        {status === "success" && (
          <div>
            <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-green-100">
              <svg
                className="h-8 w-8 text-green-600"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M5 13l4 4L19 7"
                />
              </svg>
            </div>
            <h1 className="text-2xl font-bold text-gray-900 mb-4">
              Request Verified
            </h1>
            <p className="text-gray-600 mb-8">{message}</p>
          </div>
        )}

        {status === "error" && (
          <div>
            <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-red-100">
              <svg
                className="h-8 w-8 text-red-600"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </div>
            <h1 className="text-2xl font-bold text-gray-900 mb-4">
              Verification Failed
            </h1>
            <p className="text-gray-600 mb-8">{message}</p>
            <Link
              href="/delete-account"
              className="text-amber-600 hover:underline text-sm"
            >
              Submit a new deletion request
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
