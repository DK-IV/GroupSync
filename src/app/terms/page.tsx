import type { Metadata } from "next";
import Link from "next/link";
import { BackButton } from "@/components/BackButton";
import { CandlestickChart, FileText, ShieldCheck } from "lucide-react";

export const metadata: Metadata = {
  title: "Terms of Service — GroupSync",
  description:
    "Terms of Service governing use of the GroupSync collaborative scheduling and group planning workspace.",
};

const EFFECTIVE_DATE = "December 11, 2026";

export default function TermsOfServicePage() {
  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <header className="sticky top-0 z-30 bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-gutter-lg">
          <div className="flex items-center gap-gutter-md">
            <BackButton fallbackHref="/" />
            <Link href="/" className="flex items-center gap-gutter-sm">
              <div className="w-8 h-8 rounded bg-primary text-on-primary flex items-center justify-center">
                <CandlestickChart size={18} aria-hidden="true" />
              </div>
              <div className="flex flex-col">
                <span className="font-display text-title-sm text-on-surface leading-none">
                  GroupSync
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  MARKET TERMINAL
                </span>
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-gutter-sm">
            <Link
              href="/privacy"
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
            >
              <ShieldCheck size={14} aria-hidden="true" />
              <span>Privacy Policy</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-gutter-xl py-section flex flex-col gap-gutter-lg animate-terminal-enter">
        <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-secondary-container text-on-secondary-container font-mono text-mono-sm">
              <FileText size={13} aria-hidden="true" />
              LEGAL SPECIFICATION · TERMS OF SERVICE
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant">
              EFFECTIVE: {EFFECTIVE_DATE}
            </span>
          </div>

          <h1 className="font-display text-display-md text-on-surface text-balance">
            Terms of Service
          </h1>
          <p className="font-body text-body-lg text-on-surface-variant">
            These Terms of Service govern your access to and use of GroupSync, including its
            Communal Calendar, Brainstorming Hub, and Agenda &amp; Timeline Builder.
          </p>
        </section>

        <article className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-lg">
          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              1. Overview &amp; Acceptance of Terms
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              By creating an account, connecting Google Calendar, or joining a planning session as
              a guest via a shared invite link, you agree to be bound by these Terms and our{" "}
              <Link href="/privacy" className="text-primary hover:underline">
                Privacy Policy
              </Link>
              . If you do not agree, do not access or use the service.
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              2. Accounts, Guest Access &amp; Name-as-Login
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              Hosts and registered members sign in via email/password or Google OAuth. Guests may
              join an invite URL without creating a full account by entering a display name (and,
              optionally, setting a 4-digit passcode). You are responsible for keeping your account
              credentials and any guest passcode confidential, as well as only sharing invite links
              with intended participants.
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              3. Session Roles &amp; Host Permission Modes
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              Session hosts configure room access using three modes:{" "}
              <strong>Full Edit</strong> (participants can add availability, pitch ideas, vote,
              and modify the agenda), <strong>Suggestion Mode</strong> (participants can submit
              availability, ideas, and votes, while only the host locks the final agenda), and{" "}
              <strong>View-Only</strong> (non-hosts have read-only access). Hosts may modify modes
              or delete sessions at any time.
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              4. User Content &amp; Embedded Third-Party Media
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              You retain ownership of availability notes, ideas, and schedules you submit. When you
              paste links from third-party platforms (such as YouTube, TikTok, or Instagram) into
              the Brainstorming Hub, GroupSync unfurls public preview metadata and embeds—no video
              files are hosted on GroupSync servers. You represent that links and notes you post do
              not infringe third-party rights or violate applicable law.
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              5. Google Calendar Integration
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              Connecting Google Calendar is optional. GroupSync requests read-only calendar access (
              <code className="font-mono text-mono-sm text-on-surface">calendar.readonly</code>)
              solely to show your personal schedule side-by-side and, when you trigger a sync or
              quick-mark action, create availability blocks on your planning session. You can
              revoke access at any time from your Google Account permissions settings.
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              6. Acceptable Use
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              You agree not to abuse GroupSync APIs, attempt unauthorized access to another
              session&apos;s data or passcodes, submit malicious URLs or automated scraping
              traffic to metadata endpoints, or impersonate another participant with intent to
              disrupt a planning room.
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              7. Open-Source Software License
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              The GroupSync application source code is provided under the{" "}
              <strong>MIT License</strong> (see <code className="font-mono text-mono-sm">LICENSE</code>{" "}
              and <code className="font-mono text-mono-sm">THIRD_PARTY_LICENSES.md</code> in the
              repository for full notices of MIT, ISC, and Apache-2.0 licensed dependencies).
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              8. Disclaimers &amp; Limitation of Liability
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              GROUP SYNC IS PROVIDED &ldquo;AS IS&rdquo; AND &ldquo;AS AVAILABLE&rdquo; WITHOUT
              WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY OR FITNESS FOR A
              PARTICULAR PURPOSE. TO THE MAXIMUM EXTENT PERMITTED BY LAW, GROUP SYNC CONTRIBUTORS
              ARE NOT LIABLE FOR MISSED MEETINGS, LOST DATA, OR INDIRECT OR CONSEQUENTIAL DAMAGES
              ARISING FROM USE OF THE APPLICATION.
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              9. Updates to These Terms
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              We may update these Terms as GroupSync evolves. Continued use of the workspace after
              updated Terms are published constitutes acceptance of the revised Terms.
            </p>
          </section>
        </article>
      </main>
    </div>
  );
}
