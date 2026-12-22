// dashboard.js — LevelEdge Reporting & Progress Analytics Engine

let chartInstance = null;
let cachedCasts = [];
let cachedMallets = [];
let activeChartTab = 'distance';
let listenersBound = false;

export function clearDashboardData() {
    cachedCasts = [];
    if (chartInstance) {
        chartInstance.destroy();
        chartInstance = null;
    }
    document.getElementById('performance-dashboard')?.classList.add('hidden');
}

export function updateDashboardData(casts, playerMallets = []) {
    cachedCasts = Array.isArray(casts) ? casts : [];
    cachedMallets = Array.isArray(playerMallets) ? playerMallets : [];

    bindDashboardListeners();
    populateMalletFilter();
    renderDashboard();
}

function bindDashboardListeners() {
    if (listenersBound) return;
    listenersBound = true;

    ['dashFilterMode', 'dashFilterWindow', 'dashFilterMallet', 'dashChartMetric'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('change', () => renderDashboard());
    });

    document.querySelectorAll('.dash-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.getAttribute('data-chart');
            if (!tab || tab === activeChartTab) return;
            activeChartTab = tab;
            document.querySelectorAll('.dash-tab-btn').forEach(b => {
                b.classList.toggle('active', b === btn);
            });
            renderDashboard();
        });
    });

    // Re-render colors cleanly if user toggles Light/Dark theme
    const themeChk = document.getElementById('darkThemeCheck');
    if (themeChk) {
        themeChk.addEventListener('change', () => {
            if (cachedCasts.length > 0) setTimeout(() => renderDashboard(), 20);
        });
    }
}

function populateMalletFilter() {
    const sel = document.getElementById('dashFilterMallet');
    if (!sel) return;
    const prevVal = sel.value || 'all';

    const malletNames = new Map();
    cachedMallets.forEach(pm => {
        if (pm.mallet?.id) malletNames.set(pm.mallet.id, pm.mallet.name || pm.mallet.ble_name || 'Mallet');
    });
    cachedCasts.forEach(c => {
        if (c.mallet_id && !malletNames.has(c.mallet_id)) {
            malletNames.set(c.mallet_id, `Mallet (${String(c.mallet_id).slice(0, 6)})`);
        }
    });

    sel.innerHTML = '<option value="all">All Mallets</option>';
    malletNames.forEach((name, id) => {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = name;
        sel.appendChild(opt);
    });

    sel.value = malletNames.has(prevVal) ? prevVal : 'all';
}

// ============================================================================
// MATH & STATISTICAL HELPERS
// ============================================================================
function getRowLaunchRads(c) {
    if (c.true_launch_rads !== null && c.true_launch_rads !== undefined && !isNaN(c.true_launch_rads)) {
        return Number(c.true_launch_rads);
    }
    if (c.true_launch_deg !== null && c.true_launch_deg !== undefined && !isNaN(c.true_launch_deg)) {
        return Number(c.true_launch_deg) * (Math.PI / 180.0);
    }
    if (c.plane_twist !== null && c.plane_twist !== undefined && !isNaN(c.plane_twist)) {
        const faceRads = Number(c.plane_twist) * (Math.PI / 180.0);
        const pathRads = Number(c.path_angle_rads) || 0;
        return (0.80 * faceRads) + (0.20 * pathRads);
    }
    return null;
}

function getRowLaunchDeg(c) {
    const rads = getRowLaunchRads(c);
    return rads !== null ? rads * (180.0 / Math.PI) : null;
}

function mean(arr) {
    if (!arr.length) return null;
    return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function median(arr) {
    if (!arr.length) return null;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function stdDev(arr) {
    if (arr.length < 2) return null;
    const m = mean(arr);
    const variance = arr.reduce((s, v) => s + (v - m) * (v - m), 0) / (arr.length - 1);
    return Math.sqrt(variance);
}

function percentile(sortedAsc, p) {
    if (!sortedAsc.length) return null;
    if (sortedAsc.length === 1) return sortedAsc[0];
    const idx = p * (sortedAsc.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sortedAsc[lo];
    return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

// 80% Reliable Roquet Range (m): distance where 4 of 5 shots stay within the 9.2 cm corridor
function computeMRD80(rows) {
    const absRads = [];
    rows.forEach(c => {
        if (c.is_whiff) {
            absRads.push(Math.PI / 4); // Count mishits as misses
            return;
        }
        const r = getRowLaunchRads(c);
        if (r !== null) absRads.push(Math.abs(r));
    });
    if (absRads.length < 3) return null;
    absRads.sort((a, b) => a - b);
    const p80 = percentile(absRads, 0.80);
    const sinP80 = Math.sin(p80);
    if (sinP80 < 0.00263) return 35.0;
    return Math.min(35.0, 0.092 / sinP80);
}

function getThemeColors() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return {
        text: isDark ? '#94a3b8' : '#64748b',
        grid: isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(100, 116, 139, 0.14)',
        accent: isDark ? '#38bdf8' : '#0284c7'
    };
}

function setInsight(html) {
    const el = document.getElementById('dash-chart-insight');
    if (el) el.innerHTML = html;
}

// ============================================================================
// FILTERING & KPI STRIP
// ============================================================================
function getFilteredSlices() {
    const mode = document.getElementById('dashFilterMode')?.value || 'strikes';
    const win = document.getElementById('dashFilterWindow')?.value || '100';
    const malletId = document.getElementById('dashFilterMallet')?.value || 'all';

    // Base slice filtered by mallet only (needed for Flinch chart pairing)
    const malletRows = cachedCasts.filter(c => malletId === 'all' || c.mallet_id === malletId);

    // Apply window (newest first in cachedCasts)
    let windowRows = malletRows;
    let priorWindowRows = [];

    if (win === '25' || win === '100') {
        const limitSwings = parseInt(win, 10);
        const allSwingIds = [...new Set(malletRows.map(c => c.swing_id).filter(Boolean))];
        const currentSet = new Set(allSwingIds.slice(0, limitSwings));
        const priorSet = new Set(allSwingIds.slice(limitSwings, limitSwings * 2));
        windowRows = malletRows.filter(c => currentSet.has(c.swing_id));
        priorWindowRows = malletRows.filter(c => priorSet.has(c.swing_id));
    } else if (win === '7d' || win === '30d') {
        const days = win === '7d' ? 7 : 30;
        const ms = days * 24 * 60 * 60 * 1000;
        const now = Date.now();
        windowRows = malletRows.filter(c => c.timestamp && new Date(c.timestamp).getTime() >= (now - ms));
        priorWindowRows = malletRows.filter(c => {
            if (!c.timestamp) return false;
            const t = new Date(c.timestamp).getTime();
            return t < (now - ms) && t >= (now - 2 * ms);
        });
    }

    const applyMode = (arr) => {
        if (mode === 'strikes') return arr.filter(c => !!c.is_strike);
        if (mode === 'casts') return arr.filter(c => !c.is_strike);
        return arr;
    };

    const rows = applyMode(windowRows);
    let priorRows = applyMode(priorWindowRows);

    // Fallback delta comparison: newer half vs older half if no prior window exists
    if (priorRows.length < 5 && rows.length >= 10) {
        const half = Math.floor(rows.length / 2);
        priorRows = rows.slice(half);
    }

    const modeLabel = mode === 'strikes' ? 'strikes' : (mode === 'casts' ? 'casts' : 'passes');
    return { rows, priorRows, windowRows, mode, modeLabel };
}

function updateKPIStrip(rows, priorRows, mode) {
    // 1. 80% Reliable Roquet Range (MRD) + Delta
    const mrd = computeMRD80(rows);
    const priorMrd = computeMRD80(priorRows);
    const mrdEl = document.getElementById('dash-kpi-mrd');
    const mrdDeltaEl = document.getElementById('dash-kpi-mrd-delta');

    if (mrdEl) mrdEl.innerText = mrd !== null ? (mrd >= 35 ? '35m+' : `${mrd.toFixed(1)} m`) : '--';
    if (mrdDeltaEl) {
        if (mrd !== null && priorMrd !== null) {
            const diff = mrd - priorMrd;
            if (Math.abs(diff) < 0.15) {
                mrdDeltaEl.innerText = 'Steady vs prior';
                mrdDeltaEl.className = 'dash-kpi-sub text-muted';
            } else {
                const up = diff > 0;
                mrdDeltaEl.innerText = `${up ? '▲ +' : '▼ '}${diff.toFixed(1)}m vs prior`;
                mrdDeltaEl.className = `dash-kpi-sub ${up ? 'text-success' : 'text-danger'}`;
            }
        } else {
            mrdDeltaEl.innerText = 'Need 3+ shots';
            mrdDeltaEl.className = 'dash-kpi-sub text-muted';
        }
    }

    // 2. Launch Bias ± SD
    const launchDegs = rows
        .filter(c => !c.is_whiff)
        .map(getRowLaunchDeg)
        .filter(v => v !== null);
    const biasEl = document.getElementById('dash-kpi-bias');
    const sdEl = document.getElementById('dash-kpi-sd');

    if (launchDegs.length > 0) {
        const mu = mean(launchDegs);
        const sd = stdDev(launchDegs);
        const muClean = Math.abs(mu) < 0.05 ? 0 : mu;
        if (biasEl) {
            biasEl.innerText = sd !== null
                ? `${muClean > 0 ? '+' : ''}${muClean.toFixed(1)}° ±${sd.toFixed(1)}°`
                : `${muClean > 0 ? '+' : ''}${muClean.toFixed(1)}°`;
        }
        if (sdEl) {
            const dirTxt = Math.abs(mu) < 0.12 ? 'Centered' : (mu > 0 ? `Pull ${Math.abs(mu).toFixed(1)}° L` : `Push ${Math.abs(mu).toFixed(1)}° R`);
            sdEl.innerText = dirTxt;
        }
    } else {
        if (biasEl) biasEl.innerText = '--';
        if (sdEl) sdEl.innerText = 'No launch data';
    }

    // 3. Sweet-Spot Rate & Grip Stability (°/mm recoil)
    let ssTotal = 0, ssHits = 0;
    const gripRatios = [];
    const pathDevs = [];

    rows.forEach(c => {
        const ssMm = (Number(c.sweet_spot_cm) || 1.5) * 10.0;
        if (c.is_strike && c.off_center_mm !== null && c.off_center_mm !== undefined) {
            ssTotal++;
            if (Math.abs(c.off_center_mm) <= ssMm) ssHits++;
            if (Math.abs(c.off_center_mm) >= 2.0 && c.deflection_deg !== null && c.deflection_deg !== undefined) {
                gripRatios.push(Math.abs(c.deflection_deg) / Math.abs(c.off_center_mm));
            }
        } else if (!c.is_strike && c.path_dev_cm !== null && c.path_dev_cm !== undefined) {
            ssTotal++;
            if (Math.abs(c.path_dev_cm) * 10.0 <= ssMm) ssHits++;
            pathDevs.push(Math.abs(c.path_dev_cm));
        }
    });

    const sweetEl = document.getElementById('dash-kpi-sweet');
    const gripEl = document.getElementById('dash-kpi-grip');
    if (sweetEl) sweetEl.innerText = ssTotal > 0 ? `${Math.round((ssHits / ssTotal) * 100)}%` : '--';
    if (gripEl) {
        if (gripRatios.length > 0) {
            gripEl.innerText = `Deflection: ${mean(gripRatios).toFixed(2)}°/mm`;
        } else if (pathDevs.length > 0) {
            gripEl.innerText = `Avg Path: ${mean(pathDevs).toFixed(1)} cm`;
        } else {
            gripEl.innerText = mode === 'strikes' ? 'Deflection: --' : 'Path: --';
        }
    }

    // 4. Pendulum Purity (Median |Accel %| & Avg PΔ)
    const accels = rows.map(c => c.accel_pct).filter(v => v !== null && v !== undefined && !isNaN(v)).map(Number);
    const pDeltas = rows.map(c => c.p_delta).filter(v => v !== null && v !== undefined && !isNaN(v)).map(Number);

    const accelEl = document.getElementById('dash-kpi-accel');
    const pDeltaEl = document.getElementById('dash-kpi-pdelta');

    if (accels.length > 0) {
        const medAbs = median(accels.map(Math.abs));
        const medSigned = median(accels);
        const tendency = Math.abs(medSigned) < 3 ? 'Pure' : (medSigned > 0 ? 'Push' : 'Decel');
        if (accelEl) accelEl.innerText = `±${Math.round(medAbs)}%`;
        if (pDeltaEl) {
            const pStr = pDeltas.length > 0 ? `PΔ ${mean(pDeltas) >= 0 ? '+' : ''}${Math.round(mean(pDeltas))}cm` : tendency;
            pDeltaEl.innerText = `${tendency} • ${pStr}`;
        }
    } else {
        if (accelEl) accelEl.innerText = '--';
        if (pDeltaEl) pDeltaEl.innerText = pDeltas.length > 0 ? `Avg PΔ: ${Math.round(mean(pDeltas))} cm` : 'No accel data';
    }
}

// ============================================================================
// MAIN RENDER DISPATCHER
// ============================================================================
function renderDashboard() {
    const dashEl = document.getElementById('performance-dashboard');
    if (!dashEl) return;

    const { rows, priorRows, windowRows, mode, modeLabel } = getFilteredSlices();

    const countEl = document.getElementById('dash-sample-count');
    if (countEl) countEl.innerText = `${rows.length} ${modeLabel}`;

    const distMetricRow = document.getElementById('dash-dist-metric-row');
    if (distMetricRow) distMetricRow.classList.toggle('hidden', activeChartTab !== 'distance');

    updateKPIStrip(rows, priorRows, mode);
    dashEl.classList.remove('hidden');

    if (!window.Chart) return;
    const ctx = document.getElementById('performanceChart');
    if (!ctx) return;

    if (chartInstance) {
        chartInstance.destroy();
        chartInstance = null;
    }

    const colors = getThemeColors();

    switch (activeChartTab) {
        case 'speed':
            renderAccuracyVsSpeedChart(ctx, rows, colors);
            break;
        case 'trend':
            renderLongitudinalTrendChart(ctx, rows, colors);
            break;
        case 'misses':
            renderErrorAttributionChart(ctx, rows, colors);
            break;
        case 'flinch':
            renderFlinchChart(ctx, windowRows, colors);
            break;
        case 'distance':
        default:
            renderDistanceAccuracyChart(ctx, rows, modeLabel, colors);
            break;
    }
}

// ============================================================================
// CHART 1: ROQUET PROBABILITY / ACTUAL HIT % BY DISTANCE
// ============================================================================
function renderDistanceAccuracyChart(ctx, rows, modeLabel, colors) {
    const chartMetric = document.getElementById('dashChartMetric')?.value || 'prob';
    let labels = [];
    let accuracyData = [];
    let attemptsList = [];
    let hitsList = [];
    let xTitle = 'Distance (9.2cm Corridor)';
    let yTitle = 'Roquet Prob. (%)';

    if (chartMetric === 'actual') {
        const targetMap = new Map();
        rows.forEach(c => {
            if (c.target_dist_m === null || c.target_dist_m === undefined || isNaN(c.target_dist_m)) return;
            const dKey = Number(parseFloat(c.target_dist_m).toFixed(1));
            if (!targetMap.has(dKey)) targetMap.set(dKey, { attempts: 0, hits: 0 });
            const bucket = targetMap.get(dKey);
            bucket.attempts++;

            const launchRads = getRowLaunchRads(c);
            let isHit = false;
            if (!c.is_whiff && launchRads !== null && c.est_dist_m !== null && c.est_dist_m !== undefined) {
                isHit = Math.abs((dKey * 100.0) * Math.sin(launchRads)) <= 9.2 && c.est_dist_m >= dKey;
            } else {
                isHit = !!c.is_hit;
            }
            if (isHit) bucket.hits++;
        });

        const sortedDists = [...targetMap.keys()].sort((a, b) => a - b);
        labels = sortedDists.map(d => `${d}m`);
        attemptsList = sortedDists.map(d => targetMap.get(d).attempts);
        hitsList = sortedDists.map(d => targetMap.get(d).hits);
        accuracyData = sortedDists.map((d, i) => attemptsList[i] > 0 ? (hitsList[i] / attemptsList[i]) * 100 : 0);
        xTitle = 'Selected Target Distance';
        yTitle = 'Actual Hit Rate (%)';

        if (sortedDists.length === 0) {
            setInsight('No target-distance attempts recorded in this filter.');
        } else {
            const totHits = hitsList.reduce((a, b) => a + b, 0);
            const totAtt = attemptsList.reduce((a, b) => a + b, 0);
            setInsight(`Actual hit rate across selected targets: <strong>${Math.round((totHits / totAtt) * 100)}%</strong> (${totHits}/${totAtt}).`);
        }
    } else {
        const distanceBuckets = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20];
        const evaluated = rows.filter(c => c.is_whiff || getRowLaunchRads(c) !== null || (c.true_acc_range !== null && c.true_acc_range !== undefined));
        const total = evaluated.length;

        labels = distanceBuckets.map(d => `${d}m`);
        attemptsList = distanceBuckets.map(() => total);
        hitsList = distanceBuckets.map(d => {
            let hits = 0;
            evaluated.forEach(c => {
                if (c.is_whiff) return;
                const launchRads = getRowLaunchRads(c);
                if (launchRads !== null) {
                    if (Math.abs((d * 100.0) * Math.sin(launchRads)) <= 9.2) hits++;
                } else if (c.true_acc_range >= d) {
                    hits++;
                }
            });
            return hits;
        });
        accuracyData = distanceBuckets.map((d, i) => total > 0 ? (hitsList[i] / total) * 100 : 0);

        if (total === 0) {
            setInsight('Record strikes to see your roquet probability curve.');
        } else {
            let max80 = 0;
            distanceBuckets.forEach((d, i) => { if (accuracyData[i] >= 80) max80 = d; });
            setInsight(max80 > 0
                ? `You maintain <strong>≥80% accuracy out to ${max80}m</strong> (10m rate: <strong>${Math.round(accuracyData[4])}%</strong>).`
                : `10m theoretical roquet rate: <strong>${Math.round(accuracyData[4])}%</strong> across ${total} ${modeLabel}.`);
        }
    }

    chartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels,
            datasets: [{
                label: yTitle,
                data: accuracyData,
                backgroundColor: chartMetric === 'actual' ? 'rgba(16, 185, 129, 0.45)' : 'rgba(56, 189, 248, 0.45)',
                borderColor: chartMetric === 'actual' ? '#10b981' : colors.accent,
                borderWidth: 1,
                borderRadius: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    min: 0, max: 100,
                    title: { display: true, text: yTitle, color: colors.text, font: { size: 10 } },
                    ticks: { color: colors.text, font: { size: 10 } },
                    grid: { color: colors.grid }
                },
                x: {
                    title: { display: true, text: xTitle, color: colors.text, font: { size: 10 } },
                    ticks: { color: colors.text, font: { size: 10 } },
                    grid: { display: false }
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (context) => {
                            const i = context.dataIndex;
                            return `${hitsList[i]} hits / ${attemptsList[i]} ${modeLabel} (${context.parsed.y.toFixed(0)}%)`;
                        }
                    }
                }
            }
        }
    });
}

// ============================================================================
// CHART 2: ACCURACY VS. SPEED (SCATTER + BINNED TREND LINE)
// ============================================================================
function renderAccuracyVsSpeedChart(ctx, rows, colors) {
    const pts = [];
    rows.forEach(c => {
        if (c.is_whiff) return;
        const deg = getRowLaunchDeg(c);
        const speedKph = (c.speed_mps !== null && c.speed_mps !== undefined) ? Number(c.speed_mps) * 3.6 : null;
        if (deg === null || speedKph === null || speedKph < 1.0) return;
        pts.push({
            x: Number(speedKph.toFixed(1)),
            y: Number(Math.abs(deg).toFixed(2)),
            signedDeg: Number(deg.toFixed(1)),
            estDist: c.est_dist_m !== null && c.est_dist_m !== undefined ? Math.round(c.est_dist_m) : null
        });
    });

    if (pts.length < 3) {
        setInsight('Need at least 3 shots with speed & launch data to plot Accuracy vs. Speed.');
    }

    // Build 2.5 kph binned mean error trend line
    const binSize = 2.5;
    const bins = new Map();
    pts.forEach(p => {
        const bKey = Math.floor(p.x / binSize) * binSize;
        if (!bins.has(bKey)) bins.set(bKey, { xs: [], ys: [] });
        bins.get(bKey).xs.push(p.x);
        bins.get(bKey).ys.push(p.y);
    });

    const trendPts = [...bins.entries()]
        .filter(([, b]) => b.ys.length >= 2)
        .sort((a, b) => a[0] - b[0])
        .map(([, b]) => ({
            x: Number(mean(b.xs).toFixed(1)),
            y: Number(mean(b.ys).toFixed(2)),
            count: b.ys.length
        }));

    if (pts.length >= 6) {
        const sortedBySpeed = [...pts].sort((a, b) => a.x - b.x);
        const third = Math.max(2, Math.floor(sortedBySpeed.length / 3));
        const softErr = mean(sortedBySpeed.slice(0, third).map(p => p.y));
        const hardErr = mean(sortedBySpeed.slice(-third).map(p => p.y));
        const softMax = sortedBySpeed[third - 1].x;
        const hardMin = sortedBySpeed[sortedBySpeed.length - third].x;
        const delta = hardErr - softErr;

        if (delta > 0.25) {
            setInsight(`Spread widens at power: <strong>±${softErr.toFixed(1)}°</strong> (&lt;${softMax.toFixed(0)} kph) vs. <strong>±${hardErr.toFixed(1)}°</strong> (&gt;${hardMin.toFixed(0)} kph).`);
        } else if (delta < -0.25) {
            setInsight(`Smoother at pace: <strong>±${hardErr.toFixed(1)}°</strong> (&gt;${hardMin.toFixed(0)} kph) vs. <strong>±${softErr.toFixed(1)}°</strong> on soft shots.`);
        } else {
            setInsight(`Consistent accuracy across speeds: <strong>±${softErr.toFixed(1)}°</strong> soft vs. <strong>±${hardErr.toFixed(1)}°</strong> hard.`);
        }
    } else if (pts.length >= 3) {
        setInsight(`Avg error <strong>±${mean(pts.map(p => p.y)).toFixed(1)}°</strong> across ${pts.length} shots (record 6+ for soft vs. hard comparison).`);
    }

    const ptColors = pts.map(p => p.y <= 0.5 ? 'rgba(16, 185, 129, 0.75)' : (p.y <= 1.0 ? 'rgba(245, 158, 11, 0.75)' : 'rgba(239, 68, 68, 0.75)'));

    chartInstance = new Chart(ctx, {
        type: 'scatter',
        data: {
            datasets: [
                {
                    label: 'Shots',
                    data: pts,
                    backgroundColor: ptColors,
                    pointRadius: 4,
                    pointHoverRadius: 6
                },
                {
                    label: 'Avg Error Trend',
                    type: 'line',
                    data: trendPts,
                    borderColor: colors.accent,
                    backgroundColor: 'transparent',
                    borderWidth: 2,
                    tension: 0.3,
                    pointRadius: 3,
                    pointBackgroundColor: colors.accent
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    type: 'linear',
                    title: { display: true, text: 'Mallet Speed (kph)', color: colors.text, font: { size: 10 } },
                    ticks: { color: colors.text, font: { size: 10 } },
                    grid: { color: colors.grid }
                },
                y: {
                    min: 0,
                    title: { display: true, text: '|Launch Error| (°)', color: colors.text, font: { size: 10 } },
                    ticks: { color: colors.text, font: { size: 10 } },
                    grid: { color: colors.grid }
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (context) => {
                            const raw = context.raw;
                            if (context.datasetIndex === 1) {
                                return `Avg (${raw.count} shots) @ ${raw.x} kph: ±${raw.y.toFixed(2)}°`;
                            }
                            const distTxt = raw.estDist !== null ? ` (~${raw.estDist}m)` : '';
                            return `${raw.x} kph${distTxt} • Launch: ${raw.signedDeg > 0 ? '+' : ''}${raw.signedDeg}°`;
                        }
                    }
                }
            }
        }
    });
}

// ============================================================================
// CHART 3: LONGITUDINAL PROGRESS (ROLLING 80% MRD & LAUNCH SD)
// ============================================================================
function renderLongitudinalTrendChart(ctx, rows, colors) {
    // Sort chronologically (oldest -> newest)
    const chrono = [...rows]
        .filter(c => c.is_whiff || getRowLaunchRads(c) !== null)
        .reverse();

    if (chrono.length < 6) {
        setInsight('Need at least 6 shots in this filter to plot a rolling progress trend.');
        chartInstance = new Chart(ctx, {
            type: 'line',
            data: { labels: [], datasets: [] },
            options: { responsive: true, maintainAspectRatio: false }
        });
        return;
    }

    const winSize = Math.min(12, Math.max(4, Math.floor(chrono.length / 4)));
    const labels = [];
    const mrdSeries = [];
    const sdSeries = [];

    for (let i = winSize - 1; i < chrono.length; i++) {
        const slice = chrono.slice(i - winSize + 1, i + 1);
        const mrd = computeMRD80(slice);
        const degs = slice.filter(c => !c.is_whiff).map(getRowLaunchDeg).filter(v => v !== null);
        const sd = stdDev(degs);

        const dt = chrono[i].timestamp ? new Date(chrono[i].timestamp) : null;
        labels.push(dt ? dt.toLocaleDateString([], { month: 'short', day: 'numeric' }) : `#${i + 1}`);
        mrdSeries.push(mrd !== null ? Number(mrd.toFixed(1)) : null);
        sdSeries.push(sd !== null ? Number(sd.toFixed(2)) : null);
    }

    const firstMrd = mrdSeries.find(v => v !== null);
    const lastMrd = [...mrdSeries].reverse().find(v => v !== null);
    if (firstMrd !== null && lastMrd !== null) {
        const delta = lastMrd - firstMrd;
        const sign = delta >= 0 ? '+' : '';
        setInsight(`Rolling ${winSize}-shot <strong>Max Reliable Distance (MRD)</strong> moved from <strong>${firstMrd.toFixed(1)}m → ${lastMrd.toFixed(1)}m</strong> (${sign}${delta.toFixed(1)}m).`);
    }

    chartInstance = new Chart(ctx, {
        type: 'line',
        data: {
            labels,
            datasets: [
                {
                    label: 'Max Reliable Distance (MRD)',
                    data: mrdSeries,
                    yAxisID: 'y',
                    borderColor: colors.accent,
                    backgroundColor: 'rgba(56, 189, 248, 0.15)',
                    fill: true,
                    borderWidth: 2,
                    tension: 0.3,
                    pointRadius: 2
                },
                {
                    label: 'Consistency (SD °)',
                    data: sdSeries,
                    yAxisID: 'y1',
                    borderColor: '#f59e0b',
                    borderDash: [4, 3],
                    backgroundColor: 'transparent',
                    borderWidth: 1.8,
                    tension: 0.3,
                    pointRadius: 1.5
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            scales: {
                x: {
                    ticks: { color: colors.text, font: { size: 9 }, maxTicksLimit: 6 },
                    grid: { display: false }
                },
                y: {
                    type: 'linear',
                    position: 'left',
                    min: 0,
                    title: { display: true, text: 'Max Reliable Dist. (m)', color: colors.accent, font: { size: 10 } },
                    ticks: { color: colors.text, font: { size: 10 } },
                    grid: { color: colors.grid }
                },
                y1: {
                    type: 'linear',
                    position: 'right',
                    min: 0,
                    title: { display: true, text: 'Std. Deviation (°)', color: '#f59e0b', font: { size: 10 } },
                    ticks: { color: colors.text, font: { size: 10 } },
                    grid: { drawOnChartArea: false }
                }
            },
            plugins: {
                legend: {
                    display: true,
                    labels: { color: colors.text, boxWidth: 10, font: { size: 10 } }
                }
            }
        }
    });
}

// ============================================================================
// CHART 4: "WHY AM I MISSING?" ERROR ATTRIBUTION
// Physics: trueLaunch = 0.80 * face + 0.20 * path + 0.40 * deflection
// ============================================================================
function renderErrorAttributionChart(ctx, rows, colors) {
    const faceAbs = [], pathAbs = [], recoilAbs = [];
    const faceSigned = [], pathSigned = [], recoilSigned = [];

    rows.forEach(c => {
        if (c.is_whiff) return;
        if (c.plane_twist !== null && c.plane_twist !== undefined && !isNaN(c.plane_twist)) {
            const fc = 0.80 * Number(c.plane_twist);
            faceAbs.push(Math.abs(fc));
            faceSigned.push(fc);
        }
        if (c.path_angle_rads !== null && c.path_angle_rads !== undefined && !isNaN(c.path_angle_rads)) {
            const pc = 0.20 * (Number(c.path_angle_rads) * 180.0 / Math.PI);
            pathAbs.push(Math.abs(pc));
            pathSigned.push(pc);
        }
        if (c.is_strike && c.deflection_deg !== null && c.deflection_deg !== undefined && !isNaN(c.deflection_deg)) {
            const rc = 0.40 * Number(c.deflection_deg);
            recoilAbs.push(Math.abs(rc));
            recoilSigned.push(rc);
        }
    });

    const avgFace = mean(faceAbs) ?? 0;
    const avgRecoil = mean(recoilAbs) ?? 0;
    const avgPath = mean(pathAbs) ?? 0;
    const total = avgFace + avgRecoil + avgPath;

    if (total <= 0.001) {
        setInsight('Not enough launch-angle breakdown data in this filter yet.');
        return;
    }

    const pctFace = Math.round((avgFace / total) * 100);
    const pctRecoil = Math.round((avgRecoil / total) * 100);
    const pctPath = Math.max(0, 100 - pctFace - pctRecoil);

    const items = [
        { name: 'Face Angle', avg: avgFace, pct: pctFace, signed: mean(faceSigned) ?? 0 },
        { name: 'Deflection', avg: avgRecoil, pct: pctRecoil, signed: mean(recoilSigned) ?? 0 },
        { name: 'Swing Path', avg: avgPath, pct: pctPath, signed: mean(pathSigned) ?? 0 }
    ];
    const top = [...items].sort((a, b) => b.avg - a.avg)[0];
    const dirTxt = Math.abs(top.signed) < 0.08 ? 'balanced L/R' : (top.signed > 0 ? 'pulling Left' : 'pushing Right');
    setInsight(`#1 miss driver: <strong>${top.name} (${top.pct}%)</strong> — avg ±${top.avg.toFixed(2)}° launch impact (${dirTxt}).`);

    chartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: [`Face (${pctFace}%)`, `Deflection (${pctRecoil}%)`, `Path (${pctPath}%)`],
            datasets: [{
                label: 'Avg Launch Error (°)',
                data: [Number(avgFace.toFixed(2)), Number(avgRecoil.toFixed(2)), Number(avgPath.toFixed(2))],
                backgroundColor: [
                    'rgba(56, 189, 248, 0.55)',
                    'rgba(245, 158, 11, 0.55)',
                    'rgba(168, 85, 247, 0.55)'
                ],
                borderColor: ['#38bdf8', '#f59e0b', '#a855f7'],
                borderWidth: 1,
                borderRadius: 4
            }]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    min: 0,
                    title: { display: true, text: 'Mean Launch Error Contribution (°)', color: colors.text, font: { size: 10 } },
                    ticks: { color: colors.text, font: { size: 10 } },
                    grid: { color: colors.grid }
                },
                y: {
                    ticks: { color: colors.text, font: { size: 10 } },
                    grid: { display: false }
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (context) => {
                            const item = items[context.dataIndex];
                            return `±${item.avg.toFixed(2)}° launch impact (${item.pct}% of total error)`;
                        }
                    }
                }
            }
        }
    });
}

// ============================================================================
// CHART 5: CAST-TO-STRIKE FLINCH DIAGNOSTIC
// Pairs the final practice cast with the ball strike inside the same swing_id
// ============================================================================
function renderFlinchChart(ctx, windowRows, colors) {
    const bySwing = new Map();
    windowRows.forEach(c => {
        if (!c.swing_id) return;
        if (!bySwing.has(c.swing_id)) bySwing.set(c.swing_id, []);
        bySwing.get(c.swing_id).push(c);
    });

    const castFace = [], strikeFace = [];
    const castLaunch = [], strikeLaunch = [];
    const castLean = [], strikeLean = [];
    const castAccel = [], strikeAccel = [];
    let pairedCount = 0;

    bySwing.forEach(list => {
        list.sort((a, b) => (a.cast_index ?? 0) - (b.cast_index ?? 0));
        const strike = list.find(c => !!c.is_strike);
        const casts = list.filter(c => !c.is_strike);
        if (!strike || casts.length === 0) return;

        const lastCast = casts[casts.length - 1];
        pairedCount++;

        if (lastCast.plane_twist != null && strike.plane_twist != null) {
            castFace.push(Math.abs(lastCast.plane_twist));
            strikeFace.push(Math.abs(strike.plane_twist));
        }
        const cL = getRowLaunchDeg(lastCast);
        const sL = getRowLaunchDeg(strike);
        if (cL !== null && sL !== null && !lastCast.is_whiff && !strike.is_whiff) {
            castLaunch.push(Math.abs(cL));
            strikeLaunch.push(Math.abs(sL));
        }
        if (lastCast.shaft_lean_deg != null && strike.shaft_lean_deg != null) {
            castLean.push(Math.abs(lastCast.shaft_lean_deg));
            strikeLean.push(Math.abs(strike.shaft_lean_deg));
        }
        if (lastCast.accel_pct != null && strike.accel_pct != null) {
            castAccel.push(Number(lastCast.accel_pct));
            strikeAccel.push(Number(strike.accel_pct));
        }
    });

    if (pairedCount < 2) {
        setInsight('Take 2+ swings that include at least one practice cast before striking the ball.');
        chartInstance = new Chart(ctx, {
            type: 'bar',
            data: { labels: [], datasets: [] },
            options: { responsive: true, maintainAspectRatio: false }
        });
        return;
    }

    const castVals = [
        Number((mean(castFace) ?? 0).toFixed(2)),
        Number((mean(castLaunch) ?? 0).toFixed(2)),
        Number((mean(castLean) ?? 0).toFixed(2))
    ];
    const strikeVals = [
        Number((mean(strikeFace) ?? 0).toFixed(2)),
        Number((mean(strikeLaunch) ?? 0).toFixed(2)),
        Number((mean(strikeLean) ?? 0).toFixed(2))
    ];

    const faceFlinch = strikeVals[0] - castVals[0];
    const accelTxt = castAccel.length > 0
        ? ` • Accel: ${mean(castAccel) >= 0 ? '+' : ''}${Math.round(mean(castAccel))}% → ${mean(strikeAccel) >= 0 ? '+' : ''}${Math.round(mean(strikeAccel))}%`
        : '';

    setInsight(`${pairedCount} paired swings: Face ${faceFlinch > 0.15 ? `<strong>widens +${faceFlinch.toFixed(1)}°</strong>` : (faceFlinch < -0.15 ? `<strong>tightens ${faceFlinch.toFixed(1)}°</strong>` : 'stays steady')} on the ball${accelTxt}.`);

    chartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: ['Face Angle', 'Launch Angle (σ)', 'Shaft Lean'],
            datasets: [
                {
                    label: 'Final Cast',
                    data: castVals,
                    backgroundColor: 'rgba(148, 163, 184, 0.45)',
                    borderColor: '#94a3b8',
                    borderWidth: 1,
                    borderRadius: 4
                },
                {
                    label: 'Ball Strike',
                    data: strikeVals,
                    backgroundColor: 'rgba(56, 189, 248, 0.55)',
                    borderColor: colors.accent,
                    borderWidth: 1,
                    borderRadius: 4
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    min: 0,
                    title: { display: true, text: 'Mean Angle (°)', color: colors.text, font: { size: 10 } },
                    ticks: { color: colors.text, font: { size: 10 } },
                    grid: { color: colors.grid }
                },
                x: {
                    ticks: { color: colors.text, font: { size: 10 } },
                    grid: { display: false }
                }
            },
            plugins: {
                legend: {
                    display: true,
                    labels: { color: colors.text, boxWidth: 10, font: { size: 10 } }
                }
            }
        }
    });
}
// ============================================================================
// SHARED SESSION STATS ENGINE (Used by End-of-Session Report Card & AI Coach)
// ============================================================================
export function computeTrainingStats(allRows = []) {
    const rows = Array.isArray(allRows) ? allRows : [];

    // Group rows by swing_id (or fallback key for standalone offline strikes)
    const bySwing = new Map();
    rows.forEach((r, idx) => {
        const key = r.swing_id || (r.strike_epoch ? `ep-${r.strike_epoch}` : `row-${r.timestamp || idx}-${r.cast_index ?? 0}`);
        if (!bySwing.has(key)) bySwing.set(key, []);
        bySwing.get(key).push(r);
    });

    // Counted pass per swing: strike row if struck, otherwise final cast
    const countedPasses = [];
    const castFace = [], strikeFace = [];
    const castLaunch = [], strikeLaunch = [];
    const castLean = [], strikeLean = [];
    const castAccel = [], strikeAccel = [];
    let pairedFlinchCount = 0;

    bySwing.forEach(list => {
        list.sort((a, b) => (a.cast_index ?? 0) - (b.cast_index ?? 0));
        const strike = list.find(c => !!c.is_strike);
        const casts = list.filter(c => !c.is_strike);
        const counted = strike || list[list.length - 1];
        if (counted) countedPasses.push(counted);

        if (strike && casts.length > 0) {
            const lastCast = casts[casts.length - 1];
            pairedFlinchCount++;
            if (lastCast.plane_twist != null && strike.plane_twist != null) {
                castFace.push(Math.abs(Number(lastCast.plane_twist)));
                strikeFace.push(Math.abs(Number(strike.plane_twist)));
            }
            const cL = getRowLaunchDeg(lastCast);
            const sL = getRowLaunchDeg(strike);
            if (cL !== null && sL !== null && !lastCast.is_whiff && !strike.is_whiff) {
                castLaunch.push(Math.abs(cL));
                strikeLaunch.push(Math.abs(sL));
            }
            if (lastCast.shaft_lean_deg != null && strike.shaft_lean_deg != null) {
                castLean.push(Math.abs(Number(lastCast.shaft_lean_deg)));
                strikeLean.push(Math.abs(Number(strike.shaft_lean_deg)));
            }
            if (lastCast.accel_pct != null && strike.accel_pct != null) {
                castAccel.push(Number(lastCast.accel_pct));
                strikeAccel.push(Number(strike.accel_pct));
            }
        }
    });

    const totalSwings = countedPasses.length;
    const strikesOnly = countedPasses.filter(c => !!c.is_strike);
    const strikeCount = strikesOnly.length;
    const offlineStrikeCount = countedPasses.filter(c => !!c.is_offline_backfill).length;
    const faultCount = countedPasses.filter(c => !!(c.fault_detected || c.faultDetected)).length;

    // Target Hit % (overall & bucketed by target_dist_m)
    let hitCount = 0;
    const distBuckets = new Map();
    const targetDists = [];

    countedPasses.forEach(c => {
        if (c.is_hit) hitCount++;
        if (c.target_dist_m != null && !isNaN(c.target_dist_m)) {
            const dKey = Number(parseFloat(c.target_dist_m).toFixed(1));
            targetDists.push(dKey);
            if (!distBuckets.has(dKey)) distBuckets.set(dKey, { distM: dKey, attempts: 0, hits: 0 });
            const b = distBuckets.get(dKey);
            b.attempts++;
            if (c.is_hit) b.hits++;
        }
    });

    const hitPct = totalSwings > 0 ? Math.round((hitCount / totalSwings) * 100) : null;
    const hitRateByDistance = [...distBuckets.values()]
        .sort((a, b) => a.distM - b.distM)
        .map(b => ({ ...b, hitPct: Math.round((b.hits / b.attempts) * 100) }));

    const minDist = targetDists.length ? Math.min(...targetDists) : null;
    const maxDist = targetDists.length ? Math.max(...targetDists) : null;
    const targetDistLabel = minDist === null
        ? '--'
        : (Math.abs(maxDist - minDist) < 0.05 ? `${minDist}m` : `${minDist}–${maxDist}m`);

    // MRD 80% & Launch Bias +/- SD
    const mrd80 = computeMRD80(countedPasses);
    const launchDegs = countedPasses
        .filter(c => !c.is_whiff)
        .map(getRowLaunchDeg)
        .filter(v => v !== null);
    const launchBiasDeg = mean(launchDegs);
    const launchSdDeg = stdDev(launchDegs);

    const absFaceDegs = countedPasses
        .map(c => c.plane_twist)
        .filter(v => v != null && !isNaN(v))
        .map(v => Math.abs(Number(v)));
    const avgAbsFaceDeg = mean(absFaceDegs);

    // Sweet Spot % & Grip Stability (deg/mm)
    let ssTotal = 0, ssHits = 0;
    const gripRatios = [];
    countedPasses.forEach(c => {
        const ssMm = (Number(c.sweet_spot_cm) || 1.5) * 10.0;
        if (c.is_strike && c.off_center_mm != null && !isNaN(c.off_center_mm)) {
            ssTotal++;
            if (Math.abs(Number(c.off_center_mm)) <= ssMm) ssHits++;
            if (Math.abs(Number(c.off_center_mm)) >= 2.0 && c.deflection_deg != null && !isNaN(c.deflection_deg)) {
                gripRatios.push(Math.abs(Number(c.deflection_deg)) / Math.abs(Number(c.off_center_mm)));
            }
        } else if (!c.is_strike && c.path_dev_cm != null && !isNaN(c.path_dev_cm)) {
            ssTotal++;
            if (Math.abs(Number(c.path_dev_cm)) * 10.0 <= ssMm) ssHits++;
        }
    });
    const sweetSpotPct = ssTotal > 0 ? Math.round((ssHits / ssTotal) * 100) : null;
    const gripDeflPerMm = mean(gripRatios);

    // Pendulum Purity (Accel % & P-Delta)
    const accels = countedPasses
        .map(c => c.accel_pct)
        .filter(v => v != null && !isNaN(v))
        .map(Number);
    const pDeltas = countedPasses
        .map(c => c.p_delta)
        .filter(v => v != null && !isNaN(v))
        .map(Number);
    const medianAbsAccelPct = accels.length ? Math.round(median(accels.map(Math.abs))) : null;
    const medianSignedAccelPct = accels.length ? Math.round(median(accels)) : null;
    const avgPDeltaCm = pDeltas.length ? Math.round(mean(pDeltas)) : null;

    // Error Attribution (0.80 * Face + 0.40 * Deflection + 0.20 * Path)
    const attrSource = strikesOnly.length > 0 ? strikesOnly : countedPasses;
    const faceAbs = [], pathAbs = [], recoilAbs = [];
    const faceSigned = [], pathSigned = [], recoilSigned = [];

    attrSource.forEach(c => {
        if (c.is_whiff) return;
        if (c.plane_twist != null && !isNaN(c.plane_twist)) {
            const fc = 0.80 * Number(c.plane_twist);
            faceAbs.push(Math.abs(fc));
            faceSigned.push(fc);
        }
        if (c.path_angle_rads != null && !isNaN(c.path_angle_rads)) {
            const pc = 0.20 * (Number(c.path_angle_rads) * 180.0 / Math.PI);
            pathAbs.push(Math.abs(pc));
            pathSigned.push(pc);
        }
        if (c.is_strike && c.deflection_deg != null && !isNaN(c.deflection_deg)) {
            const rc = 0.40 * Number(c.deflection_deg);
            recoilAbs.push(Math.abs(rc));
            recoilSigned.push(rc);
        }
    });

    const avgFace = mean(faceAbs) ?? 0;
    const avgRecoil = mean(recoilAbs) ?? 0;
    const avgPath = mean(pathAbs) ?? 0;
    const attrTotal = avgFace + avgRecoil + avgPath;

    let attribution = null;
    if (attrTotal > 0.001) {
        const facePct = Math.round((avgFace / attrTotal) * 100);
        const deflectionPct = Math.round((avgRecoil / attrTotal) * 100);
        const pathPct = Math.max(0, 100 - facePct - deflectionPct);
        const items = [
            { name: 'Face Angle', avg: avgFace, pct: facePct, signed: mean(faceSigned) ?? 0 },
            { name: 'Deflection', avg: avgRecoil, pct: deflectionPct, signed: mean(recoilSigned) ?? 0 },
            { name: 'Swing Path', avg: avgPath, pct: pathPct, signed: mean(pathSigned) ?? 0 }
        ];
        const topDriver = [...items].sort((a, b) => b.avg - a.avg)[0];
        attribution = {
            faceAvg: avgFace, facePct, faceSigned: mean(faceSigned) ?? 0,
            deflectionAvg: avgRecoil, deflectionPct, deflectionSigned: mean(recoilSigned) ?? 0,
            pathAvg: avgPath, pathPct, pathSigned: mean(pathSigned) ?? 0,
            topDriver
        };
    }

    // Cast-to-Strike Flinch pairing
    const flinch = pairedFlinchCount >= 1 ? {
        pairedCount: pairedFlinchCount,
        castFace: mean(castFace),
        strikeFace: mean(strikeFace),
        faceDelta: (mean(strikeFace) != null && mean(castFace) != null) ? (mean(strikeFace) - mean(castFace)) : null,
        castLaunch: mean(castLaunch),
        strikeLaunch: mean(strikeLaunch),
        launchDelta: (mean(strikeLaunch) != null && mean(castLaunch) != null) ? (mean(strikeLaunch) - mean(castLaunch)) : null,
        castLean: mean(castLean),
        strikeLean: mean(strikeLean),
        castAccel: mean(castAccel),
        strikeAccel: mean(strikeAccel)
    } : null;

    // Best Strike & Largest Outliers (ranked by |launch error|)
    const scored = countedPasses.map((c, i) => {
        const lDeg = getRowLaunchDeg(c);
        const err = c.is_whiff ? 45.0 : (lDeg !== null ? Math.abs(lDeg) : 99.0);
        return { row: c, index: i, launchDeg: lDeg, absErr: err };
    });

    const validScored = scored.filter(s => s.absErr < 99.0);
    const bestPool = validScored.filter(s => s.row.is_strike && !s.row.is_whiff);
    const bestStrike = (bestPool.length ? bestPool : validScored)
        .sort((a, b) => a.absErr - b.absErr)[0]?.row || null;
    const topOutliers = [...validScored]
        .sort((a, b) => b.absErr - a.absErr)
        .slice(0, 4)
        .map(s => s.row);
    const largestOutlier = topOutliers[0] || null;

    return {
        totalSwings,
        strikeCount,
        offlineStrikeCount,
        faultCount,
        hitCount,
        hitPct,
        hitRateByDistance,
        targetDistRange: { min: minDist, max: maxDist, label: targetDistLabel },
        mrd80,
        launchBiasDeg,
        launchSdDeg,
        avgAbsFaceDeg,
        sweetSpotPct,
        gripDeflPerMm,
        medianAbsAccelPct,
        medianSignedAccelPct,
        avgPDeltaCm,
        attribution,
        flinch,
        bestStrike,
        largestOutlier,
        topOutliers,
        countedPasses
    };
}