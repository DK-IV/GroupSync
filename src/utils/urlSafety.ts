/**
 * Shared URL validation and sanitization helpers to prevent Stored XSS,
 * Open Redirects, and Server-Side Request Forgery (SSRF).
 */

/**
 * Checks whether a string is a valid HTTP or HTTPS URL.
 * Rejects dangerous protocols such as javascript:, data:, vbscript:, or file:.
 */
export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Returns the trimmed URL if it uses http:// or https://, otherwise null.
 */
export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return isSafeHttpUrl(trimmed) ? trimmed : null;
}

function isPrivateOrReservedIPv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a >= 224) return true; // Multicast & reserved (224.0.0.0/4+)
  return false;
}

/**
 * Checks if a hostname points to localhost, private network ranges,
 * link-local metadata endpoints, or reserved internal domains.
 */
export function isPrivateOrReservedHost(hostname: string): boolean {
  if (!hostname) return true;

  let host = hostname.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  host = host.replace(/\.+$/, "");

  if (!host) return true;

  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa")
  ) {
    return true;
  }

  // Standard IPv4 literal check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const nums = ipv4Match.slice(1).map(Number);
    if (nums.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    return isPrivateOrReservedIPv4([nums[0], nums[1], nums[2], nums[3]]);
  }

  // Reject single-number or hex IPv4 representations if any slip through
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }

  // IPv6 checks (WHATWG URL normalizes ::ffff:a.b.c.d into ::ffff:xxxx:yyyy)
  if (host.includes(":")) {
    if (host === "::1" || host === "::" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
      return true;
    }

    // Check IPv4-mapped IPv6 (::ffff:a.b.c.d or ::ffff:xxxx:yyyy)
    if (host.startsWith("::ffff:")) {
      const rest = host.slice("::ffff:".length);
      const dotted = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(rest);
      if (dotted) {
        const nums = dotted.slice(1).map(Number);
        return isPrivateOrReservedIPv4([nums[0], nums[1], nums[2], nums[3]]);
      }
      const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        const octets: [number, number, number, number] = [
          (hi >> 8) & 0xff,
          hi & 0xff,
          (lo >> 8) & 0xff,
          lo & 0xff,
        ];
        return isPrivateOrReservedIPv4(octets);
      }
      return true;
    }
  }

  return false;
}

/**
 * Ensures post-login redirect paths remain strictly on the same origin.
 * Prevents Open Redirect attacks via ?next=https://evil.com or ?next=//evil.com.
 */
export function sanitizeInternalRedirect(
  nextParam: string | null | undefined,
  fallback = "/dashboard"
): string {
  if (!nextParam || typeof nextParam !== "string") return fallback;
  const trimmed = nextParam.trim();

  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return fallback;
  }

  return trimmed;
}
