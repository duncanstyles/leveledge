// ### Telemetry Pod v5.15 — Wider Wire Pass-Through Gap (Shortened -Y Divider Wall) ###
// Standalone removable enclosure for Seeed XIAO nRF52840 Sense + 15x18x4.5 mm LiPo
// Footprint: 72.4 x 28.0 x 8.5 mm | Bolt Spacing: 52.4 mm C-to-C | Est. Mass: ~15.2 g (PETG)
// Updates from v5.14:
//   1. Shortened -Y (USB-end) divider stopper from Y = -6.2 to -8.2 mm, widening the wire gap
//      between the two divider walls from 5.0 mm to 7.0 mm (+2.0 mm).
//   2. Widened the matching left GPIO rail notch & recessed center floor channel from 3.8 mm to
//      5.2 mm (Y = -6.55..-1.35 mm) and extended the under-XIAO pad trough to 14.0 x 14.0 mm.
//   3. Lid geometry is unchanged from v5.14 (100% drop-in compatible).

$fn = 0;
$fa = 5.0;
$fs = 0.4;

// ==========================================
// --- 1. VIEW & HARDWARE CONTROLS ---
// ==========================================
// Render options:
//   "assembly"    - Assembled pod with M4 bolts, washers & side-by-side electronics
//   "exploded"    - Exploded vertical stack showing base, LiPo, XIAO, lid & bolts
//   "print_plate" - Base & Lid laid flat on Z=0 ready for STL export (100% support-free)
//   "base"        - Flat bottom base resting on Z=0 (STL export)
//   "lid"         - Interlocking lid flipped print-ready on Z=0 (STL export)
render_target = "lid";

// LED sealing strategy:
//   "epoxy_lens"    - Curved-rim hourglass epoxy well (optional divider bridge via led_bridge_w)
//   "filament_pipe" - Twin Ø 1.85 mm holes for press-fit clear 1.75 mm PETG/PC filament light pipes
led_mode = "epoxy_lens";

// Top-face LE logo style:
//   "debossed" - Recessed 0.4 mm into top face (RECOMMENDED: prints flat upside-down, zero supports)
//   "embossed" - Raised 0.4 mm above top face (WARNING: lid floats 0.4 mm off bed if printed upside-down!)
//   "none"     - Smooth top face
logo_mode = "debossed";

// Visual transparency for lid/base in "assembly" view (e.g., 0.45 to inspect internal fit)
pod_alpha = 1.0;

// Colors
lid_color  = "#FF6A00";          // Safety Orange
base_color = "#E05A00";          // Slightly deeper orange so seam is visible in preview

// Feature toggles
enable_snap_detents       = true; // 5 snap-fit nubs (3 on +Y, 2 on -Y) keep lid locked when unbolted
enable_lightening_pockets = true; // Hollows unused rear-corner plastic inside lid
sacrificial_bridge        = false; // 0.20 mm FDM bridge in M4 pockets (poke through with M4 bolt)
enable_jack_nut_relief    = true; // Ø 12.0 x 2.0 mm pockets over jack nut flange (false = solid Ø 4.5 mm)
enable_breakaway_bosses   = true; // Captive Ø 11.2 x 1.9 mm knockout bosses in base (snip out for jack nuts)

// ==========================================
// --- 2. MASTER DIMENSIONS (SIDE-BY-SIDE) ---
// ==========================================
// Side-by-side cavity: Rear (-X) 15x18x4.5 LiPo | Twin Stoppers | Front (+X) XIAO nRF52840 Sense
lipo_w_x     = 15.0;             // Measured battery width along X
lipo_l_y     = 18.0;             // Measured battery length along Y (leaves 4.0 mm wire/foam room)
lipo_h_z     = 4.5;              // Measured battery thickness (leaves 1.3 mm Z headroom)
lipo_bay_w_x = 15.76;            // Rear battery bay (locks cavity_l = 35.40 mm & 52.4 mm bolt spacing)

stopper_t    = 1.6;              // 4 x 0.4 mm FDM perimeters between battery and board
stopper_h    = 3.8;              // Captures LiPo cell & XIAO PCB (Z = 1.4..5.2 mm)

xiao_l       = 17.8;             // Along X (-8.9 to +8.9 mm relative to xiao_x)
xiao_w       = 21.0;             // Along Y (-10.5 to +10.5 mm relative to xiao_y)
xiao_pcb_t   = 1.1;
xiao_bay_w_x = xiao_l + 0.24;    // 18.04 mm front board bay (±0.12 mm snug X fit)
xiao_y_clear = 0.10;             // ±0.10 mm snug Y fit (-12.55 mm lid wall to +8.65 mm base ribs)
xiao_z_clear = 0.10;             // Vertical clearance between PCB top & lid clamping posts (rattle-free)

cavity_l     = lipo_bay_w_x + stopper_t + xiao_bay_w_x; // 35.40 mm (LOCKED: keeps 52.4 mm bolt spacing)
cavity_w     = 22.0;                                    // Y: -11.0 to +11.0 mm (rear LiPo bay)
cavity_h     = 5.8;                                     // pod_h = 8.50 mm

// Component centers (XIAO shifted -1.95 mm in Y so USB-C sits 0.55 mm inside outer wall)
lipo_x        = -cavity_l / 2 + lipo_bay_w_x / 2;             // -9.82 mm (rear bay)
stopper_x     = -cavity_l / 2 + lipo_bay_w_x + stopper_t / 2; // -1.14 mm (divider)
xiao_x        =  cavity_l / 2 - xiao_bay_w_x / 2;             // +8.68 mm (front bay)
xiao_y        = -1.95;                                        // PCB Y: -12.45 to +8.55 mm
xiao_bay_xmin = stopper_x + stopper_t / 2;                    // -0.34 mm
xiao_bay_xmax = cavity_l / 2;                                 // +17.70 mm

// Vertical stack (Total height = 8.5 mm; DIN 912 M4 + DIN 125 washer sit flush)
base_floor_t    = 1.4;
lid_roof_t      = 1.3;                                  // Leaves 0.9 mm solid roof under 0.4 mm debossed logo
pod_h           = base_floor_t + cavity_h + lid_roof_t; // 8.5 mm
cavity_ceil_z   = base_floor_t + cavity_h;              // 7.2 mm

// Under-XIAO solder-wire clearance (0.8 mm rails + 0.7 mm recessed floor channel = 1.5 mm total!)
xiao_standoff_h = 0.8;                                  // GPIO edge rail height
wire_recess_d   = 0.7;                                  // Recessed into 1.4 mm base floor -> 0.7 mm solid floor
xiao_bot_z      = base_floor_t + xiao_standoff_h;       // 2.2 mm
xiao_pcb_top_z  = xiao_bot_z + xiao_pcb_t;              // 3.3 mm

// Interlocking perimeter lip (Base male tongue -> Lid female skirt)
lip_t       = 1.4;
lip_h       = 2.0;                                      // Top at Z = 3.40 mm
fit_tol     = 0.15;                                     // Tightened for firmer seam
lip_z_clear = 0.15;

// Snap-fit detent tuning (0.35 mm interference per side vs lid inner wall at 12.55 mm)
detent_r        = 0.75;
detent_inset    = 0.25;
detent_half_len = 1.60;

lip_outer_l    = cavity_l + 2 * lip_t;                  // 38.2 mm
lip_outer_w    = cavity_w + 2 * lip_t;                  // 24.8 mm
recess_inner_l = lip_outer_l + 2 * fit_tol;             // 38.5 mm
recess_inner_w = lip_outer_w + 2 * fit_tol;             // 25.1 mm (lid -Y inner wall at -12.55 mm!)

// Outer arrow-profile envelope (+X = triangular arrow nose pointing toward mallet face)
pod_w            = 28.0;         // Main body width (mm) -> outer wall at Y = ±14.00 mm
top_bed_chamf    = 0.50;         // 0.50 mm 45-deg bed-side chamfer (crisp upside-down FDM print)
top_arc_r        = 2.80;         // Smooth tangent arc from 45-deg chamfer into vertical skirt
top_arc_steps    = 8;
top_arc_dz       = top_arc_r * sin(45);                 // 1.98 mm
top_arc_dx       = top_arc_r * (1 - cos(45));           // 0.82 mm (flat roof ends at Y = ±12.68 mm)
skirt_top_z      = pod_h - top_bed_chamf - top_arc_dz;  // 6.02 mm vertical lower skirt
base_r           = 4.0;
sh_r             = 3.0;
tip_r            = 2.8;

len_shift   = (cavity_l - 21.0) / 2; // +7.2 mm symmetric shift each end (+14.4 mm total)
rear_x      = -26.5 - len_shift;     // -33.7 mm
shoulder_x  =  12.5 + len_shift;     // +19.7 mm
tip_x       =  31.5 + len_shift;     // +38.7 mm
pod_l       = tip_x - rear_x;        //  72.4 mm overall length

// Deeply recessed M4 bolt, jack nut relief & captive breakaway knockout boss parameters
// (2 x M4 DIN 912 [4.0 mm head] + DIN 125 washer [0.8 mm] sit flush at Z = 8.5 mm)
m4_clear_r       = 2.25;           // Ø 4.5 mm clearance bore
cbore_r          = 4.75;           // Ø 9.5 mm counterbore for Ø 9.0 mm DIN 125 M4 washer
cbore_floor_z    = pod_h - 4.8;    // 3.7 mm washer seat (+ 4.8 mm hardware = 8.5 mm flush)
cbore_chamfer    = 0.5;
bolt_x_rear      = -19.0 - len_shift; // -26.2 mm (52.4 mm center-to-center spacing)
bolt_x_front     =  19.0 + len_shift; // +26.2 mm

jack_nut_d       = 12.0;           // Ø 12.0 mm jack nut flange clearance pocket
jack_nut_r       = jack_nut_d / 2; //  6.0 mm radius (1.50 mm rear wall, 2.37 mm front side walls)
jack_nut_h       = 2.0;            //  2.0 mm tall (1.4 base + 0.6 lid; leaves 1.70 mm lid clamping web)
boss_radial_gap  = 0.40;           //  0.40 mm PETG-safe air gap -> Ø 11.20 mm knockout boss (> Ø 9.0 washer)
boss_z_clear     = 0.10;           //  Boss height = 1.90 mm (clears 2.00 mm lid recess; closes under torque)
boss_top_chamf   = 0.35;           //  45-deg top lead-in chamfer for self-aligning lid closure
boss_tab_w       = 0.80;           //  2 x 0.40 mm perimeters on ±Y (away from thin rear rim & lip bridge)
boss_tab_h       = 0.40;           //  2 layers @ 0.20 mm flush on Z=0 (clean snip or twist-out)

// Flush Laptop-Style USB-C Cutout (-Y side): closed pill slot with outer chamfer
usbc_x           = xiao_x;                              // +8.68 mm
usbc_z           = xiao_pcb_top_z + 1.60;               //  4.90 mm (center of 3.20 mm USB-C shell)
usbc_shell_w     = 8.94;                                // Real USB-C receptacle width (±4.47 mm)
usbc_shell_d     = 7.35;                                // Real USB-C receptacle depth (front face at Y = -13.45)
usbc_shell_h     = 3.20;                                // Z = 3.30..6.50 mm
usbc_slot_w      = 9.60;                                // Closed pill slot width (0.33 mm clear each side)
usbc_slot_h      = 3.80;                                // Closed pill slot height (Z = 3.00..6.80 mm)
usbc_slot_r      = 1.60;                                // Smooth stadium corner radius
usbc_outer_chamf = 0.45;                                // 45-deg outer bezel bevel (leaves 1.25 mm solid top rim)

// ==========================================
// --- CALIPER-VERIFIED RESET & LED POSITIONS ---
// ==========================================
// Locked to XIAO PCB edges (USB-C PCB edge = xiao_y - 10.5 = -12.45 mm, side edges = xiao_x ± 8.9):
//   Reset button center : 1.9 mm from USB edge, 3.2 mm from +X edge, Ø 0.6 mm dome
reset_dx         = 8.9 - 3.2;                           // +5.70 mm
reset_y          = (xiao_y - 10.5) + 1.9;               // -10.55 mm (0.98 mm flat roof margin outside funnel!)
reset_x          = xiao_x + reset_dx;                   // +14.38 mm

reset_btn_top_z  = xiao_pcb_top_z + 1.3;                // 4.6 mm (1.0 mm body + 0.3 mm tactile dome)
reset_tube_gap   = 0.40;                                // 0.40 mm air gap prevents pre-load/false triggers
reset_tube_bot_z = reset_btn_top_z + reset_tube_gap;    // 5.0 mm (2.2 mm downward drop from ceiling)
reset_tube_or    = 1.55;                                // Ø 3.1 mm OD (0.45 mm clear of -12.55 mm lid wall)
reset_bore_r     = 0.70;                                // Ø 1.4 mm nominal -> prints ~1.2 mm
reset_chamfer_h  = 0.45;                                // Top funnel lead-in (also defeats elephant's foot)

// Measured from PCB edges (-X edge = xiao_x - 8.9):
//   Charging LED center : 0.5 mm from USB edge, 3.0 mm from -X edge -> Y = -11.95 mm
//   Status RGB LED      : 3.0 mm from USB edge, 3.0 mm from -X edge -> Y =  -9.45 mm
led_dx           = 8.9 - 3.0;                           //  5.90 mm
led_x            = xiao_x - led_dx;                     // +2.78 mm
led_chg_y        = (xiao_y - 10.5) + 0.5;               // -11.95 mm (Charging LED)
led_rgb_y        = (xiao_y - 10.5) + 3.0;               //  -9.45 mm (1x1x1 mm Main Status RGB LED)
led_y_min        = xiao_y - 9.15;                       // -11.10 mm (top rim at -12.31, 0.37 mm inside flat roof)
led_y_max        = xiao_y - 7.45;                       //  -9.40 mm (centered over RGB LED)
led_y            = (led_y_min + led_y_max) / 2;         // -10.25 mm overall stadium center
led_span_y       = led_y_max - led_y_min;               //  1.70 mm center-to-center span
led_waist_r      = 0.75;                                //  1.50 mm throat width (inner flare reaches -12.10 mm)
led_top_fillet   = 0.50;                                //  0.50 mm smooth curved top lip on flat Z = 8.50 roof
led_fillet_steps = 6;
led_inner_r      = 1.00;                                //  2.00 mm inner retention flare (covers Charging LED!)
led_bridge_y     = (led_chg_y + led_rgb_y) / 2;         // -10.70 mm midpoint between LEDs
led_bridge_w     = 0.00;                                // Set 0.80 to enable divider bridge; 0 = open stadium
filament_pipe_r  = 0.925;                               // Ø 1.85 mm press-fit bore for clear 1.75 mm filament

// ==========================================
// --- TOP-FACE LE LOGO PARAMETERS ---
// ==========================================
// Centered on device (X=0, Y=0), rotated 90° CW (-90°) so it reads upright toward arrow nose (+X)
logo_x     =  0.0;
logo_y     =  0.0;
logo_w     = 16.0;               // Spans Y = -8.0..+8.0 mm when rotated -90° (1.34 mm clear of LED rim)
logo_h     = 16.6;               // Spans X = -8.3..+8.3 mm when rotated -90° (stroke width = 2.77 mm)
logo_depth =  0.40;              // 2 layers @ 0.20 mm -> leaves 0.90 mm solid roof underneath
logo_rot   = -90;                // -90° = 90° clockwise from top view

// ==========================================
// --- 3. GEOMETRY HELPERS ---
// ==========================================
module rounded_rect(l, w, h, r) {
    hull() {
        for (x = [-l/2 + r, l/2 - r])
            for (y = [-w/2 + r, w/2 - r])
                translate([x, y, 0])
                    cylinder(r=r, h=h, center=true, $fn=28);
    }
}

module rounded_rect_slice(l, w, r, z) {
    translate([0, 0, z])
        rounded_rect(l, w, 0.02, r);
}

// Native 2D LevelEdge "LE" vector logo
module leveledge_logo_2d(w = logo_w, h = logo_h) {
    t          = h / 6.0;
    r          = t / 2.0;
    xL         = -w / 2;
    xR         =  w / 2;
    yB         = -h / 2;
    yT         =  h / 2;
    pill_gap   = 1.15 * t;
    pill_x0    = xL + t + pill_gap + r;
    pill_x1    = xR - r;

    union() {
        hull() {
            translate([xL + r, yB + r]) circle(r = r, $fn = 24);
            translate([xL + r, yT - r]) circle(r = r, $fn = 24);
        }
        hull() {
            translate([xL + r, yB + r]) circle(r = r, $fn = 24);
            translate([xR - r, yB + r]) circle(r = r, $fn = 24);
        }
        hull() {
            translate([pill_x0, yT - r]) circle(r = r, $fn = 24);
            translate([pill_x1, yT - r]) circle(r = r, $fn = 24);
        }
        hull() {
            translate([pill_x0, 0]) circle(r = r, $fn = 24);
            translate([pill_x1, 0]) circle(r = r, $fn = 24);
        }
    }
}

// 2D Arrow-Nose Footprint (+X = triangular arrow tip pointing toward mallet face)
module pod_footprint_2d() {
    hull() {
        for (sy = [-1, 1])
            translate([rear_x + base_r, sy * (pod_w/2 - base_r)])
                circle(r = base_r, $fn=32);
        for (sy = [-1, 1])
            translate([shoulder_x, sy * (pod_w/2 - sh_r)])
                circle(r = sh_r, $fn=32);
        translate([tip_x - tip_r, 0])
            circle(r = tip_r, $fn=32);
    }
}

module pod_profile_slice(z, inset) {
    translate([0, 0, z])
        linear_extrude(height = 0.02)
            offset(delta = -inset)
                pod_footprint_2d();
}

// FDM Hybrid Curved Top outer envelope
module pod_outer_envelope(z_start = 0) {
    union() {
        if (z_start < skirt_top_z) {
            translate([0, 0, z_start])
                linear_extrude(height = (skirt_top_z - z_start) + 0.02)
                    pod_footprint_2d();
        }
        for (i = [0 : top_arc_steps - 1]) {
            a0 = 45 * i / top_arc_steps;
            a1 = 45 * (i + 1) / top_arc_steps;
            z0 = skirt_top_z + top_arc_r * sin(a0);
            z1 = skirt_top_z + top_arc_r * sin(a1);
            d0 = top_arc_r * (1 - cos(a0));
            d1 = top_arc_r * (1 - cos(a1));
            hull() {
                pod_profile_slice(z0, d0);
                pod_profile_slice(z1, d1);
            }
        }
        hull() {
            pod_profile_slice(pod_h - top_bed_chamf, top_arc_dx);
            pod_profile_slice(pod_h - 0.02, top_arc_dx + top_bed_chamf);
        }
    }
}

// Snap-fit detent geometry (5 firmer clips: 3 on +Y, 2 on -Y behind XIAO bay)
module snap_detent_bumps(radial_offset = 0, extra_r = 0) {
    detent_z = base_floor_t + lip_h * 0.55;
    // +Y side (3 evenly spaced clips: -13.0, 0.0, +13.0 mm)
    for (dx = [-13.0, 0.0, 13.0]) {
        translate([dx, (lip_outer_w/2 - detent_inset + radial_offset), detent_z])
            hull() {
                translate([-detent_half_len, 0, 0]) sphere(r = detent_r + extra_r, $fn=18);
                translate([ detent_half_len, 0, 0]) sphere(r = detent_r + extra_r, $fn=18);
            }
    }
    // -Y side (2 clips on full-height rear lip behind XIAO bay which starts at X = -0.34 mm)
    for (dx = [-13.0, -3.8]) {
        translate([dx, -(lip_outer_w/2 - detent_inset + radial_offset), detent_z])
            hull() {
                translate([-detent_half_len, 0, 0]) sphere(r = detent_r + extra_r, $fn=18);
                translate([ detent_half_len, 0, 0]) sphere(r = detent_r + extra_r, $fn=18);
            }
    }
}

// Beveled divider stopper block
module divider_stopper(y_min, y_max) {
    len_y = y_max - y_min;
    cy    = (y_min + y_max) / 2;
    bevel = 0.4;
    union() {
        translate([stopper_x, cy, base_floor_t + (stopper_h - bevel) / 2 - 0.05])
            cube([stopper_t, len_y, (stopper_h - bevel) + 0.1], center=true);
        hull() {
            translate([stopper_x, cy, base_floor_t + stopper_h - bevel])
                cube([stopper_t, len_y, 0.02], center=true);
            translate([stopper_x, cy, base_floor_t + stopper_h])
                cube([stopper_t - 2 * bevel, len_y - 2 * bevel, 0.02], center=true);
        }
    }
}

// Captive breakaway knockout boss (Ø 11.20 x 1.90 mm) anchored by twin ±Y bottom tabs
// Prints inside the base Ø 12.0 mm hole with a 0.40 mm radial air gap; snip or twist out for jack nuts.
module jack_nut_breakaway_boss() {
    boss_r = jack_nut_r - boss_radial_gap; // 5.60 mm (Ø 11.20 mm)
    boss_h = jack_nut_h - boss_z_clear;    // 1.90 mm (clears 2.00 mm lid recess roof by 0.10 mm)
    ch     = boss_top_chamf;               // 0.35 mm top alignment bevel

    difference() {
        union() {
            // 1. Main raised cylindrical column (Z = 0.0..1.55 mm) + 45-deg top lead-in (1.55..1.90 mm)
            cylinder(h = (boss_h - ch) + 0.01, r = boss_r, $fn = 40);
            translate([0, 0, boss_h - ch])
                cylinder(h = ch, r1 = boss_r, r2 = boss_r - ch, $fn = 40);

            // 2. Twin bottom breakaway tabs aligned on ±Y (embedded 0.40 mm into thick ±Y base walls)
            translate([0, 0, boss_tab_h / 2])
                cube([boss_tab_w, 2 * (jack_nut_r + 0.40), boss_tab_h], center = true);
        }

        // 3. Center Ø 4.5 mm M4 clearance bore
        translate([0, 0, -0.5])
            cylinder(h = boss_h + 1.0, r = m4_clear_r, $fn = 32);
    }
}

// ==========================================
// --- 4. SOLID BOTTOM BASE (FLAT PRINT) ---
// ==========================================
module telemetry_pod_base() {
    rail_w         = 1.8;   // Twin XIAO GPIO edge rails
    left_rail_x    = xiao_bay_xmin + rail_w / 2;            // +0.56 mm
    center_ch_ymin = xiao_y - 4.6;                          // -6.55 mm (widened +0.70 mm toward USB; rail supports clamping post)
    center_ch_ymax = xiao_y + 0.6;                          // -1.35 mm (widened +0.70 mm to match +Y stopper -> 5.20 mm notch)
    xiao_y_stop    = xiao_y + xiao_w / 2 + xiao_y_clear;    // +8.65 mm (+Y PCB locating face)
    plus_y_rib_d   = (cavity_w / 2) - xiao_y_stop;          //  2.35 mm rib depth from +11.0 mm wall
    lip_relief_l   = xiao_bay_w_x + lip_t + 0.2;            // Extends past (+X, -Y) corner -> zero slivers
    base_bolt_r    = enable_jack_nut_relief ? jack_nut_r : m4_clear_r;

    color(base_color, pod_alpha)
    union() {
        difference() {
            union() {
                // 1. Flat arrow-profile bottom plate (Z = 0 to 1.4 mm)
                linear_extrude(height = base_floor_t)
                    pod_footprint_2d();

                // 2. Raised interlocking perimeter lip (relieved on -Y in XIAO zone for flush USB-C)
                difference() {
                    union() {
                        translate([0, 0, base_floor_t + (lip_h - 0.6) / 2 - 0.05])
                            rounded_rect(lip_outer_l, lip_outer_w, lip_h - 0.6 + 0.14, 2.4);
                        hull() {
                            rounded_rect_slice(lip_outer_l, lip_outer_w, 2.4, base_floor_t + lip_h - 0.62);
                            rounded_rect_slice(lip_outer_l - 1.2, lip_outer_w - 1.2, 1.8, base_floor_t + lip_h - 0.01);
                        }
                    }
                    translate([0, 0, base_floor_t + lip_h / 2 + 0.5])
                        cube([cavity_l, cavity_w, lip_h + 2.0], center=true);

                    // Relieve -Y lip across XIAO bay & past (+X, -Y) corner (X = -0.34..+19.30, Y < -10.80)
                    translate([xiao_bay_xmin + lip_relief_l / 2, -(cavity_w / 2 + lip_t / 2 + 0.2), base_floor_t + lip_h / 2 + 0.2])
                        cube([lip_relief_l, lip_t + 0.8, lip_h + 0.6], center=true);
                }

                // 3. Optional snap-fit detent nubs (5 firmer clips total)
                if (enable_snap_detents) {
                    snap_detent_bumps(radial_offset = 0, extra_r = 0);
                }

                // 4. Twin Divider Stoppers between Rear LiPo (-X) and Front XIAO (+X)
                //    -Y stopper shortened 2.0 mm (-6.2 -> -8.2 mm) -> 7.0 mm wire pass-through gap!
                divider_stopper(-10.8, -8.2);
                translate([stopper_x, -11.0, base_floor_t + (lip_h - 0.4) / 2 - 0.05])
                    cube([stopper_t, 0.8, (lip_h - 0.4) + 0.1], center=true);
                divider_stopper(-1.2, 5.0);

                // 5. Twin 0.8 mm XIAO GPIO Edge Standoff Rails (shifted with xiao_y = -1.95 mm)
                translate([left_rail_x, ((xiao_y - 9.5) + center_ch_ymin) / 2, base_floor_t + xiao_standoff_h / 2 - 0.05])
                    cube([rail_w, center_ch_ymin - (xiao_y - 9.5), xiao_standoff_h + 0.05], center=true);
                translate([left_rail_x, (center_ch_ymax + (xiao_y + 7.5)) / 2, base_floor_t + xiao_standoff_h / 2 - 0.05])
                    cube([rail_w, (xiao_y + 7.5) - center_ch_ymax, xiao_standoff_h + 0.05], center=true);
                translate([xiao_bay_xmax - rail_w / 2, xiao_y, base_floor_t + xiao_standoff_h / 2 - 0.05])
                    cube([rail_w, 19.0, xiao_standoff_h + 0.05], center=true);

                // 6. Twin +Y Locating Ribs (capture XIAO +Y edge at +8.65 mm; lid wall captures -Y at -12.55 mm;
                //    11.4 mm center gap stays completely open for BLE antenna & battery wire routing)
                for (nx = [xiao_x - 6.5, xiao_x + 6.5]) {
                    translate([nx, xiao_y_stop + plus_y_rib_d / 2 + 0.05, base_floor_t + (lip_h - 0.2) / 2 - 0.05])
                        cube([1.6, plus_y_rib_d + 0.1, (lip_h - 0.2) + 0.05], center=true);
                }
            }

            // 7. Recessed 0.7 mm Solder-Wire Channels cut into base floor (leaves 0.7 mm solid floor below)
            //    Combined with 0.8 mm rails -> 1.5 mm total clearance under BAT+ & BAT- pads!
            //    (a) Main pad trough under XIAO (extended 1.0 mm toward -Y to blend cleanly with wider channel)
            translate([xiao_x, xiao_y + 1.5, base_floor_t - wire_recess_d / 2 + 0.05])
                rounded_rect(14.0, 14.0, wire_recess_d + 0.1, 1.5);
            //    (b) Widened 5.2 mm straight-through center wire channel between divider stoppers
            translate([0.05, (center_ch_ymin + center_ch_ymax) / 2, base_floor_t - wire_recess_d / 2 + 0.05])
                rounded_rect(6.2, center_ch_ymax - center_ch_ymin, wire_recess_d + 0.1, 1.0);
            //    (c) Alternate +Y entry runway from rear LiPo wire bay across open gate into XIAO trough
            translate([-0.10, 7.3, base_floor_t - wire_recess_d / 2 + 0.05])
                rounded_rect(6.5, 3.8, wire_recess_d + 0.1, 1.2);

            // 8. Twin Mounting Bolt Holes (Ø 12.0 mm jack nut pass-through or Ø 4.5 mm M4 clearance)
            for (bx = [bolt_x_rear, bolt_x_front]) {
                translate([bx, 0, -0.5])
                    cylinder(h = base_floor_t + 1.0, r = base_bolt_r, $fn=40);
            }
        }

        // 9. Captive Breakaway Knockout Bosses (raised to Z = 1.90 mm; snip ±Y tabs to clear jack nuts)
        if (enable_jack_nut_relief && enable_breakaway_bosses) {
            for (bx = [bolt_x_rear, bolt_x_front]) {
                translate([bx, 0, 0])
                    jack_nut_breakaway_boss();
            }
        }
    }
}

// ==========================================
// --- 5. INTERLOCKING LID + RESET TUBE ---
// ==========================================
module top_reset_guide_tube_outer() {
    tube_h          = cavity_ceil_z - reset_tube_bot_z;
    usbc_clear_x    = xiao_x + usbc_shell_w / 2 + 0.15;
    usbc_clear_topz = xiao_pcb_top_z + usbc_shell_h + 0.25;

    difference() {
        translate([reset_x, reset_y, reset_tube_bot_z])
            cylinder(h = tube_h + 0.25, r = reset_tube_or, $fn=28);

        // Clear USB-C metal shield zone on -X side of lower tube
        translate([usbc_clear_x - 3.0, reset_y, (reset_tube_bot_z - 0.5 + usbc_clear_topz) / 2])
            cube([6.0, 8.0, (usbc_clear_topz - (reset_tube_bot_z - 0.5))], center=true);
    }
}

module top_reset_tube_bore_cutter() {
    bore_h = pod_h - reset_tube_bot_z;
    translate([reset_x, reset_y, reset_tube_bot_z - 0.2])
        cylinder(h = bore_h + 0.5, r = reset_bore_r, $fn=24);
    translate([reset_x, reset_y, pod_h - reset_chamfer_h])
        cylinder(h = reset_chamfer_h + 0.15, r1 = reset_bore_r, r2 = reset_bore_r + reset_chamfer_h + 0.15, $fn=24);
}

module top_led_port_cutter() {
    if (led_mode == "filament_pipe") {
        for (ly = [led_rgb_y, led_chg_y]) {
            translate([led_x, ly, cavity_ceil_z - 0.1])
                cylinder(h = lid_roof_t + 0.3, r = filament_pipe_r, $fn=24);
        }
    } else {
        // Curved-rim hourglass epoxy well on flat Z = 8.50 mm top roof (1.34 mm clear of centered logo)
        waist_z = pod_h - led_top_fillet;

        difference() {
            translate([led_x, led_y, 0])
            union() {
                // Lower mechanical-retention flare (Z = 7.20..8.00 mm)
                hull() {
                    for (sy = [-led_span_y / 2, led_span_y / 2]) {
                        translate([0, sy, cavity_ceil_z - 0.12])
                            cylinder(h = 0.04, r = led_inner_r, $fn=24);
                        translate([0, sy, waist_z])
                            cylinder(h = 0.04, r = led_waist_r, $fn=24);
                    }
                }
                // Smooth curved quarter-round top flare (Z = 8.00..8.50 mm, 0° -> 85° arc)
                for (i = [0 : led_fillet_steps - 1]) {
                    a0 = 85 * i / led_fillet_steps;
                    a1 = 85 * (i + 1) / led_fillet_steps;
                    z0 = waist_z + led_top_fillet * sin(a0);
                    z1 = waist_z + led_top_fillet * sin(a1);
                    r0 = led_waist_r + led_top_fillet * (1 - cos(a0));
                    r1 = led_waist_r + led_top_fillet * (1 - cos(a1));
                    hull() {
                        for (sy = [-led_span_y / 2, led_span_y / 2]) {
                            translate([0, sy, z0 - 0.01])
                                cylinder(h = 0.02, r = r0, $fn=24);
                            translate([0, sy, z1])
                                cylinder(h = 0.02, r = r1, $fn=24);
                        }
                    }
                }
                // Clean breakthrough slice above pod_h
                top_r = led_waist_r + led_top_fillet * (1 - cos(85));
                hull() {
                    for (sy = [-led_span_y / 2, led_span_y / 2]) {
                        translate([0, sy, waist_z + led_top_fillet * sin(85) - 0.01])
                            cylinder(h = (pod_h + 0.12) - (waist_z + led_top_fillet * sin(85)) + 0.01, r = top_r, $fn=24);
                    }
                }
            }

            if (led_bridge_w > 0) {
                translate([led_x, led_bridge_y, (cavity_ceil_z + pod_h) / 2])
                    cube([4.0, led_bridge_w, lid_roof_t + 0.6], center=true);
            }
        }
    }
}

module usbc_pill_2d(w, h, r) {
    hull() {
        for (sx = [-1, 1])
            for (sz = [-1, 1])
                translate([sx * (w / 2 - r), sz * (h / 2 - r)])
                    circle(r = r, $fn = 24);
    }
}

module usbc_port_cutter() {
    // Closed laptop-style pill slot through the 1.45 mm lid outer wall (Y = -12.55..-14.00 mm)
    // Leaves a continuous 1.60 mm solid lid wall below the port (Z = 1.40..3.00 mm) hiding PCB & wires!
    outer_y = -pod_w / 2; // -14.00 mm

    // 1. Main straight pill pass-through from inner wall (-12.40) out past outer wall (-14.20)
    translate([usbc_x, -12.40, usbc_z])
        rotate([90, 0, 0])
            linear_extrude(height = 2.00)
                usbc_pill_2d(usbc_slot_w, usbc_slot_h, usbc_slot_r);

    // 2. Crisp 0.45 mm 45-degree outer bezel chamfer on outer sidewall (Y = -14.00 mm)
    hull() {
        translate([usbc_x, outer_y + usbc_outer_chamf, usbc_z])
            rotate([90, 0, 0])
                linear_extrude(height = 0.02)
                    usbc_pill_2d(usbc_slot_w, usbc_slot_h, usbc_slot_r);
        translate([usbc_x, outer_y - 0.10, usbc_z])
            rotate([90, 0, 0])
                linear_extrude(height = 0.02)
                    usbc_pill_2d(
                        usbc_slot_w + 2 * (usbc_outer_chamf + 0.10),
                        usbc_slot_h + 2 * (usbc_outer_chamf + 0.10),
                        usbc_slot_r + usbc_outer_chamf + 0.10
                    );
    }
}

module telemetry_pod_lid() {
    recess_h      = lip_h + lip_z_clear;                       // 2.15 mm
    chamfer_start = base_floor_t + recess_h;                   // 3.55 mm
    chamfer_rise  = (recess_inner_w - cavity_w) / 2;           // 1.55 mm (45-deg self-supporting)
    chamfer_end   = chamfer_start + chamfer_rise;              // 5.10 mm

    // Vertical XIAO clamping post length: tight 0.10 mm clearance above 1.1 mm PCB
    clamp_post_h  = (cavity_ceil_z - xiao_pcb_top_z) - xiao_z_clear; // 3.80 mm

    color(lid_color, pod_alpha)
    difference() {
        union() {
            difference() {
                pod_outer_envelope(z_start = base_floor_t);

                // 1. Lower interlocking recess
                translate([0, 0, base_floor_t + recess_h / 2 - 0.05])
                    rounded_rect(recess_inner_l, recess_inner_w, recess_h + 0.1, 2.4 + fit_tol);

                // 2. 45-degree internal transition
                hull() {
                    translate([0, 0, chamfer_start - 0.02])
                        rounded_rect(recess_inner_l, recess_inner_w, 0.04, 2.4 + fit_tol);
                    translate([0, 0, chamfer_end + 0.02])
                        cube([cavity_l, cavity_w, 0.04], center=true);
                }

                // 3. Upper main electronics cavity
                translate([0, 0, (chamfer_end + cavity_ceil_z) / 2])
                    cube([cavity_l, cavity_w, (cavity_ceil_z - chamfer_end) + 0.04], center=true);

                // 3b. Vertical flush XIAO -Y pocket (extends XIAO bay cleanly to -12.55 mm up to ceiling;
                //     leaves 1.19 mm solid outer wall at Z = 7.20 mm and 1.45 mm at the USB-C slot)
                translate([xiao_x, (-recess_inner_w / 2 + (-10.0)) / 2, (base_floor_t + cavity_ceil_z) / 2])
                    cube([xiao_bay_w_x, (recess_inner_w / 2) - 10.0, (cavity_ceil_z - base_floor_t) + 0.06], center=true);

                // 4. Matching snap-fit detent relief pockets (0.99 mm outer wall preserved)
                if (enable_snap_detents) {
                    snap_detent_bumps(radial_offset = 0.05, extra_r = 0.06);
                }

                // 5. Closed, chamfered flush laptop-style USB-C pill slot (-Y side)
                usbc_port_cutter();

                // 6. Curved-Rim LED Epoxy Well / Filament Light-Pipe Holes (-X side of XIAO)
                top_led_port_cutter();

                // 7. Twin Deeply-Recessed M4 Mounting Bolt Pockets + Underside Ø 12.0 x 2.0 mm Jack Nut Relief
                for (bx = [bolt_x_rear, bolt_x_front]) {
                    bridge_gap = sacrificial_bridge ? 0.20 : -0.20;
                    translate([bx, 0, base_floor_t - 0.2])
                        cylinder(h = (cbore_floor_z - base_floor_t) - bridge_gap + 0.2, r = m4_clear_r, $fn=32);

                    translate([bx, 0, cbore_floor_z])
                        cylinder(h = (pod_h - cbore_floor_z) + 0.5, r = cbore_r, $fn=36);

                    translate([bx, 0, pod_h - cbore_chamfer])
                        cylinder(h = cbore_chamfer + 0.1, r1 = cbore_r, r2 = cbore_r + cbore_chamfer + 0.1, $fn=36);

                    // Support-free underside jack nut counterbore (Z = 1.40..2.00 mm; receives base boss or jack nut)
                    if (enable_jack_nut_relief && jack_nut_h > base_floor_t) {
                        translate([bx, 0, base_floor_t - 0.2])
                            cylinder(h = (jack_nut_h - base_floor_t) + 0.2, r = jack_nut_r, $fn=40);
                    }
                }

                // 8. Hidden underside rear-corner lightening pockets (1.70 mm wall clear of Ø 12.0 mm recess)
                if (enable_lightening_pockets) {
                    for (sy = [-1, 1]) {
                        hull() {
                            translate([-16.2 - len_shift, sy * 9.3, base_floor_t - 0.1])
                                cylinder(h = cavity_h - 1.3, r = 1.7, $fn=20);
                            translate([-21.8 - len_shift, sy * 9.3, base_floor_t - 0.1])
                                cylinder(h = cavity_h - 1.3, r = 1.5, $fn=20);
                        }
                    }
                }

                // 9. Debossed (recessed) LE Logo on top face
                if (logo_mode == "debossed") {
                    translate([logo_x, logo_y, pod_h - logo_depth])
                        rotate([0, 0, logo_rot])
                            linear_extrude(height = logo_depth + 0.15)
                                leveledge_logo_2d();
                }
            }

            // 10. Optional raised (embossed) LE Logo on top face
            if (logo_mode == "embossed") {
                translate([logo_x, logo_y, pod_h - 0.05])
                    rotate([0, 0, logo_rot])
                        linear_extrude(height = logo_depth + 0.05)
                            leveledge_logo_2d();
            }

            // 11. Four downward vertical XIAO clamping posts (shifted with xiao_y; over solid rails)
            for (px = [xiao_x - 7.5, xiao_x + 7.5]) {
                for (py = [xiao_y - 5.2, xiao_y + 4.0]) {
                    translate([px, py, cavity_ceil_z - clamp_post_h])
                        cylinder(h = clamp_post_h + 0.1, r = 1.2, $fn=20);
                }
            }

            // 12. Integral downward SIM-pin reset guide tube outer body (locked to XIAO reset switch)
            top_reset_guide_tube_outer();
        }

        // 13. Through-bore & top lead-in funnel cut cleanly through lid roof + guide tube
        top_reset_tube_bore_cutter();
    }
}

// ==========================================
// --- 6. REFERENCE ELECTRONICS, LENS & MALLET ---
// ==========================================
module xiao_nrf52840_dummy() {
    color("#0055AA", 1.0)
        translate([xiao_x, xiao_y, xiao_bot_z + xiao_pcb_t / 2])
            cube([xiao_l, xiao_w, xiao_pcb_t], center=true);
    color("#B0B8C0", 1.0)
        translate([xiao_x, xiao_y + 2.0, xiao_pcb_top_z + 0.9])
            cube([10.5, 10.0, 1.8], center=true);
    color("silver", 1.0)
        translate([xiao_x, (xiao_y - 11.5) + usbc_shell_d / 2, xiao_pcb_top_z + usbc_shell_h / 2])
            cube([usbc_shell_w, usbc_shell_d, usbc_shell_h], center=true);
    color("#CCCCCC", 1.0)
        translate([reset_x, reset_y, xiao_pcb_top_z + 0.5])
            cube([1.6, 2.6, 1.0], center=true);
    color("#333333", 1.0)
        translate([reset_x, reset_y, xiao_pcb_top_z + 1.15])
            cylinder(h = 0.3, r = 0.30, center=true, $fn=16);
    color("#00FF55", 1.0)
        translate([led_x, led_rgb_y, xiao_pcb_top_z + 0.5])
            cube([1.0, 1.0, 1.0], center=true);
    color("#FF2222", 1.0)
        translate([led_x, led_chg_y, xiao_pcb_top_z + 0.35])
            cube([0.8, 0.8, 0.7], center=true);
    color("#E6B800", 1.0)
        for (py = [xiao_y - 0.635, xiao_y - 2.540]) {
            translate([xiao_x - 4.445, py, xiao_bot_z - 0.15])
                cube([2.0, 1.0, 0.3], center=true);
        }
}

module lipo_151845_dummy() {
    color("silver", 1.0)
        translate([lipo_x, -2.0, base_floor_t + 2.1])
            cube([lipo_w_x, 14.0, 4.2], center=true);
    color("#D4A017", 1.0)
        translate([lipo_x, 7.0, base_floor_t + lipo_h_z / 2])
            cube([12.0, 4.0, lipo_h_z], center=true);
}

module led_lens_visual() {
    color([0.85, 0.97, 1.0, 0.45])
        intersection() {
            top_led_port_cutter();
            translate([led_x, led_y, cavity_ceil_z + lid_roof_t / 2])
                cube([10, 14, lid_roof_t], center=true);
        }
}

module m4_bolt_dummy() {
    shank_len = 12.0;
    color("#B8C0C8", 1.0) {
        translate([0, 0, cbore_floor_z])
            difference() {
                cylinder(h = 0.8, r = 4.5, $fn=32);
                translate([0, 0, -0.1]) cylinder(h = 1.0, r = 2.15, $fn=24);
            }
        translate([0, 0, cbore_floor_z - shank_len])
            cylinder(h = shank_len, r = 2.0, $fn=24);
        translate([0, 0, cbore_floor_z + 0.8])
            difference() {
                cylinder(h = 4.0, r = 3.5, $fn=28);
                translate([0, 0, 1.5])
                    cylinder(h = 3.0, r = 1.73, $fn=6);
            }
    }
}

module mallet_top_preview() {
    color("#3A3A3A", 0.75)
    difference() {
        translate([2.0, 0, -6.0])
            cube([pod_l + 20.0, 40.0, 12.0], center=true);
        for (bx = [bolt_x_rear, bolt_x_front]) {
            translate([bx, 0, -10.0])
                cylinder(h = 10.5, r = 1.65, $fn=24);
        }
    }
}

module telemetry_pod_assembly(exploded = false) {
    lipo_z = exploded ? 10.0 : 0.0;
    xiao_z = exploded ? 10.0 : 0.0;
    lid_z  = exploded ? 22.0 : 0.0;
    bolt_z = exploded ? 34.0 : 0.0;

    telemetry_pod_base();

    translate([0, 0, lipo_z])
        lipo_151845_dummy();

    translate([0, 0, xiao_z])
        xiao_nrf52840_dummy();

    translate([0, 0, lid_z]) {
        telemetry_pod_lid();
        // led_lens_visual();
    }

    for (bx = [bolt_x_rear, bolt_x_front]) {
        translate([bx, 0, bolt_z])
            m4_bolt_dummy();
    }
}

// ==========================================
// --- 7. RENDER DISPATCH ---
// ==========================================
if (render_target == "assembly") {
    telemetry_pod_assembly(exploded = false);
} else if (render_target == "exploded") {
    telemetry_pod_assembly(exploded = true);
} else if (render_target == "base") {
    telemetry_pod_base();
} else if (render_target == "lid") {
    translate([0, 0, pod_h])
        rotate([180, 0, 0])
            telemetry_pod_lid();
} else if (render_target == "print_plate") {
    translate([0, -(pod_w / 2 + 4.0), 0])
        telemetry_pod_base();
    translate([0,  (pod_w / 2 + 4.0), pod_h])
        rotate([180, 0, 0])
            telemetry_pod_lid();
}

echo("======================================================================");
echo(" TELEMETRY POD v5.15 (7.0 mm WIRE GAP + CAPTIVE JACK NUT BOSSES)");
echo("======================================================================");
echo("Pod Size       : ", pod_l, " x ", pod_w, " x ", pod_h, " mm (Bolt C-to-C: 52.4 mm)");
echo("Wire Pass-Thru : 7.0 mm divider gap (Y = -8.2..-1.2 mm) + 5.2 mm rail/floor channel");
echo("Jack Nut Pocket: ", enable_jack_nut_relief ? str("Ø ", jack_nut_d, " x ", jack_nut_h, " mm", enable_breakaway_bosses ? " w/ Ø 11.2 x 1.9 mm breakaway bosses" : " (open)") : "Disabled (solid Ø 4.5 mm)");
echo("LE Logo        : 16.0 x 16.6 mm @ (0.0, 0.0), rot = -90 deg (1.34 mm clear of LED rim)");
echo("USB-C Flushness: Metal face at Y = -13.45 mm (0.55 mm inside -14.00 mm outer wall)");
echo("Reset Shaft    : X = +14.38, Y = -10.55 mm (0.98 mm flat roof margin; 0.40 mm dome gap)");
echo("======================================================================");