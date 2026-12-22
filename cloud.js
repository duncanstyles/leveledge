// cloud.js
import * as THREE from 'three';
import { difficultyMatrix, getStarRating, getShaftTwist, calculateImpactForce, calculateTrueDwell, calculatePendulumDelta, calculateBackswingLiftCm, calculateEstimatedDistance, calculateOffCenterImpact } from './kinematics.js';
import { showToast, formatOffset, buildCastRowHTML, formatTargetHitMissHTML } from './utils.js';
import { updateDashboardData, clearDashboardData, computeTrainingStats } from './dashboard.js';

const SUPABASE_URL = 'https://ymqqthvgfsrdmairukfi.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InltcXF0aHZnZnNyZG1haXJ1a2ZpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM3NjIxMjQsImV4cCI6MjA5OTMzODEyNH0.IXf5VkCCVgBBRzmfD4BLOq_xNEcyhcySmDySq677E-E';
export const supabaseClient = window.lveSupabase || window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export let currentUser = null;
export let playerProfile = null;
export let playerMallets = [];   // Array of { role, nickname, last_connected_at, mallet: {...} }
export let activeMallet = null;    // Currently active physical mallet record

export function setCurrentUser(user) {
    currentUser = user;
    if (!user) {
        playerProfile = null;
        playerMallets = [];
        activeMallet = null;
        clearDashboardData();
    }
}

export function setActiveMalletLocal(malletObj) {
    activeMallet = malletObj;
}

function readProfileFlagsFromDOM() {
    let flags = 0;
    const bootEl   = document.getElementById('ledBootSleepCheck');
    const statusEl = document.getElementById('ledStatusCheck');
    const coachEl  = document.getElementById('ledLiveCoachCheck');
    const matchEl  = document.getElementById('ledMatchFeedbackCheck');
    const wakeEl   = document.getElementById('wakeModeSelect');
    if (bootEl   && !bootEl.checked)   flags |= 0x0001; // Bit 0: Disable Boot & Sleep LEDs
    if (statusEl && !statusEl.checked) flags |= 0x0002; // Bit 1: Disable Status & Connection LEDs
    if (coachEl  && !coachEl.checked)  flags |= 0x0004; // Bit 2: Disable Live Coach LEDs
    if (matchEl  && !matchEl.checked)  flags |= 0x0008; // Bit 3: Disable Match Feedback LEDs
    if (wakeEl   && wakeEl.value === 'spin') flags |= 0x0010; // Bit 4: 0 = Tap-to-Wake, 1 = Spin-to-Wake
    return flags;
}

function getDefaultMalletObject(mac = 'OFFLINE-DEFAULT', name = 'Primary Mallet') {
    return {
        ble_mac: mac,
        ble_name: name,
        name: name,
        head_length_cm: parseFloat(document.getElementById('malletLengthInput')?.value) || 27.6,
        face_width_cm: parseFloat(document.getElementById('malletWidthInput')?.value) || 6.0,
        handle_length_cm: parseFloat(document.getElementById('handleLengthInput')?.value) || 91.4,
        mass_g: parseFloat(document.getElementById('massInput')?.value) || 1000,
        sweet_spot_cm: parseFloat(document.getElementById('sweetSpotInput')?.value) || 1.5,
        offset_y_cm: parseFloat(document.getElementById('offsetYInput')?.value) || 5.5,
        offset_z_cm: parseFloat(document.getElementById('offsetZInput')?.value) || 10.0,
        matrix_w: 1.0,
        matrix_x: 0.0,
        matrix_y: 0.0,
        matrix_z: 0.0,
        is_calibrated: false,
        profile_flags: readProfileFlagsFromDOM(),
        allow_sharing: true
    };
}

export function loadOfflineMalletFallback() {
    try {
        const lastMac = localStorage.getItem('LVE_LastMac') || 'OFFLINE-DEFAULT';
        const raw = localStorage.getItem(`LVE_Mallet_${lastMac}`);
        if (raw) {
            activeMallet = JSON.parse(raw);
            if (window.applyMalletToUI) window.applyMalletToUI(activeMallet, false);
        }
    } catch (e) {}
}

// ============================================================================
// 1. PLAYER PREFERENCES (player_profiles table)
// ============================================================================
function readPreferencesFromDOM() {
    return {
        darkTheme: !!document.getElementById('darkThemeCheck')?.checked,
        soundEnabled: document.getElementById('soundCheck')?.checked ?? true,
        flipView: !!document.getElementById('flipViewCheck')?.checked,
        showFloorGrid: !!document.getElementById('floorGridToggle')?.checked,
        showVerticalGrid: !!document.getElementById('verticalGridToggle')?.checked,
        showOptimumArc: !!document.getElementById('optimumArcToggle')?.checked,
        hideBackswing: document.getElementById('hideBackswingCheck')?.checked ?? true,
        showTrace: document.getElementById('showTraceCheck')?.checked ?? true,
        lawnSpeed: parseFloat(document.getElementById('lawnSpeedInput')?.value) || 10.0,
        impactThreshold: parseFloat(document.getElementById('impactInput')?.value) || 1.5,
        sleepTimeoutMins: parseInt(document.getElementById('timeoutInput')?.value) || 5,
        followThruSec: parseFloat(document.getElementById('durationInput')?.value) || 1.0,
        flatMag: parseFloat(document.getElementById('flatMagInput')?.value) || 1.0,
        twistTolerance: parseFloat(document.getElementById('twistToleranceInput')?.value) || 1.0,
        faultSensitivity: (() => {
            const v = parseInt(document.getElementById('faultSensitivityInput')?.value, 10);
            return isNaN(v) ? 1 : v;
        })(),
        experimentalFeatures: !!document.getElementById('experimentalCheck')?.checked,
    };
}

function applyPreferencesToDOM(prefs) {
    if (!prefs) return;
    const setCheck = (id, val) => { const el = document.getElementById(id); if (el && val != null) el.checked = !!val; };
    const setVal   = (id, val) => { const el = document.getElementById(id); if (el && val != null && val !== '') el.value = val; };;

    setCheck('darkThemeCheck', prefs.darkTheme);
    setCheck('soundCheck', prefs.soundEnabled);
    setCheck('flipViewCheck', prefs.flipView);
    setCheck('floorGridToggle', prefs.showFloorGrid);
    setCheck('verticalGridToggle', prefs.showVerticalGrid);
    setCheck('optimumArcToggle', prefs.showOptimumArc);
    setCheck('hideBackswingCheck', prefs.hideBackswing);
    setCheck('showTraceCheck', prefs.showTrace);
    setVal('lawnSpeedInput', prefs.lawnSpeed);
    setVal('impactInput', prefs.impactThreshold);
    setVal('timeoutInput', prefs.sleepTimeoutMins);
    setVal('durationInput', prefs.followThruSec);
    setVal('flatMagInput', prefs.flatMag);
    setVal('twistToleranceInput', prefs.twistTolerance);
    setVal('faultSensitivityInput', prefs.faultSensitivity);
}

export async function loadPlayerProfile() {
    if (!currentUser) return;

    const { data } = await supabaseClient
        .from('player_profiles')
        .select('*')
        .eq('user_id', currentUser.id)
        .maybeSingle();

    const authMeta = currentUser.user_metadata || {};

    if (data) {
        playerProfile = data;
        document.getElementById('playerNameInput').value = data.display_name || authMeta.display_name || '';
        document.getElementById('playerCountryInput').value = data.country || authMeta.country || '';
        document.getElementById('radiusInput').value = data.swing_radius_cm ?? 127;
        document.getElementById('difficultySelect').value = data.skill_tier || 'intermediate';
        document.getElementById('subscribedCheck').checked = data.is_subscribed ?? true;
        const expEl = document.getElementById('experimentalCheck');
        if (expEl) expEl.checked = Boolean(data.experimental_features ?? data.preferences?.experimentalFeatures);

        applyPreferencesToDOM(data.preferences);
        if (window.onPlayerPreferencesApplied) window.onPlayerPreferencesApplied();
    } else {
        document.getElementById('playerNameInput').value = authMeta.display_name || '';
        document.getElementById('playerCountryInput').value = authMeta.country || '';
        const expEl = document.getElementById('experimentalCheck');
        if (expEl) expEl.checked = false;
        await savePlayerProfile();
        if (window.onPlayerPreferencesApplied) window.onPlayerPreferencesApplied();
    }

    await fetchPlayerMallets();

    // If no physical mallet is currently connected via BLE, load the player's last active mallet into UI
    if (!window.bleManager?.isConnected()) {
        const targetId = playerProfile?.active_mallet_id;
        const entry = playerMallets.find(pm => pm.mallet?.id === targetId) || playerMallets[0];
        if (entry?.mallet) {
            activeMallet = entry.mallet;
            const cacheMac = activeMallet.ble_mac || 'OFFLINE-DEFAULT';
            localStorage.setItem('LVE_LastMac', cacheMac);
            localStorage.setItem(`LVE_Mallet_${cacheMac}`, JSON.stringify(activeMallet));
            if (window.applyMalletToUI) window.applyMalletToUI(activeMallet, false);
        }
    }

    showToast("Player Preferences Loaded.");
}

export async function savePlayerProfile() {
    if (!currentUser) return;

    const currentName = document.getElementById('playerNameInput')?.value || '';
    const currentCountry = document.getElementById('playerCountryInput')?.value || '';
    const prefs = readPreferencesFromDOM();

    const payload = {
        user_id: currentUser.id,
        display_name: currentName,
        country: currentCountry,
        swing_radius_cm: parseFloat(document.getElementById('radiusInput')?.value) || 127,
        skill_tier: document.getElementById('difficultySelect')?.value || 'intermediate',
        is_subscribed: document.getElementById('subscribedCheck')?.checked ?? true,
        experimental_features: !!document.getElementById('experimentalCheck')?.checked,
        active_mallet_id: activeMallet?.id || playerProfile?.active_mallet_id || null,
        preferences: prefs,
        updated_at: new Date().toISOString()
    };

    const { data, error } = await supabaseClient
        .from('player_profiles')
        .upsert(payload, { onConflict: 'user_id' })
        .select()
        .single();

    if (error) {
        console.error('Error saving player profile:', error.message);
        showToast('Could not save settings: ' + error.message);
    } else if (data) {
        playerProfile = data;
    }

    const meta = currentUser.user_metadata || {};
    if (meta.display_name !== currentName || meta.country !== currentCountry) {
        await supabaseClient.auth.updateUser({
            data: { display_name: currentName, country: currentCountry }
        });
    }
}

// ============================================================================
// 2. MULTI-MALLET & SHARED MALLET MANAGEMENT (mallets & player_mallets)
// ============================================================================
export async function fetchPlayerMallets() {
    if (!currentUser) return [];

    const { data, error } = await supabaseClient
        .from('player_mallets')
        .select('role, nickname, last_connected_at, mallet:mallets(*)')
        .eq('user_id', currentUser.id)
        .order('last_connected_at', { ascending: false });

    if (!error && data) {
        playerMallets = data.filter(row => row.mallet !== null);
        if (window.renderMalletSelector) window.renderMalletSelector();
    }
    return playerMallets;
}

function doesFlashProfileMatch(flashProfile, mallet) {
    if (!flashProfile || !mallet) return false;
    if (flashProfile.shippingMode) return false; // Force profile write to exit Shipping Mode on app connect
    const eq = (a, b, eps) => Math.abs((a ?? 0) - (b ?? 0)) <= eps;
    return (
        Boolean(flashProfile.isCalibrated) === Boolean(mallet.is_calibrated) &&
        ((flashProfile.profileFlags ?? 0) & 0x1F) === ((mallet.profile_flags ?? 0) & 0x1F) &&
        eq(flashProfile.w, mallet.matrix_w ?? 1.0, 1e-4) &&
        eq(flashProfile.x, mallet.matrix_x ?? 0.0, 1e-4) &&
        eq(flashProfile.y, mallet.matrix_y ?? 0.0, 1e-4) &&
        eq(flashProfile.z, mallet.matrix_z ?? 0.0, 1e-4) &&
        eq(flashProfile.headLength_cm, mallet.head_length_cm ?? 27.6, 1e-2) &&
        eq(flashProfile.faceWidth_cm, mallet.face_width_cm ?? 6.0, 1e-2) &&
        eq(flashProfile.handleLength_cm, mallet.handle_length_cm ?? 91.4, 1e-2) &&
        eq(flashProfile.mass_g, mallet.mass_g ?? 1000, 0.1) &&
        eq(flashProfile.offsetY_cm, mallet.offset_y_cm ?? 5.5, 1e-2) &&
        eq(flashProfile.offsetZ_cm, mallet.offset_z_cm ?? 10.0, 1e-2) &&
        eq(flashProfile.sweetSpot_cm, mallet.sweet_spot_cm ?? 1.5, 1e-2)
    );
}

/**
 * Reconciles a newly connected BLE mallet across:
 *   1) Xiao Onboard Internal Flash (flashProfile)
 *   2) Supabase Cloud (`mallets` & `player_mallets`)
 *   3) Local Cache (`LVE_Mallet_<MAC>`)
 */
export async function syncConnectedMallet(bleMac, bleName, flashProfile) {
    if (!bleMac) return null;
    const normMac = bleMac.trim().toUpperCase();
    localStorage.setItem('LVE_LastMac', normMac);

    // --- OFFLINE / GUEST PATH ---
    if (!currentUser) {
        let localCached = null;
        try {
            const raw = localStorage.getItem(`LVE_Mallet_${normMac}`);
            if (raw) localCached = JSON.parse(raw);
        } catch (e) {}

        let resolved = null;
        if (flashProfile && flashProfile.isCalibrated) {
            resolved = {
                ble_mac: normMac,
                ble_name: bleName,
                name: localCached?.name || bleName || 'Connected Mallet',
                head_length_cm: flashProfile.headLength_cm,
                face_width_cm: flashProfile.faceWidth_cm,
                handle_length_cm: flashProfile.handleLength_cm,
                mass_g: flashProfile.mass_g,
                sweet_spot_cm: flashProfile.sweetSpot_cm,
                offset_y_cm: flashProfile.offsetY_cm,
                offset_z_cm: flashProfile.offsetZ_cm,
                matrix_w: flashProfile.w,
                matrix_x: flashProfile.x,
                matrix_y: flashProfile.y,
                matrix_z: flashProfile.z,
                is_calibrated: true,
                profile_flags: (flashProfile.profileFlags ?? 0) & 0x1F,
                allow_sharing: true
            };
        } else if (localCached) {
            resolved = localCached;
            if (window.bleManager?.isConnected() && !doesFlashProfileMatch(flashProfile, resolved)) {
                await window.bleManager.writeMalletProfile({
                    isCalibrated: !!resolved.is_calibrated,
                    profileFlags: (resolved.profile_flags ?? 0) & 0x1F,
                    w: resolved.matrix_w, x: resolved.matrix_x, y: resolved.matrix_y, z: resolved.matrix_z,
                    headLength_cm: resolved.head_length_cm, faceWidth_cm: resolved.face_width_cm,
                    handleLength_cm: resolved.handle_length_cm, mass_g: resolved.mass_g,
                    offsetY_cm: resolved.offset_y_cm, offsetZ_cm: resolved.offset_z_cm,
                    sweetSpot_cm: resolved.sweet_spot_cm
                });
            }
        } else {
            resolved = {
                ble_mac: normMac,
                ble_name: bleName,
                name: bleName || 'New Mallet',
                head_length_cm: 27.6, face_width_cm: 6.0, handle_length_cm: 91.4,
                mass_g: 1000, sweet_spot_cm: 1.5, offset_y_cm: 5.5, offset_z_cm: 10.0,
                matrix_w: 1.0, matrix_x: 0.0, matrix_y: 0.0, matrix_z: 0.0,
                is_calibrated: false,
                profile_flags: (flashProfile?.profileFlags ?? 0) & 0x1F,
                allow_sharing: true
            };
        }

        if (window.bleManager?.isConnected() && window.bleManager.hardwareProfile?.shippingMode) {
            await window.bleManager.writeMalletProfile({
                isCalibrated: !!resolved.is_calibrated,
                profileFlags: (resolved.profile_flags ?? 0) & 0x1F,
                w: resolved.matrix_w, x: resolved.matrix_x, y: resolved.matrix_y, z: resolved.matrix_z,
                headLength_cm: resolved.head_length_cm, faceWidth_cm: resolved.face_width_cm,
                handleLength_cm: resolved.handle_length_cm, mass_g: resolved.mass_g,
                offsetY_cm: resolved.offset_y_cm, offsetZ_cm: resolved.offset_z_cm,
                sweetSpot_cm: resolved.sweet_spot_cm
            });
        }

        activeMallet = resolved;
        localStorage.setItem(`LVE_Mallet_${normMac}`, JSON.stringify(resolved));
        if (window.applyMalletToUI) window.applyMalletToUI(resolved, true);
        return resolved;
    }

    // --- AUTHENTICATED CLOUD PATH ---
    let { data: cloudMallet } = await supabaseClient
        .from('mallets')
        .select('*')
        .eq('ble_mac', normMac)
        .maybeSingle();

    if (!cloudMallet) {
        await fetchPlayerMallets();
        const legacyEntry = playerMallets.find(pm => pm.mallet?.ble_mac?.startsWith('LEGACY-'));

        if (legacyEntry && legacyEntry.mallet) {
            const leg = legacyEntry.mallet;
            const useFlash = !leg.is_calibrated && flashProfile?.isCalibrated;

            const upgradePayload = {
                ble_mac: normMac,
                ble_name: bleName,
                head_length_cm: useFlash ? flashProfile.headLength_cm : leg.head_length_cm,
                face_width_cm: useFlash ? flashProfile.faceWidth_cm : leg.face_width_cm,
                handle_length_cm: useFlash ? flashProfile.handleLength_cm : leg.handle_length_cm,
                mass_g: useFlash ? flashProfile.mass_g : leg.mass_g,
                sweet_spot_cm: useFlash ? flashProfile.sweetSpot_cm : leg.sweet_spot_cm,
                offset_y_cm: useFlash ? flashProfile.offsetY_cm : leg.offset_y_cm,
                offset_z_cm: useFlash ? flashProfile.offsetZ_cm : leg.offset_z_cm,
                matrix_w: useFlash ? flashProfile.w : leg.matrix_w,
                matrix_x: useFlash ? flashProfile.x : leg.matrix_x,
                matrix_y: useFlash ? flashProfile.y : leg.matrix_y,
                matrix_z: useFlash ? flashProfile.z : leg.matrix_z,
                is_calibrated: useFlash ? true : leg.is_calibrated,
                profile_flags: useFlash ? ((flashProfile.profileFlags ?? 0) & 0x1F) : ((leg.profile_flags ?? 0) & 0x1F),
                updated_at: new Date().toISOString()
            };

            const { data: upgraded } = await supabaseClient
                .from('mallets')
                .update(upgradePayload)
                .eq('id', leg.id)
                .select()
                .single();

            cloudMallet = upgraded || { ...leg, ...upgradePayload };
        } else {
            const hasFlashCal = !!(flashProfile && flashProfile.isCalibrated);
            const insertPayload = {
                ble_mac: normMac,
                ble_name: bleName,
                owner_id: currentUser.id,
                name: bleName || 'New Mallet',
                head_length_cm: hasFlashCal ? flashProfile.headLength_cm : 27.6,
                face_width_cm: hasFlashCal ? flashProfile.faceWidth_cm : 6.0,
                handle_length_cm: hasFlashCal ? flashProfile.handleLength_cm : 91.4,
                mass_g: hasFlashCal ? flashProfile.mass_g : 1000,
                sweet_spot_cm: hasFlashCal ? flashProfile.sweetSpot_cm : 1.5,
                offset_y_cm: hasFlashCal ? flashProfile.offsetY_cm : 5.5,
                offset_z_cm: hasFlashCal ? flashProfile.offsetZ_cm : 10.0,
                matrix_w: hasFlashCal ? flashProfile.w : 1.0,
                matrix_x: hasFlashCal ? flashProfile.x : 0.0,
                matrix_y: hasFlashCal ? flashProfile.y : 0.0,
                matrix_z: hasFlashCal ? flashProfile.z : 0.0,
                is_calibrated: hasFlashCal,
                profile_flags: (flashProfile?.profileFlags ?? 0) & 0x1F,
                calibrated_at: hasFlashCal ? new Date().toISOString() : null,
                allow_sharing: true
            };

            const { data: created, error: insErr } = await supabaseClient
                .from('mallets')
                .insert([insertPayload])
                .select()
                .single();

            if (insErr) {
                // If owner disabled cloud sharing (23505 unique MAC collision), use onboard flash profile locally
                if (insErr.code === '23505') {
                    const privateMallet = {
                        ble_mac: normMac,
                        ble_name: bleName,
                        name: bleName || 'Private Mallet',
                        head_length_cm: flashProfile?.headLength_cm ?? 27.6,
                        face_width_cm: flashProfile?.faceWidth_cm ?? 6.0,
                        handle_length_cm: flashProfile?.handleLength_cm ?? 91.4,
                        mass_g: flashProfile?.mass_g ?? 1000,
                        sweet_spot_cm: flashProfile?.sweetSpot_cm ?? 1.5,
                        offset_y_cm: flashProfile?.offsetY_cm ?? 5.5,
                        offset_z_cm: flashProfile?.offsetZ_cm ?? 10.0,
                        matrix_w: flashProfile?.w ?? 1.0,
                        matrix_x: flashProfile?.x ?? 0.0,
                        matrix_y: flashProfile?.y ?? 0.0,
                        matrix_z: flashProfile?.z ?? 0.0,
                        is_calibrated: !!flashProfile?.isCalibrated,
                        profile_flags: (flashProfile?.profileFlags ?? 0) & 0x1F,
                        allow_sharing: false
                    };
                    activeMallet = privateMallet;
                    if (window.applyMalletToUI) window.applyMalletToUI(privateMallet, true);
                    showToast("Mallet cloud sharing is disabled by owner — using onboard calibration.");
                    return privateMallet;
                }
                console.error("Failed registering mallet in cloud:", insErr.message);
                return null;
            }
            cloudMallet = created;
        }
    } else {
        // Auto-claim if the previous owner released this mallet
        if (!cloudMallet.owner_id) {
            const { data: claimed, error: claimErr } = await supabaseClient
                .from('mallets')
                .update({
                    owner_id: currentUser.id,
                    ble_name: bleName || cloudMallet.ble_name,
                    allow_sharing: true,
                    updated_at: new Date().toISOString()
                })
                .eq('id', cloudMallet.id)
                .is('owner_id', null)
                .select()
                .single();

            if (!claimErr && claimed) {
                cloudMallet = claimed;
                showToast(`Ownership claimed for ${cloudMallet.name}!`);
            }
        }

        if (!cloudMallet.is_calibrated && flashProfile?.isCalibrated) {
            const { data: promoted } = await supabaseClient
                .from('mallets')
                .update({
                    ble_name: bleName,
                    head_length_cm: flashProfile.headLength_cm,
                    face_width_cm: flashProfile.faceWidth_cm,
                    handle_length_cm: flashProfile.handleLength_cm,
                    mass_g: flashProfile.mass_g,
                    sweet_spot_cm: flashProfile.sweetSpot_cm,
                    offset_y_cm: flashProfile.offsetY_cm,
                    offset_z_cm: flashProfile.offsetZ_cm,
                    matrix_w: flashProfile.w,
                    matrix_x: flashProfile.x,
                    matrix_y: flashProfile.y,
                    matrix_z: flashProfile.z,
                    is_calibrated: true,
                    profile_flags: (flashProfile.profileFlags ?? 0) & 0x1F,
                    calibrated_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                })
                .eq('id', cloudMallet.id)
                .select()
                .single();

            if (promoted) cloudMallet = promoted;
        } else if (bleName && cloudMallet.ble_name !== bleName) {
            await supabaseClient.from('mallets').update({ ble_name: bleName }).eq('id', cloudMallet.id);
            cloudMallet.ble_name = bleName;
        }
    }

    // Only write to Xiao flash if onboard profile differs from cloud (preserves flash endurance)
    if (window.bleManager?.isConnected() && !doesFlashProfileMatch(flashProfile, cloudMallet)) {
        await window.bleManager.writeMalletProfile({
            isCalibrated: !!cloudMallet.is_calibrated,
            profileFlags: (cloudMallet.profile_flags ?? 0) & 0x1F,
            w: cloudMallet.matrix_w,
            x: cloudMallet.matrix_x,
            y: cloudMallet.matrix_y,
            z: cloudMallet.matrix_z,
            headLength_cm: cloudMallet.head_length_cm,
            faceWidth_cm: cloudMallet.face_width_cm,
            handleLength_cm: cloudMallet.handle_length_cm,
            mass_g: cloudMallet.mass_g,
            offsetY_cm: cloudMallet.offset_y_cm,
            offsetZ_cm: cloudMallet.offset_z_cm,
            sweetSpot_cm: cloudMallet.sweet_spot_cm
        });
    }

    const role = (cloudMallet.owner_id === currentUser.id) ? 'owner' : 'shared';
    await supabaseClient.from('player_mallets').upsert({
        user_id: currentUser.id,
        mallet_id: cloudMallet.id,
        role: role,
        last_connected_at: new Date().toISOString()
    }, { onConflict: 'user_id,mallet_id' });

    await supabaseClient
        .from('player_profiles')
        .update({ active_mallet_id: cloudMallet.id, updated_at: new Date().toISOString() })
        .eq('user_id', currentUser.id);

    activeMallet = cloudMallet;
    localStorage.setItem(`LVE_Mallet_${normMac}`, JSON.stringify(cloudMallet));

    await fetchPlayerMallets();
    if (window.applyMalletToUI) window.applyMalletToUI(cloudMallet, true);

    return cloudMallet;
}

export async function saveActiveMalletFirmwareVersion(versionStr, bleMac = null) {
    if (!versionStr) return null;
    const cleanVer = String(versionStr).trim();
    if (!cleanVer) return null;

    const targetMac = (bleMac || activeMallet?.ble_mac || window.bleManager?.deviceMac || '')
        .trim()
        .toUpperCase();

    if (!activeMallet || (targetMac && activeMallet.ble_mac && activeMallet.ble_mac !== targetMac)) {
        return null;
    }

    if (activeMallet.firmware_version === cleanVer) return activeMallet;

    activeMallet = { ...activeMallet, firmware_version: cleanVer };

    const cacheMac = activeMallet.ble_mac || 'OFFLINE-DEFAULT';
    localStorage.setItem(`LVE_Mallet_${cacheMac}`, JSON.stringify(activeMallet));

    const bagEntry = playerMallets.find(pm => pm.mallet?.id && pm.mallet.id === activeMallet.id);
    if (bagEntry) bagEntry.mallet.firmware_version = cleanVer;

    if (currentUser && activeMallet.id) {
        const { data, error } = await supabaseClient
            .from('mallets')
            .update({
                firmware_version: cleanVer,
                updated_at: new Date().toISOString()
            })
            .eq('id', activeMallet.id)
            .select()
            .maybeSingle();

        if (!error && data) {
            activeMallet = data;
            localStorage.setItem(`LVE_Mallet_${cacheMac}`, JSON.stringify(activeMallet));
        } else if (error) {
            console.warn('Could not update mallet firmware_version:', error.message);
        }
    }

    return activeMallet;
}

/**
 * Saves physical mallet specs (dimensions, mass, sensor offsets, sharing) to Cloud, Local Cache & Xiao Flash.
 */
export async function saveActiveMalletSpecs() {
    const specs = {
        name: document.getElementById('malletNameInput')?.value || 'Primary Mallet',
        head_length_cm: parseFloat(document.getElementById('malletLengthInput')?.value) || 27.6,
        face_width_cm: parseFloat(document.getElementById('malletWidthInput')?.value) || 6.0,
        handle_length_cm: parseFloat(document.getElementById('handleLengthInput')?.value) || 91.4,
        mass_g: parseFloat(document.getElementById('massInput')?.value) || 1000,
        sweet_spot_cm: parseFloat(document.getElementById('sweetSpotInput')?.value) || 1.5,
        offset_y_cm: parseFloat(document.getElementById('offsetYInput')?.value) || 5.5,
        offset_z_cm: parseFloat(document.getElementById('offsetZInput')?.value) || 10.0,
        profile_flags: readProfileFlagsFromDOM(),
        allow_sharing: document.getElementById('allowSharingCheck')?.checked ?? true,
        updated_at: new Date().toISOString()
    };

    if (!activeMallet) {
        const fallbackMac = window.bleManager?.deviceMac || localStorage.getItem('LVE_LastMac') || 'OFFLINE-DEFAULT';
        activeMallet = getDefaultMalletObject(fallbackMac, specs.name);
    }

    activeMallet = { ...activeMallet, ...specs };
    const cacheMac = activeMallet.ble_mac || 'OFFLINE-DEFAULT';
    localStorage.setItem('LVE_LastMac', cacheMac);
    localStorage.setItem(`LVE_Mallet_${cacheMac}`, JSON.stringify(activeMallet));

    if (window.bleManager?.isConnected() &&
        (!activeMallet.ble_mac || window.bleManager.deviceMac === activeMallet.ble_mac)) {
        await window.bleManager.writeMalletProfile({
            isCalibrated: !!activeMallet.is_calibrated,
            profileFlags: specs.profile_flags,
            w: activeMallet.matrix_w ?? 1.0,
            x: activeMallet.matrix_x ?? 0.0,
            y: activeMallet.matrix_y ?? 0.0,
            z: activeMallet.matrix_z ?? 0.0,
            headLength_cm: specs.head_length_cm,
            faceWidth_cm: specs.face_width_cm,
            handleLength_cm: specs.handle_length_cm,
            mass_g: specs.mass_g,
            offsetY_cm: specs.offset_y_cm,
            offsetZ_cm: specs.offset_z_cm,
            sweetSpot_cm: specs.sweet_spot_cm
        });
    }

    if (currentUser && activeMallet?.id) {
        const { data, error } = await supabaseClient
            .from('mallets')
            .update(specs)
            .eq('id', activeMallet.id)
            .select()
            .single();

        if (!error && data) {
            activeMallet = data;
            await fetchPlayerMallets();
        }
    }
}

/**
 * Saves a newly computed or tuned calibration quaternion to Cloud, Local Cache & Xiao Flash.
 */
export async function saveActiveMalletCalibration(quat, isCalibrated = true) {
    const calPayload = {
        matrix_w: quat.w,
        matrix_x: quat.x,
        matrix_y: quat.y,
        matrix_z: quat.z,
        is_calibrated: isCalibrated,
        calibrated_at: isCalibrated ? new Date().toISOString() : null,
        updated_at: new Date().toISOString()
    };

    if (!activeMallet) {
        const fallbackMac = window.bleManager?.deviceMac || localStorage.getItem('LVE_LastMac') || 'OFFLINE-DEFAULT';
        activeMallet = getDefaultMalletObject(fallbackMac);
    }

    activeMallet = { ...activeMallet, ...calPayload };
    const cacheMac = activeMallet.ble_mac || 'OFFLINE-DEFAULT';
    localStorage.setItem('LVE_LastMac', cacheMac);
    localStorage.setItem(`LVE_Mallet_${cacheMac}`, JSON.stringify(activeMallet));

    if (window.bleManager?.isConnected()) {
        const m = activeMallet;
        await window.bleManager.writeMalletProfile({
            isCalibrated: isCalibrated,
            profileFlags: (m.profile_flags ?? 0) & 0x1F,
            w: quat.w,
            x: quat.x,
            y: quat.y,
            z: quat.z,
            headLength_cm: m.head_length_cm ?? 27.6,
            faceWidth_cm: m.face_width_cm ?? 6.0,
            handleLength_cm: m.handle_length_cm ?? 91.4,
            mass_g: m.mass_g ?? 1000,
            offsetY_cm: m.offset_y_cm ?? 5.5,
            offsetZ_cm: m.offset_z_cm ?? 10.0,
            sweetSpot_cm: m.sweet_spot_cm ?? 1.5
        });
    }

    if (currentUser && activeMallet?.id) {
        const { data, error } = await supabaseClient
            .from('mallets')
            .update(calPayload)
            .eq('id', activeMallet.id)
            .select()
            .single();

        if (!error && data) {
            activeMallet = data;
            await fetchPlayerMallets();
        }
    }

    if (window.applyMalletToUI) {
        window.applyMalletToUI(activeMallet, window.bleManager?.isConnected() ?? false);
    }
}

export async function selectMalletFromBag(malletId) {
    const entry = playerMallets.find(pm => pm.mallet?.id === malletId);
    if (!entry || !entry.mallet) return;

    activeMallet = entry.mallet;
    const cacheMac = activeMallet.ble_mac || 'OFFLINE-DEFAULT';
    localStorage.setItem('LVE_LastMac', cacheMac);
    localStorage.setItem(`LVE_Mallet_${cacheMac}`, JSON.stringify(activeMallet));

    if (window.applyMalletToUI) window.applyMalletToUI(activeMallet, false);

    if (currentUser) {
        await supabaseClient
            .from('player_profiles')
            .update({ active_mallet_id: activeMallet.id, updated_at: new Date().toISOString() })
            .eq('user_id', currentUser.id);
    }
}

export async function removeMalletFromBag(malletId) {
    if (!currentUser || !malletId) return;
    const { error } = await supabaseClient
        .from('player_mallets')
        .delete()
        .eq('user_id', currentUser.id)
        .eq('mallet_id', malletId);

    if (error) {
        showToast("Could not remove mallet: " + error.message);
        return;
    }

    await fetchPlayerMallets();
    const fallback = playerMallets[0]?.mallet || null;
    activeMallet = fallback;
    if (fallback) {
        const cacheMac = fallback.ble_mac || 'OFFLINE-DEFAULT';
        localStorage.setItem('LVE_LastMac', cacheMac);
        localStorage.setItem(`LVE_Mallet_${cacheMac}`, JSON.stringify(fallback));
        if (window.applyMalletToUI) window.applyMalletToUI(fallback, false);
    } else {
        localStorage.removeItem('LVE_LastMac');
    }
    showToast("Mallet removed from your bag.");
}

export async function releaseMalletOwnership(malletId) {
    if (!currentUser || !malletId) return false;

    const releasedMac = activeMallet?.id === malletId ? activeMallet.ble_mac : null;

    const { error: relErr } = await supabaseClient
        .from('mallets')
        .update({
            owner_id: null,
            allow_sharing: true,
            updated_at: new Date().toISOString()
        })
        .eq('id', malletId)
        .eq('owner_id', currentUser.id);

    if (relErr) {
        showToast("Could not release mallet: " + relErr.message);
        return false;
    }

    await supabaseClient
        .from('player_mallets')
        .delete()
        .eq('user_id', currentUser.id)
        .eq('mallet_id', malletId);

    if (releasedMac) {
        localStorage.removeItem(`LVE_Mallet_${releasedMac}`);
    }

    await fetchPlayerMallets();
    const fallback = playerMallets[0]?.mallet || null;
    activeMallet = fallback;

    await supabaseClient
        .from('player_profiles')
        .update({ active_mallet_id: fallback?.id || null, updated_at: new Date().toISOString() })
        .eq('user_id', currentUser.id);

    if (fallback) {
        const cacheMac = fallback.ble_mac || 'OFFLINE-DEFAULT';
        localStorage.setItem('LVE_LastMac', cacheMac);
        localStorage.setItem(`LVE_Mallet_${cacheMac}`, JSON.stringify(fallback));
        if (window.applyMalletToUI) window.applyMalletToUI(fallback, false);
    } else {
        localStorage.removeItem('LVE_LastMac');
        document.getElementById('ownerMalletActions')?.classList.add('hidden');
        document.getElementById('sharedMalletActions')?.classList.add('hidden');
        if (window.renderMalletSelector) window.renderMalletSelector();
    }

    showToast("Mallet released. Ready for the new owner to connect.");
    return true;
}

// ============================================================================
// 3. MATCHES, TRAINING & AI COACH
// ============================================================================
function generateMatchShareSlug(len = 8) {
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => alphabet[b % alphabet.length]).join('');
}

export function getMatchLiveUrl(shareSlug) {
    if (!shareSlug) return '';
    return `https://www.leveledge.ai/live.html?match=${encodeURIComponent(shareSlug)}`;
}

export async function createCloudMatch({
    matchTimeId,
    lawnSpeed = 10.0,
    massG = 1000,
    targetDistM = 10.0,
    visibility = 'private',
    location = '',
    opponent = '',
    eventType = '',
    isPracticeGame = false,
    isLive = true
}) {
    if (!currentUser) return { data: null, error: new Error('Not logged in') };

    const playerName =
        document.getElementById('playerNameInput')?.value?.trim() ||
        playerProfile?.display_name ||
        currentUser.user_metadata?.display_name ||
        'Player';

    const payload = {
        user_id: currentUser.id,
        mallet_id: activeMallet?.id || null,
        match_time_id: Math.floor(matchTimeId),
        lawn_speed: parseFloat(lawnSpeed) || 10.0,
        mallet_mass: Math.round(massG || 1000),
        target_dist_m: parseFloat(targetDistM) || 10.0,
        visibility: ['private', 'unlisted', 'public'].includes(visibility) ? visibility : 'private',
        is_practice_game: !!isPracticeGame,
        is_live: !!isLive,
        share_slug: generateMatchShareSlug(8),
        player_name: playerName,
        location: location?.trim() || null,
        opponent: opponent?.trim() || null,
        event_type: eventType?.trim() || null
    };

    const { data, error } = await supabaseClient
        .from('matches')
        .insert([payload])
        .select()
        .single();

    if (error) {
        console.error('Error creating cloud match:', error.message);
        return { data: null, error };
    }
    return { data, error: null };
}

export async function updateCloudMatchLiveState(matchId, updates = {}) {
    if (!currentUser || !matchId) return { error: null };
    const { error } = await supabaseClient
        .from('matches')
        .update(updates)
        .eq('id', matchId)
        .eq('user_id', currentUser.id);

    if (error) console.error('Error updating cloud match:', error.message);
    return { error };
}

export async function upsertMatchStrikeToCloud(matchId, strikePayload) {
    if (!currentUser || !matchId || !strikePayload) {
        return { ok: false, error: new Error('Missing auth or match ID') };
    }

    const row = {
        ...strikePayload,
        match_id: matchId,
        user_id: currentUser.id
    };

    const { error } = await supabaseClient
        .from('strikes')
        .upsert([row], { onConflict: 'match_id,strike_epoch' });

    if (error) {
        console.error('Error upserting match strike:', error.message);
        return { ok: false, error };
    }
    return { ok: true, error: null };
}

const loadedCloudMatches = new Map();

export async function fetchCloudMatches() {
    let container = document.getElementById('cloud-matches-container');
    if (!currentUser) {
        container.innerHTML = '<div class="text-muted text-center p-5">Please log in to view Cloud Matches.</div>';
        return;
    }
    container.innerHTML = '<div class="text-muted text-center p-5">Fetching matches...</div>';

    const { data: matches, error } = await supabaseClient
        .from('matches_summary')
        .select('*')
        .eq('user_id', currentUser.id)
        .order('match_time_id', { ascending: false });

    if (error || !matches || matches.length === 0) {
        container.innerHTML = '<div class="text-muted text-center p-5">No cloud matches found.</div>';
        return;
    }

    const escHtml = (str) => String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const escAttr = (str) => String(str || '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\r?\n/g, ' ');

    loadedCloudMatches.clear();
    const matchChunks = [];
    matches.forEach(m => {
        loadedCloudMatches.set(m.id, m);
        let matchDate = new Date(m.match_time_id * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        let locStr = m.location ? escHtml(m.location) : 'Untitled Match';
        let oppStr = m.opponent ? `<br><span class="text-muted small-help">vs. ${escHtml(m.opponent)}</span>` : '';

        const vis = m.visibility || 'private';
        const visLabel = vis === 'public' ? '🌐 Public' : (vis === 'unlisted' ? '🔗 Unlisted' : '🔒 Private');
        const livePill = m.is_live ? `<span class="text-danger font-bold" style="font-size:0.7rem; margin-left:6px;">● LIVE</span>` : '';
        const faultBadge = (m.fault_count > 0)
            ? `<span class="text-danger font-bold" style="font-size:0.7rem; margin-left:6px;">⚠️ ${m.fault_count}</span>`
            : '';
        const copyBtn = (vis !== 'private' && m.share_slug)
            ? `<button class="icon-btn" style="display:inline-block; padding:2px; margin-left:4px; opacity:0.8;" title="Copy Live Link" onclick="event.stopPropagation(); window.copyMatchLiveLink('${escAttr(m.share_slug)}')">🔗</button>`
            : '';

        const strokeCount = m.stroke_count ?? 0;
        const sweetStr = (m.sweet_spot_pct != null) ? `${Math.round(Number(m.sweet_spot_pct))}%` : '--';
        const avgDistStr = (m.avg_dist_m != null) ? `${Number(m.avg_dist_m).toFixed(1)}m` : '--';
        const avgFaceStr = (m.avg_abs_face_deg != null) ? `±${Number(m.avg_abs_face_deg).toFixed(1)}°` : '--';

        let editArgs = `'${escAttr(m.id)}', '${escAttr(m.location)}', '${escAttr(m.opponent)}', '${escAttr(m.event_type)}', ${m.lawn_speed}, '${escAttr(m.notes)}'`;

        matchChunks.push(`
            <div class="history-card" style="cursor: pointer; transition: 0.2s;" onclick="fetchCloudStrikes('${escAttr(m.id)}', ${m.mallet_mass}, ${m.lawn_speed}, '${escAttr(matchDate)}')">
                <div class="card-header" style="border-bottom: 1px solid var(--border-color); margin-bottom: 8px; padding-bottom: 6px;">
                    <div>
                        <span class="swing-title">${locStr}</span>${livePill}${faultBadge}
                        <button class="icon-btn" style="display:inline-block; padding: 2px; margin-left: 5px; opacity:0.7;" onclick="event.stopPropagation(); openMatchEdit(${editArgs})">✏️</button>${copyBtn}
                        ${oppStr}
                        <div class="text-muted" style="font-size: 0.7rem; margin-top: 2px;">${visLabel}</div>
                    </div>
                    <div class="text-right">
                        <span class="swing-time">${matchDate}</span><br>
                        <span class="text-accent font-bold" style="font-size: 0.8rem;">Lawn: ${m.lawn_speed}</span>
                    </div>
                </div>
                <div class="card-basic-stats" style="grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 0;">
                    <div class="stat-block"><span class="stat-lbl">Strokes</span><span class="stat-val">${strokeCount}</span></div>
                    <div class="stat-block"><span class="stat-lbl">Sweet Spot</span><span class="stat-val text-warning">${sweetStr}</span></div>
                    <div class="stat-block"><span class="stat-lbl">Avg Dist</span><span class="stat-val text-accent">${avgDistStr}</span></div>
                    <div class="stat-block"><span class="stat-lbl">Avg |Face|</span><span class="stat-val">${avgFaceStr}</span></div>
                </div>
            </div>`);
    });
    container.innerHTML = matchChunks.join('');
}

export async function fetchCloudStrikes(matchUUID, mMass, mSpeed, mDate) {
    let container = document.getElementById('cloud-matches-container');
    container.innerHTML = '<div class="text-muted text-center p-5">Loading strokes...</div>';

    const { data: strikes, error } = await supabaseClient
        .from('strikes')
        .select('*')
        .eq('match_id', matchUUID)
        .order('seconds_into_match', { ascending: true });

    if (error || !strikes) {
        container.innerHTML = '<div class="text-danger text-center p-5">Error loading strokes.</div>';
        return;
    }

    let massG = mMass || 1000;
    let massKg = massG / 1000.0;
    let lawnVal = mSpeed || 10.0;

    const fmtSignedDeg = (v) => {
        if (v === undefined || v === null || isNaN(v)) return 'N/A';
        const clean = Math.abs(v) < 0.05 ? 0 : Number(v);
        return `${clean > 0 ? '+' : ''}${clean.toFixed(1)}°`;
    };

    const escHtml = (str) => String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const matchInfo = loadedCloudMatches.get(matchUUID) || {};
    const matchTitle = escHtml(matchInfo.location || 'Untitled Match');
    const matchOpponent = matchInfo.opponent ? escHtml(matchInfo.opponent) : '';

    let detailsHTML = `<div style="background: var(--bg-panel); border: 1px solid var(--accent-primary); border-radius: 6px; margin-bottom: 10px; overflow: hidden;">
        <div style="padding: 10px; border-bottom: 1px solid var(--border-subtle, rgba(255,255,255,0.08));">
            <div class="flex justify-between items-center gap-2" style="margin-bottom: 8px;">
                <button type="button" onclick="fetchCloudMatches()" class="drawer-btn" style="padding: 6px 12px; font-size: 0.85rem; gap: 6px;">← Back</button>
                <div class="text-right">
                    <div class="swing-time">${mDate}</div>
                    <div class="swing-time">${strikes.length} Strokes</div>
                </div>
            </div>
            <div class="swing-title" style="font-size: 1rem; font-weight: 700;">${matchTitle}</div>
            ${matchOpponent ? `<div class="text-muted" style="font-size: 0.85rem; margin-top: 2px;">vs. ${matchOpponent}</div>` : ''}
        </div>
        <div class="match-details">
            <button id="askNathanielMatchBtn" type="button" class="btn-primary" style="font-size: 0.78rem; padding: 8px 12px; text-transform: uppercase;">Ask Nathaniel About This Match 🤖</button>`;

    strikes.forEach((s, idx) => {
        const speedMps = Number(s.z_vel) || 0;
        const speedStr = speedMps > 0 ? `${(speedMps * 3.6).toFixed(1)} kph` : '--';
        const estDist = (s.est_dist_m !== null && s.est_dist_m !== undefined)
            ? Number(s.est_dist_m)
            : calculateEstimatedDistance(speedMps, massKg, lawnVal);

        const cleanDwell = (s.dwell_ms !== null && s.dwell_ms !== undefined)
            ? Number(s.dwell_ms)
            : calculateTrueDwell(speedMps, s.peak_g || 0, massKg);

        const isSoftShot = (s.off_center_mm === null || s.off_center_mm === undefined) && speedMps < 1.2;
        const offMm = isSoftShot
            ? null
            : ((s.off_center_mm !== null && s.off_center_mm !== undefined)
                ? Math.abs(Number(s.off_center_mm))
                : Math.abs(calculateOffCenterImpact(Math.abs(s.peak_twist || 0), speedMps, massG)));
        const offDir = offMm === null ? '' : (s.off_center_dir || (offMm < 2.0 ? 'C' : ((s.peak_twist || 0) > 0 ? 'R' : 'L')));
        const impactStr = offMm === null ? 'Soft' : (offMm < 2.0 ? 'Center' : `${Math.round(offMm)}mm ${offDir}`);

        const deflVal = (s.deflection_deg !== null && s.deflection_deg !== undefined)
            ? Number(s.deflection_deg)
            : Math.abs(s.peak_twist || 0) * (cleanDwell / 1000.0);

        const hasNewSchema = (s.tare_locked !== null && s.tare_locked !== undefined) || (s.downswing_twist_deg !== null && s.downswing_twist_deg !== undefined);
        const tareLocked   = hasNewSchema ? Boolean(s.tare_locked) : false;
        const faceVal      = tareLocked && s.face_angle !== null && s.face_angle !== undefined ? Number(s.face_angle) : null;
        const dsTwistVal   = (s.downswing_twist_deg !== null && s.downswing_twist_deg !== undefined) ? Number(s.downswing_twist_deg) : null;
        const launchDevVal = (s.launch_dev_deg !== null && s.launch_dev_deg !== undefined)
            ? Number(s.launch_dev_deg)
            : (faceVal !== null ? (0.80 * faceVal) + (0.40 * deflVal) : null);

        let strokeAoA = (s.aoa_deg !== null && s.aoa_deg !== undefined) ? Number(s.aoa_deg) : null;
        let leanStr = 'N/A';

        if (s.lean_deg !== null && s.lean_deg !== undefined) {
            leanStr = `${Number(s.lean_deg).toFixed(1)}° ${s.lean_dir || ''}`.trim();
        } else if (s.q0 != null && s.q1 != null && s.q2 != null && s.q3 != null) {
            const qSensorToThreeOut = new THREE.Quaternion(0.5, 0.5, 0.5, -0.5);
            const qSensorToThreeIn  = new THREE.Quaternion(0.5, 0.5, -0.5, -0.5);
            const impactRawQuat = qSensorToThreeOut.clone()
                .multiply(new THREE.Quaternion(s.q1, s.q2, s.q3, s.q0).normalize())
                .multiply(qSensorToThreeIn)
                .normalize();
            const impactEuler = new THREE.Euler().setFromQuaternion(impactRawQuat, 'YXZ');
            if (strokeAoA === null) strokeAoA = -THREE.MathUtils.radToDeg(impactEuler.x);
            const rawLean = THREE.MathUtils.radToDeg(impactEuler.z);
            leanStr = `${Math.abs(rawLean).toFixed(1)}° ${rawLean > 0.1 ? 'L' : (rawLean < -0.1 ? 'R' : '')}`.trim();
        }

        const aoaStr = strokeAoA !== null
            ? `${Math.abs(strokeAoA).toFixed(1)}° ${Math.abs(strokeAoA) < 0.2 ? 'Level' : (strokeAoA > 0 ? 'Up' : 'Dn')}`
            : 'N/A';

        const decelVal = s.decel_factor !== undefined && s.decel_factor !== null ? Number(s.decel_factor) : null;
        const decelColor = decelVal > 0 ? 'var(--success)' : (decelVal < 0 ? 'var(--danger)' : 'var(--text-main)');
        const decelHtml = decelVal !== null
            ? `<span style="color:${decelColor};">${decelVal > 0 ? '+' : ''}${Math.round(decelVal)}%</span>`
            : 'N/A';

        const downVal = s.downward_swing_time || 0;
        const cfgRadiusCm = parseFloat(document.getElementById('radiusInput')?.value) || 127;
        const backLiftCm = calculateBackswingLiftCm(s.back_arc_cm, cfgRadiusCm, s.dyn_radius_cm);
        const backLiftStr = backLiftCm !== null ? `${Math.round(backLiftCm)} cm` : '--';

        const forceN = calculateImpactForce(speedMps, massKg);
        const forceStr = `${(forceN / 1000).toFixed(2)} kN`;
        const radStr = s.dyn_radius_cm ? `${Math.round(s.dyn_radius_cm)} cm` : '--';
        const backArcStr = s.back_arc_cm ? `${Math.round(s.back_arc_cm)} cm` : '--';

        const badgeParts = [];
        if (s.fault_detected) badgeParts.push(`<span class="text-danger font-bold">⚠️ FAULT</span>`);
        if (s.is_guided)      badgeParts.push(`<span class="text-accent font-bold">🎯 GUIDED</span>`);
        const gradeBadge = badgeParts.join(' &nbsp;');

        const mins = Math.floor((s.seconds_into_match || 0) / 60);
        const secs = Math.floor((s.seconds_into_match || 0) % 60);
        const offsetStr = `+${mins}:${String(secs).padStart(2, '0')}`;

        detailsHTML += `
            <div class="history-card flat-card match-stroke-card" data-stroke-idx="${idx}" style="cursor: pointer; transition: border-color 0.15s, background 0.15s;">
                <div class="card-header">
                    <div><span class="swing-title">STROKE ${idx + 1}</span> &nbsp;${gradeBadge}</div>
                    <div class="flex items-center gap-2">
                        <span class="font-mono text-accent" style="font-size: 0.68rem; font-weight: 700;">3D ↗</span>
                        <span class="swing-time">${offsetStr}</span>
                    </div>
                </div>
                <div class="card-basic-stats" style="margin-bottom: 4px;">
                    <div class="stat-block"><span class="stat-lbl">Speed</span><span class="stat-val">${speedStr}</span></div>
                    <div class="stat-block"><span class="stat-lbl">Est Dist</span><span class="stat-val text-accent">${estDist.toFixed(1)} m</span></div>
                    <div class="stat-block"><span class="stat-lbl">Impact</span><span class="adv-val text-warning">${impactStr}</span></div>
                </div>
                <details class="more-metrics">
                    <summary>More</summary>
                    <div class="card-basic-stats">
                        <div class="stat-block"><span class="stat-lbl">Face Angle</span><span class="stat-val">${tareLocked ? fmtSignedDeg(faceVal) : '--'}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Downswing Twist</span><span class="stat-val">${fmtSignedDeg(dsTwistVal)}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Deviation (σ)</span><span class="stat-val">${tareLocked ? fmtSignedDeg(launchDevVal) : '--'}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Strike Angle</span><span class="stat-val text-accent">${aoaStr}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Lean Angle</span><span class="stat-val text-warning">${leanStr}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Deflection</span><span class="stat-val text-warning">${fmtSignedDeg(deflVal)}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Accel</span><span class="stat-val">${decelHtml}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Downswing</span><span class="stat-val">${downVal ? downVal + ' ms' : '--'}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Impact Force</span><span class="stat-val">${forceStr}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Backswing Arc</span><span class="stat-val">${backArcStr}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Backswing Lift</span><span class="stat-val">${backLiftStr}</span></div>
                        <div class="stat-block"><span class="stat-lbl">Swing Radius</span><span class="stat-val">${radStr}</span></div>
                    </div>
                </details>
            </div>`;
    });
    detailsHTML += `</div></div>`;
    container.innerHTML = detailsHTML;

    container.querySelectorAll('.match-stroke-card').forEach(card => {
        card.addEventListener('click', (e) => {
            if (e.target.closest('summary, button, a, input, select')) return;
            const idx = parseInt(card.getAttribute('data-stroke-idx'), 10);
            if (isNaN(idx) || !strikes[idx]) return;

            container.querySelectorAll('.match-stroke-card.active-cast-row').forEach(el => el.classList.remove('active-cast-row'));
            card.classList.add('active-cast-row');

            const inspectFn = window.inspectReconstructedStrike || window.inspectMatchStrike;
            if (typeof inspectFn === 'function') {
                inspectFn(strikes[idx], {
                    kind: 'match',
                    strokeNum: idx + 1,
                    targetDistM: matchInfo.target_dist_m || 10.0,
                    lawnSpeed: lawnVal,
                    massG: massG,
                    fromLiveDashboard: false
                });
            }
        });
    });

    const askMatchBtn = document.getElementById('askNathanielMatchBtn');
    if (askMatchBtn) {
        askMatchBtn.onclick = async () => {
            if (!strikes || strikes.length === 0) {
                showToast("No strokes recorded in this match yet.");
                return;
            }

            const modal = document.getElementById('ai-coach-modal');
            const content = document.getElementById('ai-coach-content');
            if (!modal || !content) return;

            content.innerHTML = '<div class="text-center p-5 text-accent font-bold syncing">🤖 Reviewing your match strokes...</div>';
            modal.showModal();

            const cachedMatch = loadedCloudMatches.get(matchUUID) || {};
            const matchMeta = {
                date: mDate,
                location: cachedMatch.location || 'Untitled Match',
                opponent: cachedMatch.opponent || null,
                eventType: cachedMatch.event_type || null,
                lawnSpeedPlummers: lawnVal,
                malletMassG: massG,
                targetDistM: cachedMatch.target_dist_m || 10.0,
                sweetSpotCm: parseFloat(document.getElementById('sweetSpotInput')?.value) || activeMallet?.sweet_spot_cm || 1.5,
                handleLengthCm: parseFloat(document.getElementById('handleLengthInput')?.value) || activeMallet?.handle_length_cm || 91.4,
                skillTier: document.getElementById('difficultySelect')?.value || 'intermediate'
            };

            const advice = await getAiMatchCoachFeedback(strikes, matchMeta);
            const safeHtml = String(advice || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

            content.innerHTML = `<div class="p-2" style="line-height: 1.6; font-size: 0.95rem; white-space: pre-wrap;">${safeHtml}</div>`;
        };
    }
}

function buildCloudCastPayload(c, index, swingId, isoTimestamp, currentTempo, ctx = {}) {
    const faceDeg = c.planeTwist ?? c.faceAngle ?? null;
    const pathDeg = (c.pathAngleRads !== undefined && c.pathAngleRads !== null)
        ? (c.pathAngleRads * (180.0 / Math.PI))
        : 0;
    const faceToPathDeg = (faceDeg !== null && faceDeg !== undefined)
        ? parseFloat((faceDeg - pathDeg).toFixed(2))
        : null;

    const massKg = ctx.massKg ?? 1.0;
    const speedMps = c.passSpeed ?? 0;
    const targetDistM = c.targetDistM ?? ctx.targetDistM ?? null;
    const launchRads = c.trueLaunchRads ?? (c.trueLaunchDeg !== undefined && c.trueLaunchDeg !== null
        ? (c.trueLaunchDeg * Math.PI / 180.0)
        : null);
    const targetLateralCm = (!c.isWhiff && targetDistM !== null && launchRads !== null)
        ? parseFloat(((targetDistM * 100.0) * Math.sin(launchRads)).toFixed(1))
        : null;

    const backArcCm = c.backArcLength ?? c.backArc ?? null;
    const backTimeMs = c.backswingTime || (c.isStrike ? (ctx.backswingTimeMs || null) : null);

    const resolvedStrikeEpoch = c.isStrike
        ? (ctx.strikeEpoch ?? c.strikeEpoch ?? null)
        : null;

    return {
        swing_id: swingId,
        session_id: ctx.sessionId ?? c.sessionId ?? null,
        strike_epoch: resolvedStrikeEpoch != null ? Math.floor(resolvedStrikeEpoch) : null,
        is_offline_backfill: !!(ctx.isOfflineBackfill || c.isOfflineBackfill),
        user_id: currentUser.id,
        mallet_id: activeMallet?.id || null,
        timestamp: isoTimestamp,
        cast_index: index,
        is_strike: !!c.isStrike,
        raw_dev_cm: c.rawDev !== undefined && c.rawDev !== null ? parseFloat(c.rawDev.toFixed(2)) : null,
        path_dev_cm: c.dev !== undefined && c.dev !== null ? parseFloat(c.dev.toFixed(2)) : null,
        dir: c.dir || null,
        off_center_mm: c.isStrike && c.offCenterMm !== undefined && c.offCenterMm !== null
            ? parseFloat(c.offCenterMm.toFixed(1))
            : null,
        shaft_lean_deg: c.lean !== undefined && c.lean !== null ? parseFloat(c.lean.toFixed(1)) : null,
        lean_dir: c.leanDir || null,
        plane_twist: faceDeg !== null && faceDeg !== undefined ? parseFloat(faceDeg.toFixed(2)) : null,
        impact_twist: c.impactTwist !== null && c.impactTwist !== undefined ? parseFloat(c.impactTwist.toFixed(2)) : null,
        face_to_path_deg: faceToPathDeg,
        strike_angle_deg: c.aoaDeg !== undefined && c.aoaDeg !== null ? parseFloat(c.aoaDeg.toFixed(2)) : null,
        deflection_deg: !c.isWhiff && c.deflectionDeg !== undefined && c.deflectionDeg !== null
            ? parseFloat(c.deflectionDeg.toFixed(2))
            : null,
        true_launch_deg: c.trueLaunchDeg !== undefined && c.trueLaunchDeg !== null
            ? parseFloat(c.trueLaunchDeg.toFixed(2))
            : null,
        true_launch_rads: launchRads,
        speed_mps: parseFloat(speedMps.toFixed(2)),
        est_dist_m: c.estDist !== undefined && c.estDist !== null ? parseFloat(c.estDist.toFixed(2)) : null,
        tempo_bpm: currentTempo > 0 ? Math.round(currentTempo) : (c.tempo > 0 ? Math.round(c.tempo) : null),
        est_acc_range: c.estAccRange ?? null,
        true_acc_range: c.trueAccRange ?? null,
        path_angle_rads: c.pathAngleRads ?? null,
        pass_force: c.passForce !== undefined && c.passForce !== null ? parseFloat(c.passForce.toFixed(1)) : null,
        applied_force_n: c.appliedForce !== undefined && c.appliedForce !== null ? parseFloat(c.appliedForce.toFixed(1)) : null,
        accel_pct: c.decelFactor !== undefined && c.decelFactor !== null && !isNaN(c.decelFactor)
            ? Math.round(c.decelFactor)
            : null,
        p_delta: c.pDelta !== undefined && c.pDelta !== null ? parseFloat(c.pDelta.toFixed(2)) : null,
        swing_radius_cm: (c.dynRadius !== undefined && c.dynRadius !== null && c.dynRadius > 0.1) ? parseFloat((c.dynRadius * 100.0).toFixed(1)) : null,
        backswing_arc_cm: backArcCm !== null && backArcCm !== undefined ? parseFloat(backArcCm.toFixed(1)) : null,
        backswing_lift_cm: c.backHeight !== undefined && c.backHeight !== null ? parseFloat(c.backHeight.toFixed(1)) : null,
        backswing_time_ms: backTimeMs ? Math.round(backTimeMs) : null,
        downswing_time_ms: c.isStrike && ctx.downwardSwingTimeMs ? Math.round(ctx.downwardSwingTimeMs) : null,
        peak_g: c.isStrike && ctx.peakG ? parseFloat(ctx.peakG.toFixed(2)) : null,
        peak_twist_dps: c.isStrike && ctx.peakTwistDps !== undefined && ctx.peakTwistDps !== null
            ? parseFloat(ctx.peakTwistDps.toFixed(1))
            : null,
        dwell_ms: c.isStrike && ctx.dwellMs ? parseFloat(ctx.dwellMs.toFixed(2)) : null,
        momentum_kgms: parseFloat((massKg * speedMps).toFixed(2)),
        target_dist_m: targetDistM,
        target_lateral_cm: targetLateralCm,
        is_hit: !!c.isHit,
        is_whiff: !!c.isWhiff,
        fault_detected: !!(c.faultDetected || c.fault_detected),
        star_rating: c.stars || null,
        lawn_speed: ctx.lawnSpeed ?? null,
        sweet_spot_cm: ctx.sweetSpotCm ?? null,
        twist_tolerance_deg: ctx.twistToleranceDeg ?? null,
        pivot_quat: c.pivotQuat ? {
            x: parseFloat(c.pivotQuat.x.toFixed(5)),
            y: parseFloat(c.pivotQuat.y.toFixed(5)),
            z: parseFloat(c.pivotQuat.z.toFixed(5)),
            w: parseFloat(c.pivotQuat.w.toFixed(5))
        } : null
    };
}

export async function createCloudTrainingSession({
    sessionTimeId,
    lawnSpeed = 10.0,
    targetDistM = 5.0,
    massG = 1000,
    singleSwing = false,
    shotClockS = 10.0,
    metronomeBpm = null,
    isActive = true,
    notes = null
}) {
    if (!currentUser) return { data: null, error: new Error('Not logged in') };

    const payload = {
        user_id: currentUser.id,
        mallet_id: activeMallet?.id || null,
        session_time_id: Math.floor(sessionTimeId),
        started_at: new Date(Math.floor(sessionTimeId) * 1000).toISOString(),
        ended_at: isActive ? null : new Date(Math.floor(sessionTimeId) * 1000).toISOString(),
        is_active: !!isActive,
        lawn_speed: parseFloat(lawnSpeed) || 10.0,
        target_dist_m: parseFloat(targetDistM) || 5.0,
        mallet_mass_g: Math.round(massG || 1000),
        single_swing: !!singleSwing,
        shot_clock_s: parseFloat(shotClockS) || 10.0,
        metronome_bpm: metronomeBpm ? Math.round(metronomeBpm) : null,
        notes: notes?.trim() || null
    };

    const { data, error } = await supabaseClient
        .from('training_sessions')
        .insert([payload])
        .select()
        .single();

    if (error) {
        console.error('Error creating training session:', error.message);
        return { data: null, error };
    }
    return { data, error: null };
}

export async function updateCloudTrainingSession(sessionId, updates = {}) {
    if (!currentUser || !sessionId) return { error: null };
    const payload = { ...updates, updated_at: new Date().toISOString() };
    const { error } = await supabaseClient
        .from('training_sessions')
        .update(payload)
        .eq('id', sessionId)
        .eq('user_id', currentUser.id);

    if (error) console.error('Error updating training session:', error.message);
    return { error };
}

export async function deleteCloudTrainingSession(sessionId) {
    if (!currentUser || !sessionId) return false;
    if (!confirm("Delete this training session and all of its recorded swings?")) return false;

    const { error } = await supabaseClient
        .from('training_sessions')
        .delete()
        .eq('id', sessionId)
        .eq('user_id', currentUser.id);

    if (error) {
        showToast("Error deleting session: " + error.message);
        return false;
    }
    showToast("Training session deleted.");
    fetchCloudTrainingSessions();
    return true;
}

export async function savePracticeCastsToCloud(castsArray, currentTempo, ctx = {}) {
    if (!currentUser || !castsArray || castsArray.length === 0) return null;

    const uniqueSwingId = ctx.swingId || crypto.randomUUID();
    const nowRealTime = Date.now();
    const lastCastHwTime = castsArray[castsArray.length - 1].time ?? 0;

    const rows = castsArray.map((c, index) => {
        const exactCastTime = c.exactEpochMs ?? (nowRealTime - (lastCastHwTime - (c.time ?? lastCastHwTime)));
        const isoTimestamp = new Date(exactCastTime).toISOString();
        return buildCloudCastPayload(c, index, uniqueSwingId, isoTimestamp, currentTempo, ctx);
    });

    const castOnlyRows = rows.filter(r => r.strike_epoch === null);
    const keyedStrikeRows = rows.filter(r => r.strike_epoch !== null);

    if (castOnlyRows.length > 0) {
        const { error } = await supabaseClient.from('practice_casts').insert(castOnlyRows);
        if (error) {
            console.error("Error saving practice casts:", error.message);
            return null;
        }
    }

    if (keyedStrikeRows.length > 0) {
        const { error } = await supabaseClient
            .from('practice_casts')
            .upsert(keyedStrikeRows, { onConflict: 'user_id,strike_epoch' });
        if (error) {
            console.error("Error upserting training strike:", error.message);
            return null;
        }
    }

    return uniqueSwingId;
}

export async function upsertTrainingStrikeToCloud(sessionId, strikePayload) {
    if (!currentUser || !strikePayload) {
        return { ok: false, error: new Error('Missing auth or strike payload') };
    }

    const row = {
        ...strikePayload,
        session_id: sessionId || strikePayload.session_id || null,
        user_id: currentUser.id
    };

    const { error } = await supabaseClient
        .from('practice_casts')
        .upsert([row], { onConflict: 'user_id,strike_epoch' });

    if (error) {
        console.error('Error upserting offline training strike:', error.message);
        return { ok: false, error };
    }
    return { ok: true, error: null };
}

export async function updatePracticeStrikeInCloud(swingId, castIndex, strikeCast, currentTempo, ctx = {}) {
    if (!currentUser || !swingId || !strikeCast) return false;

    const fullRow = buildCloudCastPayload(strikeCast, castIndex, swingId, new Date().toISOString(), currentTempo, ctx);
    delete fullRow.swing_id;
    delete fullRow.user_id;
    delete fullRow.timestamp;
    delete fullRow.cast_index;

    const { error } = await supabaseClient
        .from('practice_casts')
        .update(fullRow)
        .eq('swing_id', swingId)
        .eq('cast_index', castIndex);

    if (error) {
        console.error("Error updating practice strike in cloud:", error.message);
        return false;
    }
    return true;
}

export async function fetchCloudTraining() {
    let container = document.getElementById('cloud-training-container');
    if (!container) return;
    
    container.innerHTML = '<div class="text-muted text-center p-5">Fetching cloud swings...</div>';
    
    if (!currentUser) {
        clearDashboardData();
        container.innerHTML = '<div class="text-muted text-center p-5">Please log in to view Cloud Swings.</div>';
        return;
    }

    const { data: casts, error } = await supabaseClient
        .from('practice_casts')
        .select('*')
        .eq('user_id', currentUser.id)
        .order('timestamp', { ascending: false })
        .limit(1000);

    if (error || !casts || casts.length === 0) { 
        clearDashboardData();
        container.innerHTML = '<div class="text-muted text-center p-5">No cloud swings found.</div>'; 
        return; 
    }

    updateDashboardData(casts, playerMallets);

    let uniqueSwingIds = [...new Set(casts.map(c => c.swing_id).filter(id => id))].slice(0, 100);
    let recentCasts = casts.filter(c => uniqueSwingIds.includes(c.swing_id));

    let sessions = {};
    let sessionOrder = [];
    
    recentCasts.forEach(c => {
        let sId = c.swing_id || 'unknown';
        if (!sessions[sId]) {
            sessions[sId] = [];
            sessionOrder.push(sId);
        }
        sessions[sId].push(c);
    });

    container.innerHTML = '';
    const showRawData = document.getElementById('showCloudDataCheck')?.checked;
    
    if (showRawData) {
        const isSubscribed = document.getElementById('subscribedCheck')?.checked ?? true;
        const defaultTargetDistM = parseFloat(document.getElementById('trainerDistSetup')?.value) || 5.0;
        const massKg = (parseFloat(document.getElementById('massInput')?.value) || 1000) / 1000.0;

        const fmtSignedDeg = (v) => {
            if (v === undefined || v === null || isNaN(v)) return `N/A`;
            let clean = Math.abs(v) < 0.05 ? 0 : v;
            return `${clean > 0 ? '+' : ''}${clean.toFixed(1)}°`;
        };
        const fmtSignedPct = (v) => {
            if (v === undefined || v === null || isNaN(v)) return `N/A`;
            let rounded = Math.round(v);
            return `${rounded > 0 ? '+' : ''}${rounded}%`;
        };

        const buildCloudMetricsHeaderHTML = (cast, wasOpen = false) => {
            const distM = (cast.targetDistM !== undefined && cast.targetDistM !== null && !isNaN(cast.targetDistM))
                ? cast.targetDistM
                : defaultTargetDistM;
            const formattedDist = Number.isInteger(distM) ? `${distM}` : `${parseFloat(distM.toFixed(1))}`;
            const targetLabelStr = `TARGET: ${formattedDist}m`;

            const hitMissStr = formatTargetHitMissHTML(cast, distM);

            let velStr = cast.passSpeed ? `${(cast.passSpeed * 3.6).toFixed(1)} kph` : `--`;
            let locStr = `N/A`;
            if (cast.isStrike) {
                if (cast.offCenterMm !== undefined && cast.offCenterMm !== null) {
                    locStr = cast.offCenterMm < 2.0 ? `Center` : `${Math.round(cast.offCenterMm)}mm ${cast.dir || ''}`.trim();
                } else {
                    locStr = cast.dev < 0.2 ? `Center` : `${(cast.dev * 10).toFixed(0)}mm ${cast.dir || ''}`.trim();
                }
            } else if (cast.dev !== undefined && cast.dev !== null) {
                locStr = cast.isWhiff ? `${cast.dev.toFixed(1)}cm M` : `${cast.dev.toFixed(1)}cm ${cast.dir || ''}`.trim();
            }

            let faceDeg = cast.planeTwist !== undefined ? cast.planeTwist : cast.faceAngle;
            let faceAngleStr = fmtSignedDeg(faceDeg);
            let pathDeg = (cast.pathAngleRads || 0) * (180.0 / Math.PI);
            let swingPathStr = (cast.pathAngleRads !== undefined && cast.pathAngleRads !== null) ? fmtSignedDeg(pathDeg) : `N/A`;
            let pathTwistStr = (cast.faceToPathDeg !== undefined && cast.faceToPathDeg !== null)
                ? fmtSignedDeg(cast.faceToPathDeg)
                : (faceDeg !== undefined && faceDeg !== null ? fmtSignedDeg(faceDeg - pathDeg) : `N/A`);
            let devSigmaStr = (!cast.isWhiff && cast.trueLaunchDeg !== undefined && cast.trueLaunchDeg !== null)
                ? fmtSignedDeg(cast.trueLaunchDeg)
                : (cast.isWhiff ? `Mishit` : `N/A`);

            let hasAoa = cast.isStrike && cast.aoaDeg !== undefined && cast.aoaDeg !== null;
            let cAoa = hasAoa ? cast.aoaDeg : 0;
            let cAoaDir = Math.abs(cAoa) < 0.2 ? 'Level' : (cAoa > 0 ? 'Up' : 'Dn');
            let aoaStr = hasAoa ? `${Math.abs(cAoa).toFixed(1)}° ${cAoaDir}` : `N/A`;

            let leanStr = (cast.lean !== undefined && cast.lean !== null)
                ? `${cast.lean.toFixed(1)}° ${cast.leanDir || ''}`.trim()
                : `N/A`;
            let deflStr = (!cast.isWhiff && cast.deflectionDeg !== undefined && cast.deflectionDeg !== null)
                ? `${cast.isStrike ? '' : '~'}${fmtSignedDeg(cast.deflectionDeg)}`
                : `N/A`;
            let strikeForceStr = cast.isStrike
                ? `${((cast.passForce || calculateImpactForce(cast.passSpeed || 0, massKg)) / 1000).toFixed(2)} kN`
                : `N/A`;
            let accelStr = fmtSignedPct(cast.decelFactor);
            let tempoStr = cast.tempo > 0 ? `${Math.round(cast.tempo)} BPM` : `--`;
            let backArcStr = (cast.backArcLength !== undefined && cast.backArcLength !== null)
                ? `${Math.round(cast.backArcLength)} cm`
                : `--`;
            let backLiftStr = (cast.backHeight !== undefined && cast.backHeight !== null)
                ? `${Math.round(cast.backHeight)} cm`
                : `--`;
            let swingRadStr = (cast.swingRadiusCm !== null && cast.swingRadiusCm !== undefined)
                ? `${Math.round(cast.swingRadiusCm)} cm`
                : `--`;

            let proBadge = `<span class="text-accent">PRO</span>`;
            let dispFace     = isSubscribed ? faceAngleStr : proBadge;
            let dispPath     = isSubscribed ? swingPathStr : proBadge;
            let dispDevSigma = isSubscribed ? devSigmaStr  : proBadge;
            let dispTwist    = isSubscribed ? pathTwistStr : proBadge;
            let dispAoa      = isSubscribed ? aoaStr       : proBadge;
            let dispLean     = isSubscribed ? leanStr      : proBadge;
            let dispDefl     = isSubscribed ? deflStr      : proBadge;
            let dispAccel    = isSubscribed ? accelStr     : proBadge;
            let dispTempo    = isSubscribed ? tempoStr     : proBadge;
            let dispSwingRad = isSubscribed ? swingRadStr  : proBadge;

            return `
                <div class="card-basic-stats" style="margin-bottom: 4px;">
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Mallet head speed through the bottom of the swing (kph).">Speed</span><span class="stat-val">${velStr}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Projected lateral miss or hit at the target distance (cm Left/Right of target center).">${targetLabelStr}</span><span class="stat-val">${hitMissStr}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Strike location on the mallet face relative to center (mm Left/Right).">Impact</span><span class="adv-val text-warning">${locStr}</span></div>
                </div>
                <details class="more-metrics" ${wasOpen ? 'open' : ''}>
                    <summary>More</summary>
                    <div class="card-basic-stats">
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Angle of the mallet face relative to the target line at impact (+ Left / - Right).">Face Angle</span><span class="stat-val">${dispFace}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Horizontal travel direction of the mallet head into impact relative to the target line (+ Left / - Right).">Swing Path</span><span class="stat-val">${dispPath}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Angle of the mallet face relative to the swing path (+ Left / - Right).">Twist</span><span class="stat-val">${dispTwist}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Vertical angle of attack of the mallet head into the ball (+ Up / - Down).">Strike Angle</span><span class="stat-val text-accent">${dispAoa}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Sideways tilt (roll) of the mallet head at impact (Left / Right).">Lean Angle</span><span class="stat-val text-warning">${dispLean}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Degrees the mallet face twisted left (+) or right (-) during ball contact.">Deflection</span><span class="stat-val text-warning">${dispDefl}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Total horizontal ball launch angle (σ) off the target line, combining face angle, swing path, and collision deflection.">Deviation (σ)</span><span class="stat-val">${dispDevSigma}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Change in mallet head speed entering impact (+ accelerating through the ball / - decelerating).">Accel</span><span class="stat-val">${dispAccel}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Overall cadence of the full swing cycle in beats per minute (BPM).">Tempo</span><span class="stat-val">${dispTempo}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Distance the mallet travels along the swing arc during the backswing (cm).">Backswing Arc</span><span class="stat-val">${backArcStr}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Maximum vertical height the mallet face lifts above the lawn in the backswing (cm).">Backswing Lift</span><span class="stat-val">${backLiftStr}</span></div>
                        <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="this.classList.toggle('active-tooltip')" data-tooltip="Effective pivot radius of your downswing arc (cm). Shorter = wristy/choked-up; longer = flat/sweeping delivery.">Swing Radius</span><span class="stat-val">${dispSwingRad}</span></div>
                    </div>
                </details>
            `;
        };

        const mappedSessions = {};
        const sessionChunks = [];

        sessionOrder.forEach((sId, sIdx) => {
            let sessionCasts = sessions[sId];
            sessionCasts.sort((a, b) => a.cast_index - b.cast_index);

            let swingNum = sessionOrder.length - sIdx;
            let sessionTime = new Date(sessionCasts[0].timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            let sessionDate = new Date(sessionCasts[0].timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' });

            let mappedList = sessionCasts.map(c => {
                let isWhiff = c.is_whiff ?? (c.est_acc_range === null || c.est_acc_range === undefined);
                let trueLaunchDeg = c.true_launch_deg;
                let trueLaunchRads = c.true_launch_rads;

                // Backfill launch angle for legacy rows saved prior to schema expansion
                if (!isWhiff && (trueLaunchDeg === undefined || trueLaunchDeg === null) &&
                    c.plane_twist !== undefined && c.plane_twist !== null) {
                    let faceRads = c.plane_twist * (Math.PI / 180.0);
                    let pathRads = c.path_angle_rads || 0;
                    trueLaunchRads = (0.80 * faceRads) + (0.20 * pathRads);
                    trueLaunchDeg = trueLaunchRads * (180.0 / Math.PI);
                }

                return {
                    rawDev: c.raw_dev_cm ?? 0,
                    planeTwist: c.plane_twist,
                    faceAngle: c.plane_twist,
                    faceToPathDeg: c.face_to_path_deg,
                    pathAngleRads: c.path_angle_rads,
                    aoaDeg: c.strike_angle_deg,
                    deflectionDeg: c.deflection_deg,
                    trueLaunchDeg: trueLaunchDeg,
                    trueLaunchRads: trueLaunchRads,
                    passSpeed: c.speed_mps,
                    passForce: c.pass_force,
                    appliedForce: c.applied_force_n,
                    decelFactor: c.accel_pct,
                    isStrike: !!c.is_strike,
                    dev: c.path_dev_cm ?? 0,
                    dir: c.dir,
                    offCenterMm: c.off_center_mm,
                    lean: c.shaft_lean_deg,
                    leanDir: c.lean_dir,
                    estDist: c.est_dist_m,
                    pDelta: c.p_delta,
                    swingRadiusCm: c.swing_radius_cm,
                    estAccRange: c.est_acc_range,
                    trueAccRange: c.true_acc_range,
                    backArcLength: c.backswing_arc_cm,
                    backHeight: c.backswing_lift_cm,
                    backswingTime: c.backswing_time_ms,
                    tempo: c.tempo_bpm,
                    targetDistM: c.target_dist_m,
                    isWhiff: isWhiff,
                    stars: c.star_rating || "",
                    isHit: !!c.is_hit
                };
            });

            let displayCast = mappedList.find(c => c.isStrike) || mappedList[mappedList.length - 1];
            mappedSessions[sId] = { list: mappedList, defaultCast: displayCast };

            let castsHtml = mappedList.map((mc, idx) => {
                return buildCastRowHTML(mc, idx, sIdx, false)
                    .replace('highlight-pass-btn', 'cloud-cast-row')
                    .replace(`data-swing-index="${sIdx}"`, `data-cloud-swing-id="${sId}"`);
            }).join('');

            sessionChunks.push(`
                <div class="history-card">
                    <div class="card-header" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">
                        <div class="flex items-center gap-2">
                            <span class="swing-title" data-reset-cloud-swing="${sId}" style="cursor: pointer; text-decoration: underline; text-underline-offset: 4px; white-space: nowrap;" title="Click to show final pass metrics">SWING ${swingNum}</span>
                            <button class="icon-btn text-danger" style="display:inline-block; padding: 2px; opacity:0.7;" onclick="deleteCloudSession('${sId}')" title="Delete Swing">🗑️</button>
                        </div>
                        <div class="flex items-center gap-2">
                            <span class="swing-time" style="white-space: nowrap;">${sessionDate} ${sessionTime}</span>
                        </div>
                    </div>

                    <div id="cloud-cast-container-${sId}" class="mt-3">
                        ${castsHtml}
                    </div>

                    <div id="cloud-swing-header-${sId}" class="mt-3">
                        ${buildCloudMetricsHeaderHTML(displayCast, false)}
                    </div>
                </div>`);
        });
        container.innerHTML = sessionChunks.join('');

        container.querySelectorAll('.expand-icon').forEach(el => el.style.display = 'none');
        container.querySelectorAll('.cast-details').forEach(el => {
            el.style.display = 'none';
            el.classList.remove('flex-col');
        });

        container.querySelectorAll('.cloud-cast-row').forEach(row => {
            row.onclick = () => {
                const sId = row.getAttribute('data-cloud-swing-id');
                const castIdx = parseInt(row.getAttribute('data-cast-index'), 10);
                const sess = mappedSessions[sId];
                if (!sess || isNaN(castIdx) || !sess.list[castIdx]) return;

                const headerDiv = document.getElementById(`cloud-swing-header-${sId}`);
                const wasOpen = !!headerDiv?.querySelector('details.more-metrics')?.open;
                const isAlreadyActive = row.classList.contains('active-cast-row');

                container.querySelectorAll('.cloud-cast-row.active-cast-row').forEach(el => el.classList.remove('active-cast-row'));

                if (isAlreadyActive) {
                    if (headerDiv) headerDiv.innerHTML = buildCloudMetricsHeaderHTML(sess.defaultCast, wasOpen);
                } else {
                    row.classList.add('active-cast-row');
                    if (headerDiv) headerDiv.innerHTML = buildCloudMetricsHeaderHTML(sess.list[castIdx], wasOpen);
                }
            };
        });

        container.querySelectorAll('[data-reset-cloud-swing]').forEach(titleEl => {
            titleEl.onclick = () => {
                const sId = titleEl.getAttribute('data-reset-cloud-swing');
                const sess = mappedSessions[sId];
                if (!sess) return;
                container.querySelectorAll('.cloud-cast-row.active-cast-row').forEach(el => el.classList.remove('active-cast-row'));
                const headerDiv = document.getElementById(`cloud-swing-header-${sId}`);
                const wasOpen = !!headerDiv?.querySelector('details.more-metrics')?.open;
                if (headerDiv) headerDiv.innerHTML = buildCloudMetricsHeaderHTML(sess.defaultCast, wasOpen);
            };
        });
    }
}

export async function deleteCloudSession(swingId, parentSessionId = null) {
    if (!confirm("Are you sure you want to delete this swing?")) return;
    
    const { error } = await supabaseClient
        .from('practice_casts')
        .delete()
        .eq('swing_id', swingId);
        
    if (error) {
        showToast("Error deleting swing: " + error.message);
    } else {
        showToast("Swing deleted.");
        if (parentSessionId) fetchCloudTrainingSessionDetail(parentSessionId);
        else fetchCloudTraining();
    }
}

export async function getAiCoachFeedback(recentCasts, targetDist, context = {}) {
    if (!currentUser) return "Please log in to consult the AI Coach.";

    const cleanPasses = (recentCasts || []).map((c, idx) => {
        const faceDeg = c.planeTwist ?? c.faceAngle ?? null;
        const pathDeg = (c.pathAngleRads || 0) * (180.0 / Math.PI);
        const launchRads = c.trueLaunchRads ?? (c.trueLaunchDeg !== undefined && c.trueLaunchDeg !== null
            ? (c.trueLaunchDeg * Math.PI / 180.0)
            : null);
        const lateralCm = (!c.isWhiff && launchRads !== null)
            ? parseFloat(((targetDist * 100.0) * Math.sin(launchRads)).toFixed(1))
            : null;
        const impactLoc = c.isStrike
            ? (c.dev < 0.2 ? "Center" : `${Math.round(c.dev * 10)}mm ${c.dir || ""}`.trim())
            : (c.isWhiff ? `${(c.dev || 0).toFixed(1)}cm Mishit` : (c.dev < 0.2 ? "Center" : `${c.dev.toFixed(1)}cm ${c.dir || ""}`.trim()));

        return {
            pass: c.isStrike ? "Ball Strike" : `Practice Cast #${idx + 1}`,
            isStrike: !!c.isStrike,
            isWhiff: !!c.isWhiff,
            isHit: !!c.isHit,
            speedKph: c.passSpeed ? parseFloat((c.passSpeed * 3.6).toFixed(1)) : null,
            estDistM: c.estDist !== undefined && c.estDist !== null ? parseFloat(c.estDist.toFixed(1)) : null,
            impactLocation: impactLoc,
            faceAngleDeg: faceDeg !== null ? parseFloat(faceDeg.toFixed(1)) : null,
            swingPathDeg: parseFloat(pathDeg.toFixed(1)),
            faceToPathDeg: faceDeg !== null ? parseFloat((faceDeg - pathDeg).toFixed(1)) : null,
            launchDeviationDeg: (!c.isWhiff && c.trueLaunchDeg !== undefined && c.trueLaunchDeg !== null) ? parseFloat(c.trueLaunchDeg.toFixed(1)) : null,
            targetLateralErrorCm: lateralCm,
            strikeAngleAoaDeg: (c.isStrike && c.aoaDeg !== undefined && c.aoaDeg !== null) ? parseFloat(c.aoaDeg.toFixed(1)) : null,
            shaftLean: (c.lean !== undefined && c.lean !== null) ? `${c.lean.toFixed(1)}° ${c.leanDir || ""}`.trim() : null,
            collisionDeflectionDeg: (c.isStrike && c.deflectionDeg !== undefined && c.deflectionDeg !== null) ? parseFloat(c.deflectionDeg.toFixed(1)) : null,
            preImpactAccelPct: (c.decelFactor !== undefined && c.decelFactor !== null && !isNaN(c.decelFactor)) ? Math.round(c.decelFactor) : null,
            tempoBpm: c.tempo > 0 ? Math.round(c.tempo) : null,
            pendulumDeltaCm: (c.pDelta !== undefined && c.pDelta !== null && !isNaN(c.pDelta)) ? Math.round(c.pDelta) : null,
            swingRadiusCm: (c.dynRadius !== undefined && c.dynRadius !== null && c.dynRadius > 0.1) ? Math.round(c.dynRadius * 100) : null,
            backswingArcCm: (c.backArcLength ?? c.backArc) ? Math.round(c.backArcLength ?? c.backArc) : null,
            backswingLiftCm: (c.backHeight !== undefined && c.backHeight !== null) ? Math.round(c.backHeight) : null,
            faultDetected: !!c.faultDetected
        };
    });

    const { data, error } = await supabaseClient.functions.invoke('swift-function', {
        body: { swings: cleanPasses, targetDistance: targetDist, context }
    });

    if (error) {
        console.error("AI Coach error:", error);
        return "Unable to reach AI Coach right now.";
    }
    
    return data.advice;
}

function buildMatchSummaryForCoach(strikes, meta = {}) {
    const massG = meta.malletMassG || 1000;
    const massKg = massG / 1000.0;
    const lawnSpeed = meta.lawnSpeedPlummers || 10.0;
    const sweetSpotMm = (meta.sweetSpotCm || 1.5) * 10.0;
    const handleLenCm = meta.handleLengthCm || 91.4;

    const avg = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
    const med = (arr) => {
        if (!arr.length) return null;
        const s = [...arr].sort((a, b) => a - b);
        const mid = Math.floor(s.length / 2);
        return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    };
    const r1 = (v) => (v === null || v === undefined || isNaN(v)) ? null : parseFloat(Number(v).toFixed(1));
    const r2 = (v) => (v === null || v === undefined || isNaN(v)) ? null : parseFloat(Number(v).toFixed(2));

    const parsed = strikes.map((s, idx) => {
        const speedMps = Number(s.z_vel) || 0;
        const estDistM = (s.est_dist_m != null) ? Number(s.est_dist_m) : calculateEstimatedDistance(speedMps, massKg, lawnSpeed);
        const dwellMs = (s.dwell_ms != null) ? Number(s.dwell_ms) : calculateTrueDwell(speedMps, s.peak_g || 0, massKg);
        const isSoftShot = (s.off_center_mm == null) && speedMps < 1.2;
        const offMm = isSoftShot
            ? null
            : ((s.off_center_mm != null)
                ? Math.abs(Number(s.off_center_mm))
                : Math.abs(calculateOffCenterImpact(Math.abs(s.peak_twist || 0), speedMps, massG)));
        const offDir = offMm === null ? null : (s.off_center_dir || (offMm < 2.0 ? 'C' : ((s.peak_twist || 0) > 0 ? 'R' : 'L')));
        const deflDeg = (s.deflection_deg != null)
            ? Number(s.deflection_deg)
            : Math.abs(s.peak_twist || 0) * (dwellMs / 1000.0);

        const tareLocked = Boolean(s.tare_locked);
        const isGuided   = Boolean(s.is_guided);
        const faceAngleDeg = (tareLocked && s.face_angle != null) ? Number(s.face_angle) : null;
        const downswingTwistDeg = (s.downswing_twist_deg != null) ? Number(s.downswing_twist_deg) : null;
        const launchDevDeg = (s.launch_dev_deg != null)
            ? Number(s.launch_dev_deg)
            : (faceAngleDeg !== null ? (0.80 * faceAngleDeg) + (0.40 * deflDeg) : null);

        const aoaDeg = (s.aoa_deg != null) ? Number(s.aoa_deg) : null;
        const leanDeg = (s.lean_deg != null) ? Number(s.lean_deg) : null;
        const accelPct = (s.decel_factor != null) ? Number(s.decel_factor) : null;
        const radiusCm = (s.dyn_radius_cm != null) ? Number(s.dyn_radius_cm) : null;
        const downMs = Number(s.downward_swing_time) || 0;
        const pDeltaCm = downMs > 0 ? calculatePendulumDelta(4.0 * (downMs / 1000.0), handleLenCm) : null;
        const errorBudgetDeg = launchDevDeg !== null ? Math.abs(launchDevDeg) : (0.40 * Math.abs(deflDeg || 0));

        return {
            strokeNum: idx + 1,
            elapsedSec: s.seconds_into_match || 0,
            speedKph: speedMps * 3.6,
            estDistM,
            offMm,
            offDir,
            inSweetSpot: offMm !== null ? (offMm <= sweetSpotMm) : null,
            deflDeg,
            tareLocked,
            isGuided,
            faceAngleDeg,
            downswingTwistDeg,
            launchDevDeg,
            aoaDeg,
            leanDeg,
            leanDir: s.lean_dir || '',
            accelPct,
            radiusCm,
            pDeltaCm,
            faultDetected: !!s.fault_detected,
            isGood: s.is_good_strike === true,
            errorBudgetDeg
        };
    });

    const summarizeGroup = (arr) => {
        if (!arr.length) return null;
        const locked    = arr.filter(x => x.tareLocked && x.faceAngleDeg !== null);
        const faceAngles = locked.map(x => x.faceAngleDeg);
        const dsTwists  = arr.map(x => x.downswingTwistDeg).filter(v => v !== null);
        const firm      = arr.filter(x => x.offMm !== null);
        const defls     = arr.map(x => Math.abs(x.deflDeg));
        const gripRatios = firm.filter(x => x.offMm >= 2.0).map(x => Math.abs(x.deflDeg) / x.offMm);
        const aoas      = arr.map(x => x.aoaDeg).filter(v => v !== null);
        const leans     = arr.map(x => x.leanDeg).filter(v => v !== null);
        const accels    = arr.map(x => x.accelPct).filter(v => v !== null);
        const radii     = arr.map(x => x.radiusCm).filter(v => v !== null);
        const pDeltas   = arr.map(x => x.pDeltaCm).filter(v => v !== null);

        const leftMisses  = firm.filter(x => x.offDir === 'L').length;
        const rightMisses = firm.filter(x => x.offDir === 'R').length;

        return {
            count: arr.length,
            tareLockedPct: Math.round((locked.length / arr.length) * 100),
            guidedCount: arr.filter(x => x.isGuided).length,
            sweetSpotPct: firm.length ? Math.round((firm.filter(x => x.inSweetSpot).length / firm.length) * 100) : null,
            avgSpeedKph: r1(avg(arr.map(x => x.speedKph))),
            avgEstDistM: r1(avg(arr.map(x => x.estDistM))),
            avgAbsFaceAngleDeg: r2(avg(faceAngles.map(Math.abs))),
            signedFaceBiasDeg: r2(avg(faceAngles)),
            avgAbsDownswingTwistDeg: r2(avg(dsTwists.map(Math.abs))),
            signedDownswingTwistBiasDeg: r2(avg(dsTwists)),
            avgOffCenterMm: r1(avg(firm.map(x => x.offMm))),
            offCenterCounts: { left: leftMisses, right: rightMisses, center: firm.length - leftMisses - rightMisses },
            avgAbsDeflectionDeg: r2(avg(defls)),
            deflectionPerMm: r2(avg(gripRatios)),
            avgAoaDeg: r1(avg(aoas)),
            avgLeanDeg: r1(avg(leans)),
            medianAccelPct: med(accels) !== null ? Math.round(med(accels)) : null,
            avgSwingRadiusCm: radii.length ? Math.round(avg(radii)) : null,
            avgPDeltaCm: pDeltas.length ? Math.round(avg(pDeltas)) : null
        };
    };

    // Pace split: soft/touch vs. firm/power shots (when >= 6 strokes)
    let paceComparison = null;
    if (parsed.length >= 6) {
        const medSpeed = med(parsed.map(x => x.speedKph));
        const soft = parsed.filter(x => x.speedKph < medSpeed);
        const firm = parsed.filter(x => x.speedKph >= medSpeed);
        if (soft.length >= 2 && firm.length >= 2) {
            paceComparison = {
                splitThresholdKph: r1(medSpeed),
                softShots: summarizeGroup(soft),
                firmShots: summarizeGroup(firm)
            };
        }
    }

    // Guided vs. Passive split (Practice Games when both exist)
    let guidedComparison = null;
    const guidedShots  = parsed.filter(x => x.isGuided);
    const passiveShots = parsed.filter(x => !x.isGuided);
    if (guidedShots.length >= 2 && passiveShots.length >= 2) {
        guidedComparison = {
            guidedShots: summarizeGroup(guidedShots),
            passiveShots: summarizeGroup(passiveShots)
        };
    }

    // Fatigue / drift split: first third vs. final third (when >= 9 strokes)
    let fatigueTrend = null;
    if (parsed.length >= 9) {
        const third = Math.floor(parsed.length / 3);
        fatigueTrend = {
            earlyThird: summarizeGroup(parsed.slice(0, third)),
            lateThird: summarizeGroup(parsed.slice(-third))
        };
    }

    const fmtImpact = (x) => x.offMm === null ? 'Soft' : (x.offMm < 2.0 ? 'Center' : `${Math.round(x.offMm)}mm ${x.offDir}`);

    const faultStrokes = parsed
        .filter(x => x.faultDetected)
        .slice(0, 5)
        .map(x => ({
            stroke: x.strokeNum,
            isGuided: x.isGuided,
            speedKph: r1(x.speedKph),
            estDistM: r1(x.estDistM),
            impact: fmtImpact(x),
            aoaDeg: r1(x.aoaDeg),
            accelPct: x.accelPct !== null ? Math.round(x.accelPct) : null
        }));

    const notableOutliers = [...parsed]
        .sort((a, b) => b.errorBudgetDeg - a.errorBudgetDeg)
        .slice(0, 4)
        .map(x => ({
            stroke: x.strokeNum,
            isGuided: x.isGuided,
            tareLocked: x.tareLocked,
            speedKph: r1(x.speedKph),
            estDistM: r1(x.estDistM),
            faceAngleDeg: r1(x.faceAngleDeg),
            downswingTwistDeg: r1(x.downswingTwistDeg),
            impact: fmtImpact(x),
            deflectionDeg: r1(x.deflDeg),
            aoaDeg: r1(x.aoaDeg),
            accelPct: x.accelPct !== null ? Math.round(x.accelPct) : null
        }));

    return {
        matchInfo: {
            ...meta,
            totalStrokes: parsed.length,
            guidedCount: guidedShots.length,
            faultCount: parsed.filter(x => x.faultDetected).length
        },
        overall: summarizeGroup(parsed),
        paceComparison,
        guidedComparison,
        fatigueTrend,
        faultStrokes,
        notableOutliers
    };
}

export async function getAiMatchCoachFeedback(strikes, matchMeta = {}) {
    if (!currentUser) return "Please log in to consult the AI Coach.";
    if (!strikes || strikes.length === 0) return "No strokes recorded in this match yet.";

    const matchSummary = buildMatchSummaryForCoach(strikes, matchMeta);

    const { data, error } = await supabaseClient.functions.invoke('swift-function', {
        body: { mode: 'match', matchSummary }
    });

    if (error) {
        console.error("AI Match Coach error:", error);
        return "Unable to reach AI Coach right now.";
    }

    return data.advice;
}
// ============================================================================
// 4. OVERVIEW-FIRST TRAINING SESSIONS & SESSION-LEVEL NATHANIEL COACH
// ============================================================================
const loadedCloudTrainingSessions = new Map();

export function getLoadedTrainingSessionMeta(sessionId) {
    return loadedCloudTrainingSessions.get(sessionId) || null;
}

export async function fetchSessionCasts(sessionId) {
    if (!currentUser || !sessionId) return { data: [], error: new Error('Missing auth or session ID') };

    const { data, error } = await supabaseClient
        .from('practice_casts')
        .select('*')
        .eq('user_id', currentUser.id)
        .eq('session_id', sessionId)
        .order('timestamp', { ascending: true })
        .order('cast_index', { ascending: true });

    if (error) {
        console.error('Error fetching session casts:', error.message);
        return { data: [], error };
    }
    return { data: data || [], error: null };
}

export async function fetchCloudTrainingSessions() {
    const container = document.getElementById('cloud-sessions-container');
    if (!container) return;

    if (!currentUser) {
        container.innerHTML = '<div class="text-muted text-center p-5">Please log in to view Training Sessions.</div>';
        return;
    }

    container.innerHTML = '<div class="text-muted text-center p-5">Fetching training sessions...</div>';

    const { data: sessions, error } = await supabaseClient
        .from('training_sessions_summary')
        .select('*')
        .eq('user_id', currentUser.id)
        .order('started_at', { ascending: false })
        .limit(20);

    if (error) {
        container.innerHTML = `<div class="text-danger text-center p-5">Error loading sessions: ${error.message}</div>`;
        return;
    }

    const escHtml = (str) => String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const escAttr = (str) => String(str || '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/"/g, '&quot;');

    loadedCloudTrainingSessions.clear();
    const liveMeta = typeof window.getActiveTrainingSessionMeta === 'function'
        ? window.getActiveTrainingSessionMeta()
        : null;

    const chunks = [];

    const liveBuf = typeof window.getLiveSwingBufferMeta === 'function'
        ? window.getLiveSwingBufferMeta()
        : { count: 0, sessionId: null, inTrainingSession: false };

    // Pin Live Session card at top whenever an On-Court Session is running OR recent live 25 Hz swings are in RAM
    if (liveMeta) {
        const liveSwings = liveMeta.swingCount ?? 0;
        const liveStrikes = liveMeta.strikeCount ?? 0;
        const liveTarget = liveMeta.targetDistM ?? 5;
        const liveLawn = liveMeta.lawnSpeed ?? 10;
        chunks.push(`
            <div class="history-card" style="cursor: pointer; border-color: var(--accent-primary);" onclick="window.openLiveSessionDrilldown?.()">
                <div class="card-header" style="border-bottom: 1px solid var(--border-color); margin-bottom: 8px; padding-bottom: 6px;">
                    <div>
                        <span class="swing-title text-accent">ON-COURT SESSION</span>
                        <span class="text-danger font-bold" style="font-size: 0.72rem; margin-left: 6px;">● LIVE SESSION</span>
                    </div>
                    <div class="text-right">
                        <span class="text-accent font-bold" style="font-size: 0.78rem;">Target: ${liveTarget}m · Lawn: ${liveLawn}</span>
                    </div>
                </div>
                <div class="card-basic-stats" style="grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 0;">
                    <div class="stat-block"><span class="stat-lbl">Swings</span><span class="stat-val">${liveSwings}</span></div>
                    <div class="stat-block"><span class="stat-lbl">Strikes</span><span class="stat-val text-accent">${liveStrikes}</span></div>
                    <div class="stat-block"><span class="stat-lbl">View</span><span class="stat-val text-accent">Open ↗</span></div>
                </div>
            </div>`);
    }

    if (!liveMeta && liveBuf.count > 0) {
        chunks.push(`
            <div class="history-card" style="cursor: pointer; border-color: var(--accent-primary);" onclick="window.openLiveSessionDrilldown?.()">
                <div class="card-header" style="border-bottom: none; margin-bottom: 0; padding-bottom: 0;">
                    <div>
                        <span class="swing-title text-accent">RECENT LIVE SWINGS (${liveBuf.count})</span>
                        <div class="text-muted" style="font-size: 0.72rem; margin-top: 2px;">Full 25 Hz trace, wobble/twist ribbons &amp; replay</div>
                    </div>
                    <span class="font-mono text-accent font-bold" style="font-size: 0.78rem;">Open ↗</span>
                </div>
            </div>`);
    }

    const list = (sessions || []).filter(s => !liveMeta?.id || s.id !== liveMeta.id);

    if (list.length === 0 && !liveMeta && liveBuf.count === 0) {
        container.innerHTML = '<div class="text-muted text-center p-5">No training sessions recorded yet.</div>';
        return;
    }

    list.forEach(s => {
        loadedCloudTrainingSessions.set(s.id, s);
        const startDt = s.started_at ? new Date(s.started_at) : new Date((s.session_time_id || 0) * 1000);
        const dateStr = startDt.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

        const minD = s.min_target_dist_m != null ? Number(s.min_target_dist_m) : Number(s.target_dist_m || 5);
        const maxD = s.max_target_dist_m != null ? Number(s.max_target_dist_m) : minD;
        const targetStr = Math.abs(maxD - minD) >= 0.05 ? `${minD}–${maxD}m` : `${minD}m`;

        const swingStr = `${s.swing_count ?? 0} / ${s.strike_count ?? 0}`;
        const hitStr = s.hit_pct != null ? `${Math.round(Number(s.hit_pct))}%` : '--';
        const sweetStr = s.sweet_spot_pct != null ? `${Math.round(Number(s.sweet_spot_pct))}%` : '--';
        const faceStr = s.avg_abs_face_deg != null ? `±${Number(s.avg_abs_face_deg).toFixed(1)}°` : '--';
        const offlineBadge = (s.offline_strike_count > 0)
            ? `<span class="text-warning font-bold" style="font-size: 0.68rem; margin-left: 6px;">OFFLINE ×${s.offline_strike_count}</span>`
            : '';
        const faultBadge = (s.fault_count > 0)
            ? `<span class="text-danger font-bold" style="font-size: 0.68rem; margin-left: 6px;">⚠️ ${s.fault_count}</span>`
            : '';
        const notesPreview = s.notes
            ? `<div class="text-muted" style="font-size: 0.72rem; margin-top: 2px;">${escHtml(s.notes)}</div>`
            : '';

        chunks.push(`
            <div class="history-card" style="cursor: pointer; transition: 0.2s;" onclick="fetchCloudTrainingSessionDetail('${escAttr(s.id)}')">
                <div class="card-header" style="border-bottom: 1px solid var(--border-color); margin-bottom: 8px; padding-bottom: 6px;">
                    <div>
                        <span class="swing-title">${dateStr}</span>${offlineBadge}${faultBadge}
                        <button class="icon-btn" style="display:inline-block; padding: 2px; margin-left: 4px; opacity: 0.8;" title="Session Report Card" onclick="event.stopPropagation(); window.openSessionReportCard?.('${escAttr(s.id)}')">📊</button>
                        <button class="icon-btn text-danger" style="display:inline-block; padding: 2px; margin-left: 2px; opacity: 0.7;" title="Delete Session" onclick="event.stopPropagation(); deleteCloudTrainingSession('${escAttr(s.id)}')">🗑️</button>
                        ${notesPreview}
                    </div>
                    <div class="text-right">
                        <span class="text-accent font-bold" style="font-size: 0.78rem;">${targetStr} · Lawn ${Number(s.lawn_speed || 10).toFixed(1)}</span>
                    </div>
                </div>
                <div class="card-basic-stats" style="grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 0;">
                    <div class="stat-block"><span class="stat-lbl">Swg / Strk</span><span class="stat-val">${swingStr}</span></div>
                    <div class="stat-block"><span class="stat-lbl">Hit %</span><span class="stat-val text-success">${hitStr}</span></div>
                    <div class="stat-block"><span class="stat-lbl">Sweet Spot</span><span class="stat-val text-warning">${sweetStr}</span></div>
                    <div class="stat-block"><span class="stat-lbl">Avg |Face|</span><span class="stat-val">${faceStr}</span></div>
                </div>
            </div>`);
    });

    container.innerHTML = chunks.join('');
}

export async function fetchCloudTrainingSessionDetail(sessionId) {
    const container = document.getElementById('cloud-sessions-container');
    if (!container || !currentUser || !sessionId) return;

    const liveBuf = typeof window.getLiveSwingBufferMeta === 'function'
        ? window.getLiveSwingBufferMeta()
        : { count: 0, sessionId: null };
    if (liveBuf.count > 0 && liveBuf.sessionId === sessionId && typeof window.openLiveSessionDrilldown === 'function') {
        window.openLiveSessionDrilldown();
        return;
    }

    container.innerHTML = '<div class="text-muted text-center p-5">Loading session swings...</div>';

    let sessionMeta = loadedCloudTrainingSessions.get(sessionId);
    if (!sessionMeta) {
        const { data: metaRow } = await supabaseClient
            .from('training_sessions_summary')
            .select('*')
            .eq('id', sessionId)
            .eq('user_id', currentUser.id)
            .maybeSingle();
        if (metaRow) {
            sessionMeta = metaRow;
            loadedCloudTrainingSessions.set(sessionId, metaRow);
        }
    }

    const { data: rows, error } = await fetchSessionCasts(sessionId);
    if (error) {
        container.innerHTML = `<div class="text-danger text-center p-5">Error loading session: ${error.message}</div>`;
        return;
    }

    const escAttr = (str) => String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const isSubscribed = document.getElementById('subscribedCheck')?.checked ?? true;
    const defaultTargetDistM = Number(sessionMeta?.target_dist_m) || 5.0;
    const sessionLawnSpeed = Number(sessionMeta?.lawn_speed) || 10.0;
    const sessionMassG = Number(sessionMeta?.mallet_mass_g) || 1000;

    // Group rows by swing_id (preserving chronological order, then reversing for display)
    const swingMap = new Map();
    rows.forEach((r, idx) => {
        const key = r.swing_id || (r.strike_epoch ? `ep-${r.strike_epoch}` : `row-${idx}`);
        if (!swingMap.has(key)) swingMap.set(key, []);
        swingMap.get(key).push(r);
    });
    const swingEntries = [...swingMap.entries()].reverse();

    const startDt = sessionMeta?.started_at ? new Date(sessionMeta.started_at) : new Date();
    const dateStr = startDt.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

    const fmtSignedDeg = (v) => {
        if (v === undefined || v === null || isNaN(v)) return 'N/A';
        const clean = Math.abs(v) < 0.05 ? 0 : Number(v);
        return `${clean > 0 ? '+' : ''}${clean.toFixed(1)}°`;
    };
    const fmtSignedPct = (v) => {
        if (v === undefined || v === null || isNaN(v)) return 'N/A';
        const r = Math.round(Number(v));
        return `${r > 0 ? '+' : ''}${r}%`;
    };

    // Full-parity Cloud Session Detail v10.00.01
    const buildSessionCastMetricsHTML = (cast, wasOpen = false) => {
        const distM = (cast.targetDistM != null && !isNaN(cast.targetDistM))
            ? Number(cast.targetDistM)
            : defaultTargetDistM;
        const formattedDist = Number.isInteger(distM) ? `${distM}` : `${parseFloat(distM.toFixed(1))}`;
        const hitMissStr = formatTargetHitMissHTML(cast, distM);

        const velStr = cast.passSpeed ? `${(cast.passSpeed * 3.6).toFixed(1)} kph` : '--';
        let locStr = 'N/A';
        if (cast.isStrike) {
            if (cast.offCenterMm != null) {
                locStr = Math.abs(cast.offCenterMm) < 2.0 ? 'Center' : `${Math.round(Math.abs(cast.offCenterMm))}mm ${cast.dir || ''}`.trim();
            } else {
                locStr = cast.dev < 0.2 ? 'Center' : `${Math.round(cast.dev * 10)}mm ${cast.dir || ''}`.trim();
            }
        } else if (cast.dev != null) {
            locStr = cast.isWhiff ? `${cast.dev.toFixed(1)}cm M` : `${cast.dev.toFixed(1)}cm ${cast.dir || ''}`.trim();
        }

        const faceDeg = cast.planeTwist !== undefined ? cast.planeTwist : cast.faceAngle;
        const pathDeg = (cast.pathAngleRads != null) ? (cast.pathAngleRads * (180.0 / Math.PI)) : null;
        const faceToPath = (cast.faceToPathDeg != null)
            ? cast.faceToPathDeg
            : (faceDeg != null && pathDeg != null ? faceDeg - pathDeg : null);

        const devSigmaStr = (!cast.isWhiff && cast.trueLaunchDeg != null)
            ? fmtSignedDeg(cast.trueLaunchDeg)
            : (cast.isWhiff ? 'Mishit' : 'N/A');

        const hasAoa = cast.isStrike && cast.aoaDeg != null;
        const cAoa = hasAoa ? Number(cast.aoaDeg) : 0;
        const aoaStr = hasAoa ? `${Math.abs(cAoa).toFixed(1)}° ${Math.abs(cAoa) < 0.2 ? 'Level' : (cAoa > 0 ? 'Up' : 'Dn')}` : 'N/A';

        const leanStr = (cast.lean != null) ? `${Number(cast.lean).toFixed(1)}° ${cast.leanDir || ''}`.trim() : 'N/A';
        const deflStr = (!cast.isWhiff && cast.deflectionDeg != null)
            ? `${cast.isStrike ? '' : '~'}${fmtSignedDeg(cast.deflectionDeg)}`
            : 'N/A';
        const accelStr = fmtSignedPct(cast.decelFactor);
        const tempoStr = cast.tempo > 0 ? `${Math.round(cast.tempo)} BPM` : '--';
        const backArcStr = (cast.backArcLength != null) ? `${Math.round(cast.backArcLength)} cm` : '--';
        const backLiftStr = (cast.backHeight != null) ? `${Math.round(cast.backHeight)} cm` : '--';
        const swingRadStr = (cast.swingRadiusCm != null) ? `${Math.round(cast.swingRadiusCm)} cm` : '--';

        const proBadge = `<span class="text-accent">PRO</span>`;
        const dispFace     = isSubscribed ? fmtSignedDeg(faceDeg)    : proBadge;
        const dispPath     = isSubscribed ? fmtSignedDeg(pathDeg)    : proBadge;
        const dispTwist    = isSubscribed ? fmtSignedDeg(faceToPath) : proBadge;
        const dispAoa      = isSubscribed ? aoaStr                   : proBadge;
        const dispLean     = isSubscribed ? leanStr                  : proBadge;
        const dispDefl     = isSubscribed ? deflStr                  : proBadge;
        const dispDevSigma = isSubscribed ? devSigmaStr              : proBadge;
        const dispAccel    = isSubscribed ? accelStr                 : proBadge;
        const dispTempo    = isSubscribed ? tempoStr                 : proBadge;
        const dispSwingRad = isSubscribed ? swingRadStr              : proBadge;

        const faultBanner = (cast.isStrike && cast.faultDetected)
            ? `<div class="text-danger font-bold text-center mb-2" style="font-size: 0.78rem;">⚠️</div>`
            : '';

        return `
            ${faultBanner}
            <div class="card-basic-stats" style="margin-bottom: 4px;">
                <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Mallet head speed through the bottom of the swing (kph).">Speed</span><span class="stat-val">${velStr}</span></div>
                <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Projected lateral miss or hit at the target distance (cm Left/Right of target center).">TARGET: ${formattedDist}m</span><span class="stat-val">${hitMissStr}</span></div>
                <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Strike location on the mallet face relative to center (mm Left/Right).">Impact</span><span class="adv-val text-warning">${locStr}</span></div>
            </div>
            <details class="more-metrics" ${wasOpen ? 'open' : ''}>
                <summary>More</summary>
                <div class="card-basic-stats">
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Angle of the mallet face relative to the target line at impact (+ Left / - Right).">Face Angle</span><span class="stat-val">${dispFace}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Horizontal travel direction of the mallet head into impact relative to the target line (+ Left / - Right).">Swing Path</span><span class="stat-val">${dispPath}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Angle of the mallet face relative to the swing path (+ Left / - Right).">Twist</span><span class="stat-val">${dispTwist}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Vertical angle of attack of the mallet head into the ball (+ Up / - Down).">Strike Angle</span><span class="stat-val text-accent">${dispAoa}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Sideways tilt (roll) of the mallet head at impact (Left / Right).">Lean Angle</span><span class="stat-val text-warning">${dispLean}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Degrees the mallet face twisted left (+) or right (-) during ball contact.">Deflection</span><span class="stat-val text-warning">${dispDefl}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Total horizontal ball launch angle (σ) off the target line, combining face angle, swing path, and collision deflection.">Deviation (σ)</span><span class="stat-val">${dispDevSigma}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Change in mallet head speed entering impact (+ accelerating through the ball / - decelerating).">Accel</span><span class="stat-val">${dispAccel}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Overall cadence of the full swing cycle in beats per minute (BPM).">Tempo</span><span class="stat-val">${dispTempo}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Distance the mallet travels along the swing arc during the backswing (cm).">Backswing Arc</span><span class="stat-val">${backArcStr}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Maximum vertical height the mallet face lifts above the lawn in the backswing (cm).">Backswing Lift</span><span class="stat-val">${backLiftStr}</span></div>
                    <div class="stat-block"><span class="stat-lbl tooltip-trigger" onclick="event.stopPropagation(); this.classList.toggle('active-tooltip')" data-tooltip="Effective pivot radius of your downswing arc (cm). Shorter = wristy/choked-up; longer = flat/sweeping delivery.">Swing Radius</span><span class="stat-val">${dispSwingRad}</span></div>
                </div>
            </details>`;
    };

    const topDisplayBarHtml = typeof window.buildTrainingDisplayBarHTML === 'function'
        ? `<div style="position: sticky; top: 0; z-index: 15; padding: 6px 0 8px; background: var(--bg-panel);">${window.buildTrainingDisplayBarHTML({ isReconstructed: true })}</div>`
        : '';

    let html = `
        <div style="margin-bottom: 10px;">
            <div style="background: var(--bg-panel); border: 1px solid var(--accent-primary); border-radius: var(--radius-md); padding: 10px; margin-bottom: 8px;">
                <div class="flex justify-between items-center gap-2 mb-2">
                    <button type="button" onclick="fetchCloudTrainingSessions()" class="drawer-btn" style="padding: 6px 12px; font-size: 0.85rem; gap: 6px;">← Back</button>
                    <div class="text-right">
                        <div class="swing-time">${dateStr}</div>
                        <div class="swing-time">${swingEntries.length} Swings · Lawn ${sessionLawnSpeed.toFixed(1)}</div>
                    </div>
                </div>
                <div class="flex gap-2">
                    <button type="button" id="openSessionReportDetailBtn" class="drawer-btn flex-1 justify-center" style="font-size: 0.76rem; padding: 7px 10px;">📊 Report Card</button>
                    <button type="button" id="askNathanielSessionBtn" class="btn-primary flex-1" style="font-size: 0.76rem; padding: 7px 10px; text-transform: uppercase;">Ask Nathaniel 🤖</button>
                </div>
            </div>
            ${topDisplayBarHtml}
            <div class="flex-col gap-2">`;

    if (swingEntries.length === 0) {
        html += `<div class="history-card text-muted text-center p-4">No swings saved in this session.</div>`;
    }

    const mappedSwings = {};

    swingEntries.forEach(([sKey, list], idx) => {
        list.sort((a, b) => (a.cast_index ?? 0) - (b.cast_index ?? 0));
        const swingNum = swingEntries.length - idx;
        const safeKey = `sd-${idx}`;

        const mappedList = list.map(c => {
            const isWhiff = c.is_whiff ?? (c.est_acc_range === null || c.est_acc_range === undefined);
            let trueLaunchDeg = c.true_launch_deg;
            let trueLaunchRads = c.true_launch_rads;
            if (!isWhiff && trueLaunchDeg == null && c.plane_twist != null) {
                const faceRads = Number(c.plane_twist) * (Math.PI / 180.0);
                const pathRads = Number(c.path_angle_rads) || 0;
                trueLaunchRads = (0.80 * faceRads) + (0.20 * pathRads);
                trueLaunchDeg = trueLaunchRads * (180.0 / Math.PI);
            }
            return {
                rawRow: c,
                rawDev: c.raw_dev_cm ?? 0,
                planeTwist: c.plane_twist,
                faceAngle: c.plane_twist,
                faceToPathDeg: c.face_to_path_deg,
                pathAngleRads: c.path_angle_rads,
                aoaDeg: c.strike_angle_deg,
                deflectionDeg: c.deflection_deg,
                trueLaunchDeg: trueLaunchDeg,
                trueLaunchRads: trueLaunchRads,
                passSpeed: c.speed_mps,
                passForce: c.pass_force,
                appliedForce: c.applied_force_n,
                decelFactor: c.accel_pct,
                isStrike: !!c.is_strike,
                dev: c.path_dev_cm ?? 0,
                dir: c.dir,
                offCenterMm: c.off_center_mm,
                lean: c.shaft_lean_deg,
                leanDir: c.lean_dir,
                estDist: c.est_dist_m,
                pDelta: c.p_delta,
                swingRadiusCm: c.swing_radius_cm,
                estAccRange: c.est_acc_range,
                trueAccRange: c.true_acc_range,
                backArcLength: c.backswing_arc_cm,
                backHeight: c.backswing_lift_cm,
                backswingTime: c.backswing_time_ms,
                tempo: c.tempo_bpm,
                targetDistM: c.target_dist_m,
                isWhiff: isWhiff,
                stars: c.star_rating || '',
                isHit: !!c.is_hit,
                faultDetected: !!c.fault_detected
            };
        });

        const defaultCast = mappedList.find(c => c.isStrike) || mappedList[mappedList.length - 1];
        const counted = defaultCast.rawRow;
        mappedSwings[safeKey] = { list: mappedList, defaultCast, activeCast: defaultCast, swingNum };

        const tsStr = counted.timestamp
            ? new Date(counted.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
            : '';
        const offlineBadge = counted.is_offline_backfill
            ? `<span class="text-warning font-bold" style="font-size: 0.66rem;">OFFLINE</span>`
            : '';
        const can3D = mappedList.some(m => Boolean(m.rawRow?.pivot_quat));
        const playBtnHtml = can3D
            ? `<button type="button" class="icon-btn replay-btn" data-sd-play="${safeKey}" title="Replay Swing" style="color: var(--text-main); padding: 3px 6px; border-radius: 6px; border: 1px solid var(--border-color); background: var(--bg-base); cursor: pointer;">
                   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
               </button>`
            : '';
        const delBtn = counted.swing_id
            ? `<button type="button" class="icon-btn text-danger" style="display:inline-block; padding: 2px; opacity: 0.7;" onclick="event.stopPropagation(); deleteCloudSession('${escAttr(counted.swing_id)}', '${escAttr(sessionId)}')" title="Delete Swing">🗑️</button>`
            : '';

        const castsHtml = mappedList.map((mc, cIdx) => {
            return buildCastRowHTML(mc, cIdx, idx, false)
                .replace('highlight-pass-btn', 'sd-cast-row')
                .replace(`data-swing-index="${idx}"`, `data-sd-key="${safeKey}"`);
        }).join('');

        html += `
            <div class="history-card session-swing-card" data-sd-card="${safeKey}" style="cursor: ${can3D ? 'pointer' : 'default'};">
                <div class="card-header" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">
                    <div class="flex items-center gap-2">
                        <span class="swing-title" data-sd-reset="${safeKey}" style="cursor: pointer; text-decoration: underline; text-underline-offset: 4px; white-space: nowrap;" title="Click to show final pass metrics">SWING ${swingNum}</span>${offlineBadge}${playBtnHtml}${delBtn}
                    </div>
                    <div class="flex items-center gap-2">
                        <span class="swing-time" style="white-space: nowrap;">${tsStr}</span>
                    </div>
                </div>
                <div class="mt-3">${castsHtml}</div>
                <div id="sd-header-${safeKey}" class="mt-3">
                    ${buildSessionCastMetricsHTML(defaultCast, false)}
                </div>
            </div>`;
    });

    html += `</div></div>`;
    container.innerHTML = html;

    // Clean up nested accordion arrows inside compact cast rows (matches live & cloud cards)
    container.querySelectorAll('.expand-icon').forEach(el => el.style.display = 'none');
    container.querySelectorAll('.cast-details').forEach(el => {
        el.style.display = 'none';
        el.classList.remove('flex-col');
    });

    const inspectSingleCast3D = (castObj, swingNum) => {
        const raw = castObj?.rawRow;
        if (!raw?.pivot_quat || typeof window.inspectReconstructedStrike !== 'function') return;
        window.inspectReconstructedStrike(raw, {
            kind: 'training',
            strokeNum: swingNum,
            targetDistM: Number(raw.target_dist_m) || defaultTargetDistM,
            lawnSpeed: Number(raw.lawn_speed) || sessionLawnSpeed,
            massG: sessionMassG,
            fromLiveDashboard: false,
            autoPlay: false
        });
    };

    const inspectWholeSwing3D = (entry, autoPlay) => {
        if (!entry || typeof window.inspectReconstructedStrike !== 'function') return;
        const allPassRows = entry.list.map(m => m.rawRow).filter(r => Boolean(r?.pivot_quat));
        if (allPassRows.length === 0) return;
        // Final pass (strike row if struck, otherwise last cast) is always the pass that launches the ball
        const finalRaw = entry.defaultCast?.rawRow?.pivot_quat
            ? entry.defaultCast.rawRow
            : allPassRows[allPassRows.length - 1];
        window.inspectReconstructedStrike(finalRaw, {
            kind: 'training',
            strokeNum: entry.swingNum,
            targetDistM: Number(finalRaw.target_dist_m) || defaultTargetDistM,
            lawnSpeed: Number(finalRaw.lawn_speed) || sessionLawnSpeed,
            massG: sessionMassG,
            fromLiveDashboard: false,
            autoPlay,
            swingRows: allPassRows
        });
    };

    // Clickable Practice Cast rows -> swap card metrics + static 3D view of that cast (matches Single-Shot highlightPass)
    container.querySelectorAll('.sd-cast-row').forEach(rowEl => {
        rowEl.addEventListener('click', (e) => {
            e.stopPropagation();
            const key = rowEl.getAttribute('data-sd-key');
            const cIdx = parseInt(rowEl.getAttribute('data-cast-index'), 10);
            const entry = mappedSwings[key];
            if (!entry || isNaN(cIdx) || !entry.list[cIdx]) return;

            const headerDiv = document.getElementById(`sd-header-${key}`);
            const wasOpen = !!headerDiv?.querySelector('details.more-metrics')?.open;
            const wasActive = rowEl.classList.contains('active-cast-row');

            container.querySelectorAll('.sd-cast-row.active-cast-row').forEach(el => el.classList.remove('active-cast-row'));
            if (wasActive) {
                entry.activeCast = entry.defaultCast;
                if (headerDiv) headerDiv.innerHTML = buildSessionCastMetricsHTML(entry.defaultCast, wasOpen);
                inspectWholeSwing3D(entry, false);
            } else {
                rowEl.classList.add('active-cast-row');
                entry.activeCast = entry.list[cIdx];
                if (headerDiv) headerDiv.innerHTML = buildSessionCastMetricsHTML(entry.activeCast, wasOpen);
                inspectSingleCast3D(entry.activeCast, entry.swingNum);
            }
        });
    });

    // Click SWING N title -> reset card & show whole swing trace statically (matches Single-Shot stopSwingReview)
    container.querySelectorAll('[data-sd-reset]').forEach(titleEl => {
        titleEl.addEventListener('click', (e) => {
            e.stopPropagation();
            const key = titleEl.getAttribute('data-sd-reset');
            const entry = mappedSwings[key];
            if (!entry) return;
            container.querySelectorAll('.sd-cast-row.active-cast-row').forEach(el => el.classList.remove('active-cast-row'));
            entry.activeCast = entry.defaultCast;
            const headerDiv = document.getElementById(`sd-header-${key}`);
            const wasOpen = !!headerDiv?.querySelector('details.more-metrics')?.open;
            if (headerDiv) headerDiv.innerHTML = buildSessionCastMetricsHTML(entry.defaultCast, wasOpen);
            inspectWholeSwing3D(entry, false);
        });
    });

    // Wire Play ▶ buttons -> ALWAYS replay the whole swing (all casts in order; only final pass moves the ball)
    container.querySelectorAll('.session-swing-card').forEach(card => {
        card.addEventListener('click', (e) => {
            const playBtn = e.target.closest('[data-sd-play]');
            if (playBtn) {
                e.stopPropagation();
                const key = playBtn.getAttribute('data-sd-play');
                const entry = mappedSwings[key];
                if (!entry) return;
                container.querySelectorAll('.sd-cast-row.active-cast-row').forEach(el => el.classList.remove('active-cast-row'));
                entry.activeCast = entry.defaultCast;
                const headerDiv = document.getElementById(`sd-header-${key}`);
                if (headerDiv) {
                    const wasOpen = !!headerDiv.querySelector('details.more-metrics')?.open;
                    headerDiv.innerHTML = buildSessionCastMetricsHTML(entry.defaultCast, wasOpen);
                }
                inspectWholeSwing3D(entry, true);
                return;
            }
            if (e.target.closest('summary, button, a, input, select, .sd-cast-row, .tooltip-trigger')) return;
            const key = card.getAttribute('data-sd-card');
            const entry = mappedSwings[key];
            if (!entry) return;
            inspectWholeSwing3D(entry, false);
        });
    });

    document.getElementById('openSessionReportDetailBtn')?.addEventListener('click', () => {
        window.openSessionReportCard?.(sessionId, { meta: sessionMeta, rows });
    });

    document.getElementById('askNathanielSessionBtn')?.addEventListener('click', async () => {
        if (!rows || rows.length === 0) {
            showToast("No swings recorded in this session yet.");
            return;
        }
        const modal = document.getElementById('ai-coach-modal');
        const content = document.getElementById('ai-coach-content');
        if (!modal || !content) return;

        content.innerHTML = '<div class="text-center p-5 text-accent font-bold syncing">🤖 Reviewing your training session...</div>';
        modal.showModal();

        const advice = await getAiTrainingSessionFeedback(rows, {
            date: dateStr,
            lawnSpeedPlummers: sessionLawnSpeed,
            malletMassG: sessionMassG,
            sweetSpotCm: parseFloat(document.getElementById('sweetSpotInput')?.value) || activeMallet?.sweet_spot_cm || 1.5,
            handleLengthCm: parseFloat(document.getElementById('handleLengthInput')?.value) || activeMallet?.handle_length_cm || 91.4,
            skillTier: document.getElementById('difficultySelect')?.value || 'intermediate',
            notes: sessionMeta?.notes || null
        });

        const safeHtml = String(advice || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        content.innerHTML = `<div class="p-2" style="line-height: 1.6; font-size: 0.95rem; white-space: pre-wrap;">${safeHtml}</div>`;
    });
}

export async function getAiTrainingSessionFeedback(sessionRows, sessionMeta = {}) {
    if (!currentUser) return "Please log in to consult the AI Coach.";
    if (!sessionRows || sessionRows.length === 0) return "No swings recorded in this session yet.";

    const stats = computeTrainingStats(sessionRows);
    const r1 = (v) => (v == null || isNaN(v)) ? null : parseFloat(Number(v).toFixed(1));
    const r2 = (v) => (v == null || isNaN(v)) ? null : parseFloat(Number(v).toFixed(2));

    const sessionSummary = {
        sessionInfo: {
            ...sessionMeta,
            totalSwings: stats.totalSwings,
            strikeCount: stats.strikeCount,
            offlineStrikeCount: stats.offlineStrikeCount,
            faultCount: stats.faultCount,
            targetDistRange: stats.targetDistRange.label
        },
        overall: {
            hitPct: stats.hitPct,
            hitRateByDistance: stats.hitRateByDistance,
            mrd80M: r1(stats.mrd80),
            sweetSpotPct: stats.sweetSpotPct,
            avgAbsFaceDeg: r2(stats.avgAbsFaceDeg),
            launchBiasDeg: r2(stats.launchBiasDeg),
            launchSdDeg: r2(stats.launchSdDeg),
            gripDeflPerMm: r2(stats.gripDeflPerMm),
            medianAbsAccelPct: stats.medianAbsAccelPct,
            medianSignedAccelPct: stats.medianSignedAccelPct,
            avgPDeltaCm: stats.avgPDeltaCm
        },
        missDriver: stats.attribution ? {
            topDriver: stats.attribution.topDriver.name,
            facePct: stats.attribution.facePct,
            deflectionPct: stats.attribution.deflectionPct,
            pathPct: stats.attribution.pathPct,
            faceAvgDeg: r2(stats.attribution.faceAvg),
            deflectionAvgDeg: r2(stats.attribution.deflectionAvg),
            pathAvgDeg: r2(stats.attribution.pathAvg)
        } : null,
        flinch: stats.flinch ? {
            pairedCount: stats.flinch.pairedCount,
            castFaceDeg: r2(stats.flinch.castFace),
            strikeFaceDeg: r2(stats.flinch.strikeFace),
            faceDeltaDeg: r2(stats.flinch.faceDelta),
            castLaunchDeg: r2(stats.flinch.castLaunch),
            strikeLaunchDeg: r2(stats.flinch.strikeLaunch),
            launchDeltaDeg: r2(stats.flinch.launchDelta),
            castAccelPct: r1(stats.flinch.castAccel),
            strikeAccelPct: r1(stats.flinch.strikeAccel)
        } : null,
        notableOutliers: stats.topOutliers.map((c, i) => ({
            rank: i + 1,
            isStrike: !!c.is_strike,
            isOffline: !!c.is_offline_backfill,
            targetDistM: c.target_dist_m,
            speedKph: c.speed_mps ? r1(Number(c.speed_mps) * 3.6) : null,
            faceAngleDeg: r1(c.plane_twist),
            deflectionDeg: r1(c.deflection_deg),
            launchDeg: r1(c.true_launch_deg),
            offCenterMm: c.off_center_mm != null ? Math.round(Math.abs(c.off_center_mm)) : null,
            accelPct: c.accel_pct
        }))
    };

    const { data, error } = await supabaseClient.functions.invoke('swift-function', {
        body: { mode: 'training_session', sessionSummary }
    });

    if (error) {
        console.error("AI Training Session Coach error:", error);
        return "Unable to reach AI Coach right now.";
    }

    return data.advice;
}