import React from "react";
import Link from "next/link";

type EmptyAction = {
  label: string;
  onClick?: () => void;
  href?: string;
};

export function EmptyState({
  icon,
  kicker,
  title,
  description,
  action,
  secondaryAction,
  compact = false,
  children,
}: {
  icon: React.ReactNode;
  kicker?: string;
  title: string;
  description: string;
  action?: EmptyAction;
  secondaryAction?: EmptyAction;
  compact?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={`animate-terminal-enter bg-surface-lowest border border-dashed border-outline-variant rounded-md flex flex-col items-center justify-center text-center ${
        compact ? "p-gutter-lg gap-gutter-sm" : "p-section gap-gutter-md"
      }`}
    >
      <div
        className={`rounded-full bg-surface-container text-on-surface-variant flex items-center justify-center ${
          compact ? "w-9 h-9" : "w-11 h-11"
        }`}
      >
        {icon}
      </div>

      <div className="flex flex-col items-center gap-gutter-xs max-w-md">
        {kicker && (
          <span className="font-mono text-mono-sm text-on-surface-variant uppercase">
            {kicker}
          </span>
        )}
        <h3
          className={`font-headline text-on-surface ${
            compact ? "text-title-sm" : "text-headline-md"
          }`}
        >
          {title}
        </h3>
        <p className="font-body text-body-sm text-on-surface-variant text-pretty">
          {description}
        </p>
      </div>

      {children}

      {(action || secondaryAction) && (
        <div className="flex flex-wrap items-center justify-center gap-gutter-xs pt-gutter-xs">
          {action &&
            (action.href ? (
              <Link
                href={action.href}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
              >
                {action.label}
              </Link>
            ) : (
              <button
                type="button"
                onClick={action.onClick}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90"
              >
                {action.label}
              </button>
            ))}

          {secondaryAction &&
            (secondaryAction.href ? (
              <Link
                href={secondaryAction.href}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
              >
                {secondaryAction.label}
              </Link>
            ) : (
              <button
                type="button"
                onClick={secondaryAction.onClick}
                className="btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-low"
              >
                {secondaryAction.label}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
