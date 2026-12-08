export interface LunarPhaseInfo {
  phaseFraction: number; // 0 = New, 0.25 = First Quarter, 0.5 = Full, 0.75 = Last Quarter
  phaseName: string;
  illuminationPct: number;
  ageDays: number;
  isWaxing: boolean;
}

export interface TwilightWindow {
  key: 'civil' | 'nautical' | 'astronomical';
  label: string;
  angleLabel: string;
  dawnLabel: string;
  duskLabel: string;
  statusNote?: string;
}

export interface SeasonalMilestone {
  eventName: string;
  dateLabel: string;
  daysRemaining: number;
  caption: string;
}

export interface AstronomySummary {
  lunar: LunarPhaseInfo;
  solarAltitudeDeg: number;
  skyStage: string;
  twilights: TwilightWindow[];
  nextSeasonal: SeasonalMilestone;
}

const SYNODIC_MONTH_DAYS = 29.53058867;
const REF_NEW_MOON_JD = 2451550.259722; // 2000-01-06 18:14:00 UTC

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function parseLocalIsoToUtcMs(localIso: string, utcOffsetSeconds: number): number {
  const [datePart, timePart = '12:00'] = localIso.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = timePart.split(':').map(Number);

  const localUtcMs = Date.UTC(
    year || 2026,
    (month || 1) - 1,
    day || 1,
    hour || 0,
    minute || 0,
    0
  );
  return localUtcMs - utcOffsetSeconds * 1000;
}

export function calculateLunarPhase(
  localIso: string,
  utcOffsetSeconds: number
): LunarPhaseInfo {
  const utcMs = parseLocalIsoToUtcMs(localIso, utcOffsetSeconds);
  const julianDate = utcMs / 86400000 + 2440587.5;

  const cyclesSinceRef = (julianDate - REF_NEW_MOON_JD) / SYNODIC_MONTH_DAYS;
  const phaseFraction = ((cyclesSinceRef % 1) + 1) % 1;
  const ageDays = Math.round(phaseFraction * SYNODIC_MONTH_DAYS * 10) / 10;
  const illuminationPct = Math.round(((1 - Math.cos(2 * Math.PI * phaseFraction)) / 2) * 100);
  const isWaxing = phaseFraction < 0.5;

  let phaseName = 'Yeni Ay';
  if (phaseFraction < 0.03 || phaseFraction >= 0.97) {
    phaseName = 'Yeni Ay';
  } else if (phaseFraction < 0.22) {
    phaseName = 'Hilal (Büyüyen)';
  } else if (phaseFraction < 0.28) {
    phaseName = 'İlk Dördün';
  } else if (phaseFraction < 0.47) {
    phaseName = 'Şişkin Ay (Büyüyen)';
  } else if (phaseFraction < 0.53) {
    phaseName = 'Dolunay';
  } else if (phaseFraction < 0.72) {
    phaseName = 'Şişkin Ay (Küçülen)';
  } else if (phaseFraction < 0.78) {
    phaseName = 'Son Dördün';
  } else {
    phaseName = 'Hilal (Küçülen)';
  }

  return {
    phaseFraction,
    phaseName,
    illuminationPct,
    ageDays,
    isWaxing,
  };
}

function getDayOfYear(year: number, month: number, day: number): number {
  const start = Date.UTC(year, 0, 0);
  const current = Date.UTC(year, month - 1, day);
  return Math.floor((current - start) / 86400000);
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function formatMinutesAsClock(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function solveSolarDeclinationAndEqTime(
  year: number,
  month: number,
  day: number,
  hourLocal = 12
): { declRad: number; eqTimeMin: number } {
  const doy = getDayOfYear(year, month, day);
  const daysInYear = isLeapYear(year) ? 366 : 365;
  const gamma = ((2 * Math.PI) / daysInYear) * (doy - 1 + (hourLocal - 12) / 24);

  const eqTimeMin =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  const declRad =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  return { declRad, eqTimeMin };
}

function computeTwilightForZenith(
  key: TwilightWindow['key'],
  label: string,
  angleLabel: string,
  zenithDeg: number,
  latitude: number,
  longitude: number,
  utcOffsetSeconds: number,
  declRad: number,
  eqTimeMin: number
): TwilightWindow {
  const latRad = degToRad(latitude);
  const zenithRad = degToRad(zenithDeg);
  const cosHa =
    Math.cos(zenithRad) / (Math.cos(latRad) * Math.cos(declRad)) -
    Math.tan(latRad) * Math.tan(declRad);

  if (!Number.isFinite(cosHa)) {
    return {
      key,
      label,
      angleLabel,
      dawnLabel: '—',
      duskLabel: '—',
      statusNote: 'Kutup sınırı',
    };
  }

  if (cosHa > 1) {
    return {
      key,
      label,
      angleLabel,
      dawnLabel: '—',
      duskLabel: '—',
      statusNote: 'Tüm gün ufuk altında',
    };
  }

  if (cosHa < -1) {
    return {
      key,
      label,
      angleLabel,
      dawnLabel: '—',
      duskLabel: '—',
      statusNote: 'Kesintisiz alacakaranlık',
    };
  }

  const haDeg = radToDeg(Math.acos(cosHa));
  const tzOffsetMin = utcOffsetSeconds / 60;
  const solarNoonMin = 720 - 4 * longitude - eqTimeMin + tzOffsetMin;

  const dawnMin = solarNoonMin - 4 * haDeg;
  const duskMin = solarNoonMin + 4 * haDeg;

  return {
    key,
    label,
    angleLabel,
    dawnLabel: formatMinutesAsClock(dawnMin),
    duskLabel: formatMinutesAsClock(duskMin),
  };
}

export function calculateAstronomySummary(
  latitude: number,
  longitude: number,
  localTimeIso: string,
  utcOffsetSeconds: number
): AstronomySummary {
  const lunar = calculateLunarPhase(localTimeIso, utcOffsetSeconds);

  const [datePart, timePart = '12:00'] = localTimeIso.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = timePart.split(':').map(Number);

  const y = year || 2026;
  const m = month || 1;
  const d = day || 1;
  const localMinutes = (hour || 0) * 60 + (minute || 0);

  const { declRad, eqTimeMin } = solveSolarDeclinationAndEqTime(y, m, d, (hour || 12));

  // Current solar elevation angle
  const tzOffsetMin = utcOffsetSeconds / 60;
  const trueSolarTimeMin =
    ((localMinutes + eqTimeMin + 4 * longitude - tzOffsetMin) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarTimeMin / 4 - 180;
  const latRad = degToRad(latitude);
  const cosZenith =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(degToRad(hourAngleDeg));
  const clampedCos = Math.max(-1, Math.min(1, cosZenith));
  const solarAltitudeDeg = Math.round((90 - radToDeg(Math.acos(clampedCos))) * 10) / 10;

  let skyStage = 'Gerçek gece';
  if (solarAltitudeDeg >= -0.833) {
    skyStage = 'Gündüz';
  } else if (solarAltitudeDeg >= -6) {
    skyStage = 'Sivil alacakaranlık';
  } else if (solarAltitudeDeg >= -12) {
    skyStage = 'Denizci alacakaranlığı';
  } else if (solarAltitudeDeg >= -18) {
    skyStage = 'Astronomik alacakaranlık';
  }

  const twilights: TwilightWindow[] = [
    computeTwilightForZenith(
      'civil',
      'Sivil',
      '-6°',
      96,
      latitude,
      longitude,
      utcOffsetSeconds,
      declRad,
      eqTimeMin
    ),
    computeTwilightForZenith(
      'nautical',
      'Denizci',
      '-12°',
      102,
      latitude,
      longitude,
      utcOffsetSeconds,
      declRad,
      eqTimeMin
    ),
    computeTwilightForZenith(
      'astronomical',
      'Astronomik',
      '-18°',
      108,
      latitude,
      longitude,
      utcOffsetSeconds,
      declRad,
      eqTimeMin
    ),
  ];

  return {
    lunar,
    solarAltitudeDeg,
    skyStage,
    twilights,
    nextSeasonal: calculateNextSeasonalEvent(latitude, datePart, utcOffsetSeconds),
  };
}

type SeasonalQuarter = 'march' | 'june' | 'september' | 'december';

function computeMeeusEventUtcMs(year: number, quarter: SeasonalQuarter): number {
  const y = (year - 2000) / 1000;
  const y2 = y * y;
  const y3 = y2 * y;
  const y4 = y3 * y;

  let jde0 = 0;
  if (quarter === 'march') {
    jde0 = 2451623.80984 + 365242.37404 * y + 0.05169 * y2 - 0.00411 * y3 - 0.00057 * y4;
  } else if (quarter === 'june') {
    jde0 = 2451716.56767 + 365241.62603 * y + 0.00325 * y2 + 0.00888 * y3 - 0.0003 * y4;
  } else if (quarter === 'september') {
    jde0 = 2451810.21715 + 365242.01767 * y - 0.11575 * y2 + 0.00337 * y3 + 0.00078 * y4;
  } else {
    jde0 = 2451900.05952 + 365242.74049 * y - 0.06223 * y2 - 0.00823 * y3 + 0.00032 * y4;
  }

  const t = (jde0 - 2451545.0) / 36525;
  const wDeg = 35999.373 * t - 2.47;
  const wRad = degToRad(wDeg);
  const deltaLambda = 1 + 0.0334 * Math.cos(wRad) + 0.0007 * Math.cos(2 * wRad);

  // Leading periodic correction terms (Jean Meeus Table 27.C)
  const terms: Array<[number, number, number]> = [
    [485, 324.96, 1934.136],
    [203, 337.23, 32964.467],
    [199, 342.08, 20.186],
    [182, 27.85, 445267.112],
    [156, 73.14, 45036.886],
    [136, 171.52, 22518.443],
    [77, 222.54, 65928.934],
    [74, 296.72, 3034.906],
    [70, 243.58, 9037.513],
  ];
  let s = 0;
  for (const [a, b, c] of terms) {
    s += a * Math.cos(degToRad(b + c * t));
  }
  const jde = jde0 + (0.00001 * s) / deltaLambda;
  return (jde - 2440587.5) * 86400000;
}

function seasonalEventTitle(quarter: SeasonalQuarter, latitude: number): string {
  const isNorth = latitude >= 0;
  switch (quarter) {
    case 'march':
      return isNorth ? 'İlkbahar Ekinoksu' : 'Sonbahar Ekinoksu';
    case 'june':
      return isNorth ? 'Yaz Gündönümü' : 'Kış Gündönümü';
    case 'september':
      return isNorth ? 'Sonbahar Ekinoksu' : 'İlkbahar Ekinoksu';
    case 'december':
      return isNorth ? 'Kış Gündönümü' : 'Yaz Gündönümü';
  }
}

export function calculateNextSeasonalEvent(
  latitude: number,
  localDateStr: string,
  utcOffsetSeconds: number
): SeasonalMilestone {
  const [yr, mo, dy] = localDateStr.split('-').map(Number);
  const year = yr || 2026;
  const currentDayEpoch = Math.floor(Date.UTC(year, (mo || 1) - 1, dy || 1) / 86400000);

  const candidates: Array<{ year: number; quarter: SeasonalQuarter }> = [
    { year, quarter: 'march' },
    { year, quarter: 'june' },
    { year, quarter: 'september' },
    { year, quarter: 'december' },
    { year: year + 1, quarter: 'march' },
  ];

  for (const cand of candidates) {
    const utcMs = computeMeeusEventUtcMs(cand.year, cand.quarter);
    const localMs = utcMs + utcOffsetSeconds * 1000;
    const localEventDate = new Date(localMs);
    const eventDayEpoch = Math.floor(
      Date.UTC(
        localEventDate.getUTCFullYear(),
        localEventDate.getUTCMonth(),
        localEventDate.getUTCDate()
      ) / 86400000
    );

    const daysRemaining = eventDayEpoch - currentDayEpoch;
    if (daysRemaining >= 0) {
      const eventName = seasonalEventTitle(cand.quarter, latitude);
      const dateLabel = new Intl.DateTimeFormat('tr-TR', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }).format(localEventDate);

      const caption =
        daysRemaining === 0
          ? `Bugün ${eventName}`
          : `${eventName} için ${daysRemaining} gün kaldı · ${dateLabel}`;

      return {
        eventName,
        dateLabel,
        daysRemaining,
        caption,
      };
    }
  }

  return {
    eventName: seasonalEventTitle('march', latitude),
    dateLabel: '20 Mar',
    daysRemaining: 0,
    caption: `${seasonalEventTitle('march', latitude)} yaklaşıyor`,
  };
}
