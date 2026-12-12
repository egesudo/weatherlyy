import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SKY_THEME_VAR_NAMES,
  createThemeController,
  ensureContrastOklab,
  resolveSkyTheme,
  wcagContrastRatio,
} from '../skyThemeService';
import { SceneState } from '../../types/weather';
import { hexToOklab } from '../../watercolor/oklab';
import {
  ALL_WATERCOLOR_CONDITIONS,
  WatercolorCondition,
} from '../../watercolor/watercolorTypes';

function makeScene(sunElevation: number, condition: WatercolorCondition): SceneState {
  const isRain =
    condition === 'drizzle' || condition === 'lightRain' || condition === 'heavyRain';
  const isSnow = condition === 'snow' || condition === 'snowShowers';
  const isStorm = condition === 'thunderstorms';
  return {
    cloud: condition === 'clear' ? 0 : 0.5,
    precipIntensity: isStorm ? 0.9 : isRain || isSnow ? 0.5 : 0,
    precipType: isStorm ? 'storm' : isSnow ? 'snow' : isRain ? 'rain' : 'none',
    isDay: sunElevation >= -0.02,
    sunElevation,
    moonPhase: 0.25,
    moonIlluminationPct: 50,
    wind: condition === 'windy' ? 32 : 10,
    tempTint: 'mild',
    paperTone: sunElevation <= -0.14 ? 'night' : sunElevation <= 0.08 ? 'twilight' : 'day',
    weatherCode: 1,
  };
}

function compositeRgbaOverHex(rgbaStr: string, bgHex: string): string {
  const match = rgbaStr.match(/rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)/i);
  if (!match) return bgHex;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const a = Number(match[4]);

  const clean = bgHex.replace('#', '');
  const bgR = parseInt(clean.slice(0, 2), 16);
  const bgG = parseInt(clean.slice(2, 4), 16);
  const bgB = parseInt(clean.slice(4, 6), 16);

  const outR = Math.round(r * a + bgR * (1 - a));
  const outG = Math.round(g * a + bgG * (1 - a));
  const outB = Math.round(b * a + bgB * (1 - a));

  return `#${outR.toString(16).padStart(2, '0')}${outG
    .toString(16)
    .padStart(2, '0')}${outB.toString(16).padStart(2, '0')}`;
}

test('resolveSkyTheme guarantees WCAG contrast across all sunElevation (-1..1, step 0.05) x 15 conditions', () => {
  const inkTokens = [
    '--ink-umber',
    '--ink-walnut',
    '--ink-pencil',
    '--ink-accent',
    '--ink-sky',
  ] as const;
  const bannerTokens = [
    '--banner-sky',
    '--banner-warn',
    '--banner-err',
    '--banner-ok',
  ] as const;

  let checkedCombos = 0;
  for (let i = -20; i <= 20; i += 1) {
    const elev = Math.round(i * 0.05 * 100) / 100;
    for (const condition of ALL_WATERCOLOR_CONDITIONS) {
      checkedCombos += 1;
      const scene = makeScene(elev, condition);
      const { vars, key } = resolveSkyTheme(scene, condition);

      assert.ok(key.length > 0);
      for (const expectedVar of SKY_THEME_VAR_NAMES) {
        assert.ok(
          typeof vars[expectedVar] === 'string' && vars[expectedVar].length > 0,
          `Missing var ${expectedVar} at elev=${elev}, cond=${condition}`
        );
      }

      const paperBg = vars['--paper-ivory'];
      for (const token of inkTokens) {
        const ratio = wcagContrastRatio(vars[token], paperBg);
        assert.ok(
          ratio >= 4.5,
          `Contrast below 4.5 (${ratio.toFixed(3)}) for ${token}=${vars[token]} on ${paperBg} at elev=${elev}, cond=${condition}`
        );
      }

      for (const bannerVar of bannerTokens) {
        const bannerBg = compositeRgbaOverHex(vars[bannerVar], paperBg);
        const umberRatio = wcagContrastRatio(vars['--ink-umber'], bannerBg);
        const walnutRatio = wcagContrastRatio(vars['--ink-walnut'], bannerBg);
        assert.ok(
          umberRatio >= 4.5,
          `Banner umber contrast below 4.5 (${umberRatio.toFixed(3)}) on ${bannerVar}=${vars[bannerVar]} composited=${bannerBg} at elev=${elev}, cond=${condition}`
        );
        assert.ok(
          walnutRatio >= 4.5,
          `Banner walnut contrast below 4.5 (${walnutRatio.toFixed(3)}) on ${bannerVar}=${vars[bannerVar]} composited=${bannerBg} at elev=${elev}, cond=${condition}`
        );
      }

      const ruleRatio = wcagContrastRatio(vars['--rule-pencil'], paperBg);
      assert.ok(
        ruleRatio >= 3.0,
        `Rule contrast below 3.0 (${ruleRatio.toFixed(3)}) on ${paperBg} at elev=${elev}, cond=${condition}`
      );
    }
  }

  assert.equal(checkedCombos, 41 * 15);
});

test('condition offsets modulate accents and tints without changing base ink lightness', () => {
  const testElevations = [-0.45, 0.02, 0.45];

  for (const elev of testElevations) {
    const baseline = resolveSkyTheme(makeScene(elev, 'partlyCloudy'), 'partlyCloudy');
    const clearTheme = resolveSkyTheme(makeScene(elev, 'clear'), 'clear');
    const stormTheme = resolveSkyTheme(makeScene(elev, 'thunderstorms'), 'thunderstorms');
    const snowTheme = resolveSkyTheme(makeScene(elev, 'snow'), 'snow');
    const fogTheme = resolveSkyTheme(makeScene(elev, 'fog'), 'fog');

    for (const condTheme of [clearTheme, stormTheme, snowTheme, fogTheme]) {
      assert.equal(condTheme.vars['--paper-ivory'], baseline.vars['--paper-ivory']);
      assert.equal(condTheme.vars['--ink-umber'], baseline.vars['--ink-umber']);
      assert.equal(condTheme.vars['--ink-walnut'], baseline.vars['--ink-walnut']);
      assert.equal(condTheme.vars['--ink-pencil'], baseline.vars['--ink-pencil']);
    }

    // Rain/storm shifts accents/tints cooler (lower OKLab b), clear shifts warmer (higher OKLab b)
    const baseSkyLab = hexToOklab(baseline.vars['--ink-sky']);
    const stormSkyLab = hexToOklab(stormTheme.vars['--ink-sky']);
    const clearSkyLab = hexToOklab(clearTheme.vars['--ink-sky']);
    assert.ok(stormSkyLab.b < baseSkyLab.b, 'Storm should cool sky accent');
    assert.ok(clearSkyLab.b > baseSkyLab.b, 'Clear should warm sky accent');

    // Snow & fog lower accent chroma without altering base text lightness
    const baseAccentLab = hexToOklab(baseline.vars['--ink-accent']);
    const snowAccentLab = hexToOklab(snowTheme.vars['--ink-accent']);
    const baseChroma = Math.hypot(baseAccentLab.a, baseAccentLab.b);
    const snowChroma = Math.hypot(snowAccentLab.a, snowAccentLab.b);
    assert.ok(snowChroma < baseChroma, 'Snow should desaturate accent chroma');

    // Tints differ between weather moods
    assert.notEqual(stormTheme.vars['--window-tint'], clearTheme.vars['--window-tint']);
    assert.notEqual(snowTheme.vars['--banner-sky'], stormTheme.vars['--banner-sky']);
  }
});

test('ensureContrastOklab preserves passing colors and corrects failing colors across poles', () => {
  assert.equal(ensureContrastOklab('#2F2721', '#FBF8F1', 4.5), '#2F2721');

  const fixedLightBg = ensureContrastOklab('#C9B9A6', '#FBF8F1', 4.5);
  assert.ok(wcagContrastRatio(fixedLightBg, '#FBF8F1') >= 4.5);

  const fixedDarkBg = ensureContrastOklab('#4B433B', '#2B2622', 4.5);
  assert.ok(wcagContrastRatio(fixedDarkBg, '#2B2622') >= 4.5);

  // Mid-gray twilight crossover still resolves to >= 4.5
  const fixedMidBg = ensureContrastOklab('#777777', '#767676', 4.5);
  assert.ok(wcagContrastRatio(fixedMidBg, '#767676') >= 4.5);
});

test('createThemeController enforces >= 0.02 sunElevation hysteresis, condition change, and 60s rate limit', () => {
  let nowMs = 1_000_000;
  const controller = createThemeController({ now: () => nowMs });

  // 1. Initial call always emits
  const first = controller.update(makeScene(0.0, 'clear'), 'clear');
  assert.ok(first !== null);
  assert.equal(controller.getCurrent(), first);

  // 2. Small elevation change (< 0.02) even after 60s does not emit
  nowMs += 65_000;
  assert.equal(controller.update(makeScene(0.015, 'clear'), 'clear'), null);

  // 3. Large elevation change (>= 0.02) after >= 60s DOES emit
  const second = controller.update(makeScene(0.025, 'clear'), 'clear');
  assert.ok(second !== null);
  assert.notEqual(second.key, first.key);

  // 4. Inside 60s cooldown, neither large elevation move nor condition change emits
  nowMs += 30_000;
  assert.equal(controller.update(makeScene(0.45, 'clear'), 'clear'), null);
  assert.equal(controller.update(makeScene(0.025, 'heavyRain'), 'heavyRain'), null);

  // 5. Once 60s elapses, condition change emits even if elevation stayed identical
  nowMs += 30_000;
  const third = controller.update(makeScene(0.025, 'heavyRain'), 'heavyRain');
  assert.ok(third !== null);
  assert.notEqual(third.key, second.key);

  // 6. Reset clears hysteresis state so next update emits immediately
  controller.reset();
  assert.equal(controller.getCurrent(), null);
  assert.ok(controller.update(makeScene(0.025, 'heavyRain'), 'heavyRain') !== null);
});
