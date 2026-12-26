// utils.js

let toastHideTimer = null;
let toastPopoverTimer = null;

export function showToast(text) {
    const el = document.getElementById('toast-notification');
    if (el) {
        clearTimeout(toastHideTimer);
        clearTimeout(toastPopoverTimer);
        el.innerText = text;
        try { el.showPopover(); } catch(e) {}
        el.classList.add('show');
        toastHideTimer = setTimeout(() => {
            el.classList.remove('show');
            toastPopoverTimer = setTimeout(() => { try { el.hidePopover(); } catch(e) {} }, 300);
        }, 3500);
    }
}

export function formatOffset(val) { 
    if (val === null || val === undefined || isNaN(val)) return "--"; 
    return (val >= 0 ? "+" : "") + Math.round(val) + "cm"; 
}

export function buildCastRowHTML(c, castIndex, swingIndex, isCloud = false) {
    let f2t = c.planeTwist !== undefined ? c.planeTwist : c.faceAngle; 
    let dsTwist = c.downswingTwistDeg ?? c.faceToPathDeg ?? null;
    
    let arcStr = c.backArc ? `Arc: ${Math.round(c.backArc)}cm` : `Arc: --`;
    let upTimeStr = c.backswingTime ? `Up: ${c.backswingTime}ms` : `Up: --`;

    let rF2t = Math.round(f2t || 0);
    let f2tStr = `${rF2t > 0 ? '+' : ''}${rF2t}°`;
    let f2pStr = (dsTwist !== null && dsTwist !== undefined && !isNaN(dsTwist))
        ? (() => { let r = Math.round(Number(dsTwist)); return `${r > 0 ? '+' : ''}${r}°`; })()
        : `--`;

    let speedStr = `Vel: ${((c.passSpeed || 0) * 3.6).toFixed(1)}kph`;
    
    let starDisplay = c.stars !== "" ? `<span style="color: ${c.starColor};" class="font-bold">${c.stars}</span>` : `<span class="text-muted">-</span>`;
    let prefix = c.isStrike ? "STRIKE" : (castIndex + 1);
    let weightClass = c.isStrike ? "font-bold" : ""; 
    let colClass = c.isStrike ? "" : "text-muted";
    
    let devMm = Math.round((c.dev || 0) * 10);
    let devDisplay = `${c.dir || 'C'} ${devMm}mm`;
    
    // --- NEW: Format Lean & Strike Angle ---
    let leanDisplay = c.lean !== undefined ? `${c.lean.toFixed(1)}° ${c.leanDir}`.trim() : `--`;
    
    let hasAoa = c.aoaDeg !== undefined && c.aoaDeg !== null;
    let aoaVal = hasAoa ? c.aoaDeg : 0;
    let aoaDir = Math.abs(aoaVal) < 0.2 ? 'Level' : (aoaVal > 0 ? 'Up' : 'Down');
    let aoaDisplay = hasAoa ? `${aoaVal > 0.1 ? '+' : ''}${aoaVal.toFixed(1)}° ${aoaDir}` : `N/A`;
    
    let distStr = c.estDist ? `Dst: ${Math.round(c.estDist)}m` : `Dst: 0m`;
    
    // formatOffset is already in utils.js, so we can call it directly
    let pDeltaStr = `PΔ: ${formatOffset(c.pDelta)}`;
    let accRange = (c.trueAccRange !== undefined && c.trueAccRange !== null) ? c.trueAccRange : c.estAccRange;
    let launchDeg = (c.trueLaunchDeg !== undefined && c.trueLaunchDeg !== null)
        ? c.trueLaunchDeg
        : ((c.trueLaunchRads ?? c.estLaunchRads ?? 0) * (180 / Math.PI));
    let accDir = launchDeg > 0.05 ? 'L' : (launchDeg < -0.05 ? 'R' : '');
    let traceAccStr = c.isWhiff
        ? `-`
        : `Acc: ${(accRange >= 35 ? 'Max' : `${Math.round(accRange)}m${accDir ? ' ' + accDir : ''}`)}`;
    
    let hitStyle = c.isHit ? `background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.2); border-left: 3px solid var(--success); border-radius: 4px;` : `border: 1px solid transparent;`;
    
    let btnClass = isCloud ? 'highlight-cloud-pass-btn' : 'highlight-pass-btn';

    return `
    <div class="cast-row flex-col ${btnClass} ${colClass} ${weightClass}" data-swing-index="${swingIndex}" data-cast-index="${castIndex}" style="${hitStyle} font-size: 0.85rem; padding: 8px; margin-bottom: 4px; cursor: pointer; transition: background 0.2s;">
        
        <!-- SUMMARY ROW (Always Visible) -->
        <div class="flex justify-between items-center">
            <span style="flex: 1; text-align: left;">${prefix}: ${distStr}</span>
            <span style="flex: 1; text-align: center;">${traceAccStr}</span>
            <span style="flex: 1; text-align: right;">${starDisplay}
                <span class="expand-icon text-muted" style="font-size: 0.6rem; margin-top: 2px;">▼</span>
            </span>
        </div>
        
        <!-- DETAILS ROW (Hidden Accordion) -->
        <div class="cast-details flex-col mt-2 pt-2" style="display: none; border-top: 1px dashed var(--border-color);">
            <div class="flex justify-between items-center text-muted font-normal mt-1">
                <span style="flex: 1; text-align: left;">Face: ${f2tStr}</span>
                <span style="flex: 1; text-align: center;">Twist: ${f2pStr}</span>
                <span style="flex: 1; text-align: right;">σ: ${(!c.isWhiff && c.trueLaunchDeg !== undefined && c.trueLaunchDeg !== null) ? ((Math.round(c.trueLaunchDeg * 10) / 10 > 0 ? '+' : '') + (Math.round(c.trueLaunchDeg * 10) / 10).toFixed(1) + '°') : '--'}</span>
            </div>
            <div class="flex justify-between items-center text-muted font-normal mt-1">
                <span style="flex: 1; text-align: left;">Lean: ${leanDisplay}</span>
                <span style="flex: 1; text-align: center;">AoA: ${aoaDisplay}</span>
                <span style="flex: 1; text-align: right;">Impact: ${devDisplay}</span>
            </div>
        
            <!--
            <div class="flex justify-between items-center text-muted font-normal mt-1">
                <span style="flex: 1; text-align: left;">${arcStr}</span>
                <span style="flex: 1; text-align: center;">${upTimeStr}</span>
                <span style="flex: 1; text-align: right;">${speedStr}</span>
            </div>
            -->

            <div class="flex justify-between items-center text-muted font-normal mt-1">
                <span style="flex: 1; text-align: left;">${speedStr}</span>
                <span style="flex: 1; text-align: right; display: flex; justify-content: flex-end; align-items: center; gap: 6px;">
                ${pDeltaStr} </span>
            </div>
        </div>
        
    </div>`;
}

export function formatTargetHitMissHTML(cast, targetDistM = 5.0) {
    if (!cast || cast.isWhiff) return `Mishit`;

    let launchRads = cast.trueLaunchRads;
    if (launchRads === undefined || launchRads === null || isNaN(launchRads)) {
        if (cast.trueLaunchDeg !== undefined && cast.trueLaunchDeg !== null && !isNaN(cast.trueLaunchDeg)) {
            launchRads = cast.trueLaunchDeg * (Math.PI / 180.0);
        } else {
            return `N/A`;
        }
    }

    const distM = (targetDistM !== undefined && targetDistM !== null && !isNaN(targetDistM)) ? targetDistM : 5.0;
    const lateralCm = (distM * 100.0) * Math.sin(launchRads);
    const centerDistCm = Math.abs(lateralCm);
    const BALL_DIAMETER_CM = 9.2; // 46mm + 46mm combined radii of both balls

    if (centerDistCm <= BALL_DIAMETER_CM) {
        if (cast.estDist !== undefined && cast.estDist !== null && !isNaN(cast.estDist) && cast.estDist < distM) {
            const shortM = distM - cast.estDist;
            const shortStr = shortM >= 1.0
                ? `${shortM.toFixed(1)}m`
                : `${Math.max(1, Math.round(shortM * 100))}cm`;
            return `<span class="text-danger">Short ${shortStr}</span>`;
        }
        const strikePointOffsetCm = centerDistCm * 0.5;
        const side = strikePointOffsetCm < 0.25 ? '' : (lateralCm > 0 ? ' L' : ' R');
        const distStr = strikePointOffsetCm < 0.25
            ? '0cm'
            : (strikePointOffsetCm < 1.0 ? `${strikePointOffsetCm.toFixed(1)}cm${side}` : `${Math.round(strikePointOffsetCm)}cm${side}`);
        return `<span class="text-success">Hit ${distStr}</span>`;
    } else {
        const missEdgeCm = centerDistCm - BALL_DIAMETER_CM;
        const side = lateralCm > 0 ? ' L' : ' R';
        const distStr = missEdgeCm < 1.0 ? `${missEdgeCm.toFixed(1)}cm${side}` : `${Math.round(missEdgeCm)}cm${side}`;
        return `<span class="text-danger">Miss ${distStr}</span>`;
    }
}