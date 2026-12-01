import Link from "next/link";
import type { Metadata } from "next";
import { DeleteAccountForm } from "./delete-account-form";

export const metadata: Metadata = {
  title: "Delete Your Synapy Account",
  description:
    "Request deletion of your Synapy - Smart Journalling account (Android app com.synapy.app) and all associated data.",
  alternates: { canonical: "/delete-account" },
  robots: { index: false, follow: false },
};

export default function DeleteAccountPage() {
  return (
    <div className="min-h-screen bg-[#FFFDF7]">
      <div className="max-w-3xl mx-auto px-6 py-12">
        <Link
          href="/"
          className="text-sm text-amber-600 hover:underline inline-block mb-8"
        >
          &larr; Back to Synpse
        </Link>

        <h1 className="text-3xl font-bold text-gray-900 mb-2">
          Delete Your Synapy Account
        </h1>
        <p className="text-sm text-gray-500 mb-6">
          Synapy &mdash; Smart Journalling &middot; Android app{" "}
          <code>com.synapy.app</code> &middot; published by Synpse
        </p>
        <p className="text-gray-700 leading-relaxed mb-10">
          This page lets users of the <strong>Synapy &mdash; Smart
          Journalling</strong> app on Google Play request deletion of their
          account and associated data. Synapy for Android and the Synpse web
          app (web.synpse.app) share one account, so deleting it here removes
          it everywhere.
        </p>

        <div className="space-y-10 text-gray-700 leading-relaxed">
          {/* Steps */}
          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              How to Request Account Deletion
            </h2>
            <ol className="list-decimal pl-5 space-y-2">
              <li>
                Enter the email address associated with your Synapy account in
                the form below.
              </li>
              <li>
                You will receive a verification email. Click the link in that
                email to confirm your request.
              </li>
              <li>
                An administrator will review and process your request within{" "}
                <strong>30 days</strong>.
              </li>
              <li>
                Once processed, you will receive a confirmation email that your
                account and data have been permanently deleted.
              </li>
            </ol>
          </section>

          {/* Data that will be deleted */}
          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              Data That Will Be Deleted
            </h2>
            <p className="mb-3">
              Upon approval, the following data will be{" "}
              <strong>permanently and irreversibly deleted</strong>:
            </p>
            <ul className="list-disc pl-5 space-y-1 text-sm">
              <li>Account information (email, name, password hash, profile)</li>
              <li>All chat messages, sessions, and conversation history</li>
              <li>
                Memories and knowledge (short-term, long-term, and permanent
                memories)
              </li>
              <li>
                AI companion state (emotions, thoughts, thinking records,
                strategies)
              </li>
              <li>Activities (roleplay, games, brainstorm sessions)</li>
              <li>Artifacts, journal entries, and notes</li>
              <li>Social profile, connections, and social messages</li>
              <li>Vector embeddings and semantic search data</li>
              <li>Push notification subscriptions and device tokens</li>
              <li>Usage and token tracking records</li>
              <li>Feedback submissions</li>
              <li>Subscription and billing records</li>
            </ul>
          </section>

          {/* Data that may be retained */}
          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              Data That May Be Retained
            </h2>
            <ul className="list-disc pl-5 space-y-1 text-sm">
              <li>
                <strong>Anonymized, aggregated analytics</strong> (e.g. total
                request counts, feature usage metrics) &mdash; retained for up
                to 90 days for service improvement. This data cannot be linked
                back to your account.
              </li>
              <li>
                <strong>Legal and compliance records</strong> &mdash; if
                required by applicable law, minimal records may be retained as
                mandated. You will be informed if this applies.
              </li>
            </ul>
          </section>

          {/* Request Form */}
          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              Submit Deletion Request
            </h2>
            <DeleteAccountForm />
          </section>

          {/* Alternative */}
          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              Other Ways to Request Deletion
            </h2>
            <ul className="list-disc pl-5 space-y-2 text-sm">
              <li>
                <strong>From the web app (web.synpse.app):</strong> Go to{" "}
                <strong>Settings &rarr; Profile</strong> and use the
                &quot;Delete Account&quot; option.
              </li>
              <li>
                <strong>By email:</strong> Send a request to{" "}
                <a
                  href="mailto:help@synpse.app"
                  className="text-amber-600 hover:underline"
                >
                  help@synpse.app
                </a>{" "}
                with the subject &quot;Account Deletion Request&quot;.
              </li>
            </ul>
          </section>
        </div>

        <div className="mt-14 pt-6 border-t border-gray-200 flex flex-wrap gap-4 text-sm text-gray-400">
          <span>Synapy by Synpse &copy; {new Date().getFullYear()}</span>
          <Link href="/privacy" className="text-amber-600 hover:underline">
            Privacy Policy
          </Link>
          <Link href="/terms" className="text-amber-600 hover:underline">
            Terms &amp; Conditions
          </Link>
          <Link href="/" className="text-amber-600 hover:underline">
            Back to app
          </Link>
        </div>
      </div>
    </div>
  );
}
