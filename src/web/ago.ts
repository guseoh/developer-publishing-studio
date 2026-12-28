const relative = new Intl.RelativeTimeFormat("ko-KR", { numeric: "auto" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [["year", 365], ["month", 30], ["week", 7], ["day", 1]];

/** How long ago a commit was made, in days or longer. */
export function ago(date: string, now = Date.now()): string {
  const days = Math.floor((now - Date.parse(date)) / 86_400_000);
  const [unit, length] = UNITS.find(([, length]) => days >= length) ?? ["day", 1];
  return days < 1 ? "하루 이내" : relative.format(-Math.floor(days / length), unit);
}
