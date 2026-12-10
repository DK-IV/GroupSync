import type { Metadata } from "next";
import Link from "next/link";
import { BackButton } from "@/components/BackButton";
import { CandlestickChart, FileText, Lock, ShieldCheck } from "lucide-react";

export const metadata: Metadata = {
  title: "Privacy Policy — GroupSync",
  description:
    "How GroupSync handles account profiles, privacy-by-default availability blocks, guest passcodes, and Google Calendar read-only data.",
};

const EFFECTIVE_DATE = "December 11, 2026";

export default function PrivacyPolicyPage() {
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
              href="/terms"
              className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low"
            >
              <FileText size={14} aria-hidden="true" />
              <span>Terms of Service</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-gutter-xl py-section flex flex-col gap-gutter-lg animate-terminal-enter">
        <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-status-open-container text-on-status-open-container font-mono text-mono-sm">
              <ShieldCheck size={13} aria-hidden="true" />
              PRIVACY SPECIFICATION · PRIVACY POLICY
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant">
              EFFECTIVE: {EFFECTIVE_DATE}
            </span>
          </div>

          <h1 className="font-display text-display-md text-on-surface text-balance">
            Privacy Policy
          </h1>
          <p className="font-body text-body-lg text-on-surface-variant">
            GroupSync is built on privacy by default: share when you are free or busy without
            exposing private calendar event details to the rest of your group.
          </p>
        </section>

        <article className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl flex flex-col gap-gutter-lg">
          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              1. Information We Store
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              Depending on how you use GroupSync, we store: (a) registered account details (email,
              display name, and optional avatar via Supabase Auth), (b) guest session display names
              and optional salted bcrypt hashes for 4-digit guest passcodes, and (c) planning room
              contributions (availability intervals, optional custom notes, brainstorm links, ranked
              votes, and agenda items).
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              2. Privacy by Default on Availability Blocks
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              Imported or quick-marked Google Calendar blocks appear on the Communal Grid strictly
              as color-coded statuses (<strong>Busy</strong>, <strong>Negotiable</strong>, or{" "}
              <strong>Open</strong>). Event summaries are stripped unless you explicitly opt in to
              include them as a custom note.
            </p>
          </section>

          <section className="rounded bg-surface-low border border-outline-variant p-gutter-lg flex flex-col gap-gutter-xs">
            <div className="flex items-center gap-gutter-xs">
              <Lock size={15} className="text-primary" aria-hidden="true" />
              <h2 className="font-headline text-headline-md text-on-surface">
                3. Google API Services User Data Policy (Limited Use)
              </h2>
            </div>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              GroupSync&apos;s use and transfer of information received from Google APIs adheres to
              the{" "}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                Google API Services User Data Policy
              </a>
              , including the Limited Use requirements:
            </p>
            <ul className="list-disc pl-6 font-body text-body-md text-on-surface-variant space-y-1">
              <li>
                We request only <code className="font-mono text-mono-sm">calendar.readonly</code>{" "}
                permission to fetch your calendar list and events directly in your browser session.
              </li>
              <li>
                The side-by-side Google Calendar view displays events locally in your browser and
                does not persist your full Google Calendar feed in GroupSync&apos;s database.
              </li>
              <li>
                We never sell Google user data, never use it for targeted advertising, and never use
                it to train generalized AI or machine learning models.
              </li>
            </ul>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              4. Third-Party Services
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              GroupSync relies on Supabase (authentication, PostgreSQL database with Row-Level
              Security, and realtime sync), Google Calendar API (optional calendar preview and busy
              sync), and public metadata lookup services (noembed / Microlink) solely for public
              video URLs you explicitly submit in the Brainstorming Hub.
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              5. Security &amp; Retention Controls
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              Access to every planning session is restricted to its host and joined participants via
              database Row-Level Security. Optional guest 4-digit passcodes are stored as salted
              bcrypt hashes in a client-inaccessible table with automated lockout protection after
              repeated failed attempts. Hosts can permanently delete a planning session—and its
              associated blocks, ideas, votes, and agenda items—at any time from the Host Dashboard.
            </p>
          </section>

          <section className="flex flex-col gap-gutter-xs">
            <h2 className="font-headline text-headline-md text-on-surface">
              6. Policy Updates
            </h2>
            <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
              We may revise this Privacy Policy to reflect product or security improvements. Review
              our{" "}
              <Link href="/terms" className="text-primary hover:underline">
                Terms of Service
              </Link>{" "}
              alongside this page for complete service terms.
            </p>
          </section>
        </article>
      </main>
    </div>
  );
}
