import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy",
  alternates: { canonical: "/privacy" },
  robots: { index: false, follow: false },
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#FFFDF7]">
      <div className="max-w-3xl mx-auto px-6 py-12">
        <Link
          href="/"
          className="text-sm text-amber-600 hover:underline inline-block mb-8"
        >
          ← Back to Synpse
        </Link>

        <h1 className="text-3xl font-bold text-gray-900 mb-2">
          Privacy Policy
        </h1>
        <p className="text-sm text-gray-400 mb-2">
          Effective date: April 5, 2026
        </p>
        <p className="text-sm text-gray-500 mb-10">
          Governed by the Information Technology Act 2000 and the Digital
          Personal Data Protection (DPDP) Act 2023, India.
        </p>

        <div className="space-y-10 text-gray-700 leading-relaxed">
          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              1. Who We Are
            </h2>
            <p>
              Synpse is an AI companion platform operated by an individual
              based in India. We are the data fiduciary responsible for the
              personal data you share with us. For any privacy-related matters,
              contact us at{" "}
              <a
                href="mailto:legal@synpse.app"
                className="text-amber-600 hover:underline"
              >
                legal@synpse.app
              </a>
              .
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              2. Data We Collect
            </h2>
            <p className="mb-4">
              We collect only what is necessary to provide and improve the
              service.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-gray-200">
                    <th className="text-left py-2 pr-4 font-semibold text-gray-800 w-1/4">
                      Category
                    </th>
                    <th className="text-left py-2 pr-4 font-semibold text-gray-800 w-2/5">
                      What
                    </th>
                    <th className="text-left py-2 font-semibold text-gray-800">
                      Why
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  <tr>
                    <td className="py-2 pr-4 align-top font-medium text-gray-800">
                      Account
                    </td>
                    <td className="py-2 pr-4 align-top">
                      Email, name, hashed password, account status
                    </td>
                    <td className="py-2 align-top">Authentication &amp; contact</td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-4 align-top font-medium text-gray-800">
                      Conversations
                    </td>
                    <td className="py-2 pr-4 align-top">
                      Messages, AI responses, timestamps, session metadata
                    </td>
                    <td className="py-2 align-top">Core AI feature</td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-4 align-top font-medium text-gray-800">
                      Memories
                    </td>
                    <td className="py-2 pr-4 align-top">
                      Facts &amp; preferences extracted from conversations
                    </td>
                    <td className="py-2 align-top">Personalisation</td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-4 align-top font-medium text-gray-800">
                      Usage analytics
                    </td>
                    <td className="py-2 pr-4 align-top">
                      Token counts, session duration, feature usage
                    </td>
                    <td className="py-2 align-top">
                      Rate limiting &amp; service improvement
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-4 align-top font-medium text-gray-800">
                      Traffic analytics
                    </td>
                    <td className="py-2 pr-4 align-top">
                      Aggregated request counts &amp; visitor country (no
                      individual identification)
                    </td>
                    <td className="py-2 align-top">
                      Infrastructure monitoring &amp; abuse detection
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-4 align-top font-medium text-gray-800">
                      Device
                    </td>
                    <td className="py-2 pr-4 align-top">
                      Push notification tokens, browser user-agent, IP address
                    </td>
                    <td className="py-2 align-top">Notifications &amp; security</td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-4 align-top font-medium text-gray-800">
                      Integrations
                    </td>
                    <td className="py-2 pr-4 align-top">
                      Notion API token (encrypted — only if you connect it)
                    </td>
                    <td className="py-2 align-top">Productivity sync</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              3. How We Use Your Data
            </h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>Generate AI responses personalised to you.</li>
              <li>
                Remember context across conversations through our memory system.
              </li>
              <li>Send push notifications (only if you explicitly opt in).</li>
              <li>Enforce rate limits and detect abuse.</li>
              <li>
                Improve the service using aggregated, non-identifiable
                analytics.
              </li>
            </ul>
            <p className="mt-3">
              We do not use your data for advertising, and we do not build
              advertising profiles.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              4. AI Processing by Third Parties
            </h2>
            <p className="mb-3">
              To generate AI responses, your messages and conversation context
              are sent to <strong>xAI (Grok)</strong>. xAI&apos;s own privacy
              policy governs their handling of that data — we encourage you to
              review it. We do not send your data to any other third-party AI
              provider unless an alternative provider is explicitly enabled.
            </p>
            <p>
              When Synpse is configured to use <strong>Ollama</strong>{" "}
              (self-hosted local models), all AI processing happens on our own
              servers and your messages never leave our infrastructure.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              5. Data Sharing
            </h2>
            <p className="mb-3">
              We <strong>do not sell</strong> your personal data. We share data
              only with the following parties, and only to the extent necessary:
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>xAI</strong> — for AI response generation (messages
                &amp; conversation context).
              </li>
              <li>
                <strong>Infrastructure providers</strong> — third-party
                services used to operate and deliver the platform may receive
                aggregated traffic analytics (request counts, visitor country)
                and network-level data (e.g. IP addresses) inherent to routing
                requests. They do not receive message content or account data.
              </li>
              <li>
                <strong>Google Play</strong>{" "}
                <span className="text-gray-400 text-sm">(planned)</span> —
                subscription receipt validation for Android purchases.
              </li>
              <li>
                <strong>Razorpay</strong>{" "}
                <span className="text-gray-400 text-sm">(planned)</span> —
                payment processing. This policy will be updated with full
                details before that feature goes live.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              6. Data Retention
            </h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Chat sessions:</strong> purged 30 days after inactivity.
              </li>
              <li>
                <strong>Token usage logs:</strong> retained for 90 days.
              </li>
              <li>
                <strong>Soft-deleted messages &amp; memories:</strong> 30-day
                grace period, then permanently removed.
              </li>
              <li>
                <strong>Account data:</strong> retained until you request
                deletion.
              </li>
              <li>
                <strong>Push subscriptions:</strong> automatically removed if
                delivery fails.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              7. Your Rights Under the DPDP Act 2023
            </h2>
            <p className="mb-3">
              As a data principal under the DPDP Act 2023, you have the
              following rights:
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Access</strong> — request a summary of the personal
                data we hold about you.
              </li>
              <li>
                <strong>Correction</strong> — ask us to correct inaccurate or
                incomplete data.
              </li>
              <li>
                <strong>Erasure</strong> — request deletion of your personal
                data. We will process your request within 30 days.
              </li>
              <li>
                <strong>Withdrawal of consent</strong> — withdraw consent at
                any time. Note that some features may no longer be available as
                a result.
              </li>
              <li>
                <strong>Nomination</strong> — nominate another individual to
                exercise these rights on your behalf.
              </li>
            </ul>
            <p className="mt-4">
              To exercise any right, email{" "}
              <a
                href="mailto:legal@synpse.app"
                className="text-amber-600 hover:underline"
              >
                legal@synpse.app
              </a>{" "}
              with the subject line <strong>&quot;Data Request&quot;</strong>.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              8. Security
            </h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>Passwords are hashed using bcrypt before storage.</li>
              <li>
                Auth and verification tokens are hashed before being stored in
                the database.
              </li>
              <li>All communication between your device and our servers uses HTTPS.</li>
              <li>Authentication uses short-lived JWT tokens.</li>
            </ul>
            <p className="mt-3">
              No method of transmission over the internet is 100% secure. While
              we take reasonable precautions, we cannot guarantee absolute
              security of your data.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              9. Children&apos;s Privacy
            </h2>
            <p>
              Synpse is strictly for users aged 18 and above. We do not
              knowingly collect personal data from anyone under 18. If we
              become aware that a minor has created an account, we will
              immediately suspend it and delete the associated data.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              10. Cookies &amp; Local Storage
            </h2>
            <p>
              We use <strong>browser local storage</strong> only to store your
              authentication token so you stay logged in. We do not use tracking
              cookies, third-party analytics cookies, or advertising cookies of
              any kind.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              11. Planned Features
            </h2>
            <p>
              When Razorpay or Google Play billing is activated, we will update
              this Privacy Policy with full details of the additional data
              processing involved — and notify you before those changes take
              effect.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              12. Changes to This Policy
            </h2>
            <p>
              We will notify you at least 7 days before material changes take
              effect, via the app or email. Continued use of Synpse after that
              date constitutes your acceptance of the updated policy.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-amber-600 mb-3">
              13. Contact
            </h2>
            <p>
              For any privacy questions or to exercise your rights, email us at{" "}
              <a
                href="mailto:legal@synpse.app"
                className="text-amber-600 hover:underline"
              >
                legal@synpse.app
              </a>{" "}
              with the subject <strong>&quot;Data Request&quot;</strong>.
            </p>
          </section>
        </div>

        <div className="mt-14 pt-6 border-t border-gray-200 flex flex-wrap gap-4 text-sm text-gray-400">
          <span>Synpse &copy; {new Date().getFullYear()}</span>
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
