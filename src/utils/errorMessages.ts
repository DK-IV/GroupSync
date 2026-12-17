/**
 * Converts raw Supabase, Postgres, Auth, or network errors into clear,
 * user-friendly Market Terminal error messages.
 */

type ErrorLike = {
  code?: string;
  status?: number;
  message?: string;
  error_description?: string;
};

export function formatAppError(
  error: unknown,
  fallback = "Something went wrong. Please try again."
): string {
  if (!error) return fallback;

  let code = "";
  let message = "";

  if (typeof error === "string") {
    message = error;
  } else if (error instanceof Error) {
    message = error.message;
    const maybeCode = (error as ErrorLike).code;
    if (typeof maybeCode === "string") code = maybeCode;
  } else if (typeof error === "object") {
    const obj = error as ErrorLike;
    if (typeof obj.code === "string") code = obj.code;
    if (typeof obj.message === "string") message = obj.message;
    else if (typeof obj.error_description === "string") message = obj.error_description;
  }

  const normalized = message.trim();
  const lower = normalized.toLowerCase();

  const guestPrefixMatch = normalized.match(
    /^(?:PIN_REQUIRED|INVALID_PIN|INVALID_PIN_FORMAT|PIN_LOCKED|NAME_RESERVED|NAME_TAKEN|INVALID_NAME|EVENT_NOT_FOUND|AUTH_REQUIRED|NOT_A_GUEST|AGENDA_ITEM_NOT_FOUND|FORBIDDEN):\s*(.+)$/i
  );
  if (guestPrefixMatch?.[1]) {
    return guestPrefixMatch[1].trim();
  }

  if (lower.includes("anonymous sign-ins are disabled")) {
    return "Guest access isn't enabled in Supabase yet. Turn on Anonymous Sign-Ins in Supabase Dashboard → Authentication → Providers.";
  }

  if (lower.includes("rate limit") || lower.includes("over_request_rate_limit")) {
    return "Too many guest sign-in attempts. Wait a moment and try again.";
  }

  if (
    code === "42501" ||
    lower.includes("row-level security") ||
    lower.includes("permission denied")
  ) {
    return "You don't have permission to make this change in the session's current mode.";
  }

  if (code === "23505" || lower.includes("duplicate key")) {
    return "This item already exists.";
  }

  if (code === "22P02" || lower.includes("invalid input syntax for type uuid")) {
    return "Invalid session link format. Check the URL and try again.";
  }

  if (code === "23514" || lower.includes("check constraint")) {
    return "One of the entered values is out of range or invalid.";
  }

  if (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("load failed") ||
    lower.includes("network request failed")
  ) {
    return "Network error: could not reach the server. Check your connection and retry.";
  }

  if (lower.includes("invalid login credentials")) {
    return "Incorrect email or password. Please check your credentials and try again.";
  }

  if (lower.includes("email not confirmed")) {
    return "Please confirm your email address using the link we sent you before signing in.";
  }

  if (lower.includes("user already registered")) {
    return "An account with this email already exists. Try signing in instead.";
  }

  if (lower.includes("password should be at least")) {
    return "Password must be at least 6 characters long.";
  }

  return normalized || fallback;
}
