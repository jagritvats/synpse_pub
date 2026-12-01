"use client";

import { useState } from "react";
import { apiClient } from "@/lib/api-client";

export function DeleteAccountForm() {
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Please enter a valid email address.");
      return;
    }

    setIsSubmitting(true);
    try {
      await apiClient("/account-deletion/request", {
        method: "POST",
        body: { email: email.trim(), reason: reason.trim() || undefined },
        includeAuth: false,
      });
      setSubmitted(true);
    } catch (err: any) {
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-6">
        <h3 className="text-base font-semibold text-amber-800 mb-2">
          Check your email
        </h3>
        <p className="text-sm text-gray-600">
          If an account with that email exists, we&apos;ve sent a verification
          link. Please click the link in the email to confirm your deletion
          request. The link expires in 24 hours.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 max-w-md">
      <div>
        <label
          htmlFor="deletion-email"
          className="block text-sm font-medium text-gray-700 mb-1"
        >
          Email address
        </label>
        <input
          id="deletion-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          required
          disabled={isSubmitting}
          className="w-full rounded-md border border-gray-300 bg-white text-gray-900 placeholder:text-gray-400 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 disabled:bg-gray-100"
        />
      </div>
      <div>
        <label
          htmlFor="deletion-reason"
          className="block text-sm font-medium text-gray-700 mb-1"
        >
          Reason for deletion{" "}
          <span className="text-gray-400 font-normal">(optional)</span>
        </label>
        <textarea
          id="deletion-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Let us know why you're leaving (optional)"
          maxLength={2000}
          rows={3}
          disabled={isSubmitting}
          className="w-full rounded-md border border-gray-300 bg-white text-gray-900 placeholder:text-gray-400 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 disabled:bg-gray-100 resize-y"
        />
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        type="submit"
        disabled={isSubmitting}
        className="rounded-md bg-red-600 px-5 py-2 text-sm font-medium text-white hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isSubmitting ? "Submitting..." : "Request Account Deletion"}
      </button>
    </form>
  );
}
