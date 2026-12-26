const relativeTime = new Intl.RelativeTimeFormat("en", {
  numeric: "always",
  style: "short",
});

const UNITS = [
  ["year", 60 * 60 * 24 * 365],
  ["month", 60 * 60 * 24 * 30],
  ["week", 60 * 60 * 24 * 7],
  ["day", 60 * 60 * 24],
  ["hour", 60 * 60],
  ["minute", 60],
];

export function formatUpdatedAt(value, now = Date.now()) {
  const timestamp = new Date(value).getTime();
  if (value == null || value === "" || Number.isNaN(timestamp)) {
    return "updated date unavailable";
  }

  const seconds = Math.round((timestamp - now) / 1000);
  const elapsed = Math.abs(seconds);
  if (elapsed < 60) return "updated just now";

  const direction = seconds < 0 ? -1 : 1;
  for (const [unit, unitSeconds] of UNITS) {
    if (elapsed >= unitSeconds || unit === "minute") {
      const amount = Math.round(elapsed / unitSeconds) * direction;
      const phrase = relativeTime.format(amount, unit).replaceAll(".", "");
      return `updated ${phrase}`;
    }
  }

  return "updated date unavailable";
}
