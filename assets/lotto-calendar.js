const DAY = 86400000;
export const WEEK = 7 * DAY;
export const KST = 9 * 3600000;
export const EPOCH = Date.parse('2002-12-07T00:00:00Z');
export const EXTENDED_WINDOW_ROUND = 1253;

export function scheduleFor(round) {
  if (!Number.isInteger(round) || round < 1 || round > 9999) throw Error('유효한 회차가 필요합니다.');
  const saturday = EPOCH + (round - 1) * WEEK;
  const date = new Date(saturday).toISOString().slice(0, 10);
  const opensUTC = new Date(round < EXTENDED_WINDOW_ROUND ? saturday + KST : saturday - DAY).toISOString();
  return { round, date, cutoffUTC: `${date}T11:00:00.000Z`, opensUTC };
}

export function predictionRound(now) {
  return 1 + Math.floor((now.getTime() + KST + DAY - EPOCH) / WEEK);
}

export function predictionWindow(now) {
  const round = predictionRound(now);
  if (round < 1) return null;
  const when = scheduleFor(round);
  return now >= new Date(when.opensUTC) && now < new Date(when.cutoffUTC) ? when : null;
}

export function latestClosedRound(now) {
  return 1 + Math.floor((now.getTime() - EPOCH - 11 * 3600000) / WEEK);
}
