/* =====================================================================================
 * PROJECT: LevelEdge Croquet
 * Firmware v10.00.02:
 *   - Unified LED color language: Blue = BLE connectivity (fast pulse searching/offline,
 *     slow pulse connected idle/waiting), Green = ready/good, Red = calibrating/miss,
 *     Magenta = fault/DFU, White = unified sleep/power-off
 *   - Hands-Free On-Court Training Sessions ('T', states 70/71/72 -> 4 -> 5 -> 71)
 *   - Preserves Single-Shot Swing Trainer ('Z'/'G') & Passive Match Mode ('K'/'L')
 *   - Dedicated 6-sample untared calQ history for 500 Hz t-8ms calm address tare
 *   - Firmware Shot Clock synced via 'C' byte 10 (3..60s, default 10s)
 *   - Offline Training Strike buffering (StrikePacket.dwell bit 5 = isTrainingStrike)
 *   - Back-face strike rejection (preOmegaY < -5.0 deg/s) preserved across all modes
 * ===================================================================================== */
#include <ArduinoBLE.h>
#include <LSM6DS3.h>
#include <Wire.h>
#include <mbed.h>
#include "FastMadgwick.h"

const char* FW_VERSION = "10.00.02";

// --- FEATURE TOGGLES ---
const bool          ENABLE_WATCHDOG      = false;
const bool          ENABLE_TAP_TO_WAKE   = true;   // true = Upright Double-Tap to wake from SYSTEMOFF
const float         TAP_WAKE_THRESHOLD_G = 0.65f;  // Stage 1: 26 Hz +/-4g slope (>0.50g cold-boot slope)
const float         WAKE_UPRIGHT_Z       = -0.94f; // cos(20 deg): vertical shaft gate for Stage 2a
const unsigned long TAP_WAKE_SETTLE_MS   = 240UL;  // Max wait for Tap 1 upright check
const unsigned long DOUBLE_TAP_WINDOW_MS = 900UL;  // Max wait for Tap 2 (~1.0s total gap from Tap 1)
const float         DOUBLE_TAP_DELTA_G   = 0.50f;  // Tap 2 impulse threshold (|aMag - 1.0g|)

// --- INTERNAL FLASH STORAGE ---
// Calibration Profile: 4 KB sector safely below 0x000ED000 LittleFS & 0x000F4000 Bootloader
const uint32_t PROFILE_FLASH_ADDR  = 0x000EC000;
const uint32_t PROFILE_FLASH_MAGIC = 0x4C564531; // "LVE1"
const uint8_t  PROFILE_SCHEMA_VER  = 1;

// Match & Training Strike Spillover: 32 KB (8 x 4 KB pages) immediately below PROFILE_FLASH_ADDR
const uint32_t STRIKE_FLASH_START     = 0x000E4000;
const uint32_t STRIKE_FLASH_PAGE_SIZE = 4096;
const int      STRIKE_FLASH_PAGES     = 8;
const uint32_t STRIKE_FLASH_MAGIC     = 0x4C565331; // "LVS1"
const uint32_t STRIKE_SYNC_UNSYNCED   = 0xFFFFFFFF;
const uint32_t STRIKE_SYNC_ACKED      = 0x00000000;

struct Quat { float x, y, z, w; };
struct Vec3 { float x, y, z; };

struct CalibrationMatrix {
    float w;
    float x;
    float y;
    float z;
};
CalibrationMatrix hardwareMatrix = {1.0f, 0.0f, 0.0f, 0.0f};

// --- 48-Byte BLE & Flash Mallet Hardware Profile ---
struct __attribute__((packed)) MalletBleProfile {
    uint8_t  version;         // Byte 0: Schema version (1)
    uint8_t  isCalibrated;    // Byte 1: 0 = uncalibrated, 1 = calibrated
    uint16_t profileFlags;    // Bytes 2-3: Persisted flags (0 = LED enabled, 1 = suppressed)
    float    w;               // Bytes 4-7:   Calibration quaternion W
    float    x;               // Bytes 8-11:  Calibration quaternion X
    float    y;               // Bytes 12-15: Calibration quaternion Y
    float    z;               // Bytes 16-19: Calibration quaternion Z
    float    headLength_cm;   // Bytes 20-23: Mallet head length (default 27.6)
    float    faceWidth_cm;    // Bytes 24-27: Striking face width (default 6.0)
    float    handleLength_cm; // Bytes 28-31: Handle length (default 91.4)
    float    mass_g;          // Bytes 32-35: Mallet mass in grams (default 1000.0)
    float    offsetY_cm;      // Bytes 36-39: Sensor vertical offset Y (default 5.5)
    float    offsetZ_cm;      // Bytes 40-43: Sensor forward offset Z (default 10.0)
    float    sweetSpot_cm;    // Bytes 44-47: Sweet spot tolerance +/- cm (default 1.5)
};
static_assert(sizeof(MalletBleProfile) == 48, "MalletBleProfile must be 48 bytes");

// --- MalletBleProfile.profileFlags Bitmask (0 = default ON, 1 = suppressed) ---
const uint16_t FLAG_DISABLE_BOOT_SLEEP_LED     = (1u << 0); // Bit 0: Boot R/G/B, 'R'/'X' & sleep white flash
const uint16_t FLAG_DISABLE_STATUS_LED         = (1u << 1); // Bit 1: Disconnected blue, idle heartbeat, save/sync pulses
const uint16_t FLAG_DISABLE_LIVE_COACH_LED     = (1u << 2); // Bit 2: Swing Trainer & On-Court live/post-strike green/red
const uint16_t FLAG_DISABLE_MATCH_FEEDBACK_LED = (1u << 3); // Bit 3: Passive Match tare-ready green & 2.0s strike green
const uint16_t FLAG_WAKE_SPIN_MODE             = (1u << 4); // Bit 4: Reserved (legacy Spin-to-Wake)
const uint16_t FLAG_SHIPPING_MODE              = (1u << 5); // Bit 5: 1 = Shipping Deep Sleep (no wake until USB + app setup)
const uint16_t PROFILE_FLAGS_VALID_MASK        = 0x003Fu;

struct __attribute__((packed)) MalletFlashRecord {
    uint32_t magic;
    MalletBleProfile data;
    uint32_t crc32;
};

MalletBleProfile malletProfile;
bool pendingFlashSave = false;

// --- 32-Byte Strike Payload (Unchanged Wire Format) ---
struct __attribute__((packed)) StrikePacket {
    uint8_t  header;            // Byte 0: 'S' (live) or 'H' (historical/backfill)
    int16_t  peakG;             // Bytes 1-2
    int16_t  peakTwist;         // Bytes 3-4
    uint8_t  dwell;             // Byte 5: bits 0..4 = dwell ms (0..31), bit 5 = isTraining, bit 6 = isGuided, bit 7 = faultDetected
    int16_t  backArc;           // Bytes 6-7
    int16_t  faceAngle;         // Bytes 8-9: Face Angle vs Address (-32768 = unlocked in Match Mode)
    int16_t  zVel;              // Bytes 10-11
    uint8_t  dynRadius;         // Byte 12
    uint16_t backswingTime;     // Bytes 13-14
    int16_t  q0;                // Bytes 15-16
    int16_t  q1;                // Bytes 17-18
    int16_t  q2;                // Bytes 19-20
    int16_t  q3;                // Bytes 21-22
    uint32_t matchTime;         // Bytes 23-26: Exact strike Unix epoch in Match & Training Sessions
    int8_t   pathAngle;         // Byte 27: Path angle (Trainer/Session) or Downswing Twist (Match)
    int8_t   aoaAngle;          // Byte 28
    uint16_t downwardSwingTime; // Bytes 29-30
    int8_t   decelFactor;       // Byte 31
};
static_assert(sizeof(StrikePacket) == 32, "StrikePacket must be 32 bytes");

// --- 40-Byte 4-Byte-Aligned NVMC Strike Record ---
// Write 1 programs packet (bytes 4..35), then magic (bytes 0..3), leaving syncFlag at 0xFFFFFFFF.
// Write 2 programs syncFlag (bytes 36..39 = 0x00000000) once ACKed by Supabase.
struct __attribute__((packed)) StoredStrikeRecord {
    uint32_t     magic;         // Bytes 0-3
    StrikePacket packet;        // Bytes 4-35
    uint32_t     syncFlag;      // Bytes 36-39
};
static_assert(sizeof(StoredStrikeRecord) == 40, "StoredStrikeRecord must be 40 bytes");

const int STRIKES_PER_PAGE = STRIKE_FLASH_PAGE_SIZE / sizeof(StoredStrikeRecord); // 102
const int TOTAL_NVMC_SLOTS = STRIKES_PER_PAGE * STRIKE_FLASH_PAGES;               // 816

// --- RAM-First Strike Queue & NVMC Sync State ---
const int RAM_STRIKE_CAP = 64;
StrikePacket ramStrikeQueue[RAM_STRIKE_CAP];
int ramStrikeCount = 0;

uint8_t nvmcAckMask[(TOTAL_NVMC_SLOTS + 7) / 8] = {0};
bool pendingStrikeFlush = false;
bool nvmcDirtyCommit    = false;
bool pendingStrikeWipe  = false;

bool syncInProgress = false;
int  syncNvmcCursor = 0;
int  syncRamCursor  = 0;
int  syncRamEnd     = 0;
unsigned long lastSyncSendMs = 0;
const unsigned long SYNC_PACE_MS = 60;

// --- TIMEOUT & GATE CONSTANTS ---
const unsigned long ARMED_TIMEOUT_MS              = 30000UL;
const unsigned long BLE_DISCONNECT_TIMEOUT_MS     = 60000UL;
const unsigned long MATCH_INACTIVITY_TIMEOUT_MS   = 1800000UL; // 30 mins stationary in Match / Training Session

const float         MATCH_MIN_BACKSWING_DEG       = 4.0f;
const unsigned long MATCH_MAX_BACKSWING_AGE_MS    = 1500UL;
const float         MATCH_MIN_FWD_OMEGA_DPS       = 25.0f;
const float         MATCH_MAX_YAW_CHANGE_DEG      = 30.0f;
const unsigned long MATCH_IMPACT_COOLDOWN_MS      = 1000UL;
const unsigned long MATCH_STRIKE_LED_HOLD_MS      = 2000UL;    // 2.0s Green confirmation flash
const unsigned long MATCH_FAULT_LED_HOLD_MS       = 2000UL;    // Magenta fault flash
const unsigned long MATCH_GUIDED_STRIKE_HOLD_MS   = 2000UL;    // Guided Green/Red result hold

// --- 500Hz SLIDING ~100ms DYNAMIC ADDRESS TARE ---
const float         MATCH_TARE_PITCH_MAX_DEG      = 15.0f;
const float         MATCH_TARE_ROLL_MAX_DEG       = 15.0f;
const float         MATCH_TARE_GYRO_MAX_DPS       = 10.0f;
const float         MATCH_TARE_YAW_RATE_MAX_DPS   = 4.0f;
const float         MATCH_TARE_ACCEL_TOL_G        = 0.08f;
const int           MATCH_TARE_CALM_SAMPLES       = 100;       // 200ms calm before candidate valid / READY
const int           MATCH_TARE_REARM_SAMPLES      = 125;       // 250ms calm refreshes locked aim in Match Mode
const float         MATCH_TARE_EMA_ALPHA          = 0.035f;    // ~57ms tau (~100ms tremor-averaging window)
const unsigned long MATCH_TARE_PROMOTE_AGE_MS     = 500UL;     // Max gap from calm break to backswing
const unsigned long MATCH_TARE_EXPIRY_MS          = 30000UL;   // 30s drift safety cap without calm re-aim
const unsigned long MATCH_TARE_IDLE_DROP_MS       = 4000UL;    // Drop tare if player stops swinging >4s
const float         MATCH_TARE_MAX_TURN_DEG       = 25.0f;     // Drop tare / exit swing if player turns away
const int16_t       FACE_ANGLE_UNLOCKED_SENTINEL  = -32768;    // INT16_MIN = no address tare

// --- PRACTICE GAME SPIN-TO-GUIDE (300+ deg shaft spin) ---
const float         SPIN_TRIGGER_DEG              = 300.0f;
const float         SPIN_MIN_GZ_DPS               = 120.0f;
const unsigned long SPIN_MAX_WINDOW_MS            = 1500UL;
const unsigned long SPIN_COOLDOWN_MS              = 1200UL;
const unsigned long MATCH_GUIDED_ALIGN_TIMEOUT_MS = 10000UL;   // 10s escape hatch for accidental twirls
const unsigned long MATCH_GUIDED_ARMED_TIMEOUT_MS = 30000UL;   // 30s guided shot clock
const int           MATCH_GUIDED_HOLD_SAMPLES     = 250;       // 0.5s dead-still align hold

inline bool isLedEnabled(uint16_t disableFlagBit) {
    return (malletProfile.profileFlags & disableFlagBit) == 0;
}

inline bool isShippingModeEnabled() {
    return (malletProfile.profileFlags & FLAG_SHIPPING_MODE) != 0;
}

inline void feedWatchdog() {
    if (ENABLE_WATCHDOG) {
        NRF_WDT->RR[0] = 0x6E524635;
    }
}

bool pendingReboot = false;
unsigned long rebootTriggerTime = 0;

// --- Session Clock & Mode Flags (mutually exclusive) ---
bool          inMatchMode          = false;
bool          inTrainingSession    = false;
uint32_t      matchStartEpoch      = 0;
unsigned long matchStartMillis     = 0;
uint32_t      lastMatchStrikeEpoch = 0;
uint32_t      currentMatchTime     = 0;
unsigned long armedStateStartTime  = 0;

// --- On-Court Training Session State ---
unsigned long shotClock_ms         = 10000UL; // Synced via 'C' byte 10 (3..60s)
unsigned long trainSwingStartMs    = 0;
bool          trainBackswingActive = false;
bool          trainReadyLowPower   = false;
bool          impactIsTrainingShot = false;

// --- Dedicated 6-Sample Untared World ENU Quaternion Ring Buffer (t - 8ms Calm EMA) ---
const int CAL_HIST_SIZE = 6;
Quat calHistQ[CAL_HIST_SIZE];
int  calHistIdx   = 0;
int  calHistCount = 0;

// --- Dynamic Address Tare State (Shared by Match Mode & On-Court Training Session) ---
int           matchCalmCount       = 0;
bool          matchCandidateValid  = false;
unsigned long matchCandidateMs     = 0;
float         matchCandFrontX      = 1.0f;
float         matchCandFrontY      = 0.0f;
float         matchCandPitchDeg    = 0.0f;

bool          matchTareLocked      = false;
unsigned long matchTareLockMs      = 0;
unsigned long matchTareLastActMs   = 0;
bool          matchTareLedReady    = false;
Quat          matchTareQuat        = {0.0f, 0.0f, 0.0f, 1.0f};
float         matchTareHeadingDeg  = 0.0f;
float         matchTarePitchDeg    = 0.0f;

// --- Spin-to-Guide State (Practice Games only, gated by led_guidance_enabled) ---
float         spinAccumDeg         = 0.0f;
int8_t        spinDir              = 0;
unsigned long spinStartMs          = 0;
unsigned long spinCooldownUntilMs  = 0;
unsigned long guidedStateStartMs   = 0;
int           guidedHoldCount      = 0;
bool          impactIsGuidedShot   = false;
bool          impactHadTareLock    = false;

// --- Body-Frame Downswing Twist ---
float         downswingTwistDeg    = 0.0f;
float         pristineDownTwistDeg = 0.0f;
float         pristineFaceDeg      = 0.0f;
int           tmFilledCount        = 0;

unsigned long inactivityTimeout_ms = 300000;
unsigned long lastActivityTime = 0;
const int IMU_INT_PIN = PIN_LSM6DS3TR_C_INT1;

LSM6DS3 myIMU(I2C_MODE, 0x6A);
FastMadgwick filter;

float ax = 0.0;
float ay = 0.0;
float az = 1.0;

const float WAKE_GYRO_THRESHOLD     = 60.0;
const float IDLE_GYRO_THRESHOLD     = 10.0;
const float IDLE_ACCEL_TOLERANCE    = 0.08;
const int   STILLNESS_HOLD_SAMPLES  = 500; // 1000ms at 500Hz before reopening gravity gate
const int   MATCH_STILLNESS_SAMPLES = 150; // 300ms gentle re-leveling gate between strokes

BLEService telemetryService("19B30000-E8F2-537E-4F6C-D104768A1214");
BLECharacteristic telemetryChar("19B30001-E8F2-537E-4F6C-D104768A1214", BLERead | BLENotify, 20);
BLECharacteristic commandChar("19B30002-E8F2-537E-4F6C-D104768A1214", BLEWrite | BLEWriteWithoutResponse, 32);
BLECharacteristic strikeChar("19B30003-E8F2-537E-4F6C-D104768A1214", BLERead | BLENotify, 32);
BLECharacteristic calibrationChar("19B30004-E8F2-537E-4F6C-D104768A1214", BLERead | BLEWrite, 16);
BLEStringCharacteristic identityChar("19B30005-E8F2-537E-4F6C-D104768A1214", BLERead, 20);
BLECharacteristic profileChar("19B30007-E8F2-537E-4F6C-D104768A1214", BLERead | BLEWrite, sizeof(MalletBleProfile));

unsigned long previousBleMillis = 0;
unsigned long previousImuMicros = 0;
bool          forceBleTelemetryNow = false;
const long IMU_INTERVAL_MICROS = 2000;

float radius_m = 1.27;
float mass_kg = 1.0;
float impactThreshold = 1.5;
float offset_m = 0.055;
float sweetSpot_cm = 1.5;
float twistTolerance_deg = 1.0;
float pitchOffset = 0.0;
bool led_guidance_enabled = true;
uint8_t faultSensitivity = 0; // 0=Off, 1=Conservative, 2=Standard, 3=Sensitive

float cal_q0 = 1.0f, cal_q1 = 0.0f, cal_q2 = 0.0f, cal_q3 = 0.0f;
float liveQ0 = 1.0f, liveQ1 = 0.0f, liveQ2 = 0.0f, liveQ3 = 0.0f;
float liveRadius_m = 1.27f;
int swingGrade = 1; // 1 = Green, 2 = Red
bool hasGradedThisPass = false;

float currentAccelMag = 1.0;
float currentOmegaMag = 0.0;

float prevAccelMag = 1.0;
float prevPitchRads = 0.0;
float prevOmegaSigned = 0.0;
float minPitch = 0.0;
float maxPitch = 0.0;
float backswingStartPitch = 0.0;
float topOfBackswingYawDeg = 0.0f;
bool  matchBackswingActive = false;
bool  matchSwungForward    = true;
bool  resetPitchTrackerNextTick = false;
float currentTwist_deg = 0.0;
bool tareTwistNextFrame = false;

char bleDeviceName[25];

// Inverse yaw rotation in native ENU frame (Z-up)
Quat enuTareQuat = {0.0f, 0.0f, 0.0f, 1.0f};

Quat multQuat(Quat a, Quat b) {
    return {
        a.x*b.w + a.w*b.x + a.y*b.z - a.z*b.y,
        a.y*b.w + a.w*b.y + a.z*b.x - a.x*b.z,
        a.z*b.w + a.w*b.z + a.x*b.y - a.y*b.x,
        a.w*b.w - a.x*b.x - a.y*b.y - a.z*b.z
    };
}

Quat invertQuat(Quat q) {
    float n = q.x*q.x + q.y*q.y + q.z*q.z + q.w*q.w;
    if (n < 1e-6f) return {0.0f, 0.0f, 0.0f, 1.0f};
    return {-q.x/n, -q.y/n, -q.z/n, q.w/n};
}

Vec3 applyQuat(Vec3 v, Quat q) {
    Quat vq = {v.x, v.y, v.z, 0.0f};
    Quat inv = invertQuat(q);
    Quat res = multQuat(multQuat(q, vq), inv);
    return {res.x, res.y, res.z};
}

Vec3 crossVec(Vec3 a, Vec3 b) { return {a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x}; }

float wrapAngleDeg(float deg) {
    while (deg > 180.0f)  deg -= 360.0f;
    while (deg < -180.0f) deg += 360.0f;
    return deg;
}

float getCalibratedPitchDeg(float t_q0, float t_q1, float t_q2, float t_q3) {
    // Swing angle in the heading-tared Three.js frame: atan2(shaft.z, -shaft.y)
    // Negative on backswing, positive on forward follow-through
    float shaftZ    = 2.0f * (t_q0 * t_q2 + t_q1 * t_q3);
    float negShaftY = 1.0f - 2.0f * (t_q0 * t_q0 + t_q3 * t_q3);
    return atan2f(shaftZ, negShaftY) * RAD_TO_DEG;
}

// Yaw- and roll-invariant pitch directly against World ENU gravity (+Z Up)
// In calibrated mallet frame, Front face normal is {-1, 0, 0}.
// Negative on backswing (face tilts down), positive on follow-through (face tilts up).
float getUntaredPitchDeg(Quat calQ) {
    Vec3 uFront = applyQuat({-1.0f, 0.0f, 0.0f}, calQ);
    float horiz = hypotf(uFront.x, uFront.y);
    return atan2f(uFront.z, horiz) * RAD_TO_DEG;
}

// Compass heading of the mallet front face in World ENU XY plane
float getUntaredYawDeg(Quat calQ) {
    Vec3 uFront = applyQuat({-1.0f, 0.0f, 0.0f}, calQ);
    if (hypotf(uFront.x, uFront.y) < 0.05f) return topOfBackswingYawDeg;
    return atan2f(uFront.y, uFront.x) * RAD_TO_DEG;
}

// Gravity-referenced shaft lean (roll) in World ENU: + = Left lean, - = Right lean
float getUntaredRollDeg(Quat calQ) {
    Vec3 uLeft = applyQuat({0.0f, 1.0f, 0.0f}, calQ);
    Vec3 uDown = applyQuat({0.0f, 0.0f, 1.0f}, calQ);
    return atan2f(-uLeft.z, -uDown.z) * RAD_TO_DEG;
}

// Compute face twist angle (degrees) from heading-tared firmware quaternion components
float computeTwistDeg(float t_q0, float t_q1, float t_q2, float t_q3) {
    Quat relQuat = {t_q0, t_q1, -t_q3, -t_q2};
    float len = sqrtf(relQuat.x*relQuat.x + relQuat.y*relQuat.y + relQuat.z*relQuat.z + relQuat.w*relQuat.w);
    if (len > 0.0f) {
        relQuat.x /= len; relQuat.y /= len; relQuat.z /= len; relQuat.w /= len;
    }

    Vec3 v = applyQuat({0.0f, 0.0f, 1.0f}, relQuat);
    if ((v.x * v.x + v.z * v.z) < 0.0001f) return 0.0f;
    float deg = atan2f(v.x, v.z) * RAD_TO_DEG;
    if (deg > 90.0f) deg -= 180.0f;
    else if (deg < -90.0f) deg += 180.0f;
    return deg;
}

float zVelocity = 0.0;

const int TM_BUF_SIZE = 20; // 40ms pre-impact ring buffer at 500Hz
float tmPitch[TM_BUF_SIZE] = {0};
float tmQ0[TM_BUF_SIZE] = {1.0}, tmQ1[TM_BUF_SIZE] = {0}, tmQ2[TM_BUF_SIZE] = {0}, tmQ3[TM_BUF_SIZE] = {0};
float tmVel[TM_BUF_SIZE] = {0};
float tmFwdVel[TM_BUF_SIZE] = {0};
float tmHeadVel[TM_BUF_SIZE] = {0};
float tmRadius[TM_BUF_SIZE] = {1.27f};
float tmGz[TM_BUF_SIZE] = {0};
float tmOmegaY[TM_BUF_SIZE] = {0};
float tmDownTwist[TM_BUF_SIZE] = {0};
float tmAccel[TM_BUF_SIZE] = {1.0f};
int tmIdx = 0;

// Downswing linear velocity integrator (World ENU: XY horizontal, +Z Up)
float restAccelMag = 1.0f;
float intVelX = 0.0f, intVelY = 0.0f, intVelZ = 0.0f;
float prevLinAx = 0.0f, prevLinAy = 0.0f, prevLinAz = 0.0f;
unsigned long downswingIntStartMs = 0;

float pristinePitch = 0.0;
float pristineQ0 = 1.0, pristineQ1 = 0.0, pristineQ2 = 0.0, pristineQ3 = 0.0;
float pristineVel = 0.0;
float pristineGz = 0.0;
int8_t pristineAccelPct = 0;
float pristinePathDeg = 0.0f;
float pristineAoaDeg = 0.0f;
float pristineEffectiveRadius_m = 1.27f;

enum AppState {
    STATE_DISCONNECTED       = 0,
    STATE_IDLE               = 1,
    STATE_CALIBRATING        = 2,
    STATE_ARMED              = 3,
    STATE_SWINGING           = 4,
    STATE_REVIEW             = 5,
    STATE_STEADYING          = 6,
    STATE_TRAIN_CALIBRATING  = 70, // On-Court Training: 0.6s gyro bias & gravity snap (1 Hz)
    STATE_TRAIN_WAITING      = 71, // On-Court Training: waiting between shots, calm ZUPT (1 Hz)
    STATE_TRAIN_READY        = 72, // On-Court Training: calm upright behind ball (25 Hz, 1 Hz after 30s still)
    STATE_MATCH_PASSIVE      = 80, // gameSubState = 0 (Passive Match Active)
    STATE_MATCH_CALIBRATING  = 81, // gameSubState = 1 (Preparing: Solid Red -> OFF)
    STATE_MATCH_GUIDED_ALIGN = 82, // gameSubState = 2 (Spin-to-Guide: Solid Red, hold still)
    STATE_MATCH_GUIDED_ARMED = 83  // gameSubState = 3 (Spin-to-Guide Armed: Live Trainer LED)
};

AppState currentAppState = STATE_DISCONNECTED;
uint8_t liveFeedbackState = 1;
bool isArmed = false;
bool needsConnectionCalibration = false;
bool isSwinging = false;
int stillnessCount = 0;
unsigned long strikeHoldEndTime = 0;
uint8_t lastStrikeLedColor = 0;
bool lastStrikeWasGuided = false;
bool inImpactWindow = false;
bool impactIsMatchShot = false;
unsigned long topOfBackswingTime = 0;
unsigned long startOfBackswingTime = 0;
bool strikePacketSent = false;
unsigned long impactStartTime = 0;
unsigned long lastImpactTime = 0;
float impactPeakG = 0;
float impactPeakTwist = 0;
int impactDwellSamples = 0;
bool impactFaultDetected = false;
float impactPreOmegaFwd = 0.0f;
float impactPreOmegaSign = 1.0f;
float impactPrev1OmegaFwd = 0.0f;
float impactPrev2OmegaFwd = 0.0f;
int impactCrushSamples = 0;
int impactQuietSamples = 0;
bool impactHasSettled = false;

float gyroBiasX = 0, gyroBiasY = 0, gyroBiasZ = 0;
float prevValidBiasX = 0, prevValidBiasY = 0, prevValidBiasZ = 0;
bool isCalibratingBias = false;
int biasSamples = 0;

unsigned long lastLedBlinkTime = 0;
bool ledBlinkState = false;

struct __attribute__((packed)) TelemetryPacket {
    uint16_t timestamp;
    int16_t  q0;
    int16_t  q1;
    int16_t  q2;
    int16_t  q3;
    int16_t  ax;
    int16_t  ay;
    int16_t  az;
    int8_t   empty;
    uint8_t  appState;
    uint16_t dynRadius;
};

bool bleInitialized = false;

void finalizeOrAbortBiasCalibration() {
    if (!isCalibratingBias) return;
    if (biasSamples >= 150) {
        gyroBiasX /= biasSamples;
        gyroBiasY /= biasSamples;
        gyroBiasZ /= biasSamples;
        prevValidBiasX = gyroBiasX;
        prevValidBiasY = gyroBiasY;
        prevValidBiasZ = gyroBiasZ;
    } else {
        gyroBiasX = prevValidBiasX;
        gyroBiasY = prevValidBiasY;
        gyroBiasZ = prevValidBiasZ;
    }
    isCalibratingBias = false;
    biasSamples = 0;
}

void resetHeadingTare() {
    enuTareQuat = {0.0f, 0.0f, 0.0f, 1.0f};
    tareTwistNextFrame = false;
    inImpactWindow = false;
    impactIsMatchShot = false;
    impactIsTrainingShot = false;
    impactIsGuidedShot = false;
    impactHadTareLock = false;
    strikePacketSent = false;
}

void resetMatchDynamicTare() {
    matchCalmCount      = 0;
    matchCandidateValid = false;
    matchCandidateMs    = 0;
    matchTareLocked     = false;
    matchTareLockMs     = 0;
    matchTareLastActMs  = 0;
    matchTareLedReady   = false;
    matchTareQuat       = {0.0f, 0.0f, 0.0f, 1.0f};
    matchTareHeadingDeg = 0.0f;
    matchTarePitchDeg   = 0.0f;
    trainBackswingActive = false;
    trainReadyLowPower   = false;
}

void resetCalHistoryBuffer() {
    calHistIdx = 0;
    calHistCount = 0;
    for (int i = 0; i < CAL_HIST_SIZE; i++) {
        calHistQ[i] = {0.0f, 0.0f, 0.0f, 1.0f};
    }
}

void resetSpinDetector() {
    spinAccumDeg = 0.0f;
    spinDir      = 0;
    spinStartMs  = 0;
}

void resetTimeMachineBuffer(unsigned long currentMillis) {
    liveRadius_m = radius_m;
    intVelX = 0.0f; intVelY = 0.0f; intVelZ = 0.0f;
    prevLinAx = 0.0f; prevLinAy = 0.0f; prevLinAz = 0.0f;
    downswingIntStartMs = currentMillis;
    downswingTwistDeg = 0.0f;
    minPitch = 0.0f;
    maxPitch = 0.0f;
    backswingStartPitch = 0.0f;
    matchBackswingActive = false;
    matchSwungForward = true;
    resetPitchTrackerNextTick = true;
    zVelocity = 0.0f;
    topOfBackswingTime = 0;
    startOfBackswingTime = 0;
    tmIdx = 0;
    tmFilledCount = 0;
    for (int i = 0; i < TM_BUF_SIZE; i++) {
        tmPitch[i] = 0.0f;
        tmQ0[i] = 1.0f;
        tmQ1[i] = 0.0f;
        tmQ2[i] = 0.0f;
        tmQ3[i] = 0.0f;
        tmVel[i] = 0.0f;
        tmFwdVel[i] = 0.0f;
        tmHeadVel[i] = 0.0f;
        tmRadius[i] = radius_m;
        tmGz[i] = 0.0f;
        tmOmegaY[i] = 0.0f;
        tmDownTwist[i] = 0.0f;
        tmAccel[i] = 1.0f;
    }
}

// Feed the 500 Hz ~100 ms sliding EMA from the untared World ENU history (t - 8 ms)
bool updateCalmCandidateEMA(unsigned long currentMillis) {
    if (calHistCount < 5) return false;
    int oldIdx = (calHistIdx + CAL_HIST_SIZE - 5) % CAL_HIST_SIZE; // t - 8 ms
    Quat qOld  = calHistQ[oldIdx];
    Vec3 uFOld = applyQuat({-1.0f, 0.0f, 0.0f}, qOld);
    float hOld = hypotf(uFOld.x, uFOld.y);
    if (hOld <= 0.05f) return false;

    float fx = uFOld.x / hOld;
    float fy = uFOld.y / hOld;
    float oldPitch = getUntaredPitchDeg(qOld);

    if (matchCalmCount == 0) {
        matchCandFrontX   = fx;
        matchCandFrontY   = fy;
        matchCandPitchDeg = oldPitch;
    } else {
        matchCandFrontX   = (1.0f - MATCH_TARE_EMA_ALPHA) * matchCandFrontX + MATCH_TARE_EMA_ALPHA * fx;
        matchCandFrontY   = (1.0f - MATCH_TARE_EMA_ALPHA) * matchCandFrontY + MATCH_TARE_EMA_ALPHA * fy;
        matchCandPitchDeg = (1.0f - MATCH_TARE_EMA_ALPHA) * matchCandPitchDeg + MATCH_TARE_EMA_ALPHA * oldPitch;
    }

    if (matchCalmCount < 20000) matchCalmCount++;
    if (matchCalmCount >= MATCH_TARE_CALM_SAMPLES) {
        matchCandidateValid = true;
        matchCandidateMs    = currentMillis;
        return true;
    }
    return false;
}

void injectGravitySnapshot();
void enterSafeChargingMode();
void powerDown(bool silent = false, bool imuAlreadyArmed = false);
void flushAllPendingFlash(bool resumeAdvertising, bool forceRamSpill = false);

void setLEDColor(uint8_t r, uint8_t g, uint8_t b) {
    digitalWrite(LEDR, r > 127 ? LOW : HIGH);
    digitalWrite(LEDG, g > 127 ? LOW : HIGH);
    digitalWrite(LEDB, b > 127 ? LOW : HIGH);
}

// =====================================================================================
// MATCH & TRAINING STRIKE RAM QUEUE & INTERNAL NVMC SPILLOVER (0x000E4000..0x000EBFFF)
// =====================================================================================
inline uint32_t getNvmcSlotAddr(int globalSlot) {
    int page = globalSlot / STRIKES_PER_PAGE;
    int idx  = globalSlot % STRIKES_PER_PAGE;
    return STRIKE_FLASH_START + (uint32_t)page * STRIKE_FLASH_PAGE_SIZE + (uint32_t)idx * sizeof(StoredStrikeRecord);
}

inline void readNvmcSlot(int globalSlot, StoredStrikeRecord &out) {
    // Internal NVMC is directly memory-mapped on nRF52840 (non-blocking, safe during BLE)
    memcpy(&out, (const void*)getNvmcSlotAddr(globalSlot), sizeof(StoredStrikeRecord));
}

bool isNvmcSlotBlank(int globalSlot) {
    const uint32_t* words = (const uint32_t*)getNvmcSlotAddr(globalSlot);
    for (int i = 0; i < (int)(sizeof(StoredStrikeRecord) / sizeof(uint32_t)); i++) {
        if (words[i] != 0xFFFFFFFF) return false;
    }
    return true;
}

inline bool isNvmcSlotAckedInRam(int slot) {
    return (nvmcAckMask[slot >> 3] & (1u << (slot & 7))) != 0;
}

inline void setNvmcSlotAckedInRam(int slot) {
    nvmcAckMask[slot >> 3] |= (1u << (slot & 7));
}

inline void clearNvmcSlotAckedInRam(int slot) {
    nvmcAckMask[slot >> 3] &= ~(1u << (slot & 7));
}

void clearAllNvmcAckMask() {
    memset(nvmcAckMask, 0, sizeof(nvmcAckMask));
}

uint32_t getCurrentMatchEpoch(unsigned long currentMillis) {
    uint32_t elapsedSec = (currentMillis - matchStartMillis) / 1000UL;
    uint32_t epoch = (matchStartEpoch > 0) ? (matchStartEpoch + elapsedSec) : (1UL + elapsedSec);
    if (epoch <= lastMatchStrikeEpoch) {
        epoch = lastMatchStrikeEpoch + 1UL;
    }
    lastMatchStrikeEpoch = epoch;
    return epoch;
}

void enqueueRamStrike(const StrikePacket &sp) {
    if (ramStrikeCount >= RAM_STRIKE_CAP) {
        memmove(&ramStrikeQueue[0], &ramStrikeQueue[1], (RAM_STRIKE_CAP - 1) * sizeof(StrikePacket));
        ramStrikeCount = RAM_STRIKE_CAP - 1;
        if (syncRamCursor > 0) syncRamCursor--;
        if (syncRamEnd > 0)    syncRamEnd--;
    }
    ramStrikeQueue[ramStrikeCount++] = sp;
}

void startStrikeSync(unsigned long currentMillis) {
    syncInProgress = true;
    syncNvmcCursor = 0;
    syncRamCursor  = 0;
    syncRamEnd     = ramStrikeCount;
    lastSyncSendMs = currentMillis;
}

void acknowledgeStrike(uint32_t ackMatchTime) {
    for (int i = 0; i < ramStrikeCount; i++) {
        if (ramStrikeQueue[i].matchTime == ackMatchTime) {
            if (i < ramStrikeCount - 1) {
                memmove(&ramStrikeQueue[i], &ramStrikeQueue[i + 1], (ramStrikeCount - 1 - i) * sizeof(StrikePacket));
            }
            ramStrikeCount--;
            if (syncRamCursor > i) syncRamCursor--;
            if (syncRamEnd > i)    syncRamEnd--;
            break;
        }
    }

    StoredStrikeRecord rec;
    for (int slot = 0; slot < TOTAL_NVMC_SLOTS; slot++) {
        readNvmcSlot(slot, rec);
        if (rec.magic == STRIKE_FLASH_MAGIC &&
            rec.syncFlag == STRIKE_SYNC_UNSYNCED &&
            !isNvmcSlotAckedInRam(slot) &&
            rec.packet.matchTime == ackMatchTime) {
            setNvmcSlotAckedInRam(slot);
            nvmcDirtyCommit = true;
            break;
        }
    }
}

uint16_t countFreeNvmcStrikeSlots() {
    if (pendingStrikeWipe) return (uint16_t)TOTAL_NVMC_SLOTS;
    uint16_t freeCount = 0;
    for (int slot = 0; slot < TOTAL_NVMC_SLOTS; slot++) {
        if (isNvmcSlotBlank(slot)) freeCount++;
    }
    return freeCount;
}

bool hasUnsyncedNvmcStrikes() {
    if (pendingStrikeWipe) return false;
    for (int slot = 0; slot < TOTAL_NVMC_SLOTS; slot++) {
        if (isNvmcSlotAckedInRam(slot)) continue;
        uint32_t baseAddr = getNvmcSlotAddr(slot);
        uint32_t magic    = *(const uint32_t*)baseAddr;
        uint32_t syncFlag = *(const uint32_t*)(baseAddr + offsetof(StoredStrikeRecord, syncFlag));
        if (magic == STRIKE_FLASH_MAGIC && syncFlag == STRIKE_SYNC_UNSYNCED) {
            return true;
        }
    }
    return false;
}

void serviceStrikeSync(unsigned long currentMillis, bool connected) {
    if (!connected || !syncInProgress || inImpactWindow) return;
    if (currentAppState != STATE_IDLE &&
        currentAppState != STATE_REVIEW &&
        currentAppState != STATE_TRAIN_WAITING &&
        currentAppState != STATE_MATCH_PASSIVE) return;
    if ((long)(currentMillis - lastSyncSendMs) < (long)SYNC_PACE_MS) return;

    StoredStrikeRecord rec;
    while (syncNvmcCursor < TOTAL_NVMC_SLOTS) {
        int slot = syncNvmcCursor++;
        readNvmcSlot(slot, rec);
        if (rec.magic == STRIKE_FLASH_MAGIC &&
            rec.syncFlag == STRIKE_SYNC_UNSYNCED &&
            !isNvmcSlotAckedInRam(slot)) {
            StrikePacket pkt = rec.packet;
            pkt.header = 'H';
            strikeChar.writeValue((uint8_t*)&pkt, sizeof(pkt));
            lastSyncSendMs = currentMillis;
            return;
        }
    }

    // Only replay RAM entries that existed when startStrikeSync() began (avoids duplicating live 'S' shots)
    if (syncRamCursor < syncRamEnd && syncRamCursor < ramStrikeCount) {
        StrikePacket pkt = ramStrikeQueue[syncRamCursor++];
        pkt.header = 'H';
        strikeChar.writeValue((uint8_t*)&pkt, sizeof(pkt));
        lastSyncSendMs = currentMillis;
        return;
    }

    syncInProgress = false;
}

// Called ONLY when BLE is disconnected or before powerDown/reboot (advertising paused)
void commitStrikeFlashOps() {
    if (!pendingStrikeWipe && !nvmcDirtyCommit && !pendingStrikeFlush) return;

    mbed::FlashIAP flash;
    if (flash.init() != 0) {
        // Prevent infinite retry spin-loop while preserving ramStrikeQueue in RAM
        pendingStrikeWipe  = false;
        nvmcDirtyCommit    = false;
        pendingStrikeFlush = false;
        return;
    }

    if (pendingStrikeWipe) {
        for (int p = 0; p < STRIKE_FLASH_PAGES; p++) {
            feedWatchdog();
            flash.erase(STRIKE_FLASH_START + (uint32_t)p * STRIKE_FLASH_PAGE_SIZE, STRIKE_FLASH_PAGE_SIZE);
        }
        clearAllNvmcAckMask();
        ramStrikeCount = 0;
        pendingStrikeWipe  = false;
        nvmcDirtyCommit    = false;
        pendingStrikeFlush = false;
        flash.deinit();
        return;
    }

    if (nvmcDirtyCommit) {
        StoredStrikeRecord rec;
        for (int p = 0; p < STRIKE_FLASH_PAGES; p++) {
            int baseSlot = p * STRIKES_PER_PAGE;
            bool pageHasEmpty = false;
            bool pageHasUnsynced = false;

            for (int s = 0; s < STRIKES_PER_PAGE; s++) {
                int slot = baseSlot + s;
                if (isNvmcSlotBlank(slot)) {
                    pageHasEmpty = true;
                } else {
                    readNvmcSlot(slot, rec);
                    if (rec.magic == STRIKE_FLASH_MAGIC) {
                        bool acked = (rec.syncFlag == STRIKE_SYNC_ACKED) || isNvmcSlotAckedInRam(slot);
                        if (!acked) pageHasUnsynced = true;
                    }
                }
            }

            if (!pageHasEmpty && !pageHasUnsynced) {
                feedWatchdog();
                flash.erase(STRIKE_FLASH_START + (uint32_t)p * STRIKE_FLASH_PAGE_SIZE, STRIKE_FLASH_PAGE_SIZE);
                for (int s = 0; s < STRIKES_PER_PAGE; s++) {
                    clearNvmcSlotAckedInRam(baseSlot + s);
                }
            } else {
                uint32_t zeroFlag = STRIKE_SYNC_ACKED;
                for (int s = 0; s < STRIKES_PER_PAGE; s++) {
                    int slot = baseSlot + s;
                    if (isNvmcSlotAckedInRam(slot)) {
                        readNvmcSlot(slot, rec);
                        if (rec.magic == STRIKE_FLASH_MAGIC && rec.syncFlag == STRIKE_SYNC_UNSYNCED) {
                            uint32_t flagAddr = getNvmcSlotAddr(slot) + offsetof(StoredStrikeRecord, syncFlag);
                            flash.program(&zeroFlag, flagAddr, sizeof(uint32_t));
                        }
                        clearNvmcSlotAckedInRam(slot);
                    }
                }
            }
        }
        nvmcDirtyCommit = false;
    }

    if (pendingStrikeFlush && ramStrikeCount > 0) {
        StoredStrikeRecord rec;
        int written = 0;

        while (written < ramStrikeCount) {
            int emptySlot = -1;
            for (int slot = 0; slot < TOTAL_NVMC_SLOTS; slot++) {
                if (isNvmcSlotBlank(slot)) {
                    emptySlot = slot;
                    break;
                }
            }

            if (emptySlot < 0) {
                int victimPage = -1;
                uint32_t oldestTime = 0xFFFFFFFF;
                int oldestPage = 0;

                for (int p = 0; p < STRIKE_FLASH_PAGES; p++) {
                    int baseSlot = p * STRIKES_PER_PAGE;
                    bool hasUnsynced = false;
                    uint32_t pageMinTime = 0xFFFFFFFF;
                    for (int s = 0; s < STRIKES_PER_PAGE; s++) {
                        readNvmcSlot(baseSlot + s, rec);
                        if (rec.magic == STRIKE_FLASH_MAGIC) {
                            if (rec.syncFlag == STRIKE_SYNC_UNSYNCED && !isNvmcSlotAckedInRam(baseSlot + s)) {
                                hasUnsynced = true;
                            }
                            if (rec.packet.matchTime < pageMinTime) pageMinTime = rec.packet.matchTime;
                        }
                    }
                    if (!hasUnsynced) { victimPage = p; break; }
                    if (pageMinTime < oldestTime) { oldestTime = pageMinTime; oldestPage = p; }
                }

                if (victimPage < 0) victimPage = oldestPage;
                feedWatchdog();
                flash.erase(STRIKE_FLASH_START + (uint32_t)victimPage * STRIKE_FLASH_PAGE_SIZE, STRIKE_FLASH_PAGE_SIZE);
                for (int s = 0; s < STRIKES_PER_PAGE; s++) {
                    clearNvmcSlotAckedInRam(victimPage * STRIKES_PER_PAGE + s);
                }
                emptySlot = victimPage * STRIKES_PER_PAGE;
            }

            // Write payload before magic so a brownout mid-write can never look like a valid record
            StoredStrikeRecord outRec;
            outRec.magic = STRIKE_FLASH_MAGIC;
            outRec.packet = ramStrikeQueue[written];
            outRec.packet.header = 'H';
            outRec.syncFlag = STRIKE_SYNC_UNSYNCED;

            uint32_t slotAddr = getNvmcSlotAddr(emptySlot);
            flash.program(&outRec.packet, slotAddr + offsetof(StoredStrikeRecord, packet), sizeof(StrikePacket));
            flash.program(&outRec.magic,  slotAddr, sizeof(uint32_t));
            clearNvmcSlotAckedInRam(emptySlot);
            written++;
        }

        ramStrikeCount = 0;
    }
    pendingStrikeFlush = false;

    flash.deinit();
    feedWatchdog();
}

// =====================================================================================
// CALIBRATION PROFILE INTERNAL FLASH HELPERS (0x000EC000)
// =====================================================================================
uint32_t computeCRC32(const uint8_t* data, size_t len) {
    uint32_t crc = 0xFFFFFFFF;
    for (size_t i = 0; i < len; i++) {
        crc ^= data[i];
        for (int j = 0; j < 8; j++) {
            crc = (crc >> 1) ^ (0xEDB88320 & (-(crc & 1)));
        }
    }
    return ~crc;
}

void resetMalletProfileToDefaults() {
    malletProfile.version = PROFILE_SCHEMA_VER;
    malletProfile.isCalibrated = 0;
    malletProfile.profileFlags = FLAG_SHIPPING_MODE; // Unprovisioned / wiped stays in Shipping Mode until app configures it
    malletProfile.w = 1.0f;
    malletProfile.x = 0.0f;
    malletProfile.y = 0.0f;
    malletProfile.z = 0.0f;
    malletProfile.headLength_cm = 27.6f;
    malletProfile.faceWidth_cm = 6.0f;
    malletProfile.handleLength_cm = 91.4f;
    malletProfile.mass_g = 1000.0f;
    malletProfile.offsetY_cm = 5.5f;
    malletProfile.offsetZ_cm = 10.0f;
    malletProfile.sweetSpot_cm = 1.5f;
}

bool malletProfileDiffers(const MalletBleProfile& a, const MalletBleProfile& b) {
    if (a.isCalibrated != b.isCalibrated) return true;
    if (a.profileFlags != b.profileFlags) return true;
    if (fabsf(a.w - b.w) > 1e-4f || fabsf(a.x - b.x) > 1e-4f ||
        fabsf(a.y - b.y) > 1e-4f || fabsf(a.z - b.z) > 1e-4f) return true;
    if (fabsf(a.headLength_cm - b.headLength_cm) > 1e-2f ||
        fabsf(a.faceWidth_cm - b.faceWidth_cm) > 1e-2f ||
        fabsf(a.handleLength_cm - b.handleLength_cm) > 1e-2f ||
        fabsf(a.mass_g - b.mass_g) > 0.1f ||
        fabsf(a.offsetY_cm - b.offsetY_cm) > 1e-2f ||
        fabsf(a.offsetZ_cm - b.offsetZ_cm) > 1e-2f ||
        fabsf(a.sweetSpot_cm - b.sweetSpot_cm) > 1e-2f) return true;
    return false;
}

void applyMalletProfileToRuntime() {
    hardwareMatrix.w = malletProfile.w;
    hardwareMatrix.x = malletProfile.x;
    hardwareMatrix.y = malletProfile.y;
    hardwareMatrix.z = malletProfile.z;
    mass_kg          = malletProfile.mass_g / 1000.0f;
    offset_m         = malletProfile.offsetY_cm / 100.0f;
    sweetSpot_cm     = malletProfile.sweetSpot_cm;
}

void syncProfileToBleCharacteristics() {
    if (!bleInitialized) return;
    calibrationChar.writeValue((uint8_t*)&hardwareMatrix, sizeof(CalibrationMatrix));
    profileChar.writeValue((uint8_t*)&malletProfile, sizeof(MalletBleProfile));
}

void loadMalletProfileFromFlash() {
    resetMalletProfileToDefaults();

    mbed::FlashIAP flash;
    if (flash.init() == 0) {
        MalletFlashRecord rec;
        if (flash.read(&rec, PROFILE_FLASH_ADDR, sizeof(MalletFlashRecord)) == 0) {
            uint32_t expectedCrc = computeCRC32((const uint8_t*)&rec, offsetof(MalletFlashRecord, crc32));
            float qNorm = sqrtf(rec.data.w * rec.data.w + rec.data.x * rec.data.x +
                                rec.data.y * rec.data.y + rec.data.z * rec.data.z);

            if (rec.magic == PROFILE_FLASH_MAGIC &&
                rec.data.version == PROFILE_SCHEMA_VER &&
                rec.crc32 == expectedCrc &&
                !isnan(qNorm) && fabsf(qNorm - 1.0f) < 0.05f) {
                memcpy(&malletProfile, &rec.data, sizeof(MalletBleProfile));
                malletProfile.profileFlags &= PROFILE_FLAGS_VALID_MASK;
            }
        }
        flash.deinit();
    }

    applyMalletProfileToRuntime();
}

bool saveMalletProfileToFlash() {
    feedWatchdog();

    MalletFlashRecord rec;
    rec.magic = PROFILE_FLASH_MAGIC;
    memcpy(&rec.data, &malletProfile, sizeof(MalletBleProfile));
    rec.crc32 = computeCRC32((const uint8_t*)&rec, offsetof(MalletFlashRecord, crc32));

    mbed::FlashIAP flash;
    if (flash.init() != 0) return false;

    uint32_t sectorSize = flash.get_sector_size(PROFILE_FLASH_ADDR);
    int eraseRes = flash.erase(PROFILE_FLASH_ADDR, sectorSize);
    int progRes = -1;
    if (eraseRes == 0) {
        progRes = flash.program(&rec, PROFILE_FLASH_ADDR, sizeof(MalletFlashRecord));
    }

    bool verified = false;
    if (progRes == 0) {
        MalletFlashRecord checkRec;
        if (flash.read(&checkRec, PROFILE_FLASH_ADDR, sizeof(MalletFlashRecord)) == 0) {
            verified = (checkRec.magic == PROFILE_FLASH_MAGIC && checkRec.crc32 == rec.crc32);
        }
    }

    flash.deinit();
    feedWatchdog();
    return verified;
}

void flushAllPendingFlash(bool resumeAdvertising, bool forceRamSpill) {
    if (forceRamSpill && ramStrikeCount > 0) {
        pendingStrikeFlush = true;
    }

    bool needsProfile = pendingFlashSave;
    bool needsStrikes = pendingStrikeWipe || nvmcDirtyCommit || pendingStrikeFlush;
    if (!needsProfile && !needsStrikes) return;

    if (bleInitialized) {
        BLE.stopAdvertise();
        delay(20);
    }

    if (needsProfile) {
        if (saveMalletProfileToFlash()) {
            pendingFlashSave = false;
            if (!inMatchMode && !inTrainingSession && isLedEnabled(FLAG_DISABLE_STATUS_LED)) {
                setLEDColor(0, 255, 0);
                delay(100);
                setLEDColor(0, 0, 0);
            }
        } else {
            pendingFlashSave = false;
            if (!inMatchMode && !inTrainingSession && isLedEnabled(FLAG_DISABLE_STATUS_LED)) {
                setLEDColor(255, 0, 0);
                delay(150);
                setLEDColor(0, 0, 0);
            }
        }
    }

    if (needsStrikes) {
        commitStrikeFlashOps();
    }

    if (resumeAdvertising && bleInitialized && !BLE.connected()) {
        BLE.setAdvertisingInterval(160);
        BLE.advertise();
    }
}

// Read-on-demand USB charge state using P0.17 (BQ25101 /CHG open-drain).
// Returns: 0 = On Battery (no USB), 1 = Actively Charging, 2 = Charge Complete
uint8_t readUsbChargeStatus() {
    if ((NRF_POWER->USBREGSTATUS & 1) == 0) return 0;

    NRF_P0->PIN_CNF[17] = (GPIO_PIN_CNF_DIR_Input << GPIO_PIN_CNF_DIR_Pos) |
                          (GPIO_PIN_CNF_INPUT_Connect << GPIO_PIN_CNF_INPUT_Pos) |
                          (GPIO_PIN_CNF_PULL_Pullup << GPIO_PIN_CNF_PULL_Pos);
    delayMicroseconds(50);
    bool chgPinLow = ((NRF_P0->IN & (1UL << 17)) == 0);

    // Immediately restore P0.17 to factory reset default (disconnected, no pull)
    NRF_P0->PIN_CNF[17] = 2;

    return chgPinLow ? 1 : 2;
}

void sendBatteryUpdate() {
    analogReadResolution(12);
    pinMode(PIN_VBAT_ENABLE, OUTPUT);
    digitalWrite(PIN_VBAT_ENABLE, LOW);

    delay(2);

    long adcSum = 0;
    const int sampleCount = 8;
    for (int i = 0; i < sampleCount; i++) {
        adcSum += analogRead(PIN_VBAT);
        delayMicroseconds(50);
    }

    int currentRawADC = adcSum / sampleCount;

    static float filteredADC = 0;
    if (filteredADC == 0) {
        filteredADC = currentRawADC;
    } else {
        filteredADC = (filteredADC * 0.90f) + (currentRawADC * 0.10f);
    }

    float batteryVolts = (filteredADC / 4095.0f) * 3.3f * 2.96078f;
    uint16_t voltage_mV = (uint16_t)(batteryVolts * 1000.0f);

    uint8_t compressed_V = 0;
    if (voltage_mV > 3000) {
        compressed_V = (uint8_t)constrain((voltage_mV - 3000) / 5, 0, 255);
    }

    uint16_t availableStrikes = countFreeNvmcStrikeSlots();

    uint8_t battPacket[5];
    battPacket[0] = 'B';
    battPacket[1] = compressed_V;
    battPacket[2] = readUsbChargeStatus();
    battPacket[3] = availableStrikes & 0xFF;
    battPacket[4] = (availableStrikes >> 8) & 0xFF;

    strikeChar.writeValue(battPacket, 5);
}

void updateLEDStateMachine(bool connected) {
    unsigned long currentMillis = millis();

    // Match Mode LED:
    //   - Preparing / Guided Align: Solid Red (always on)
    //   - Passive Address (Tare Buffered): Solid Green (Match Feedback toggle) -> OFF on swing
    //   - Passive Strike Recorded: Flashing Green 2.0s (Match Feedback toggle) or Magenta Fault (always on)
    //   - Guided Armed (Practice Game): Live Trainer Green/Red cast & strike coaching (always on)
    if (inMatchMode) {
        if (currentAppState == STATE_MATCH_CALIBRATING ||
            currentAppState == STATE_MATCH_GUIDED_ALIGN) {
            setLEDColor(255, 0, 0);
            return;
        }
        if (strikeHoldEndTime > 0 && currentMillis < strikeHoldEndTime) {
            bool isFault = (lastStrikeLedColor == 3 && faultSensitivity > 0);
            if (!isFault && !lastStrikeWasGuided && !isLedEnabled(FLAG_DISABLE_MATCH_FEEDBACK_LED)) {
                setLEDColor(0, 0, 0);
                return;
            }
            if (currentMillis % 120 < 60) {
                if (isFault) setLEDColor(255, 0, 255);
                else if (lastStrikeLedColor == 2) setLEDColor(255, 0, 0);
                else if (lastStrikeLedColor == 1) setLEDColor(0, 255, 0);
                else setLEDColor(0, 0, 0);
            } else {
                setLEDColor(0, 0, 0);
            }
            return;
        }
        if (currentAppState == STATE_MATCH_GUIDED_ARMED) {
            float currentPitchDeg = prevPitchRads * RAD_TO_DEG;
            if (prevOmegaSigned < 0.0f && currentPitchDeg <= 0.0f) {
                hasGradedThisPass = false;
                swingGrade = 1;
            }
            if (!hasGradedThisPass && minPitch < -0.035f && prevOmegaSigned > 0.0f && currentPitchDeg >= 0.0f) {
                swingGrade = (fabsf(currentTwist_deg) > twistTolerance_deg) ? 2 : 1;
                hasGradedThisPass = true;
            }
            if (swingGrade == 1) setLEDColor(0, 255, 0);
            else setLEDColor(255, 0, 0);
            return;
        }
        if (currentAppState == STATE_MATCH_PASSIVE && matchTareLedReady && !inImpactWindow) {
            if (isLedEnabled(FLAG_DISABLE_MATCH_FEEDBACK_LED)) setLEDColor(0, 255, 0);
            else setLEDColor(0, 0, 0);
            return;
        }
        setLEDColor(0, 0, 0);
        return;
    }

    // On-Court Training Session LED:
    //   - Calibrating (70): Solid Red (always on)
    //   - Post-strike 3.0s hold: Flashing Green/Red (Live Coach toggle) or Magenta Fault (always on)
    //   - Waiting (71): Subtle idle pulse (Status LED toggle) or OFF
    //   - Ready (72): Solid Green (Live Coach toggle), auto-off after 30s still
    //   - Swinging (4): Live Green/Red coach LED (Live Coach toggle)
    if (inTrainingSession) {
        if (currentAppState == STATE_TRAIN_CALIBRATING) {
            setLEDColor(255, 0, 0);
            return;
        }
        if (strikeHoldEndTime > 0 && currentMillis < strikeHoldEndTime) {
            bool isFault = (lastStrikeLedColor == 3 && faultSensitivity > 0);
            if (!isFault && !isLedEnabled(FLAG_DISABLE_LIVE_COACH_LED)) {
                setLEDColor(0, 0, 0);
                return;
            }
            if (currentMillis % 100 < 50) {
                if (isFault) setLEDColor(255, 0, 255);
                else if (lastStrikeLedColor == 2) setLEDColor(255, 0, 0);
                else setLEDColor(0, 255, 0);
            } else {
                setLEDColor(0, 0, 0);
            }
            return;
        }
        if (currentAppState == STATE_TRAIN_READY) {
            if (!trainReadyLowPower && isLedEnabled(FLAG_DISABLE_LIVE_COACH_LED)) {
                setLEDColor(0, 255, 0);
            } else {
                setLEDColor(0, 0, 0);
            }
            return;
        }
        if (currentAppState == STATE_SWINGING) {
            if (!isLedEnabled(FLAG_DISABLE_LIVE_COACH_LED)) {
                setLEDColor(0, 0, 0);
            } else {
                float currentPitchDeg = prevPitchRads * RAD_TO_DEG;
                if (prevOmegaSigned < 0.0f && currentPitchDeg <= 0.0f) {
                    liveFeedbackState = 1;
                    hasGradedThisPass = false;
                    swingGrade = 1;
                }
                if (liveFeedbackState == 3) {
                    if (currentMillis % 150 < 75) setLEDColor(255, 0, 0);
                    else setLEDColor(0, 0, 0);
                } else {
                    if (!hasGradedThisPass && minPitch < -0.035f && prevOmegaSigned > 0.0f && currentPitchDeg >= 0.0f) {
                        swingGrade = (fabsf(currentTwist_deg) > twistTolerance_deg) ? 2 : 1;
                        hasGradedThisPass = true;
                    }
                    if (swingGrade == 1) setLEDColor(0, 255, 0);
                    else setLEDColor(255, 0, 0);
                }
            }
            return;
        }
        if (currentAppState == STATE_TRAIN_WAITING) {
            // Option A: Slow Blue when connected, Fast Blue when out of BLE range
            if (!isLedEnabled(FLAG_DISABLE_STATUS_LED)) {
                setLEDColor(0, 0, 0);
            } else if (connected) {
                if (currentMillis % 2500 < 90) setLEDColor(0, 0, 255);
                else setLEDColor(0, 0, 0);
            } else {
                if (currentMillis % 450 < 80) setLEDColor(0, 0, 255);
                else setLEDColor(0, 0, 0);
            }
            return;
        }
        setLEDColor(0, 0, 0);
        return;
    }

    if (strikeHoldEndTime > 0 && currentMillis < strikeHoldEndTime) {
        bool isFault = (lastStrikeLedColor == 3 && faultSensitivity > 0);
        if (!isFault && !isLedEnabled(FLAG_DISABLE_LIVE_COACH_LED)) {
            setLEDColor(0, 0, 0);
            return;
        }
        if (currentMillis % 100 < 50) {
            if (isFault) setLEDColor(255, 0, 255);                      // Magenta: possible fault
            else if (lastStrikeLedColor == 2) setLEDColor(255, 0, 0);   // Red: face angle off
            else setLEDColor(0, 255, 0);                                // Green: clean strike
        } else {
            setLEDColor(0, 0, 0);
        }
        return;
    }

    switch (currentAppState) {
        case STATE_DISCONNECTED:
            if (isLedEnabled(FLAG_DISABLE_STATUS_LED) && (currentMillis % 450 < 80)) setLEDColor(0, 0, 255);
            else setLEDColor(0, 0, 0);
            break;
        case STATE_IDLE:
            if (isLedEnabled(FLAG_DISABLE_STATUS_LED) && (currentMillis % 2500 < 90)) setLEDColor(0, 0, 255);
            else setLEDColor(0, 0, 0);
            break;
        case STATE_CALIBRATING: setLEDColor(255, 0, 0); break;
        case STATE_STEADYING:   setLEDColor(255, 0, 0); break;

        case STATE_ARMED:
        case STATE_SWINGING:
            if (!isLedEnabled(FLAG_DISABLE_LIVE_COACH_LED)) {
                setLEDColor(0, 0, 0);
            } else {
                float currentPitchDeg = prevPitchRads * RAD_TO_DEG;
                if (prevOmegaSigned < 0.0f && currentPitchDeg <= 0.0f) {
                    liveFeedbackState = 1;
                    hasGradedThisPass = false;
                    swingGrade = 1;
                }

                if (liveFeedbackState == 3) {
                    if (currentMillis % 150 < 75) setLEDColor(255, 0, 0);
                    else setLEDColor(0, 0, 0);
                } else {
                    if (!hasGradedThisPass && minPitch < -0.035f && prevOmegaSigned > 0.0f && currentPitchDeg >= 0.0f) {
                        if (fabsf(currentTwist_deg) > twistTolerance_deg) {
                            swingGrade = 2;
                        } else {
                            swingGrade = 1;
                        }
                        hasGradedThisPass = true;
                    }

                    if (swingGrade == 1) setLEDColor(0, 255, 0);
                    else setLEDColor(255, 0, 0);
                }
            }
            break;
        default: setLEDColor(0, 0, 0); break;
    }
}

void injectGravitySnapshot() {
    float snapAx = myIMU.readFloatAccelY();
    float snapAy = myIMU.readFloatAccelX();
    float snapAz = -myIMU.readFloatAccelZ();

    filter.setBeta(10.0f);
    for (int i = 0; i < 2000; i++) filter.updateIMU(0, 0, 0, snapAx, snapAy, snapAz);
    filter.setBeta(2.0f);
    for (int i = 0; i < 2000; i++) filter.updateIMU(0, 0, 0, snapAx, snapAy, snapAz);
    filter.setBeta(0.2f);
    for (int i = 0; i < 2000; i++) filter.updateIMU(0, 0, 0, snapAx, snapAy, snapAz);
    filter.setBeta(0.01f);
}

void handleBleCommand(const uint8_t* data, int len, unsigned long currentMillis, unsigned long currentMicros) {
    if (len <= 0) return;

    if (data[0] == 'R') {
        if (isLedEnabled(FLAG_DISABLE_BOOT_SLEEP_LED)) setLEDColor(255, 0, 0);
        else setLEDColor(0, 0, 0);
        if (bleInitialized) {
            BLE.disconnect();
            BLE.stopAdvertise();
            delay(50);
        }
        flushAllPendingFlash(false, true);
        pendingReboot = true;
        rebootTriggerTime = currentMillis;
    }
    else if (data[0] == 'T') {
        // Start (5 bytes with Unix epoch) or Resume (1 byte on reconnect) On-Court Training Session
        bool isFreshStart = (!inTrainingSession) || (len >= 5);

        if (len >= 5) {
            uint32_t ts = (uint32_t)data[1] |
                          ((uint32_t)data[2] << 8) |
                          ((uint32_t)data[3] << 16) |
                          ((uint32_t)data[4] << 24);
            matchStartEpoch = ts;
            matchStartMillis = currentMillis;
            lastMatchStrikeEpoch = 0;
            currentMatchTime = ts;
        } else if (matchStartEpoch == 0) {
            matchStartMillis = currentMillis;
        }

        inMatchMode = false;
        inTrainingSession = true;
        isArmed = false;
        isSwinging = false;

        if (isFreshStart) {
            finalizeOrAbortBiasCalibration();
            syncInProgress = false;
            resetHeadingTare();
            resetMatchDynamicTare();
            resetCalHistoryBuffer();
            resetSpinDetector();
            strikeHoldEndTime = 0;
            pitchOffset = 0.0f;
            prevValidBiasX = gyroBiasX;
            prevValidBiasY = gyroBiasY;
            prevValidBiasZ = gyroBiasZ;
            isCalibratingBias = true;
            biasSamples = 0;
            gyroBiasX = 0;
            gyroBiasY = 0;
            gyroBiasZ = 0;
            needsConnectionCalibration = false;
            stillnessCount = STILLNESS_HOLD_SAMPLES;
            currentAppState = STATE_TRAIN_CALIBRATING;
            previousImuMicros = currentMicros;
            resetTimeMachineBuffer(currentMillis);
            forceBleTelemetryNow = true;
            sendBatteryUpdate();
        } else if (currentAppState != STATE_TRAIN_CALIBRATING) {
            // 1-byte reconnect 'T' while already active: resume without recalibrating
            if (currentAppState != STATE_TRAIN_READY &&
                currentAppState != STATE_SWINGING &&
                currentAppState != STATE_REVIEW) {
                currentAppState = STATE_TRAIN_WAITING;
            }
            forceBleTelemetryNow = true;
            if (!syncInProgress) startStrikeSync(currentMillis);
            sendBatteryUpdate();
        }
    }
    else if (data[0] == 'K') {
        // Start (5 bytes with Unix epoch) or Resume (1 byte on reconnect) Passive Match Mode
        bool isFreshStart = (!inMatchMode) || (len >= 5);

        if (len >= 5) {
            uint32_t ts = (uint32_t)data[1] |
                          ((uint32_t)data[2] << 8) |
                          ((uint32_t)data[3] << 16) |
                          ((uint32_t)data[4] << 24);
            matchStartEpoch = ts;
            matchStartMillis = currentMillis;
            lastMatchStrikeEpoch = 0;
            currentMatchTime = ts;
        } else if (matchStartEpoch == 0) {
            matchStartMillis = currentMillis;
        }

        inTrainingSession = false;
        inMatchMode = true;
        isArmed = false;
        isSwinging = false;

        if (isFreshStart) {
            // Always run fresh 0.6s gyro bias + gravity snap on Match Start (Solid Red -> OFF)
            finalizeOrAbortBiasCalibration();
            syncInProgress = false;
            resetHeadingTare();
            resetMatchDynamicTare();
            resetCalHistoryBuffer();
            resetSpinDetector();
            strikeHoldEndTime = 0;
            pitchOffset = 0.0f;
            prevValidBiasX = gyroBiasX;
            prevValidBiasY = gyroBiasY;
            prevValidBiasZ = gyroBiasZ;
            isCalibratingBias = true;
            biasSamples = 0;
            gyroBiasX = 0;
            gyroBiasY = 0;
            gyroBiasZ = 0;
            needsConnectionCalibration = false;
            stillnessCount = STILLNESS_HOLD_SAMPLES;
            currentAppState = STATE_MATCH_CALIBRATING;
            previousImuMicros = currentMicros;
            resetTimeMachineBuffer(currentMillis);
            forceBleTelemetryNow = true;
            sendBatteryUpdate();
        } else if (currentAppState != STATE_MATCH_CALIBRATING) {
            // 1-byte reconnect 'K' while already active: resume without recalibrating
            if (currentAppState != STATE_MATCH_GUIDED_ALIGN &&
                currentAppState != STATE_MATCH_GUIDED_ARMED) {
                currentAppState = STATE_MATCH_PASSIVE;
            }
            if (!syncInProgress) startStrikeSync(currentMillis);
            sendBatteryUpdate();
        }
    }
    else if (data[0] == 'L') {
        finalizeOrAbortBiasCalibration();
        inMatchMode = false;
        inTrainingSession = false;
        isArmed = false;
        isSwinging = false;
        resetHeadingTare();
        resetMatchDynamicTare();
        resetSpinDetector();
        pitchOffset = 0.0f;
        strikeHoldEndTime = 0;
        currentAppState = STATE_IDLE;
        forceBleTelemetryNow = true;
    }
    else if (data[0] == 'A' && len >= 5) {
        // End-to-end Supabase confirmation ACK: 'A' + 4-byte little-endian strike matchTime
        uint32_t ackTime = (uint32_t)data[1] |
                           ((uint32_t)data[2] << 8) |
                           ((uint32_t)data[3] << 16) |
                           ((uint32_t)data[4] << 24);
        acknowledgeStrike(ackTime);
    }
    else if (data[0] == 'W') {
        finalizeOrAbortBiasCalibration();
        inMatchMode = false;
        inTrainingSession = false;
        syncInProgress = false;
        resetHeadingTare();
        resetMatchDynamicTare();
        resetCalHistoryBuffer();
        resetSpinDetector();
        resetMalletProfileToDefaults();
        applyMalletProfileToRuntime();
        syncProfileToBleCharacteristics();
        pendingFlashSave = true;
        pendingStrikeWipe = true;
        ramStrikeCount = 0;
        clearAllNvmcAckMask();

        setLEDColor(255, 0, 0);
        delay(500);
        setLEDColor(0, 0, 0);
        sendBatteryUpdate();
    }
    else if (data[0] == 'D') {
        if (currentAppState == STATE_IDLE ||
            currentAppState == STATE_REVIEW ||
            currentAppState == STATE_TRAIN_WAITING ||
            currentAppState == STATE_MATCH_PASSIVE) {
            startStrikeSync(currentMillis);
            if (!inMatchMode && !inTrainingSession && isLedEnabled(FLAG_DISABLE_STATUS_LED)) {
                setLEDColor(0, 0, 255);
                delay(200);
                setLEDColor(0, 0, 0);
            }
        }
    }
    else if (data[0] == 'Z') {
        finalizeOrAbortBiasCalibration();
        inMatchMode = false;
        inTrainingSession = false;
        syncInProgress = false;
        resetHeadingTare();
        resetMatchDynamicTare();
        resetSpinDetector();
        strikeHoldEndTime = 0;
        prevValidBiasX = gyroBiasX;
        prevValidBiasY = gyroBiasY;
        prevValidBiasZ = gyroBiasZ;
        currentAppState = STATE_CALIBRATING;
        stillnessCount = STILLNESS_HOLD_SAMPLES;
        isCalibratingBias = true;
        biasSamples = 0;
        gyroBiasX = 0;
        gyroBiasY = 0;
        gyroBiasZ = 0;
        prevPitchRads = 0.01;
        previousImuMicros = currentMicros;
        sendBatteryUpdate();
    }
    else if (data[0] == 'G') {
        finalizeOrAbortBiasCalibration();
        inMatchMode = false;
        inTrainingSession = false;
        syncInProgress = false;
        isArmed = true;
        isSwinging = false;
        inImpactWindow = false;
        impactIsMatchShot = false;
        impactIsTrainingShot = false;
        impactIsGuidedShot = false;
        impactHadTareLock = false;
        strikePacketSent = false;
        stillnessCount = STILLNESS_HOLD_SAMPLES;
        strikeHoldEndTime = 0;
        currentAppState = STATE_ARMED;

        tareTwistNextFrame = true;

        liveFeedbackState = 1;
        swingGrade = 1;
        hasGradedThisPass = false;
        previousImuMicros = currentMicros;
        pitchOffset = 0.0f;

        resetTimeMachineBuffer(currentMillis);
        armedStateStartTime = currentMillis;
    }
    else if (data[0] == 'H') { liveFeedbackState = 1; }
    else if (data[0] == 'I') { liveFeedbackState = 2; }
    else if (data[0] == 'J') { liveFeedbackState = 3; }
    else if (data[0] == 'O') {
        bool wasReview = (currentAppState == STATE_REVIEW);
        finalizeOrAbortBiasCalibration();
        isArmed = false;
        isSwinging = false;
        stillnessCount = 0;
        resetHeadingTare();
        resetMatchDynamicTare();
        resetSpinDetector();
        pitchOffset = 0.0f;

        if (inTrainingSession) {
            // Return to passive waiting inside the active On-Court Training Session
            currentAppState = STATE_TRAIN_WAITING;
            forceBleTelemetryNow = true;
        } else {
            inMatchMode = false;
            currentAppState = STATE_IDLE;
        }
        if (!wasReview) strikeHoldEndTime = 0;
    }
    else if (data[0] == 'C' && len >= 9) {
        radius_m = data[1] / 100.0f;
        mass_kg = (data[2] * 10.0f) / 1000.0f;
        impactThreshold = data[3] / 10.0f;
        offset_m = data[4] / 1000.0f;
        inactivityTimeout_ms = data[5] * 60000UL;
        sweetSpot_cm = data[6] / 10.0f;
        led_guidance_enabled = (data[7] == 1);
        twistTolerance_deg = data[8] / 10.0f;
        if (len >= 10) {
            faultSensitivity = constrain(data[9], 0, 3);
        }
        if (len >= 11) {
            shotClock_ms = (unsigned long)constrain(data[10], 3, 60) * 1000UL;
        }

        if (impactThreshold < 1.0f) impactThreshold = 1.0f;

        String verStr = String("V") + FW_VERSION;
        strikeChar.writeValue((const uint8_t*)verStr.c_str(), verStr.length());
        delay(10);
        sendBatteryUpdate();
    }
    else if (data[0] == 'U') {
        feedWatchdog();
        setLEDColor(255, 0, 255); // Magenta: entering DFU

        if (bleInitialized) {
            BLE.disconnect();
            BLE.stopAdvertise();
            delay(200);
            BLE.end();
            bleInitialized = false;
        }

        flushAllPendingFlash(false, true);

        uint8_t dfuMagic = (len >= 2 && data[1] == 0x01) ? 0xA8 : 0x57;

        __disable_irq();
        NRF_POWER->GPREGRET = dfuMagic;
        __DSB();
        NVIC_SystemReset();
    }
    else if (data[0] == 'P') {
        sendBatteryUpdate();
    }
    else if (data[0] == 'X') {
        feedWatchdog();
        bool requestShipping = (len >= 2 && data[1] == 0x01);

        if (requestShipping) {
            malletProfile.profileFlags |= FLAG_SHIPPING_MODE;
            pendingFlashSave = true;
            // Brief 3x cyan bench confirmation for Shipping Deep Sleep
            for (int i = 0; i < 3; i++) {
                setLEDColor(0, 255, 255);
                delay(120);
                setLEDColor(0, 0, 0);
                delay(100);
            }
        } else {
            // Normal power-off uses the unified White flash inside powerDown(false, false)
            setLEDColor(0, 0, 0);
        }

        if (bleInitialized) {
            BLE.disconnect();
            BLE.stopAdvertise();
            delay(100);
        }
        flushAllPendingFlash(false, true);

        if (requestShipping && (NRF_POWER->USBREGSTATUS & 1)) {
            // Stay silent while still on bench USB; enters Shipping SYSTEMOFF the instant USB is unplugged
            enterSafeChargingMode();
        } else {
            NRF_POWER->GPREGRET = 0x88;
            NVIC_SystemReset();
        }
    }
}

void updateKinematics(unsigned long currentMillis, unsigned long currentMicros, bool connected) {
    if (currentMicros - previousImuMicros >= IMU_INTERVAL_MICROS) {
        float actualDt = (currentMicros - previousImuMicros) / 1000000.0f;
        previousImuMicros = currentMicros;
        if (actualDt < 0.001f) actualDt = 0.001f;
        else if (actualDt > 0.05f) actualDt = 0.002f;

        uint8_t imuBuf[12];
        myIMU.readRegisterRegion(imuBuf, LSM6DS3_ACC_GYRO_OUTX_L_G, 12);

        float rawGx = myIMU.calcGyro((int16_t)(imuBuf[0]  | (imuBuf[1]  << 8)));
        float rawGy = myIMU.calcGyro((int16_t)(imuBuf[2]  | (imuBuf[3]  << 8)));
        float rawGz = myIMU.calcGyro((int16_t)(imuBuf[4]  | (imuBuf[5]  << 8)));
        float rawAx = myIMU.calcAccel((int16_t)(imuBuf[6] | (imuBuf[7]  << 8)));
        float rawAy = myIMU.calcAccel((int16_t)(imuBuf[8] | (imuBuf[9]  << 8)));
        float rawAz = myIMU.calcAccel((int16_t)(imuBuf[10]| (imuBuf[11] << 8)));

        ax = rawAy;
        ay = rawAx;
        az = -rawAz;

        float accelMag   = sqrtf(ax*ax + ay*ay + az*az);
        float rawGyroMag = sqrtf(rawGx*rawGx + rawGy*rawGy + rawGz*rawGz);
        float deltaG     = fabsf(accelMag - prevAccelMag);

        float gx, gy, gz;
        if (isCalibratingBias) {
            if (fabsf(accelMag - 1.0f) < 0.08f && rawGyroMag < 15.0f) {
                gyroBiasX += rawGy;
                gyroBiasY += rawGx;
                gyroBiasZ += -rawGz;
                biasSamples++;
            } else {
                biasSamples = 0;
                gyroBiasX = 0;
                gyroBiasY = 0;
                gyroBiasZ = 0;
            }

            if (biasSamples >= 300) {
                gyroBiasX /= 300.0f;
                gyroBiasY /= 300.0f;
                gyroBiasZ /= 300.0f;
                prevValidBiasX = gyroBiasX;
                prevValidBiasY = gyroBiasY;
                prevValidBiasZ = gyroBiasZ;
                isCalibratingBias = false;
                biasSamples = 0;
                needsConnectionCalibration = false;

                filter.setBeta(10.0f);
                for (int i = 0; i < 1000; i++) filter.updateIMU(0, 0, 0, ax, ay, az);
                filter.setBeta(0.01f);

                if (currentAppState == STATE_CALIBRATING) {
                    currentAppState = STATE_STEADYING;
                } else if (currentAppState == STATE_MATCH_CALIBRATING) {
                    // Calibration complete: Red LED turns OFF and Match Mode becomes active
                    currentAppState = STATE_MATCH_PASSIVE;
                    stillnessCount = MATCH_STILLNESS_SAMPLES;
                    resetTimeMachineBuffer(currentMillis);
                    forceBleTelemetryNow = true;
                    if (connected && !syncInProgress && (ramStrikeCount > 0 || hasUnsyncedNvmcStrikes())) {
                        startStrikeSync(currentMillis + 200);
                    }
                } else if (currentAppState == STATE_TRAIN_CALIBRATING) {
                    // Calibration complete: enter passive waiting in On-Court Training Session
                    currentAppState = STATE_TRAIN_WAITING;
                    stillnessCount = MATCH_STILLNESS_SAMPLES;
                    resetTimeMachineBuffer(currentMillis);
                    forceBleTelemetryNow = true;
                    if (connected && !syncInProgress && (ramStrikeCount > 0 || hasUnsyncedNvmcStrikes())) {
                        startStrikeSync(currentMillis + 200);
                    }
                }
            }
            gx = 0.0f; gy = 0.0f; gz = 0.0f;
        } else {
            gx = rawGy - gyroBiasX;
            gy = rawGx - gyroBiasY;
            gz = -rawGz - gyroBiasZ;
        }

        float gyroMag = sqrtf(gx*gx + gy*gy + gz*gz);

        static int connectionStillnessCounter = 0;

        if (needsConnectionCalibration && currentAppState == STATE_IDLE) {
            if (deltaG < 0.015f && fabsf(accelMag - 1.0f) < 0.1f) {
                connectionStillnessCounter++;
            } else {
                connectionStillnessCounter = 0;
            }

            if (connectionStillnessCounter > 500) {
                prevValidBiasX = gyroBiasX;
                prevValidBiasY = gyroBiasY;
                prevValidBiasZ = gyroBiasZ;
                isCalibratingBias = true;
                biasSamples = 0;
                gyroBiasX = 0;
                gyroBiasY = 0;
                gyroBiasZ = 0;

                needsConnectionCalibration = false;
                connectionStillnessCounter = 0;
            }
        }

        bool usbPresent = (NRF_POWER->USBREGSTATUS & 1) != 0;
        if (gyroMag > 30.0f || deltaG > 0.2f) {
            // Keep Match & Training Sessions awake during play, but let USB-plugged units enter charging cleanly
            if (connected || ((inMatchMode || inTrainingSession) && !usbPresent)) {
                lastActivityTime = currentMillis;
            }
        }

        if (isArmed && !inMatchMode && !inTrainingSession && gyroMag > WAKE_GYRO_THRESHOLD && currentAppState != STATE_SWINGING) {
            isSwinging = true;
            currentAppState = STATE_SWINGING;
        }

        bool isStationarySample = (fabsf(accelMag - 1.0f) < IDLE_ACCEL_TOLERANCE) && (gyroMag < IDLE_GYRO_THRESHOLD);
        bool matchPassiveActive = inMatchMode && (currentAppState == STATE_MATCH_PASSIVE);
        bool matchGuidedAlign   = inMatchMode && (currentAppState == STATE_MATCH_GUIDED_ALIGN);
        bool matchGuidedArmed   = inMatchMode && (currentAppState == STATE_MATCH_GUIDED_ARMED);
        bool trainWaiting       = inTrainingSession && (currentAppState == STATE_TRAIN_WAITING);
        bool trainReady         = inTrainingSession && (currentAppState == STATE_TRAIN_READY);
        bool trainSwinging      = inTrainingSession && (currentAppState == STATE_SWINGING);
        bool matchActiveSwing   = matchPassiveActive && (
            matchBackswingActive ||
            (topOfBackswingTime > 0 && (currentMillis - topOfBackswingTime) < 1200UL && prevOmegaSigned > 0.35f)
        );
        bool passiveCalmMode    = matchPassiveActive || trainWaiting || (trainReady && !trainBackswingActive);

        // Faster tilt recovery when calm in Match / Training Session; hard-zero beta during any swing or takeaway
        if (currentAppState == STATE_CALIBRATING ||
            currentAppState == STATE_STEADYING ||
            currentAppState == STATE_MATCH_CALIBRATING ||
            currentAppState == STATE_TRAIN_CALIBRATING) {
            filter.setBeta(0.1f);
            stillnessCount = STILLNESS_HOLD_SAMPLES;
        } else if (matchGuidedAlign) {
            if (isStationarySample) {
                stillnessCount = 0;
                filter.setBeta(0.25f);
            } else if (fabsf(accelMag - 1.0f) < 0.12f) {
                stillnessCount = 0;
                filter.setBeta(0.05f);
            } else {
                stillnessCount = 0;
                filter.setBeta(0.0f);
            }
        } else if (isSwinging || currentAppState == STATE_SWINGING || inImpactWindow || matchActiveSwing || trainBackswingActive) {
            filter.setBeta(0.0f);
            stillnessCount = 0;
        } else if (passiveCalmMode) {
            if (isStationarySample) {
                if (stillnessCount < MATCH_STILLNESS_SAMPLES) stillnessCount++;
                filter.setBeta(stillnessCount >= 40 ? 0.20f : 0.02f); // Rapid re-level after 80ms still
            } else if (fabsf(accelMag - 1.0f) < 0.12f && gyroMag < 40.0f) {
                stillnessCount = 0;
                filter.setBeta(0.03f); // Gentle gravity hold while walking/carrying
            } else {
                stillnessCount = 0;
                filter.setBeta(0.0f);
            }
        } else if (isStationarySample) {
            if (stillnessCount < STILLNESS_HOLD_SAMPLES) {
                stillnessCount++;
                filter.setBeta(0.0f);
            } else {
                filter.setBeta(0.1f);
            }
        } else {
            stillnessCount = 0;
            filter.setBeta(0.0f);
        }

        bool gateOpen = (filter.beta > 0.0f);

        int zuptHold = passiveCalmMode ? MATCH_STILLNESS_SAMPLES : STILLNESS_HOLD_SAMPLES;
        bool isDeadStill = !isSwinging && !inImpactWindow && !isCalibratingBias && !trainBackswingActive &&
                           (currentAppState == STATE_STEADYING || currentAppState == STATE_ARMED ||
                            passiveCalmMode || matchGuidedArmed) &&
                           (stillnessCount >= zuptHold) &&
                           (fabsf(accelMag - 1.0f) < 0.04f) && (gyroMag < 1.2f);
        if (isDeadStill) {
            const float BIAS_ALPHA = 0.005f;
            gyroBiasX += BIAS_ALPHA * gx;
            gyroBiasY += BIAS_ALPHA * gy;
            gyroBiasZ += BIAS_ALPHA * gz;
            prevValidBiasX = gyroBiasX;
            prevValidBiasY = gyroBiasY;
            prevValidBiasZ = gyroBiasZ;
            if (accelMag > 0.92f && accelMag < 1.08f) {
                restAccelMag = 0.99f * restAccelMag + 0.01f * accelMag;
            }
            gx = 0.0f; gy = 0.0f; gz = 0.0f;
        }

        filter.begin(1.0f / actualDt);
        filter.updateIMU(
            gx, gy, gz,
            gateOpen ? ax : 0.0f,
            gateOpen ? ay : 0.0f,
            gateOpen ? az : 0.0f
        );

        float raw_q0 = filter.q0;
        float raw_q1 = filter.q1;
        float raw_q2 = filter.q2;
        float raw_q3 = filter.q3;

        float f_q0 = raw_q0 * hardwareMatrix.w - raw_q1 * hardwareMatrix.x - raw_q2 * hardwareMatrix.y - raw_q3 * hardwareMatrix.z;
        float f_q1 = raw_q0 * hardwareMatrix.x + raw_q1 * hardwareMatrix.w + raw_q2 * hardwareMatrix.z - raw_q3 * hardwareMatrix.y;
        float f_q2 = raw_q0 * hardwareMatrix.y - raw_q1 * hardwareMatrix.z + raw_q2 * hardwareMatrix.w + raw_q3 * hardwareMatrix.x;
        float f_q3 = raw_q0 * hardwareMatrix.z + raw_q1 * hardwareMatrix.y - raw_q2 * hardwareMatrix.x + raw_q3 * hardwareMatrix.w;

        float f_norm = sqrtf(f_q0*f_q0 + f_q1*f_q1 + f_q2*f_q2 + f_q3*f_q3);
        if (f_norm > 0.0f) {
            f_q0 /= f_norm; f_q1 /= f_norm; f_q2 /= f_norm; f_q3 /= f_norm;
        }
        cal_q0 = f_q0; cal_q1 = f_q1; cal_q2 = f_q2; cal_q3 = f_q3;
        Quat calQ = {cal_q1, cal_q2, cal_q3, cal_q0};

        // Push current untared World ENU quaternion into dedicated 6-sample calm-tare history
        calHistQ[calHistIdx] = calQ;
        calHistIdx = (calHistIdx + 1) % CAL_HIST_SIZE;
        if (calHistCount < CAL_HIST_SIZE) calHistCount++;

        // Capture yaw-only tare in native ENU frame (Z-up) when armed in Single-Shot Swing Trainer
        bool capturePitchOffset = tareTwistNextFrame;
        if (tareTwistNextFrame) {
            float siny_cosp = -2.0f * (cal_q0 * cal_q3 + cal_q1 * cal_q2);
            float cosy_cosp = 2.0f * (cal_q2 * cal_q2 + cal_q3 * cal_q3) - 1.0f;
            float yaw = atan2f(siny_cosp, cosy_cosp);
            enuTareQuat = {0.0f, 0.0f, -sinf(yaw * 0.5f), cosf(yaw * 0.5f)};
            tareTwistNextFrame = false;
        }

        // Project gyro into calibrated mallet frame: X = Back (roll), Y = Left (swing pitch), Z = Down (shaft twist)
        Quat hwMatQ = {hardwareMatrix.x, hardwareMatrix.y, hardwareMatrix.z, hardwareMatrix.w};
        Vec3 omegaMallet = applyQuat({gx, gy, gz}, invertQuat(hwMatQ));
        float swingOmega = sqrtf(omegaMallet.x * omegaMallet.x + omegaMallet.y * omegaMallet.y) * DEG_TO_RAD;

        bool needWorldAngles     = inMatchMode || inTrainingSession;
        float rawUntaredPitchDeg = needWorldAngles ? getUntaredPitchDeg(calQ) : 0.0f;
        float rawUntaredRollDeg  = needWorldAngles ? getUntaredRollDeg(calQ)  : 0.0f;
        Vec3  uDownWorld         = needWorldAngles ? applyQuat({0.0f, 0.0f, 1.0f}, calQ) : Vec3{0.0f, 0.0f, -1.0f};
        float worldYawDeg        = needWorldAngles ? getUntaredYawDeg(calQ)   : 0.0f;

        // --- PRACTICE GAME: 300+ deg SHAFT SPIN TO ENTER / CANCEL GUIDED MODE ---
        if (inMatchMode && led_guidance_enabled && !inImpactWindow &&
            (matchPassiveActive || matchGuidedAlign || matchGuidedArmed)) {
            if (currentMillis >= spinCooldownUntilMs) {
                float otherOmega = hypotf(omegaMallet.x, omegaMallet.y);
                bool uprightForSpin = (uDownWorld.z < -0.5f) &&
                                      (fabsf(rawUntaredPitchDeg) < 40.0f) &&
                                      (fabsf(rawUntaredRollDeg) < 40.0f);
                bool spinningShaft = uprightForSpin &&
                                     (fabsf(omegaMallet.z) >= SPIN_MIN_GZ_DPS) &&
                                     (fabsf(omegaMallet.z) > 1.8f * otherOmega);
                if (spinningShaft) {
                    int8_t dir = (omegaMallet.z > 0.0f) ? 1 : -1;
                    if (spinDir != dir || (currentMillis - spinStartMs) > SPIN_MAX_WINDOW_MS) {
                        spinDir      = dir;
                        spinAccumDeg = 0.0f;
                        spinStartMs  = currentMillis;
                    }
                    spinAccumDeg += fabsf(omegaMallet.z) * actualDt;
                    if (spinAccumDeg >= SPIN_TRIGGER_DEG) {
                        resetSpinDetector();
                        spinCooldownUntilMs = currentMillis + SPIN_COOLDOWN_MS;
                        strikeHoldEndTime   = 0;

                        if (matchPassiveActive) {
                            currentAppState    = STATE_MATCH_GUIDED_ALIGN;
                            guidedStateStartMs = currentMillis;
                            guidedHoldCount    = 0;
                            resetMatchDynamicTare();
                            resetHeadingTare();
                            resetTimeMachineBuffer(currentMillis);
                            forceBleTelemetryNow = true;
                        } else {
                            // Second spin cancels Guided Mode cleanly back to Passive
                            currentAppState = STATE_MATCH_PASSIVE;
                            resetHeadingTare();
                            resetMatchDynamicTare();
                            resetTimeMachineBuffer(currentMillis);
                            forceBleTelemetryNow = true;
                        }
                        matchPassiveActive = (currentAppState == STATE_MATCH_PASSIVE);
                        matchGuidedAlign   = (currentAppState == STATE_MATCH_GUIDED_ALIGN);
                        matchGuidedArmed   = (currentAppState == STATE_MATCH_GUIDED_ARMED);
                    }
                } else if (fabsf(omegaMallet.z) < 40.0f) {
                    resetSpinDetector();
                }
            } else {
                resetSpinDetector();
            }
        }

        // --- GUIDED MODE AUTONOMOUS ALIGN & TIMEOUTS ---
        if (matchGuidedAlign) {
            if ((currentMillis - guidedStateStartMs) > MATCH_GUIDED_ALIGN_TIMEOUT_MS) {
                currentAppState = STATE_MATCH_PASSIVE;
                resetHeadingTare();
                resetMatchDynamicTare();
                resetTimeMachineBuffer(currentMillis);
                forceBleTelemetryNow = true;
                matchGuidedAlign   = false;
                matchPassiveActive = true;
            } else if (fabsf(accelMag - 1.0f) < 0.06f && gyroMag < 4.0f && uDownWorld.z < -0.5f) {
                guidedHoldCount++;
                if (guidedHoldCount >= MATCH_GUIDED_HOLD_SAMPLES) {
                    Vec3 uF = applyQuat({-1.0f, 0.0f, 0.0f}, calQ);
                    float yaw = atan2f(uF.y, uF.x);
                    enuTareQuat        = {0.0f, 0.0f, -sinf(yaw * 0.5f), cosf(yaw * 0.5f)};
                    Quat gTared        = multQuat(enuTareQuat, calQ);
                    pitchOffset        = getCalibratedPitchDeg(gTared.w, gTared.x, gTared.y, gTared.z);
                    currentAppState    = STATE_MATCH_GUIDED_ARMED;
                    guidedStateStartMs = currentMillis;
                    liveFeedbackState  = 1;
                    swingGrade         = 1;
                    hasGradedThisPass  = false;
                    resetTimeMachineBuffer(currentMillis);
                    forceBleTelemetryNow = true;
                    matchGuidedAlign   = false;
                    matchGuidedArmed   = true;
                }
            } else {
                guidedHoldCount = 0;
            }
        } else if (matchGuidedArmed && !inImpactWindow &&
                   (currentMillis - guidedStateStartMs) > MATCH_GUIDED_ARMED_TIMEOUT_MS) {
            currentAppState = STATE_MATCH_PASSIVE;
            resetHeadingTare();
            resetMatchDynamicTare();
            resetTimeMachineBuffer(currentMillis);
            forceBleTelemetryNow = true;
            matchGuidedArmed   = false;
            matchPassiveActive = true;
        }

        // --- 500Hz SLIDING ~100ms AVERAGE DYNAMIC ADDRESS TARE (Passive Match Mode) ---
        if (matchPassiveActive && !inImpactWindow) {
            bool uprightForTare = (uDownWorld.z < -0.5f) &&
                                  (fabsf(rawUntaredPitchDeg) <= MATCH_TARE_PITCH_MAX_DEG) &&
                                  (fabsf(rawUntaredRollDeg) <= MATCH_TARE_ROLL_MAX_DEG);
            bool calmForTare = uprightForTare &&
                               (fabsf(accelMag - 1.0f) < MATCH_TARE_ACCEL_TOL_G) &&
                               (gyroMag < MATCH_TARE_GYRO_MAX_DPS) &&
                               (fabsf(omegaMallet.z) < MATCH_TARE_YAW_RATE_MAX_DPS);

            if (calmForTare) {
                if (updateCalmCandidateEMA(currentMillis)) {
                    if (!matchTareLocked) {
                        matchTareLedReady = (matchCalmCount < MATCH_TARE_CALM_SAMPLES + 15000); // Auto-off after 30s still
                    }
                    // Deliberate re-aim pause refreshes an existing locked tare and re-lights Solid Green for 30s
                    if (matchTareLocked && matchCalmCount >= MATCH_TARE_REARM_SAMPLES) {
                        float yawRad = atan2f(matchCandFrontY, matchCandFrontX);
                        matchTareQuat       = {0.0f, 0.0f, -sinf(yawRad * 0.5f), cosf(yawRad * 0.5f)};
                        matchTareHeadingDeg = yawRad * RAD_TO_DEG;
                        matchTarePitchDeg   = matchCandPitchDeg;
                        matchTareLockMs     = currentMillis;
                        matchTareLastActMs  = currentMillis;
                        matchTareLedReady   = (matchCalmCount < MATCH_TARE_REARM_SAMPLES + 15000);
                        topOfBackswingTime  = 0;
                    }
                }
            } else {
                // Freezes the ~100ms average 8ms before takeaway starts
                matchCalmCount = 0;
                if (!uprightForTare || !matchCandidateValid ||
                    (currentMillis - matchCandidateMs) > MATCH_TARE_PROMOTE_AGE_MS) {
                    matchTareLedReady = false;
                } else if (matchTareLedReady) {
                    float candYawDeg = atan2f(matchCandFrontY, matchCandFrontX) * RAD_TO_DEG;
                    if (fabsf(wrapAngleDeg(worldYawDeg - candYawDeg)) > MATCH_TARE_MAX_TURN_DEG) {
                        matchTareLedReady = false;
                    }
                }
            }

            // Keep active tare alive while casting; drop on idle timeout, 30s drift cap, turn-away, or tilt-out
            if (matchTareLocked) {
                if (matchBackswingActive || matchActiveSwing || calmForTare || fabsf(omegaMallet.y) > 15.0f) {
                    matchTareLastActMs = currentMillis;
                }
                bool hardExpired = (currentMillis - matchTareLockMs) > MATCH_TARE_EXPIRY_MS;
                bool idleExpired = (currentMillis - matchTareLastActMs) > MATCH_TARE_IDLE_DROP_MS;
                bool turnedAway  = fabsf(wrapAngleDeg(worldYawDeg - matchTareHeadingDeg)) > MATCH_TARE_MAX_TURN_DEG;
                bool tiltedOut   = (uDownWorld.z > -0.5f) || (fabsf(rawUntaredRollDeg) > 35.0f);
                if (hardExpired || idleExpired || turnedAway || tiltedOut) {
                    matchTareLocked = false;
                    if (turnedAway || tiltedOut) matchTareLedReady = false;
                }
            }
        }

        // --- ON-COURT TRAINING SESSION: CONTINUOUS ALIGNMENT (71 <-> 72) & WALK-AWAY ---
        if (inTrainingSession && !inImpactWindow && (trainWaiting || trainReady)) {
            bool uprightForTare = (uDownWorld.z < -0.5f) &&
                                  (fabsf(rawUntaredPitchDeg) <= MATCH_TARE_PITCH_MAX_DEG) &&
                                  (fabsf(rawUntaredRollDeg) <= MATCH_TARE_ROLL_MAX_DEG);
            bool calmForTare = uprightForTare &&
                               (fabsf(accelMag - 1.0f) < MATCH_TARE_ACCEL_TOL_G) &&
                               (gyroMag < MATCH_TARE_GYRO_MAX_DPS) &&
                               (fabsf(omegaMallet.z) < MATCH_TARE_YAW_RATE_MAX_DPS);

            if (calmForTare) {
                if (updateCalmCandidateEMA(currentMillis)) {
                    float yawRad = atan2f(matchCandFrontY, matchCandFrontX);
                    enuTareQuat         = {0.0f, 0.0f, -sinf(yawRad * 0.5f), cosf(yawRad * 0.5f)};
                    matchTareHeadingDeg = yawRad * RAD_TO_DEG;
                    Quat readyTared     = multQuat(enuTareQuat, calQ);
                    pitchOffset         = getCalibratedPitchDeg(readyTared.w, readyTared.x, readyTared.y, readyTared.z);

                    if (trainWaiting) {
                        // Enter STATE_TRAIN_READY (72): reset time-machine buffer ONCE here (never on 72 -> 4)
                        resetTimeMachineBuffer(currentMillis);
                        currentAppState      = STATE_TRAIN_READY;
                        trainWaiting         = false;
                        trainReady           = true;
                        trainBackswingActive = false;
                        trainReadyLowPower   = false;
                        liveFeedbackState    = 1;
                        swingGrade           = 1;
                        hasGradedThisPass    = false;
                        forceBleTelemetryNow = true;
                    } else {
                        // Continuous calm re-aim refresh inside STATE_TRAIN_READY (72)
                        trainBackswingActive = false;
                        minPitch             = 0.0f;
                        backswingStartPitch  = 0.0f;
                        topOfBackswingTime   = 0;
                        startOfBackswingTime = 0;
                        // Auto-downgrade LED & BLE to 1 Hz after 30s continuous stillness
                        if (!trainReadyLowPower && matchCalmCount >= MATCH_TARE_CALM_SAMPLES + 15000) {
                            trainReadyLowPower = true;
                        }
                    }
                }
            } else {
                matchCalmCount = 0;
                if (trainReady) {
                    if (trainReadyLowPower && (gyroMag > 20.0f || fabsf(accelMag - 1.0f) > 0.12f || trainBackswingActive)) {
                        trainReadyLowPower = false; // Wake BLE to 25 Hz only on deliberate movement
                        forceBleTelemetryNow = true;
                    }
                    bool turnedAway = fabsf(wrapAngleDeg(worldYawDeg - matchTareHeadingDeg)) > MATCH_TARE_MAX_TURN_DEG;
                    bool tiltedOut  = (uDownWorld.z > -0.5f) || (fabsf(rawUntaredRollDeg) > 35.0f);
                    unsigned long maxPromoteMs = trainBackswingActive ? 1200UL : MATCH_TARE_PROMOTE_AGE_MS;
                    bool staleMove  = !matchCandidateValid ||
                                      ((currentMillis - matchCandidateMs) > maxPromoteMs);

                    if (turnedAway || tiltedOut || staleMove) {
                        currentAppState      = STATE_TRAIN_WAITING;
                        trainReady           = false;
                        trainWaiting         = true;
                        trainBackswingActive = false;
                        trainReadyLowPower   = false;
                        matchCandidateValid  = false;
                        pitchOffset          = 0.0f;
                        resetHeadingTare();
                        forceBleTelemetryNow = true;
                    }
                }
            }
        } else if (trainSwinging && !inImpactWindow) {
            // Walk-away or firmware Shot Clock exit from STATE_SWINGING (4 -> 71)
            bool turnedAway = fabsf(wrapAngleDeg(worldYawDeg - matchTareHeadingDeg)) > MATCH_TARE_MAX_TURN_DEG;
            bool tiltedOut  = (uDownWorld.z > -0.5f) || (fabsf(rawUntaredRollDeg) > 35.0f);
            unsigned long fwShotClockLimit = connected ? (shotClock_ms + 1500UL) : shotClock_ms;
            bool shotClockExpired = (currentMillis - trainSwingStartMs) >= fwShotClockLimit;

            if (turnedAway || tiltedOut || shotClockExpired) {
                isArmed              = false;
                isSwinging           = false;
                currentAppState      = STATE_TRAIN_WAITING;
                trainSwinging        = false;
                trainWaiting         = true;
                stillnessCount       = 0;
                pitchOffset          = 0.0f;
                resetHeadingTare();
                resetMatchDynamicTare();
                forceBleTelemetryNow = true;
            }
        }

        // In Passive Match Mode taredQuat == calQ; in Guided Armed / Trainer / On-Court Ready & Swinging apply enuTareQuat
        Quat taredQuat = (inMatchMode && !matchGuidedArmed) ? calQ : multQuat(enuTareQuat, calQ);
        float t_q0 = taredQuat.w;
        float t_q1 = taredQuat.x;
        float t_q2 = taredQuat.y;
        float t_q3 = taredQuat.z;

        liveQ0 = t_q0; liveQ1 = t_q1; liveQ2 = t_q2; liveQ3 = t_q3;

        if (capturePitchOffset) {
            pitchOffset = getCalibratedPitchDeg(t_q0, t_q1, t_q2, t_q3);
        }

        float calPitch = (inMatchMode && !matchGuidedArmed)
            ? rawUntaredPitchDeg
            : (getCalibratedPitchDeg(t_q0, t_q1, t_q2, t_q3) - pitchOffset);
        float pitchRads = calPitch * DEG_TO_RAD;

        // Avoid 1-tick pitch-rate spike immediately after mode transitions
        if (resetPitchTrackerNextTick) {
            prevPitchRads       = pitchRads;
            prevOmegaSigned     = 0.0f;
            backswingStartPitch = fminf(pitchRads, 0.0f);
            minPitch            = pitchRads;
            maxPitch            = pitchRads;
            resetPitchTrackerNextTick = false;
        }

        currentAccelMag = accelMag;
        currentOmegaMag = swingOmega;

        float currentSpeed = swingOmega * radius_m;
        float omegaSigned  = (pitchRads > prevPitchRads) ? swingOmega : -swingOmega;

        currentTwist_deg = ((inMatchMode && !matchGuidedArmed) || trainWaiting)
            ? 0.0f
            : computeTwistDeg(t_q0, t_q1, t_q2, t_q3);

        // --- ON-COURT TRAINING SESSION: STRICT 4.0 deg BACKSWING PROMOTION (72 -> 4) ---
        if (trainReady && !inImpactWindow && matchCalmCount == 0) {
            float pitchRateDps = ((pitchRads - prevPitchRads) * RAD_TO_DEG) / actualDt;
            if (!trainBackswingActive && pitchRateDps < -10.0f) {
                trainBackswingActive = true;
                startOfBackswingTime = currentMillis;
                backswingStartPitch  = fminf(prevPitchRads, 0.0f);
                minPitch             = pitchRads;
                topOfBackswingTime   = currentMillis;
                zVelocity            = 0.0f;
            }
            if (trainBackswingActive) {
                if (pitchRads < minPitch) {
                    minPitch           = pitchRads;
                    topOfBackswingTime = currentMillis;
                }
                float backswingExcursionDeg = (backswingStartPitch - minPitch) * RAD_TO_DEG;
                bool turnedAway = fabsf(wrapAngleDeg(worldYawDeg - matchTareHeadingDeg)) > MATCH_TARE_MAX_TURN_DEG;
                bool tiltedOut  = (uDownWorld.z > -0.5f) || (fabsf(rawUntaredRollDeg) > 35.0f);
                if (backswingExcursionDeg >= MATCH_MIN_BACKSWING_DEG && !turnedAway && !tiltedOut) {
                    // Promote 72 -> 4 WITHOUT resetting time-machine buffer (preserves early backswing)
                    isArmed              = true;
                    isSwinging           = true;
                    currentAppState      = STATE_SWINGING;
                    trainSwingStartMs    = currentMillis;
                    trainReady           = false;
                    trainSwinging        = true;
                    trainBackswingActive = false;
                    trainReadyLowPower   = false;
                    liveFeedbackState    = 1;
                    swingGrade           = 1;
                    hasGradedThisPass    = false;
                    forceBleTelemetryNow = true;
                }
            }
        }

        bool trackingActive = isArmed || matchPassiveActive || matchGuidedArmed;

        if (!inImpactWindow) {
            if ((!inMatchMode && !trainWaiting && !trainReady) || matchGuidedArmed) {
                if (omegaSigned < 0.0f && prevOmegaSigned >= 0.0f && pitchRads > -0.087f) {
                    startOfBackswingTime = currentMillis;
                    backswingStartPitch  = pitchRads;
                    minPitch             = pitchRads;
                    topOfBackswingTime   = 0;
                    zVelocity            = 0.0f;
                }
                if (pitchRads < minPitch) {
                    minPitch           = pitchRads;
                    topOfBackswingTime = currentMillis;
                }
            } else if (matchPassiveActive) {
                // Hysteresis backswing detector for Match Mode (immune to pauses/tremors and falling follow-throughs)
                float pitchRateDps = ((pitchRads - prevPitchRads) * RAD_TO_DEG) / actualDt;
                if (pitchRateDps < -10.0f || pitchRateDps > 15.0f) {
                    matchTareLedReady = false; // Swing recognized: turn ready LED off immediately
                    if (matchTareLocked) matchTareLastActMs = currentMillis;
                }
                if (!matchBackswingActive && pitchRateDps < -10.0f) {
                    matchBackswingActive = true;
                    if (matchSwungForward || topOfBackswingTime == 0 ||
                        (currentMillis - topOfBackswingTime) > MATCH_MAX_BACKSWING_AGE_MS) {
                        startOfBackswingTime = currentMillis;
                        float refPitchCeiling = 0.0f;
                        if (matchTareLocked) {
                            refPitchCeiling = fmaxf(0.0f, matchTarePitchDeg * DEG_TO_RAD);
                        } else if (matchCandidateValid && (currentMillis - matchCandidateMs) <= MATCH_TARE_PROMOTE_AGE_MS) {
                            refPitchCeiling = fmaxf(0.0f, matchCandPitchDeg * DEG_TO_RAD);
                        }
                        backswingStartPitch  = fminf(prevPitchRads, refPitchCeiling);
                        minPitch             = pitchRads;
                        topOfBackswingTime   = currentMillis;
                        topOfBackswingYawDeg = worldYawDeg;
                        matchSwungForward    = false;
                        zVelocity            = 0.0f;
                    }
                }
                if (matchBackswingActive) {
                    if (prevPitchRads >= 0.0f && pitchRads < 0.0f) {
                        startOfBackswingTime = currentMillis;
                    }
                    if (pitchRads < minPitch) {
                        minPitch             = pitchRads;
                        topOfBackswingTime   = currentMillis;
                        topOfBackswingYawDeg = worldYawDeg;
                    }
                    // Promote frozen ~100ms candidate tare once backswing confirms (>=2 deg)
                    if (!matchTareLocked && matchCandidateValid &&
                        ((currentMillis - matchCandidateMs) <= MATCH_TARE_PROMOTE_AGE_MS) &&
                        ((backswingStartPitch - minPitch) * RAD_TO_DEG >= 2.0f)) {
                        float yawRad = atan2f(matchCandFrontY, matchCandFrontX);
                        matchTareQuat       = {0.0f, 0.0f, -sinf(yawRad * 0.5f), cosf(yawRad * 0.5f)};
                        matchTareHeadingDeg = yawRad * RAD_TO_DEG;
                        matchTarePitchDeg   = matchCandPitchDeg;
                        matchTareLockMs     = currentMillis;
                        matchTareLastActMs  = currentMillis;
                        matchTareLocked     = true;
                        matchTareLedReady   = false;
                    }
                    if ((pitchRateDps > 15.0f && (pitchRads - minPitch) > (2.0f * DEG_TO_RAD)) ||
                        (isStationarySample && stillnessCount > 50)) {
                        matchBackswingActive = false;
                    }
                }
                if (!matchBackswingActive && pitchRateDps > 15.0f &&
                    (pitchRads - minPitch) > (2.0f * DEG_TO_RAD)) {
                    matchSwungForward = true;
                }
            }

            // Calibrated Y-axis is the forward swing pitch axis
            float fwdSpeed = (fabsf(omegaMallet.y) * DEG_TO_RAD) * radius_m;

            // Downswing linear acceleration integration (World ENU for Match Mode; tared ENU for Trainer & Training Session)
            Quat qRaw = {raw_q1, raw_q2, raw_q3, raw_q0};
            Vec3 gLocal = applyQuat({0.0f, 0.0f, restAccelMag}, invertQuat(qRaw));
            Vec3 linA_raw = {
                (ax - gLocal.x) * 9.81f,
                (ay - gLocal.y) * 9.81f,
                (az - gLocal.z) * 9.81f
            };
            Quat accelWorldQ = inMatchMode ? qRaw : multQuat(enuTareQuat, qRaw);
            Vec3 aWorld      = applyQuat(linA_raw, accelWorldQ);

            bool atTurnaroundOrRest = !trackingActive || isStationarySample ||
                                      (pitchRads <= minPitch) ||
                                      (omegaSigned <= 0.0f);

            if (atTurnaroundOrRest) {
                intVelX = 0.0f; intVelY = 0.0f; intVelZ = 0.0f;
                prevLinAx = aWorld.x; prevLinAy = aWorld.y; prevLinAz = aWorld.z;
                downswingIntStartMs = currentMillis;
                downswingTwistDeg   = 0.0f;
            } else {
                intVelX += 0.5f * (prevLinAx + aWorld.x) * actualDt;
                intVelY += 0.5f * (prevLinAy + aWorld.y) * actualDt;
                intVelZ += 0.5f * (prevLinAz + aWorld.z) * actualDt;
                prevLinAx = aWorld.x; prevLinAy = aWorld.y; prevLinAz = aWorld.z;
                // Body-frame shaft twist (+ Left / - Right; +Z points Down so -omegaMallet.z = Left)
                downswingTwistDeg += (-omegaMallet.z) * actualDt;
            }

            // +Z in calibrated mallet frame points DOWN toward the head centerline (+offset_m from IMU)
            Vec3 omegaMalletRad = {
                omegaMallet.x * DEG_TO_RAD,
                omegaMallet.y * DEG_TO_RAD,
                omegaMallet.z * DEG_TO_RAD
            };
            Vec3 vOffsetMallet = crossVec(omegaMalletRad, {0.0f, 0.0f, offset_m});
            Quat offsetWorldQ  = inMatchMode ? calQ : taredQuat;
            Vec3 vOffsetWorld  = applyQuat(vOffsetMallet, offsetWorldQ);

            float headVx = intVelX + vOffsetWorld.x;
            float headVy = intVelY + vOffsetWorld.y;
            float headVz = intVelZ + vOffsetWorld.z;

            float headFwdHoriz = 0.0f;
            if (inMatchMode) {
                Vec3 uFront = applyQuat({-1.0f, 0.0f, 0.0f}, calQ);
                float hNorm = hypotf(uFront.x, uFront.y);
                if (hNorm > 0.05f) {
                    headFwdHoriz = (headVx * uFront.x + headVy * uFront.y) / hNorm;
                }
            } else {
                headFwdHoriz = headVx;
            }
            float headForwardSpeed = (headFwdHoriz > 0.0f)
                ? sqrtf(headFwdHoriz * headFwdHoriz + headVz * headVz)
                : 0.0f;

            // Derive true dynamic effective radius (v_head / omega_pitch) through impact zone
            float estRadius = tmRadius[(tmIdx + TM_BUF_SIZE - 1) % TM_BUF_SIZE];
            if (estRadius < 0.1f) estRadius = radius_m;
            float omegaPitchDeg = fabsf(omegaMallet.y);
            if (trackingActive && !atTurnaroundOrRest && pitchRads < 0.25f && headForwardSpeed > 0.5f &&
                omegaPitchDeg > 45.0f && (currentMillis - downswingIntStartMs) < 1500UL) {
                float candidateR = constrain(headForwardSpeed / (omegaPitchDeg * DEG_TO_RAD), 0.30f, 2.55f);
                if (isfinite(candidateR)) {
                    estRadius = 0.85f * estRadius + 0.15f * candidateR;
                }
            }

            // Store World ENU calQ in Match Mode (both Passive & Guided) and heading-tared t_q0..t_q3 in Trainer & Training Session
            tmPitch[tmIdx]     = calPitch;
            tmQ0[tmIdx]        = inMatchMode ? cal_q0 : t_q0;
            tmQ1[tmIdx]        = inMatchMode ? cal_q1 : t_q1;
            tmQ2[tmIdx]        = inMatchMode ? cal_q2 : t_q2;
            tmQ3[tmIdx]        = inMatchMode ? cal_q3 : t_q3;
            tmVel[tmIdx]       = currentSpeed;
            tmFwdVel[tmIdx]    = fwdSpeed;
            tmHeadVel[tmIdx]   = headForwardSpeed;
            tmRadius[tmIdx]    = estRadius;
            liveRadius_m       = estRadius;
            tmGz[tmIdx]        = omegaMallet.z;
            tmOmegaY[tmIdx]    = omegaMallet.y;
            tmDownTwist[tmIdx] = downswingTwistDeg;
            tmAccel[tmIdx]     = accelMag;
            tmIdx = (tmIdx + 1) % TM_BUF_SIZE;
            if (tmFilledCount < TM_BUF_SIZE) tmFilledCount++;
        }

        if (pitchRads > maxPitch) maxPitch = pitchRads;

        if (trackingActive) {
            if (pitchRads < 0.0f && pitchRads > -(PI / 2.0f) && omegaSigned > 0.0f) {
                if (currentSpeed > zVelocity) {
                    zVelocity = currentSpeed;
                }
            }

            unsigned long cooldownMs = matchPassiveActive ? MATCH_IMPACT_COOLDOWN_MS : 500UL;
            bool triggerImpact = false;

            if (!inImpactWindow && deltaG >= impactThreshold && (currentMillis - lastImpactTime > cooldownMs)) {
                float preOmegaY = tmOmegaY[(tmIdx + TM_BUF_SIZE - 3) % TM_BUF_SIZE]; // 4ms pre-impact: <0 = front face, >0 = back face

                if (!matchPassiveActive) {
                    // Single-Shot Trainer, On-Court Training Session, or Match Guided Armed: block back-face strikes
                    if (preOmegaY < -5.0f) {
                        triggerImpact = true;
                    }
                } else {
                    // Passive Match Mode 4-Rule Gate (Rules 1-3 at trigger; Rule 4 checked at window close)
                    float backswingExcursionDeg = (backswingStartPitch - minPitch) * RAD_TO_DEG;
                    bool hasBackswing = (backswingExcursionDeg >= MATCH_MIN_BACKSWING_DEG) &&
                                        (topOfBackswingTime > 0) &&
                                        ((currentMillis - topOfBackswingTime) <= MATCH_MAX_BACKSWING_AGE_MS);
                    bool hasForwardMotion = (omegaSigned > 0.0f) && (preOmegaY <= -MATCH_MIN_FWD_OMEGA_DPS);
                    float yawDeltaDeg = fabsf(wrapAngleDeg(worldYawDeg - topOfBackswingYawDeg));
                    bool yawStable = (yawDeltaDeg <= MATCH_MAX_YAW_CHANGE_DEG);

                    if (hasBackswing && hasForwardMotion && yawStable) {
                        triggerImpact = true;
                    }
                }
            }

            if (triggerImpact) {
                inImpactWindow       = true;
                impactIsMatchShot    = (matchPassiveActive || matchGuidedArmed);
                impactIsTrainingShot = inTrainingSession;
                impactIsGuidedShot   = matchGuidedArmed;
                impactHadTareLock    = matchGuidedArmed || matchTareLocked;
                strikePacketSent     = false;
                impactStartTime      = currentMillis;
                impactPeakG          = accelMag;
                impactDwellSamples   = 0;

                // Detect true impact onset so delayed/falling-edge triggers never contaminate Face Angle or AoA
                int onsetBack = 1; // 1 = current sample (t = 0ms)
                for (int back = 2; back <= 4; back++) {
                    int idxCurr = (tmIdx + TM_BUF_SIZE - back) % TM_BUF_SIZE;
                    int idxPrev = (tmIdx + TM_BUF_SIZE - back - 1) % TM_BUF_SIZE;
                    if (fabsf(tmAccel[idxCurr] - tmAccel[idxPrev]) >= 0.45f) {
                        onsetBack = back;
                    }
                }

                int faceBack      = onsetBack + 2;                               // 4ms before onset (t - 4ms normal)
                int oldBack       = onsetBack + 4;                               // 8ms before onset (t - 8ms normal)
                int faceIdx       = (tmIdx + TM_BUF_SIZE - faceBack) % TM_BUF_SIZE;
                int oldIdx        = (tmIdx + TM_BUF_SIZE - oldBack)  % TM_BUF_SIZE;
                int prevSampleIdx = (tmIdx + TM_BUF_SIZE - 2) % TM_BUF_SIZE;     // t - 2ms
                int earlyIdx      = (tmIdx + 1) % TM_BUF_SIZE;                   // t - 36ms

                pristinePitch        = tmPitch[faceIdx];
                pristineQ0           = tmQ0[faceIdx];
                pristineQ1           = tmQ1[faceIdx];
                pristineQ2           = tmQ2[faceIdx];
                pristineQ3           = tmQ3[faceIdx];
                pristineVel          = tmVel[oldIdx];
                pristineGz           = tmGz[oldIdx];
                pristineDownTwistDeg = tmDownTwist[faceIdx];

                // Propagate faceIdx (4ms before onset) forward ~3ms to ball contact using clean pre-impact shaft twist rate
                float faceProjDeg  = constrain(pristineGz * 0.003f, -1.5f, 1.5f);
                float halfTwistRad = 0.5f * faceProjDeg * DEG_TO_RAD;
                Quat qFacePre      = {pristineQ1, pristineQ2, pristineQ3, pristineQ0};
                Quat dqTwist       = {0.0f, 0.0f, sinf(halfTwistRad), cosf(halfTwistRad)};
                Quat qFaceImp      = multQuat(qFacePre, dqTwist);
                float qfLen        = sqrtf(qFaceImp.x*qFaceImp.x + qFaceImp.y*qFaceImp.y +
                                           qFaceImp.z*qFaceImp.z + qFaceImp.w*qFaceImp.w);
                if (qfLen > 0.0f) {
                    pristineQ0 = qFaceImp.w / qfLen;
                    pristineQ1 = qFaceImp.x / qfLen;
                    pristineQ2 = qFaceImp.y / qfLen;
                    pristineQ3 = qFaceImp.z / qfLen;
                }
                pristineDownTwistDeg += (-faceProjDeg);

                float preOy = tmOmegaY[oldIdx];
                impactPreOmegaSign  = (preOy >= 0.0f) ? 1.0f : -1.0f;
                impactPreOmegaFwd   = fabsf(preOy);
                impactPrev1OmegaFwd = omegaMallet.y * impactPreOmegaSign;
                impactPrev2OmegaFwd = impactPrev1OmegaFwd;
                impactFaultDetected = false;
                impactCrushSamples  = 0;
                impactQuietSamples  = 0;
                impactHasSettled    = false;

                // Gravity-compensated pre-impact acceleration using 4-sample (8ms) boxcar averages
                // Anchored to faceBack (onsetBack + 2) so delayed triggers stay strictly pre-impact
                float vEnd = 0.25f * (
                    tmFwdVel[(tmIdx + TM_BUF_SIZE - (faceBack + 1)) % TM_BUF_SIZE] +
                    tmFwdVel[(tmIdx + TM_BUF_SIZE - (faceBack + 2)) % TM_BUF_SIZE] +
                    tmFwdVel[(tmIdx + TM_BUF_SIZE - (faceBack + 3)) % TM_BUF_SIZE] +
                    tmFwdVel[(tmIdx + TM_BUF_SIZE - (faceBack + 4)) % TM_BUF_SIZE]
                );

                float vStart = 0.25f * (
                    tmFwdVel[(tmIdx + TM_BUF_SIZE - 16) % TM_BUF_SIZE] +
                    tmFwdVel[(tmIdx + TM_BUF_SIZE - 17) % TM_BUF_SIZE] +
                    tmFwdVel[(tmIdx + TM_BUF_SIZE - 18) % TM_BUF_SIZE] +
                    tmFwdVel[(tmIdx + TM_BUF_SIZE - 19) % TM_BUF_SIZE]
                );
                float dtSec = (15 - faceBack) * 0.002f;

                int idxMid23 = (tmIdx + TM_BUF_SIZE - (10 + (faceBack / 2))) % TM_BUF_SIZE;
                float activePitchOffset = (impactIsMatchShot && !impactIsGuidedShot) ? 0.0f : pitchOffset;
                float midPitchRads = (tmPitch[idxMid23] + activePitchOffset) * DEG_TO_RAD;

                if (tmPitch[earlyIdx] > tmPitch[idxMid23]) {
                    vStart = 0.25f * (
                        tmFwdVel[(tmIdx + TM_BUF_SIZE - (faceBack + 7))  % TM_BUF_SIZE] +
                        tmFwdVel[(tmIdx + TM_BUF_SIZE - (faceBack + 8))  % TM_BUF_SIZE] +
                        tmFwdVel[(tmIdx + TM_BUF_SIZE - (faceBack + 9))  % TM_BUF_SIZE] +
                        tmFwdVel[(tmIdx + TM_BUF_SIZE - (faceBack + 10)) % TM_BUF_SIZE]
                    );
                    dtSec = 0.012f;
                    int idxShortMid = (tmIdx + TM_BUF_SIZE - (faceBack + 5)) % TM_BUF_SIZE;
                    midPitchRads = (tmPitch[idxShortMid] + activePitchOffset) * DEG_TO_RAD;
                }

                float dvGravity = -9.81f * sinf(midPitchRads) * dtSec;
                float dvPlayer  = (vEnd - vStart) - dvGravity;
                float vRef      = 0.5f * (vStart + vEnd);
                if (vRef > 0.25f) {
                    float accelPct = (dvPlayer / vRef) * 100.0f;
                    pristineAccelPct = (int8_t)constrain((int)roundf(accelPct), -128, 127);
                } else {
                    pristineAccelPct = 0;
                }

                float deltaGz_m2 = tmGz[prevSampleIdx] - pristineGz;
                float deltaGz_0  = omegaMallet.z - pristineGz;
                impactPeakTwist  = (fabsf(deltaGz_m2) > fabsf(deltaGz_0)) ? deltaGz_m2 : deltaGz_0;

                // Tiered speed & dynamic radius: matched 4-sample window strictly before impact onset
                float vIntEnd = 0.25f * (
                    tmHeadVel[(tmIdx + TM_BUF_SIZE - (faceBack + 1)) % TM_BUF_SIZE] +
                    tmHeadVel[(tmIdx + TM_BUF_SIZE - (faceBack + 2)) % TM_BUF_SIZE] +
                    tmHeadVel[(tmIdx + TM_BUF_SIZE - (faceBack + 3)) % TM_BUF_SIZE] +
                    tmHeadVel[(tmIdx + TM_BUF_SIZE - (faceBack + 4)) % TM_BUF_SIZE]
                );
                float avgPitchRateDps = 0.25f * (
                    fabsf(tmOmegaY[(tmIdx + TM_BUF_SIZE - (faceBack + 1)) % TM_BUF_SIZE]) +
                    fabsf(tmOmegaY[(tmIdx + TM_BUF_SIZE - (faceBack + 2)) % TM_BUF_SIZE]) +
                    fabsf(tmOmegaY[(tmIdx + TM_BUF_SIZE - (faceBack + 3)) % TM_BUF_SIZE]) +
                    fabsf(tmOmegaY[(tmIdx + TM_BUF_SIZE - (faceBack + 4)) % TM_BUF_SIZE])
                );
                float omegaPitchPre = avgPitchRateDps * DEG_TO_RAD;

                bool hasValidDynRadius = (!impactIsMatchShot || impactHadTareLock) &&
                                         isfinite(vIntEnd) && vIntEnd > 0.25f && omegaPitchPre > 0.5f &&
                                         (currentMillis - downswingIntStartMs) < 1500UL;
                if (hasValidDynRadius) {
                    pristineEffectiveRadius_m = constrain(vIntEnd / omegaPitchPre, 0.30f, 2.55f);
                } else {
                    pristineEffectiveRadius_m = radius_m;
                }
                pristineVel = vEnd;

                // 500Hz Pre-Impact Swing Path (Trainer / Training Session) & Strike Angle (AoA) over 12ms pre-onset chord
                int pathEarlyIdx = (tmIdx + TM_BUF_SIZE - (faceBack + 6)) % TM_BUF_SIZE; // 16ms before onset
                int pathLateIdx  = faceIdx;                                              // 4ms before onset
                if (tmPitch[pathEarlyIdx] > tmPitch[pathLateIdx]) {
                    pathEarlyIdx = (tmIdx + TM_BUF_SIZE - (faceBack + 3)) % TM_BUF_SIZE; // 10ms fallback
                }

                // Use measured dynamic radius (down to 30cm) when pitch rate is crisp enough to reject accel drift
                bool useDynRadiusForAoa = hasValidDynRadius && (omegaPitchPre >= 1.2f) && (vIntEnd > 0.30f);
                float aoaRadius_cm      = (useDynRadiusForAoa ? pristineEffectiveRadius_m : radius_m) * 100.0f;
                float pathRadius_cm     = radius_m * 100.0f;
                float halfHeadLen_cm    = malletProfile.headLength_cm * 0.5f;

                int spanSamples = (pathLateIdx - pathEarlyIdx + TM_BUF_SIZE) % TM_BUF_SIZE;
                if (spanSamples < 2) spanSamples = 6;
                float halfSpanMs = spanSamples * 1.0f;

                // Project AoA from chord midpoint (4ms + halfSpanMs before onset) to contact (~1ms before onset)
                float projSign       = (tmPitch[pathLateIdx] >= tmPitch[pathEarlyIdx]) ? 1.0f : -1.0f;
                float projDtSec      = (halfSpanMs + 3.0f) * 0.001f;
                float aoaProjStepDeg = constrain(projSign * avgPitchRateDps * projDtSec, -4.5f, 4.5f);

                if (!impactIsMatchShot) {
                    // --- SWING TRAINER & ON-COURT TRAINING SESSION: Tared Three.js frame ---
                    Quat qEarly = {tmQ0[pathEarlyIdx], tmQ1[pathEarlyIdx], -tmQ3[pathEarlyIdx], -tmQ2[pathEarlyIdx]};
                    Quat qLate  = {tmQ0[pathLateIdx],  tmQ1[pathLateIdx],  -tmQ3[pathLateIdx],  -tmQ2[pathLateIdx]};

                    float eLen = sqrtf(qEarly.x*qEarly.x + qEarly.y*qEarly.y + qEarly.z*qEarly.z + qEarly.w*qEarly.w);
                    if (eLen > 0.0f) { qEarly.x /= eLen; qEarly.y /= eLen; qEarly.z /= eLen; qEarly.w /= eLen; }
                    float lLen = sqrtf(qLate.x*qLate.x + qLate.y*qLate.y + qLate.z*qLate.z + qLate.w*qLate.w);
                    if (lLen > 0.0f) { qLate.x /= lLen; qLate.y /= lLen; qLate.z /= lLen; qLate.w /= lLen; }

                    if ((qEarly.x*qLate.x + qEarly.y*qLate.y + qEarly.z*qLate.z + qEarly.w*qLate.w) < 0.0f) {
                        qLate.x = -qLate.x; qLate.y = -qLate.y; qLate.z = -qLate.z; qLate.w = -qLate.w;
                    }

                    Vec3 soleEarly = applyQuat({0.0f, -pathRadius_cm, 0.0f}, qEarly);
                    Vec3 soleLate  = applyQuat({0.0f, -pathRadius_cm, 0.0f}, qLate);
                    Vec3 pathChord = {soleLate.x - soleEarly.x, soleLate.y - soleEarly.y, soleLate.z - soleEarly.z};

                    Vec3 faceEarly = applyQuat({0.0f, -aoaRadius_cm, halfHeadLen_cm}, qEarly);
                    Vec3 faceLate  = applyQuat({0.0f, -aoaRadius_cm, halfHeadLen_cm}, qLate);
                    Vec3 aoaChord  = {faceLate.x - faceEarly.x, faceLate.y - faceEarly.y, faceLate.z - faceEarly.z};

                    pristinePathDeg = (fabsf(pathChord.z) > 0.01f) ? (atan2f(pathChord.x, fabsf(pathChord.z)) * RAD_TO_DEG) : 0.0f;
                    float rawAoaDeg = (fabsf(aoaChord.z) > 0.01f)  ? (atan2f(aoaChord.y,  fabsf(aoaChord.z))  * RAD_TO_DEG) : 0.0f;

                    pristineAoaDeg = rawAoaDeg + aoaProjStepDeg;
                } else {
                    // --- MATCH MODE (Passive & Guided): World ENU calQ in ring buffer ---
                    Quat calEarly = {tmQ1[pathEarlyIdx], tmQ2[pathEarlyIdx], tmQ3[pathEarlyIdx], tmQ0[pathEarlyIdx]};
                    Quat calLate  = {tmQ1[pathLateIdx],  tmQ2[pathLateIdx],  tmQ3[pathLateIdx],  tmQ0[pathLateIdx]};
                    Quat calImp   = {pristineQ1, pristineQ2, pristineQ3, pristineQ0};

                    if ((calEarly.x*calLate.x + calEarly.y*calLate.y + calEarly.z*calLate.z + calEarly.w*calLate.w) < 0.0f) {
                        calLate.x = -calLate.x; calLate.y = -calLate.y; calLate.z = -calLate.z; calLate.w = -calLate.w;
                    }

                    Quat alignTare;
                    if (impactHadTareLock) {
                        alignTare = impactIsGuidedShot ? enuTareQuat : matchTareQuat;
                    } else {
                        // Unlocked walk-in: virtual-align yaw to impact face heading so Lean & AoA stay exact
                        Vec3 faceNorm = applyQuat({-1.0f, 0.0f, 0.0f}, calImp);
                        float impYaw  = (hypotf(faceNorm.x, faceNorm.y) > 0.05f) ? atan2f(faceNorm.y, faceNorm.x) : 0.0f;
                        alignTare = {0.0f, 0.0f, -sinf(impYaw * 0.5f), cosf(impYaw * 0.5f)};
                    }

                    Quat alignedImpQ = multQuat(alignTare, calImp);
                    float aLen = sqrtf(alignedImpQ.x*alignedImpQ.x + alignedImpQ.y*alignedImpQ.y +
                                       alignedImpQ.z*alignedImpQ.z + alignedImpQ.w*alignedImpQ.w);
                    if (aLen > 0.0f) {
                        alignedImpQ.x /= aLen; alignedImpQ.y /= aLen;
                        alignedImpQ.z /= aLen; alignedImpQ.w /= aLen;
                    }
                    pristineQ0 = alignedImpQ.w;
                    pristineQ1 = alignedImpQ.x;
                    pristineQ2 = alignedImpQ.y;
                    pristineQ3 = alignedImpQ.z;

                    pristineFaceDeg = impactHadTareLock
                        ? computeTwistDeg(pristineQ0, pristineQ1, pristineQ2, pristineQ3)
                        : 0.0f;
                    pristinePathDeg = pristineDownTwistDeg; // Repurposed Byte 27 in Match Mode

                    // Untared Strike Angle (AoA) + gyro-rate projection in World ENU
                    Vec3 faceEarly  = applyQuat({-halfHeadLen_cm, 0.0f, aoaRadius_cm}, calEarly);
                    Vec3 faceLate   = applyQuat({-halfHeadLen_cm, 0.0f, aoaRadius_cm}, calLate);
                    Vec3 aoaChord   = {faceLate.x - faceEarly.x, faceLate.y - faceEarly.y, faceLate.z - faceEarly.z};
                    float aoaHoriz  = hypotf(aoaChord.x, aoaChord.y);
                    float rawAoaDeg = (aoaHoriz > 0.01f) ? (atan2f(aoaChord.z, aoaHoriz) * RAD_TO_DEG) : 0.0f;

                    pristineAoaDeg = rawAoaDeg + aoaProjStepDeg;
                }
            }
        }

        if (inImpactWindow) {
            unsigned long elapsed = currentMillis - impactStartTime;

            // 1. Primary impact capture (0..25ms)
            if (elapsed <= 25) {
                if (accelMag > impactPeakG) {
                    impactPeakG = accelMag;
                }
                if (elapsed <= 12) {
                    float deltaGz = omegaMallet.z - pristineGz;
                    if (fabsf(deltaGz) > fabsf(impactPeakTwist)) impactPeakTwist = deltaGz;
                }
                if (accelMag > 2.0f) impactDwellSamples++;
            }

            // 2. Dual-sensor fault monitoring (Crush: 8..24ms, Rebound Double-Hit: blanking..100ms)
            if ((isArmed || impactIsMatchShot) && faultSensitivity > 0 && !impactFaultDetected && elapsed <= 100) {
                float currOmegaFwd = omegaMallet.y * impactPreOmegaSign;

                const float crushRatioMax[4]   = { -1.0f, 0.00f, 0.10f, 0.22f };
                const unsigned long blankMs[4] = { 100,   20,    16,    14   };
                const float settleG[4]         = { 0.0f,  2.5f,  3.0f,  3.5f  };
                const float dblDeltaG[4]       = { 99.0f, 2.5f,  1.8f,  1.2f  };
                const float dblPeakG[4]        = { 99.0f, 3.5f,  2.8f,  2.2f  };
                const float dblOmegaDrop[4]    = { 999.0f,25.0f, 16.0f, 10.0f };

                uint8_t tier = constrain(faultSensitivity, 1, 3);

                if (elapsed >= 8 && elapsed <= 24 && impactPreOmegaFwd >= 45.0f) {
                    float retentionRatio = currOmegaFwd / impactPreOmegaFwd;
                    if (retentionRatio <= crushRatioMax[tier]) {
                        impactCrushSamples++;
                        if (impactCrushSamples >= 2) {
                            impactFaultDetected = true;
                        }
                    } else {
                        impactCrushSamples = 0;
                    }
                }

                if (!impactFaultDetected && elapsed >= blankMs[tier]) {
                    if (!impactHasSettled) {
                        if (accelMag < settleG[tier]) {
                            impactQuietSamples++;
                            if (impactQuietSamples >= 2) impactHasSettled = true;
                        } else {
                            impactQuietSamples = 0;
                        }
                    } else {
                        float omegaDrop4ms = impactPrev2OmegaFwd - currOmegaFwd;
                        if (deltaG >= dblDeltaG[tier] && accelMag >= dblPeakG[tier] && omegaDrop4ms >= dblOmegaDrop[tier]) {
                            impactFaultDetected = true;
                        }
                    }
                }

                impactPrev2OmegaFwd = impactPrev1OmegaFwd;
                impactPrev1OmegaFwd = currOmegaFwd;
            }

            // 3. Finalize & transmit StrikePacket once window finishes
            unsigned long targetWindowMs = ((isArmed || impactIsMatchShot) && faultSensitivity > 0) ? 100 : 25;
            if (!strikePacketSent && (elapsed > targetWindowMs || (elapsed > 25 && impactFaultDetected))) {

                int dwellMs = impactDwellSamples * 2;

                // Rule 4 shock/speed floor: Passive Match Mode + Offline On-Court Training Sessions
                bool requiresRule4 = (impactIsMatchShot && !impactIsGuidedShot) || (impactIsTrainingShot && !connected);
                bool passesRule4   = !requiresRule4 ||
                    (impactDwellSamples >= 1 && impactPeakG >= 2.2f && pristineVel >= 0.30f);

                if ((isArmed || impactIsMatchShot) && passesRule4) {

                    float backArc = 0.0f;
                    if (impactIsMatchShot && !impactIsGuidedShot) {
                        float refPitchRad = impactHadTareLock ? (matchTarePitchDeg * DEG_TO_RAD) : backswingStartPitch;
                        backArc = fabsf(refPitchRad - minPitch) * radius_m * 100.0f;
                    } else {
                        backArc = fabsf(minPitch) * radius_m * 100.0f;
                    }

                    if (isnan(pristineVel) || isinf(pristineVel)) pristineVel = 0.0f;

                    uint16_t swingTime = 0;
                    if (impactStartTime > topOfBackswingTime && topOfBackswingTime > 0) {
                        swingTime = (uint16_t)(impactStartTime - topOfBackswingTime);
                    }

                    uint16_t upTime = 0;
                    if (topOfBackswingTime > startOfBackswingTime && startOfBackswingTime > 0) {
                        upTime = (uint16_t)(topOfBackswingTime - startOfBackswingTime);
                    }

                    float reportedFaceDeg = impactIsMatchShot
                        ? pristineFaceDeg
                        : computeTwistDeg(pristineQ0, pristineQ1, pristineQ2, pristineQ3);

                    StrikePacket sp;
                    sp.header    = 'S';
                    sp.peakG     = (int16_t)constrain((int)roundf(impactPeakG * 100.0f), -32767, 32767);
                    sp.peakTwist = (int16_t)constrain((int)roundf(impactPeakTwist * 10.0f), -32767, 32767);

                    uint8_t packedDwell = (uint8_t)constrain(dwellMs, 0, 31); // Bits 0..4: 0..31 ms
                    if (impactIsTrainingShot) packedDwell |= 0x20;            // Bit 5: On-Court Training strike
                    if (impactIsGuidedShot)   packedDwell |= 0x40;            // Bit 6: Match Guided shot
                    if (impactFaultDetected)  packedDwell |= 0x80;            // Bit 7: Fault detected
                    sp.dwell = packedDwell;

                    sp.backArc   = (int16_t)constrain((int)roundf(backArc * 10.0f), -32767, 32767);
                    sp.faceAngle = (impactIsMatchShot && !impactHadTareLock)
                        ? FACE_ANGLE_UNLOCKED_SENTINEL
                        : (int16_t)constrain((int)roundf(reportedFaceDeg * 10.0f), -32767, 32767);
                    sp.zVel              = (int16_t)constrain((int)roundf(pristineVel * 100.0f), -32767, 32767);
                    sp.dynRadius         = (uint8_t)constrain((int)roundf(pristineEffectiveRadius_m * 100.0f), 0, 255);
                    sp.backswingTime     = upTime;
                    sp.q0                = (int16_t)constrain((int)roundf(pristineQ0 * 10000.0f), -10000, 10000);
                    sp.q1                = (int16_t)constrain((int)roundf(pristineQ1 * 10000.0f), -10000, 10000);
                    sp.q2                = (int16_t)constrain((int)roundf(pristineQ2 * 10000.0f), -10000, 10000);
                    sp.q3                = (int16_t)constrain((int)roundf(pristineQ3 * 10000.0f), -10000, 10000);
                    sp.matchTime         = (impactIsMatchShot || impactIsTrainingShot)
                        ? getCurrentMatchEpoch(currentMillis)
                        : currentMatchTime;
                    sp.pathAngle         = (int8_t)constrain((int)roundf(pristinePathDeg * 4.0f), -128, 127);
                    sp.aoaAngle          = (int8_t)constrain((int)roundf(pristineAoaDeg  * 4.0f), -128, 127);
                    sp.downwardSwingTime = swingTime;
                    sp.decelFactor       = pristineAccelPct;

                    if (impactIsMatchShot || impactIsTrainingShot) {
                        // RAM-first queue; transmit live if BLE connected, else spill to internal NVMC
                        enqueueRamStrike(sp);
                        if (connected) {
                            strikeChar.writeValue((uint8_t*)&sp, sizeof(sp));
                        } else {
                            pendingStrikeFlush = true;
                        }
                    } else {
                        if (connected) strikeChar.writeValue((uint8_t*)&sp, sizeof(sp));
                    }

                    // Push live post-impact orientation so loop() doesn't transmit a stale pre-impact quaternion
                    tmPitch[tmIdx]     = calPitch;
                    tmQ0[tmIdx]        = inMatchMode ? cal_q0 : t_q0;
                    tmQ1[tmIdx]        = inMatchMode ? cal_q1 : t_q1;
                    tmQ2[tmIdx]        = inMatchMode ? cal_q2 : t_q2;
                    tmQ3[tmIdx]        = inMatchMode ? cal_q3 : t_q3;
                    tmVel[tmIdx]       = currentSpeed;
                    tmFwdVel[tmIdx]    = (fabsf(omegaMallet.y) * DEG_TO_RAD) * radius_m;
                    tmHeadVel[tmIdx]   = pristineVel * (pristineEffectiveRadius_m / radius_m);
                    tmRadius[tmIdx]    = pristineEffectiveRadius_m;
                    tmGz[tmIdx]        = omegaMallet.z;
                    tmOmegaY[tmIdx]    = omegaMallet.y;
                    tmDownTwist[tmIdx] = 0.0f;
                    tmAccel[tmIdx]     = accelMag;
                    tmIdx = (tmIdx + 1) % TM_BUF_SIZE;

                    strikePacketSent = true;
                    inImpactWindow   = false;
                    lastImpactTime   = currentMillis;
                    stillnessCount   = 0;

                    if (impactIsMatchShot) {
                        lastStrikeWasGuided = impactIsGuidedShot;
                        if (impactIsGuidedShot) {
                            // Guided shot: Trainer-style Green/Red/Magenta result LED, then return to Passive
                            if (impactFaultDetected && faultSensitivity > 0) {
                                lastStrikeLedColor = 3;
                            } else if (fabsf(reportedFaceDeg) > twistTolerance_deg) {
                                lastStrikeLedColor = 2;
                            } else {
                                lastStrikeLedColor = 1;
                            }
                            strikeHoldEndTime = currentMillis + MATCH_GUIDED_STRIKE_HOLD_MS;
                        } else {
                            // Passive Match Mode: 2.0s Green confirmation flash (Match Feedback) or Magenta on fault
                            if (impactFaultDetected && faultSensitivity > 0) {
                                lastStrikeLedColor = 3;
                                strikeHoldEndTime  = currentMillis + MATCH_FAULT_LED_HOLD_MS;
                            } else if (isLedEnabled(FLAG_DISABLE_MATCH_FEEDBACK_LED)) {
                                lastStrikeLedColor = 1;
                                strikeHoldEndTime  = currentMillis + MATCH_STRIKE_LED_HOLD_MS;
                            } else {
                                lastStrikeLedColor = 0;
                                strikeHoldEndTime  = 0;
                            }
                        }

                        // Reset tare & return to Passive Match Mode for next shot
                        impactIsMatchShot    = false;
                        impactIsTrainingShot = false;
                        impactIsGuidedShot   = false;
                        impactHadTareLock    = false;
                        resetHeadingTare();
                        resetMatchDynamicTare();
                        pitchOffset          = 0.0f;
                        minPitch             = pitchRads;
                        backswingStartPitch  = fminf(pitchRads, 0.0f);
                        matchBackswingActive = false;
                        matchSwungForward    = true;
                        topOfBackswingTime   = 0;
                        startOfBackswingTime = 0;
                        zVelocity            = 0.0f;
                        downswingTwistDeg    = 0.0f;
                        currentAppState      = STATE_MATCH_PASSIVE;
                        forceBleTelemetryNow = true;
                    } else if (impactIsTrainingShot) {
                        lastStrikeWasGuided  = false;
                        isArmed              = false;
                        isSwinging           = false;
                        impactIsTrainingShot = false;

                        if (impactFaultDetected && faultSensitivity > 0) {
                            lastStrikeLedColor = 3;
                        } else if (fabsf(reportedFaceDeg) > twistTolerance_deg) {
                            lastStrikeLedColor = 2;
                        } else {
                            lastStrikeLedColor = 1;
                        }
                        strikeHoldEndTime = currentMillis + 3000;

                        if (connected) {
                            // Stream follow-through at 25 Hz until main.js finalizes and sends 'O' -> STATE_TRAIN_WAITING (71)
                            currentAppState = STATE_REVIEW;
                        } else {
                            // Offline: return directly to STATE_TRAIN_WAITING (71) so player can hit next ball seamlessly
                            resetHeadingTare();
                            resetMatchDynamicTare();
                            pitchOffset          = 0.0f;
                            minPitch             = 0.0f;
                            backswingStartPitch  = 0.0f;
                            topOfBackswingTime   = 0;
                            startOfBackswingTime = 0;
                            zVelocity            = 0.0f;
                            downswingTwistDeg    = 0.0f;
                            currentAppState      = STATE_TRAIN_WAITING;
                            forceBleTelemetryNow = true;
                        }
                    } else {
                        lastStrikeWasGuided = false;
                        isArmed    = false;
                        isSwinging = false;
                        if (impactFaultDetected) {
                            lastStrikeLedColor = 3;
                        } else if (fabsf(reportedFaceDeg) > twistTolerance_deg) {
                            lastStrikeLedColor = 2;
                        } else {
                            lastStrikeLedColor = 1;
                        }
                        strikeHoldEndTime = currentMillis + 3000;
                        currentAppState   = STATE_REVIEW;
                    }

                } else {
                    // Rejected candidate (failed Rule 4) or disarmed
                    inImpactWindow       = false;
                    impactIsMatchShot    = false;
                    impactIsTrainingShot = false;
                    impactIsGuidedShot   = false;
                    impactHadTareLock    = false;
                    lastImpactTime       = currentMillis;
                    previousBleMillis    = currentMillis;
                    minPitch             = pitchRads;
                    backswingStartPitch  = fminf(pitchRads, 0.0f);
                    matchBackswingActive = false;
                    matchSwungForward    = true;
                    maxPitch             = pitchRads;
                    zVelocity            = 0.0f;
                    downswingTwistDeg    = 0.0f;
                    topOfBackswingTime   = 0;
                    startOfBackswingTime = 0;

                    if (inMatchMode) {
                        currentAppState = STATE_MATCH_PASSIVE;
                    } else if (inTrainingSession) {
                        isArmed         = false;
                        isSwinging      = false;
                        resetHeadingTare();
                        resetMatchDynamicTare();
                        pitchOffset     = 0.0f;
                        currentAppState = STATE_TRAIN_WAITING;
                        forceBleTelemetryNow = true;
                    } else {
                        isArmed         = false;
                        isSwinging      = false;
                        currentAppState = STATE_IDLE;
                    }
                }
            } else if (elapsed > 150) {
                inImpactWindow       = false;
                impactIsMatchShot    = false;
                impactIsTrainingShot = false;
                impactIsGuidedShot   = false;
                impactHadTareLock    = false;
                lastImpactTime       = currentMillis;
                previousBleMillis    = currentMillis;
                minPitch             = pitchRads;
                backswingStartPitch  = fminf(pitchRads, 0.0f);
                matchBackswingActive = false;
                matchSwungForward    = true;
                maxPitch             = pitchRads;
                zVelocity            = 0.0f;
                downswingTwistDeg    = 0.0f;
                topOfBackswingTime   = 0;
                startOfBackswingTime = 0;
                stillnessCount       = 0;

                if (inMatchMode) {
                    currentAppState = STATE_MATCH_PASSIVE;
                } else if (inTrainingSession) {
                    isArmed         = false;
                    isSwinging      = false;
                    resetHeadingTare();
                    resetMatchDynamicTare();
                    pitchOffset     = 0.0f;
                    currentAppState = STATE_TRAIN_WAITING;
                    forceBleTelemetryNow = true;
                } else {
                    isArmed    = false;
                    isSwinging = false;
                }
            }
        }
        prevAccelMag = accelMag;
        prevPitchRads = pitchRads;
        prevOmegaSigned = omegaSigned;
    }
}

void setupBLEIdentity() {
    String mac = BLE.address();
    String shortMac = "0000";
    if (mac.length() >= 17) {
        shortMac = mac.substring(12, 14) + mac.substring(15, 17);
        shortMac.toUpperCase();
    }

    snprintf(bleDeviceName, sizeof(bleDeviceName), "LVE Mallet %s", shortMac.c_str());

    BLE.setLocalName(bleDeviceName);
    BLE.setDeviceName(bleDeviceName);

    if (currentAppState == STATE_DISCONNECTED) {
        identityChar.writeValue(mac);
    }
}

// Stage 2 silent Wake Gatekeeper (BLE OFF, Gyro OFF, LEDs OFF).
// Stage 2a: Upright check (<= ~20 deg from vertical).
// Stage 2b: Second-tap confirm within DOUBLE_TAP_WINDOW_MS using 208 Hz accel only.
// Returns:
//   2 = Rejected tilt > ~20 deg while IMU sleep config is untouched (fast sleep)
//   0 = Rejected after modifying/re-initing IMU registers (re-arm sleep directly)
//   1 = Upright Double-Tap confirmed (proceed to full boot)
int verifyWakeGesture() {
    pinMode(PIN_LSM6DS3TR_C_POWER, OUTPUT);
    digitalWrite(PIN_LSM6DS3TR_C_POWER, HIGH);
    delay(25);

    Wire1.begin();
    Wire1.setClock(400000);

    auto readImuReg = [](uint8_t reg, uint8_t &val) -> bool {
        Wire1.beginTransmission(0x6A);
        Wire1.write(reg);
        if (Wire1.endTransmission(false) != 0) return false;
        if (Wire1.requestFrom((uint8_t)0x6A, (uint8_t)1) < 1) return false;
        val = Wire1.read();
        return true;
    };

    auto writeImuReg = [](uint8_t reg, uint8_t val) {
        Wire1.beginTransmission(0x6A);
        Wire1.write(reg);
        Wire1.write(val);
        Wire1.endTransmission();
    };

    auto readAccelMallet = [&](float &aMagOut, Vec3 &aMOut, const Quat &invQ) -> bool {
        Wire1.beginTransmission(0x6A);
        Wire1.write(0x28); // OUTX_L_XL (6 bytes, +/-4g = 0.000122 g/LSB)
        if (Wire1.endTransmission(false) != 0) return false;
        if (Wire1.requestFrom((uint8_t)0x6A, (uint8_t)6) < 6) return false;
        uint8_t aBuf[6];
        for (int i = 0; i < 6; i++) aBuf[i] = Wire1.read();
        float rawAx = (int16_t)(aBuf[0] | (aBuf[1] << 8)) * 0.000122f;
        float rawAy = (int16_t)(aBuf[2] | (aBuf[3] << 8)) * 0.000122f;
        float rawAz = (int16_t)(aBuf[4] | (aBuf[5] << 8)) * 0.000122f;
        float sAx = rawAy, sAy = rawAx, sAz = -rawAz;
        aMagOut = sqrtf(sAx*sAx + sAy*sAy + sAz*sAz);
        aMOut   = applyQuat({sAx, sAy, sAz}, invQ);
        return true;
    };

    Quat hwMatQ = {hardwareMatrix.x, hardwareMatrix.y, hardwareMatrix.z, hardwareMatrix.w};
    Quat invHwQ = invertQuat(hwMatQ);

    // Stage 2a (fast path): if 26 Hz sleep regs survived wake reset, reject tilted bumps immediately
    uint8_t ctrl1 = 0;
    bool sleepRegsIntact = readImuReg(0x10, ctrl1) && (ctrl1 == 0x28);
    bool uprightConfirmed = false;

    if (sleepRegsIntact) {
        unsigned long settleStart = millis();
        bool checkedInitial = false;

        while ((millis() - settleStart) <= TAP_WAKE_SETTLE_MS) {
            uint8_t status = 0;
            bool freshSample = !checkedInitial || (readImuReg(0x1E, status) && ((status & 0x01) != 0));
            if (freshSample) {
                checkedInitial = true;
                float aMag = 0.0f;
                Vec3 aM = {0.0f, 0.0f, 0.0f};
                if (readAccelMallet(aMag, aM, invHwQ) && aMag >= 0.65f && aMag <= 1.45f) {
                    uprightConfirmed = ((aM.z / aMag) <= WAKE_UPRIGHT_Z);
                    break;
                }
            }
            delay(15);
        }

        if (!uprightConfirmed) {
            uint8_t dummy = 0;
            readImuReg(0x1B, dummy); // Clear WAKE_UP_SRC
            Wire1.end();
            return 2; // Fast sleep: sleep registers untouched
        }
    }

    // Switch accel to 208 Hz (+/-4g, gyro stays OFF) for crisp Tap 2 detection
    writeImuReg(0x12, 0x01); // CTRL3_C: SW_RESET (also keeps CTRL2_G = 0x00)
    delay(10);
    writeImuReg(0x12, 0x44); // CTRL3_C: BDU = 1, IF_INC = 1
    writeImuReg(0x15, 0x00); // CTRL6_C: High-performance accel
    writeImuReg(0x10, 0x58); // CTRL1_XL: 208 Hz, +/-4g
    delay(15);

    // Stage 2a (cold-boot fallback): wait for 2 consecutive valid samples (~10 ms) & check upright
    if (!sleepRegsIntact) {
        unsigned long settleStart = millis();
        int validStreak = 0;
        while ((millis() - settleStart) <= TAP_WAKE_SETTLE_MS) {
            float aMag = 0.0f;
            Vec3 aM = {0.0f, 0.0f, 0.0f};
            if (readAccelMallet(aMag, aM, invHwQ) && aMag >= 0.65f && aMag <= 1.45f) {
                validStreak++;
                if (validStreak >= 2) {
                    uprightConfirmed = ((aM.z / aMag) <= WAKE_UPRIGHT_Z);
                    break;
                }
            } else {
                validStreak = 0;
            }
            delay(5);
        }

        if (!uprightConfirmed) {
            Wire1.end();
            return 0; // Horizontal / tilted in car or bag: re-arm sleep immediately
        }
    }

    // Stage 2b: Require a brief calm pause, then listen for Tap 2 (gyro & BLE stay OFF)
    unsigned long tap2Start = millis();
    int calmReady = 0;

    while ((millis() - tap2Start) < DOUBLE_TAP_WINDOW_MS) {
        float aMag = 0.0f;
        Vec3 aM = {0.0f, 0.0f, 0.0f};
        if (readAccelMallet(aMag, aM, invHwQ)) {
            float devG = fabsf(aMag - 1.0f);
            if (calmReady < 8) {
                if (devG < 0.30f) calmReady++;
                else calmReady = 0;
            } else if (devG >= DOUBLE_TAP_DELTA_G) {
                Wire1.end();
                return 1; // Double-tap confirmed
            }
        }
        delay(5);
    }

    Wire1.end();
    return 0; // Single knock / footsteps: go silently back to sleep
}

void setup() {
    uint32_t resetReas = NRF_POWER->RESETREAS;
    uint32_t gpreg     = NRF_POWER->GPREGRET;
    bool usbPresent    = (NRF_POWER->USBREGSTATUS & 1) != 0;

    PinName intPin = digitalPinToPinName(IMU_INT_PIN);
    NRF_GPIO_Type* intPort = (intPin < 32) ? NRF_P0 : NRF_P1;
    uint32_t intMask = 1UL << (intPin & 0x1F);
    bool intLatched  = (intPort->LATCH & intMask) != 0;
    NRF_P0->LATCH = 0xFFFFFFFF;
    NRF_P1->LATCH = 0xFFFFFFFF;

    bool isSoftOrPinReset = (resetReas & (POWER_RESETREAS_SREQ_Msk | POWER_RESETREAS_RESETPIN_Msk)) != 0;
    bool wokeFromOff = (gpreg == 0) && !usbPresent && !isSoftOrPinReset &&
                       (((resetReas & POWER_RESETREAS_OFF_Msk) != 0) || intLatched);

    // 0. Pull P0.14 LOW immediately; keep IMU powered only if waking from SYSTEMOFF for a fast tap check
    pinMode(PIN_VBAT_ENABLE, OUTPUT);
    digitalWrite(PIN_VBAT_ENABLE, LOW);

    pinMode(PIN_LSM6DS3TR_C_POWER, OUTPUT);
    digitalWrite(PIN_LSM6DS3TR_C_POWER, wokeFromOff ? HIGH : LOW);

    // 1. Permanently park external QSPI NOR flash in Deep Power Down (0xB9)
    NRF_QSPI->ENABLE = 0;
    pinMode(PIN_QSPI_CS, OUTPUT);
    pinMode(PIN_QSPI_SCK, OUTPUT);
    pinMode(PIN_QSPI_IO0, OUTPUT);

    digitalWrite(PIN_QSPI_CS, HIGH);
    digitalWrite(PIN_QSPI_SCK, LOW);
    digitalWrite(PIN_QSPI_CS, LOW);
    delayMicroseconds(1);

    uint8_t cmd = 0xB9;
    for (int i = 7; i >= 0; i--) {
        digitalWrite(PIN_QSPI_IO0, (cmd >> i) & 1);
        digitalWrite(PIN_QSPI_SCK, HIGH);
        delayMicroseconds(1);
        digitalWrite(PIN_QSPI_SCK, LOW);
        delayMicroseconds(1);
    }

    digitalWrite(PIN_QSPI_CS, HIGH);
    delayMicroseconds(1);

    pinMode(PIN_QSPI_SCK, INPUT_PULLDOWN);
    pinMode(PIN_QSPI_IO0, INPUT_PULLDOWN);
    pinMode(PIN_QSPI_IO1, INPUT_PULLDOWN);
    pinMode(PIN_QSPI_IO2, INPUT_PULLDOWN);
    pinMode(PIN_QSPI_IO3, INPUT_PULLDOWN);

    // Load persisted profile early so Wake Mode, Shipping Mode & Boot/Sleep LEDs apply immediately
    loadMalletProfileFromFlash();
    resetCalHistoryBuffer();

    pinMode(LEDR, OUTPUT); pinMode(LEDG, OUTPUT); pinMode(LEDB, OUTPUT);
    setLEDColor(0, 0, 0);

    if (gpreg == 0x88) {
        NRF_POWER->GPREGRET = 0;
        powerDown(false, false);
    }

    // Stage 2 silent Wake Gatekeeper:
    //   2 = horizontal bailout (sleep directly without dropping IMU power or re-configuring)
    //   0 = rejected after IMU check (clean reset to re-arm Stage 1)
    //   1 = wake confirmed (continue to full boot & IMU hardware reset)
    if (wokeFromOff && ENABLE_TAP_TO_WAKE && !isShippingModeEnabled()) {
        int wakeResult = verifyWakeGesture();
        if (wakeResult == 2) {
            powerDown(true, true);
        } else if (wakeResult == 0) {
            powerDown(true, false);
        }
    }

    auto bootLedStep = [](uint8_t r, uint8_t g, uint8_t b) {
        if (isLedEnabled(FLAG_DISABLE_BOOT_SLEEP_LED)) {
            setLEDColor(r, g, b);
            delay(250);
        }
    };

    bootLedStep(255, 0, 0);
    NRF_POWER->RESETREAS = 0xFFFFFFFF;

    bootLedStep(0, 255, 0);

    pinMode(PIN_WIRE_SDA, INPUT);
    pinMode(PIN_WIRE_SCL, OUTPUT);
    for (int i = 0; i < 9; i++) {
        digitalWrite(PIN_WIRE_SCL, HIGH);
        delayMicroseconds(10);
        digitalWrite(PIN_WIRE_SCL, LOW);
        delayMicroseconds(10);
    }
    pinMode(PIN_WIRE_SCL, INPUT);

    bootLedStep(0, 0, 255);

    if (ENABLE_WATCHDOG) {
        NRF_WDT->CONFIG = 0x01;
        NRF_WDT->CRV = 32768 * 10;
        NRF_WDT->RREN = 0x01;
        NRF_WDT->TASKS_START = 1;
    }

    pinMode(PIN_WIRE_SDA, OUTPUT); digitalWrite(PIN_WIRE_SDA, LOW);
    pinMode(PIN_WIRE_SCL, OUTPUT); digitalWrite(PIN_WIRE_SCL, LOW);

    bootLedStep(255, 0, 0);

    pinMode(IMU_INT_PIN, INPUT_PULLDOWN);
    pinMode(PIN_LSM6DS3TR_C_POWER, OUTPUT);
    digitalWrite(PIN_LSM6DS3TR_C_POWER, LOW);
    delay(100);
    digitalWrite(PIN_LSM6DS3TR_C_POWER, HIGH);
    delay(250);

    bootLedStep(0, 255, 0);

    pinMode(PIN_WIRE_SDA, INPUT);
    pinMode(PIN_WIRE_SCL, INPUT);

    bootLedStep(0, 0, 255);

    myIMU.settings.accelRange      = 16;
    myIMU.settings.accelSampleRate = 833;
    myIMU.settings.accelBandWidth  = 200;

    myIMU.settings.gyroRange       = 2000;
    myIMU.settings.gyroSampleRate  = 833;
    myIMU.settings.gyroBandWidth   = 200;

    if (myIMU.begin() != 0) while (1);

    Wire1.setClock(400000);
    Wire1.setTimeout(5);

    bootLedStep(255, 0, 0);
    setLEDColor(0, 0, 0);

    gyroBiasX = 0.0f; gyroBiasY = 0.0f; gyroBiasZ = 0.0f;
    prevValidBiasX = 0.0f; prevValidBiasY = 0.0f; prevValidBiasZ = 0.0f;

    filter.q0 = 1.0f; filter.q1 = 0.0f; filter.q2 = 0.0f; filter.q3 = 0.0f;
    filter.begin(500.0f);
    injectGravitySnapshot();

    if (!BLE.begin()) while (1);
    bleInitialized = true;

    setupBLEIdentity();

    telemetryService.addCharacteristic(telemetryChar);
    telemetryService.addCharacteristic(commandChar);
    telemetryService.addCharacteristic(strikeChar);
    telemetryService.addCharacteristic(calibrationChar);
    telemetryService.addCharacteristic(identityChar);
    telemetryService.addCharacteristic(profileChar);
    BLE.addService(telemetryService);

    syncProfileToBleCharacteristics();

    BLE.setAdvertisingInterval(160);
    BLE.advertise();

    // Unconditional 1s green boot-ready confirmation (ignores LED disable flags)
    setLEDColor(0, 255, 0);
    delay(1000);
    setLEDColor(0, 0, 0);
    feedWatchdog();

    resetTimeMachineBuffer(millis());
    lastActivityTime = millis();
    previousImuMicros = micros();
}

void loop() {
    feedWatchdog();

    if (pendingReboot && (millis() - rebootTriggerTime > 500)) {
        NVIC_SystemReset();
    }

    BLEDevice central = BLE.central();
    unsigned long currentMillis = millis();
    unsigned long currentMicros = micros();
    bool connected = central && central.connected();

    if (currentAppState == STATE_ARMED && (currentMillis - armedStateStartTime > ARMED_TIMEOUT_MS)) {
        isArmed = false;
        isSwinging = false;
        resetHeadingTare();
        currentAppState = STATE_IDLE;
        strikeHoldEndTime = 0;
    }

    if (inTrainingSession && currentAppState == STATE_REVIEW &&
        !inImpactWindow && (currentMillis - lastImpactTime > 4000UL)) {
        isArmed = false;
        isSwinging = false;
        resetHeadingTare();
        resetMatchDynamicTare();
        pitchOffset = 0.0f;
        currentAppState = STATE_TRAIN_WAITING;
        forceBleTelemetryNow = true;
    }

    static bool wasConnected = false;

    if (!connected) {
        if (wasConnected) {
            wasConnected = false;
            syncInProgress = false;
            lastActivityTime = currentMillis;

            if (!inMatchMode && !inTrainingSession) {
                finalizeOrAbortBiasCalibration();
                resetHeadingTare();
                resetMatchDynamicTare();
                resetSpinDetector();
                currentAppState = STATE_DISCONNECTED;
                strikeHoldEndTime = 0;
            } else if (inMatchMode) {
                // Preserve calibrating or active Guided shot if player walks out of BLE range
                if (currentAppState != STATE_MATCH_CALIBRATING &&
                    currentAppState != STATE_MATCH_GUIDED_ALIGN &&
                    currentAppState != STATE_MATCH_GUIDED_ARMED) {
                    currentAppState = STATE_MATCH_PASSIVE;
                }
                if (ramStrikeCount > 0) pendingStrikeFlush = true;
            } else if (inTrainingSession) {
                // Preserve calibrating, ready, or active swing; exit STATE_REVIEW cleanly since 'O' cannot arrive offline
                if (currentAppState == STATE_REVIEW) {
                    isArmed = false;
                    isSwinging = false;
                    resetHeadingTare();
                    resetMatchDynamicTare();
                    pitchOffset = 0.0f;
                    currentAppState = STATE_TRAIN_WAITING;
                } else if (currentAppState != STATE_TRAIN_CALIBRATING &&
                           currentAppState != STATE_TRAIN_READY &&
                           currentAppState != STATE_SWINGING) {
                    currentAppState = STATE_TRAIN_WAITING;
                }
                if (ramStrikeCount > 0) pendingStrikeFlush = true;
            }

            BLE.stopAdvertise();
            if (!inImpactWindow &&
                currentAppState != STATE_SWINGING &&
                currentAppState != STATE_TRAIN_READY &&
                !trainBackswingActive &&
                !matchBackswingActive &&
                (pendingFlashSave || pendingStrikeWipe || nvmcDirtyCommit || pendingStrikeFlush)) {
                flushAllPendingFlash(false);
            }
            if (!pendingReboot) {
                BLE.setAdvertisingInterval(160);
                BLE.advertise();
            }
        } else if (!inImpactWindow &&
                   currentAppState != STATE_SWINGING &&
                   currentAppState != STATE_TRAIN_READY &&
                   !trainBackswingActive &&
                   !matchBackswingActive &&
                   (currentMillis - lastImpactTime > 400) &&
                   (pendingFlashSave || pendingStrikeWipe || nvmcDirtyCommit || pendingStrikeFlush)) {
            // Commit offline NVMC strike spillover or deferred calibration writes only while idle/waiting
            flushAllPendingFlash(!pendingReboot);
        }

        bool usbPresent = (NRF_POWER->USBREGSTATUS & 1) != 0;
        unsigned long disconnectLimit = ((inMatchMode || inTrainingSession) && !usbPresent)
            ? MATCH_INACTIVITY_TIMEOUT_MS
            : BLE_DISCONNECT_TIMEOUT_MS;

        if (currentMillis - lastActivityTime > disconnectLimit) {
            flushAllPendingFlash(false, true);
            if (usbPresent) {
                enterSafeChargingMode();
            } else {
                NRF_POWER->GPREGRET = 0x88;
                NVIC_SystemReset();
            }
        }
    } else {
        static unsigned long bleConnectedAt = 0;
        if (!wasConnected) {
            wasConnected = true;
            previousBleMillis = currentMillis;
            previousImuMicros = currentMicros;
            lastActivityTime = currentMillis;
            bleConnectedAt = currentMillis;

            if (inMatchMode) {
                if (currentAppState != STATE_MATCH_CALIBRATING) {
                    if (currentAppState != STATE_MATCH_GUIDED_ALIGN &&
                        currentAppState != STATE_MATCH_GUIDED_ARMED) {
                        currentAppState = STATE_MATCH_PASSIVE;
                    }
                    startStrikeSync(currentMillis + 500);
                }
            } else if (inTrainingSession) {
                if (currentAppState != STATE_TRAIN_CALIBRATING) {
                    if (currentAppState != STATE_TRAIN_READY &&
                        currentAppState != STATE_SWINGING &&
                        currentAppState != STATE_REVIEW) {
                        currentAppState = STATE_TRAIN_WAITING;
                    }
                    forceBleTelemetryNow = true;
                    startStrikeSync(currentMillis + 500);
                }
            } else {
                resetHeadingTare();
                resetMatchDynamicTare();
                resetSpinDetector();
                currentAppState = STATE_IDLE;
                isArmed = false;
                isSwinging = false;
                needsConnectionCalibration = true;
                if (ramStrikeCount > 0 || hasUnsyncedNvmcStrikes()) {
                    startStrikeSync(currentMillis + 1000);
                }
            }
        }

        // Self-heal zombie GATT links where OS connected but web app never finished subscribing
        if (!telemetryChar.subscribed() && (currentMillis - bleConnectedAt > 10000)) {
            central.disconnect();
            BLE.disconnect();
            delay(50);
            return;
        }

        if (currentAppState == STATE_IDLE || (!inTrainingSession && currentAppState == STATE_REVIEW)) {
            if (inactivityTimeout_ms > 0 && (currentMillis - lastActivityTime > inactivityTimeout_ms)) {
                if (bleInitialized) {
                    BLE.disconnect();
                    BLE.stopAdvertise();
                    delay(100);
                }
                flushAllPendingFlash(false, true);

                if (NRF_POWER->USBREGSTATUS & 1) {
                    enterSafeChargingMode();
                } else {
                    NRF_POWER->GPREGRET = 0x88;
                    NVIC_SystemReset();
                }
            }
        } else if (inMatchMode || inTrainingSession) {
            bool usbPresent = (NRF_POWER->USBREGSTATUS & 1) != 0;
            unsigned long activeSessionTimeout = usbPresent
                ? (inactivityTimeout_ms > 0 ? inactivityTimeout_ms : 300000UL)
                : MATCH_INACTIVITY_TIMEOUT_MS;
            if (currentMillis - lastActivityTime > activeSessionTimeout) {
                if (bleInitialized) {
                    BLE.disconnect();
                    BLE.stopAdvertise();
                    delay(100);
                }
                flushAllPendingFlash(false, true);

                if (usbPresent) {
                    enterSafeChargingMode();
                } else {
                    NRF_POWER->GPREGRET = 0x88;
                    NVIC_SystemReset();
                }
            }
        }

        if (calibrationChar.written()) {
            lastActivityTime = currentMillis;
            if (calibrationChar.valueLength() == 16) {
                CalibrationMatrix incomingMat;
                memcpy(&incomingMat, calibrationChar.value(), 16);
                float qNorm = sqrtf(incomingMat.w * incomingMat.w + incomingMat.x * incomingMat.x +
                                    incomingMat.y * incomingMat.y + incomingMat.z * incomingMat.z);
                if (isfinite(qNorm) && fabsf(qNorm - 1.0f) < 0.05f) {
                    MalletBleProfile candidate = malletProfile;
                    candidate.w = incomingMat.w;
                    candidate.x = incomingMat.x;
                    candidate.y = incomingMat.y;
                    candidate.z = incomingMat.z;
                    candidate.isCalibrated = 1;
                    candidate.profileFlags &= ~FLAG_SHIPPING_MODE;

                    if (malletProfileDiffers(malletProfile, candidate)) {
                        hardwareMatrix = incomingMat;
                        malletProfile = candidate;
                        syncProfileToBleCharacteristics();
                        pendingFlashSave = true;
                    }
                } else {
                    syncProfileToBleCharacteristics();
                }
            }
        }

        if (profileChar.written()) {
            lastActivityTime = currentMillis;
            if (profileChar.valueLength() == sizeof(MalletBleProfile)) {
                MalletBleProfile incoming;
                memcpy(&incoming, profileChar.value(), sizeof(MalletBleProfile));
                float qNorm = sqrtf(incoming.w * incoming.w + incoming.x * incoming.x +
                                    incoming.y * incoming.y + incoming.z * incoming.z);

                if (isfinite(qNorm) && fabsf(qNorm - 1.0f) < 0.05f &&
                    isfinite(incoming.mass_g) && incoming.mass_g > 0.0f &&
                    isfinite(incoming.headLength_cm) && incoming.headLength_cm > 0.0f &&
                    isfinite(incoming.faceWidth_cm) && incoming.faceWidth_cm > 0.0f &&
                    isfinite(incoming.handleLength_cm) && incoming.handleLength_cm > 0.0f) {
                    incoming.version = PROFILE_SCHEMA_VER;
                    incoming.profileFlags &= PROFILE_FLAGS_VALID_MASK;

                    if (malletProfileDiffers(malletProfile, incoming)) {
                        memcpy(&malletProfile, &incoming, sizeof(MalletBleProfile));
                        applyMalletProfileToRuntime();
                        syncProfileToBleCharacteristics();
                        pendingFlashSave = true;
                    }
                } else {
                    syncProfileToBleCharacteristics();
                }
            }
        }

        if (commandChar.written()) {
            const uint8_t* data = commandChar.value();
            int len = commandChar.valueLength();

            if (len > 0 && data[0] != 'P') {
                lastActivityTime = currentMillis;
            }

            handleBleCommand(data, len, currentMillis, currentMicros);
        }

        // Stream any unsynced NVMC / RAM strikes once strikeChar is subscribed
        if (strikeChar.subscribed()) {
            serviceStrikeSync(currentMillis, connected);
        }
    }

    updateLEDStateMachine(connected);
    updateKinematics(currentMillis, currentMicros, connected);

    if (connected && telemetryChar.subscribed()) {
        bool slowBleState = (currentAppState == STATE_IDLE ||
                             currentAppState == STATE_TRAIN_CALIBRATING ||
                             currentAppState == STATE_TRAIN_WAITING ||
                             (currentAppState == STATE_TRAIN_READY && trainReadyLowPower) ||
                             currentAppState == STATE_MATCH_PASSIVE ||
                             currentAppState == STATE_MATCH_GUIDED_ALIGN ||
                             currentAppState == STATE_MATCH_GUIDED_ARMED);
        long currentBleInterval = slowBleState ? 1000 : 40;

        if (forceBleTelemetryNow || (currentMillis - previousBleMillis >= currentBleInterval)) {
            previousBleMillis = currentMillis;
            forceBleTelemetryNow = false;

            TelemetryPacket pkt = {};
            pkt.timestamp = (uint16_t)(currentMillis & 0xFFFF);
            pkt.q0 = (int16_t)constrain((int)roundf(liveQ0 * 10000.0f), -10000, 10000);
            pkt.q1 = (int16_t)constrain((int)roundf(liveQ1 * 10000.0f), -10000, 10000);
            pkt.q2 = (int16_t)constrain((int)roundf(liveQ2 * 10000.0f), -10000, 10000);
            pkt.q3 = (int16_t)constrain((int)roundf(liveQ3 * 10000.0f), -10000, 10000);
            pkt.ax = (int16_t)(ax * 100);
            pkt.ay = (int16_t)(ay * 100);
            pkt.az = (int16_t)(az * 100);
            pkt.appState = (uint8_t)currentAppState;
            pkt.dynRadius = (uint16_t)(constrain(liveRadius_m * 1000.0f, 0, 65535));

            telemetryChar.writeValue((uint8_t*)&pkt, sizeof(pkt));
        }
    }

    __WFE();
}

inline void disconnectPin(uint32_t arduinoPin) {
    PinName pn = digitalPinToPinName(arduinoPin);
    NRF_GPIO_Type* port = (pn < 32) ? NRF_P0 : NRF_P1;
    port->PIN_CNF[pn & 0x1F] = 2; // Input disconnected, no pull
}

void enterSafeChargingMode() {
    feedWatchdog();

    pinMode(PIN_VBAT_ENABLE, OUTPUT);
    digitalWrite(PIN_VBAT_ENABLE, LOW);

    pinMode(PIN_LSM6DS3TR_C_POWER, OUTPUT);
    digitalWrite(PIN_LSM6DS3TR_C_POWER, LOW);
    disconnectPin(PIN_WIRE_SDA);
    disconnectPin(PIN_WIRE_SCL);
    NRF_P0->PIN_CNF[7]  = 2;
    NRF_P0->PIN_CNF[27] = 2;

    NRF_PWM0->ENABLE = 0;
    NRF_PWM1->ENABLE = 0;
    NRF_PWM2->ENABLE = 0;
    NRF_PWM3->ENABLE = 0;
    pinMode(LEDR, OUTPUT);
    digitalWrite(LEDR, HIGH);
    pinMode(LEDG, OUTPUT);
    digitalWrite(LEDG, HIGH);
    pinMode(LEDB, OUTPUT);
    digitalWrite(LEDB, HIGH);

    if (bleInitialized) {
        BLE.disconnect();
        BLE.stopAdvertise();
        delay(200);
        BLE.end();
        bleInitialized = false;
    }

    while (NRF_POWER->USBREGSTATUS & 1) {
        feedWatchdog();
        __WFE();
        delay(250);
    }

    if (isShippingModeEnabled()) {
        // Shipping Mode: enter Shipping SYSTEMOFF immediately on bench unplug
        NRF_POWER->GPREGRET = 0x88;
    } else {
        // Normal charging: full reboot into active mode on USB unplug
        NRF_POWER->GPREGRET = 0;
    }
    NVIC_SystemReset();
}

void powerDown(bool silent, bool imuAlreadyArmed) {
    bool allowMotionWake = ENABLE_TAP_TO_WAKE && !isShippingModeEnabled();

    if (allowMotionWake) {
        // Keep IMU powered and configure LSM6DS3TR-C for ~10uA Low-Power Wake-Up on INT1
        pinMode(PIN_LSM6DS3TR_C_POWER, OUTPUT);
        digitalWrite(PIN_LSM6DS3TR_C_POWER, HIGH);

        if (!imuAlreadyArmed) {
            delay(50);

            Wire1.begin();
            Wire1.setClock(100000);

            auto writeImuReg = [](uint8_t reg, uint8_t val) {
                Wire1.beginTransmission(0x6A);
                Wire1.write(reg);
                Wire1.write(val);
                Wire1.endTransmission();
            };

            uint8_t wakeThs = (uint8_t)constrain((int)roundf((TAP_WAKE_THRESHOLD_G / 4.0f) * 64.0f), 1, 63);
            uint8_t sleepCtrl1 = 0x28; // 26 Hz ODR, +/-4g

            writeImuReg(0x12, 0x01);       // CTRL3_C:     SW_RESET so prior 208/833 Hz config never leaks
            delay(15);
            writeImuReg(0x5E, 0x00);       // MD1_CFG:     Mute INT1 during setup & settling
            writeImuReg(0x12, 0x44);       // CTRL3_C:     BDU = 1, IF_INC = 1
            writeImuReg(0x11, 0x00);       // CTRL2_G:     Power down gyroscope completely
            writeImuReg(0x15, 0x10);       // CTRL6_C:     XL_HM_MODE = 1 (Low-Power accel mode)
            writeImuReg(0x17, 0x00);       // CTRL8_XL:    Standard slope filter
            writeImuReg(0x10, sleepCtrl1); // CTRL1_XL:    26 Hz ODR, +/-4g
            writeImuReg(0x5C, 0x00);       // WAKE_UP_DUR: 0 duration (instant trigger on tap)
            writeImuReg(0x5B, wakeThs);    // WAKE_UP_THS: 0.65g threshold (wakeThs * 4g / 64)
            writeImuReg(0x58, 0x80);       // TAP_CFG:     Enable interrupts + slope filter

            // Let >6 samples settle at 26 Hz so cold-boot 0->1G step clears completely
            delay(250);

            // Read WAKE_UP_SRC (0x1B) to clear any startup flag, then route Wake-Up to INT1
            Wire1.beginTransmission(0x6A);
            Wire1.write(0x1B);
            Wire1.endTransmission(false);
            Wire1.requestFrom((uint8_t)0x6A, (uint8_t)1);
            if (Wire1.available()) (void)Wire1.read();

            writeImuReg(0x5E, 0x20);       // MD1_CFG:     Route Wake-Up interrupt to INT1
            delay(40);                     // Let INT1 settle before closing Wire1
            Wire1.end();
        }
    } else {
        pinMode(PIN_LSM6DS3TR_C_POWER, OUTPUT);
        digitalWrite(PIN_LSM6DS3TR_C_POWER, LOW);
    }

    disconnectPin(PIN_WIRE_SDA);
    disconnectPin(PIN_WIRE_SCL);
    disconnectPin(PIN_PDM_CLK);
    disconnectPin(PIN_PDM_DIN);
    if (!allowMotionWake) {
        // Also disconnect internal IMU I2C (P0.07 / P0.27) when IMU power is cut
        NRF_P0->PIN_CNF[7]  = 2;
        NRF_P0->PIN_CNF[27] = 2;
    }

    NRF_QSPI->TASKS_DEACTIVATE = 1;
    NRF_QSPI->ENABLE = 0;
    pinMode(PIN_QSPI_CS, OUTPUT);
    digitalWrite(PIN_QSPI_CS, HIGH);
    pinMode(PIN_QSPI_SCK, INPUT_PULLDOWN);
    pinMode(PIN_QSPI_IO0, INPUT_PULLDOWN);
    pinMode(PIN_QSPI_IO1, INPUT_PULLDOWN);
    pinMode(PIN_QSPI_IO2, INPUT_PULLDOWN);
    pinMode(PIN_QSPI_IO3, INPUT_PULLDOWN);

    pinMode(PIN_VBAT_ENABLE, OUTPUT);
    digitalWrite(PIN_VBAT_ENABLE, LOW);

    for (int i = 0; i < 32; i++) {
        if (i == 18) continue;
        NRF_P0->PIN_CNF[i] &= ~(GPIO_PIN_CNF_SENSE_Msk);
    }
    for (int i = 0; i < 16; i++) {
        NRF_P1->PIN_CNF[i] &= ~(GPIO_PIN_CNF_SENSE_Msk);
    }
    NRF_P0->LATCH = 0xFFFFFFFF;
    NRF_P1->LATCH = 0xFFFFFFFF;

    __set_FPSCR(__get_FPSCR() & ~(0x0000009F));
    (void) __get_FPSCR();
    NVIC_ClearPendingIRQ(FPU_IRQn);

    NRF_PWM0->ENABLE = 0; NRF_PWM1->ENABLE = 0;
    NRF_PWM2->ENABLE = 0; NRF_PWM3->ENABLE = 0;
    pinMode(LEDR, OUTPUT); pinMode(LEDG, OUTPUT); pinMode(LEDB, OUTPUT);

    if (!silent && isLedEnabled(FLAG_DISABLE_BOOT_SLEEP_LED)) {
        digitalWrite(LEDR, LOW);
        digitalWrite(LEDG, LOW);
        digitalWrite(LEDB, LOW);

        for (volatile long i = 0; i < 15000000; i++);
    }

    digitalWrite(LEDR, HIGH);
    digitalWrite(LEDG, HIGH);
    digitalWrite(LEDB, HIGH);

    for (volatile long i = 0; i < 100000; i++);

    PinName intPin = digitalPinToPinName(IMU_INT_PIN);
    NRF_GPIO_Type* intPort = (intPin < 32) ? NRF_P0 : NRF_P1;
    uint32_t intBit = intPin & 0x1F;
    if (allowMotionWake) {
        // Wait for any active Stage 1 wake pulse on INT1 to drop LOW before arming SENSE_High
        pinMode(IMU_INT_PIN, INPUT);
        unsigned long intWaitStart = millis();
        while (digitalRead(IMU_INT_PIN) == HIGH && (millis() - intWaitStart) < 1000UL) {
            delay(25);
        }

        // Configure IMU_INT_PIN as INPUT (no pull) with SENSE_High right before SYSTEMOFF
        intPort->PIN_CNF[intBit] =
            (GPIO_PIN_CNF_DIR_Input     << GPIO_PIN_CNF_DIR_Pos) |
            (GPIO_PIN_CNF_INPUT_Connect << GPIO_PIN_CNF_INPUT_Pos) |
            (GPIO_PIN_CNF_PULL_Disabled << GPIO_PIN_CNF_PULL_Pos) |
            (GPIO_PIN_CNF_SENSE_High    << GPIO_PIN_CNF_SENSE_Pos);
    } else {
        // Shipping Mode: fully disconnect INT1 so zero current can leak into the unpowered IMU
        intPort->PIN_CNF[intBit] = 2;
    }
    NRF_P0->LATCH = 0xFFFFFFFF;
    NRF_P1->LATCH = 0xFFFFFFFF;

    __DSB();

    for (int i = 0; i < 48; i++) {
        NVIC_DisableIRQ((IRQn_Type)i);
        NVIC_ClearPendingIRQ((IRQn_Type)i);
    }
    SysTick->CTRL = 0;
    NRF_RTC0->TASKS_STOP = 1;
    NRF_RTC1->TASKS_STOP = 1;
    NRF_RTC2->TASKS_STOP = 1;

    // Clear cumulative reset reasons so the next wake cleanly identifies OFF vs VBUS vs RESETPIN
    NRF_POWER->RESETREAS = 0xFFFFFFFF;
    __DSB();
    NRF_POWER->SYSTEMOFF = 1;

    __DSB();
    __ISB();

    while (1) {
        __WFE();
    }
}