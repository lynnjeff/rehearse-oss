export function buildContentSecurityPolicy(nonce: string, options?: { supabaseUrl?: string; dev?: boolean }): string {
  const dev = options?.dev ?? false;
  let supabaseConnect = "";
  if (options?.supabaseUrl) {
    try {
      const parsed = new URL(options.supabaseUrl);
      supabaseConnect = ` ${parsed.origin} wss://${parsed.host}`;
    } catch {
      supabaseConnect = "";
    }
  } else if (dev) {
    supabaseConnect = " https://*.supabase.co wss://*.supabase.co";
  }

  const scriptSrc = `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`;
  const parts = [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob:",
    "font-src 'self'",
    `connect-src 'self'${supabaseConnect} https://api.x.ai wss://api.x.ai${dev ? " ws://localhost:* http://localhost:*" : ""}`,
    "media-src 'self' blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ];
  if (!dev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}
