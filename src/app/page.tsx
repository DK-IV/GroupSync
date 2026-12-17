import {
  CandlestickChart,
  Calendar,
  Users,
  Zap,
  Link as LinkIcon,
  ArrowRight,
  ShieldCheck,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { BackButton } from "@/components/BackButton";

const FEATURES = [
  {
    kicker: "MODULE 00 · HOST TERMINAL",
    title: "Centralised Session Dashboard",
    description:
      "Launch planning rooms from a crisp multi-session ledger. Configure guest permission modes, copy invite links in one click, and track active participation across devices.",
    image: "/showcase/dashboard-v3.png",
    alt: "GroupSync Host Dashboard",
    width: 1024,
    height: 584,
    icon: Users,
    badge: "FULL EDIT · SUGGESTION · VIEW ONLY",
  },
  {
    kicker: "MODULE 01 · GROUPSYNC CALENDAR",
    title: "Availability Aggregation & Best Time Engine",
    description:
      "Sync busy blocks from Google Calendar with event titles stripped by default, paint Open or Negotiable time windows, and surface the top 3 optimal equilibrium slots.",
    image: "/showcase/calendar-v2.png",
    alt: "Communal Availability Calendar",
    width: 1024,
    height: 574,
    icon: Calendar,
    badge: "PRIVACY BY DEFAULT · LIVE SYNC",
  },
  {
    kicker: "MODULE 02 · IDEA & MEDIA EXCHANGE",
    title: "Short-Form Video Unfurling & Ranked Voting",
    description:
      "Paste YouTube, TikTok, and Instagram links alongside text ideas. Participants rank their top choices and vote/runoff scoring establishes group consensus.",
    image: "/showcase/brainstorm-v2.png",
    alt: "Brainstorming Hub",
    width: 1024,
    height: 464,
    icon: LinkIcon,
    badge: "RANKED CHOICE · VOTE CONSENSUS",
  },
  {
    kicker: "MODULE 03 · AGENDA CHECKLIST",
    title: "Shared Meeting & Event Checklist",
    description:
      "Pull top-ranked brainstorm picks or quick-add tasks into a finalized agenda checklist. Reorder items via drag-and-drop and check them off live with your group.",
    image: "/showcase/agenda-v2.png",
    alt: "GroupSync Agenda Checklist",
    width: 1024,
    height: 552,
    icon: Zap,
    badge: "BRAINSTORM SYNC · LIVE CHECKLIST",
  },
];

export default function Home() {
  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      {/* Persistent Terminal Top Bar */}
      <header className="sticky top-0 z-30 bg-surface-lowest border-b border-outline-variant px-gutter-xl py-gutter-md">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-gutter-lg">
          <div className="flex items-center gap-gutter-md">
            <BackButton fallbackHref="/" />
            <div className="flex items-center gap-gutter-sm">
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
            </div>
          </div>

          <div className="flex items-center gap-gutter-sm">
            <Link
              href="/login"
              className="px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low transition-colors duration-state-change"
            >
              Host Sign In
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 transition-opacity duration-state-change"
            >
              <span>Launch Workspace</span>
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-xl py-section flex flex-col gap-section">
        <section className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl lg:p-section grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-center">
          <div className="lg:col-span-7 flex flex-col gap-gutter-lg">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-status-open-container text-on-status-open-container font-mono text-mono-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-status-open" />
                COLLABORATIVE SCHEDULING TERMINAL
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant">
                NO GUEST SIGN-UP REQUIRED
              </span>
            </div>

            <h1 className="font-display text-display-lg text-on-surface tracking-tight text-balance">
              Group scheduling, engineered like a live market terminal.
            </h1>

            <p className="font-body text-body-md text-on-surface-variant max-w-2xl leading-relaxed">
              Treat group time as a shared resource. Aggregate Google Calendar availability with
              privacy by default, rank short-form video pitches with preferential voting, and lock
              the optimal agenda in one structured workspace.
            </p>

            <div className="flex flex-wrap items-center gap-gutter-md">
              <Link
                href="/login"
                className="inline-flex items-center gap-gutter-sm px-gutter-xl py-gutter-md rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 transition-opacity duration-state-change"
              >
                <span>Create New Session</span>
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <div className="inline-flex items-center gap-gutter-xs text-body-sm text-on-surface-variant">
                <ShieldCheck size={16} className="text-status-open" aria-hidden="true" />
                <span>Calendar titles stripped automatically on import</span>
              </div>
            </div>
          </div>

          {/* Status Signal Legend Panel */}
          <div className="lg:col-span-5 bg-surface-low border border-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between border-b border-outline-variant pb-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant">
                AVAILABILITY SIGNALS
              </span>
              <span className="font-mono text-mono-sm text-on-surface-variant">3-STATE MODEL</span>
            </div>

            <div className="flex flex-col gap-gutter-sm">
              <div className="bg-surface-lowest border border-outline-variant rounded p-gutter-md flex items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span className="w-2.5 h-2.5 rounded-full bg-status-open shrink-0" />
                  <div>
                    <div className="font-title text-title-sm text-on-surface">Open / Preferred</div>
                    <div className="font-body text-body-sm text-on-surface-variant">
                      Free capacity ready for consensus
                    </div>
                  </div>
                </div>
                <span className="px-gutter-sm py-gutter-xs rounded-sm bg-status-open-container text-on-status-open-container font-mono text-mono-sm">
                  OPEN
                </span>
              </div>

              <div className="bg-surface-lowest border border-outline-variant rounded p-gutter-md flex items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span className="w-2.5 h-2.5 rounded-full bg-status-negotiable shrink-0" />
                  <div>
                    <div className="font-title text-title-sm text-on-surface">Negotiable</div>
                    <div className="font-body text-body-sm text-on-surface-variant">
                      Flexible conflict if group aligns
                    </div>
                  </div>
                </div>
                <span className="px-gutter-sm py-gutter-xs rounded-sm bg-status-negotiable-container text-on-status-negotiable-container font-mono text-mono-sm">
                  FLEX
                </span>
              </div>

              <div className="bg-surface-lowest border border-outline-variant rounded p-gutter-md flex items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span className="w-2.5 h-2.5 rounded-full bg-status-busy shrink-0" />
                  <div>
                    <div className="font-title text-title-sm text-on-surface">Definite Busy</div>
                    <div className="font-body text-body-sm text-on-surface-variant">
                      Default for imported Google events
                    </div>
                  </div>
                </div>
                <span className="px-gutter-sm py-gutter-xs rounded-sm bg-status-busy-container text-on-status-busy-container font-mono text-mono-sm">
                  BUSY
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Feature Modules Grid */}
        <section className="flex flex-col gap-gutter-xl pb-section">
          {FEATURES.map((feat, idx) => {
            const Icon = feat.icon;
            const reversed = idx % 2 === 1;
            return (
              <article
                key={feat.kicker}
                className="bg-surface-lowest border border-outline-variant rounded-md p-gutter-xl grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-center"
              >
                <div
                  className={`lg:col-span-5 flex flex-col gap-gutter-md ${
                    reversed ? "lg:order-2" : ""
                  }`}
                >
                  <div className="flex items-center gap-gutter-sm">
                    <div className="w-9 h-9 rounded bg-surface-low border border-outline-variant flex items-center justify-center text-primary">
                      <Icon size={18} aria-hidden="true" />
                    </div>
                    <span className="font-mono text-mono-sm text-on-surface-variant">
                      {feat.kicker}
                    </span>
                  </div>

                  <h2 className="font-headline text-headline-lg text-on-surface">{feat.title}</h2>
                  <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
                    {feat.description}
                  </p>

                  <div>
                    <span className="inline-flex px-gutter-sm py-gutter-xs rounded-sm bg-secondary-container text-on-secondary-container font-mono text-mono-sm">
                      {feat.badge}
                    </span>
                  </div>
                </div>

                <div className={`lg:col-span-7 ${reversed ? "lg:order-1" : ""}`}>
                  <div className="rounded border border-outline-variant overflow-hidden bg-surface-low">
                    <Image
                      src={feat.image}
                      alt={feat.alt}
                      width={feat.width}
                      height={feat.height}
                      priority={idx === 0}
                      unoptimized
                      className="w-full h-auto object-cover"
                    />
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      </main>

      <footer className="border-t border-outline-variant bg-surface-lowest px-gutter-xl py-gutter-lg">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-sm font-mono text-mono-sm text-on-surface-variant">
            <span>GROUPSYNC · MARKET TERMINAL</span>
            <span>·</span>
            <span>MIT LICENSE</span>
          </div>
          <nav aria-label="Legal" className="flex items-center gap-gutter-lg">
            <Link
              href="/terms"
              className="font-label text-label-lg text-on-surface-variant hover:text-on-surface"
            >
              Terms of Service
            </Link>
            <Link
              href="/privacy"
              className="font-label text-label-lg text-on-surface-variant hover:text-on-surface"
            >
              Privacy Policy
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
