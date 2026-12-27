export function getLocalDayKey(iso?: string): string {
  if (!iso) {
    return '';
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDayLabel(iso?: string, now = new Date()): string {
  if (!iso) {
    return '';
  }
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) {
    return '';
  }
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOf(target) - startOf(now)) / 86400000);
  const formatted = target.toLocaleDateString('de-DE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  if (diffDays === 0) {
    return `Heute · ${formatted}`;
  }
  if (diffDays === 1) {
    return `Morgen · ${formatted}`;
  }
  if (diffDays === -1) {
    return `Gestern · ${formatted}`;
  }
  return formatted;
}
