// Route handlers do not get the cross-site protection that server actions have, so a POST that changes
// data must prove it came from our own pages. Browsers always send an Origin header on a POST; it must
// name the host the request was addressed to. Pure: takes the headers.

type HeaderSource = { get(name: string): string | null };

export function isSameOriginRequest(headers: HeaderSource): boolean {
  const origin = headers.get("origin");
  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      return false;
    }
    const hosts = [headers.get("host"), headers.get("x-forwarded-host")]
      .filter((h): h is string => !!h)
      .flatMap((h) => h.split(","))
      .map((h) => h.trim().toLowerCase());
    return hosts.includes(originHost);
  }
  // No Origin (some privacy settings): the browser's own fetch-metadata header can still vouch for it.
  return headers.get("sec-fetch-site") === "same-origin";
}
