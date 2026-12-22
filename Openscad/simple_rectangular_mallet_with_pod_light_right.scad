// =========================================================================
// Lightweight Simple Rectangular Mallet Head + Telemetry Pod v5.6
// - Pod switched to the +X (right) side of the handle, pointing right (+X)
// - Optimized for small binary STL file size & low triangle count:
//   - Default "solid_shell" mode strips all hidden internal pod geometry
//     while keeping the exact external silhouette & visible surface features
//   - Reduced curve resolution (top_arc_steps = 3, parameterized $fn)
//   - Optional "functional_lowres" mode keeps the full hollow pod at reduced resolution
// All units in millimeters (mm)
// =========================================================================

$fn = 0;
$fa = 12.0;
$fs = 0.8;

// =========================================================================
// --- 1. OPTIMIZATION & RESOLUTION CONTROLS ---
// =========================================================================
// Pod geometry mode:
//   "solid_shell"       - Watertight solid exterior shell (~45-80 KB STL, looks identical outside)
//   "functional_lowres" - Full hollow base/lid/electronics at reduced resolution (~150-200 KB STL)
pod_detail_mode = "solid_shell";

// Resolution tuning (lower = smaller STL file)
top_arc_steps = 3;    // Curved pod roof segments (was 8; 3-4 looks smooth on R 2.8 mm)
corner_fn     = 12;   // Pod outer corner radius segments (was 32)
detail_fn     = 14;   // Bolt counterbores, washers, USB-C arch, LED/reset ports (was 24-36)
logo_fn       = 10;   // Rounded caps on top-face LE logo (was 24)
socket_fn     = 24;   // Mallet shaft socket & countersink segments (was 64)

// Visible micro-feature toggles (set false to trim STL even further)
include_micro_details = true;  // Shallow USB-C recess, LED well & reset pinhole on solid shell
include_bolt_heads    = true;  // Visible M4 bolt heads & washers inside pod counterbores

// =========================================================================
// --- 2. MALLET GENERAL DIMENSIONS & CONTROLS ---
// =========================================================================
mallet_length = 276.225;  // Total length along X (2 * 138.1125 mm)
mallet_width  = 60.0;     // Overall width along Y (face_width; use 42.0 for core body width)
mallet_height = 55.0;     // Total height along Z

// Edge chamfers (matched to original mallet: c_t = 3.0 mm, face_bevel = 1.0 mm)
edge_chamfer     = 3.0;   // 45-deg chamfer along the 4 lengthwise edges (set 0 for sharp)
end_face_chamfer = 1.0;   // 45-deg bevel around both striking end faces (set 3.0 for uniform 12-edge chamfer)

// Colors & end-face thickness
mallet_body_color  = "#3A3A3A"; // Charcoal body
end_face_color     = "#8B4513"; // SaddleBrown striking end faces
end_face_thickness = 1.0;       // Thickness of brown end layer (matches end_face_chamfer)

// Optional mallet features
include_shaft_socket       = true;   // Set to false for a solid rectangular block
include_bottom_countersink = true;   // Through-bore & countersink (used when shaft socket is true)
include_pod_bolt_holes     = false;  // Hidden under pod; set true only if exporting mallet alone

// Telemetry pod mounting controls
show_telemetry_pod = true;
pod_side           =  1;             // +1 = right (+X) side pointing right; -1 = left (-X) side pointing left
pod_exploded       = false;          // Used in "functional_lowres" mode
pod_socket_gap     = 10.0;           // Clearance (mm) between handle socket edge and thick rear end of pod

// Shaft socket & hardware dimensions
socket_radius = 15.8;
socket_depth  = 23.0;
bottom_bore_r = 3.3;
csink_r       = 12.5;
csink_depth   = 15.0;
bottom_bevel  = 2.0;

// Derived mallet Z coordinates
top_z  =  mallet_height / 2;         // +27.5 mm
foot_z = -mallet_height / 2;         // -27.5 mm

// =========================================================================
// --- 3. TELEMETRY POD v5.6 CONTROLS & DIMENSIONS ---
// =========================================================================
led_mode  = "epoxy_lens";            // "epoxy_lens" or "filament_pipe"
logo_mode = "debossed";              // "debossed", "embossed", or "none" (set "none" to save ~10-15 KB)
pod_alpha = 1.0;

lid_color  = "#FF6A00";              // Safety Orange
base_color = "#E05A00";              // Slightly deeper orange

// Functional-mode feature toggles (ignored in "solid_shell" mode)
enable_snap_detents       = false;   // Disabled by default to save triangles in functional_lowres
enable_lightening_pockets = false;   // Disabled by default to save triangles in functional_lowres
sacrificial_bridge        = false;

// Internal bay dimensions
lipo_w_x     = 15.0;
lipo_l_y     = 18.0;
lipo_h_z     = 4.5;
lipo_bay_w_x = 15.6;

stopper_t    = 1.6;
stopper_h    = 3.8;

xiao_l       = 17.8;
xiao_w       = 21.0;
xiao_pcb_t   = 1.1;
xiao_bay_w_x = xiao_l + 0.4;

cavity_l     = lipo_bay_w_x + stopper_t + xiao_bay_w_x; // 35.4 mm
cavity_w     = 22.0;
cavity_h     = 5.5;

lipo_x       = -cavity_l / 2 + lipo_bay_w_x / 2;
stopper_x    = -cavity_l / 2 + lipo_bay_w_x + stopper_t / 2;
xiao_x       =  cavity_l / 2 - xiao_bay_w_x / 2;
xiao_y       =  0.0;

// Vertical stack (Total height = 8.2 mm)
base_floor_t    = 1.4;
lid_roof_t      = 1.3;
pod_h           = base_floor_t + cavity_h + lid_roof_t; // 8.2 mm
cavity_ceil_z   = base_floor_t + cavity_h;              // 6.9 mm

xiao_standoff_h = 0.5;
wire_recess_d   = 0.6;
xiao_bot_z      = base_floor_t + xiao_standoff_h;
xiao_pcb_top_z  = xiao_bot_z + xiao_pcb_t;

lip_t          = 1.4;
lip_h          = 2.0;
fit_tol        = 0.20;
lip_z_clear    = 0.20;
lip_outer_l    = cavity_l + 2 * lip_t;
lip_outer_w    = cavity_w + 2 * lip_t;
recess_inner_l = lip_outer_l + 2 * fit_tol;
recess_inner_w = lip_outer_w + 2 * fit_tol;

// Outer arrow-profile envelope (pod-local +X = pointed tip, -X = thick rear end)
pod_w            = 28.0;
top_bed_chamf    = 0.50;
top_arc_r        = 2.80;
top_arc_dz       = top_arc_r * sin(45);
top_arc_dx       = top_arc_r * (1 - cos(45));
skirt_top_z      = pod_h - top_bed_chamf - top_arc_dz;
base_r           = 4.0;
sh_r             = 3.0;
tip_r            = 2.8;

len_shift   = (cavity_l - 21.0) / 2;
rear_x      = -26.5 - len_shift;     // -33.7 mm (thick rear end)
shoulder_x  =  12.5 + len_shift;     // +19.7 mm
tip_x       =  31.5 + len_shift;     // +38.7 mm (pointed nose)
pod_l       = tip_x - rear_x;        //  72.4 mm

// Derived placement on mallet top surface:
//   pod_side = +1 (default): pod_rot_z = 0, pod_origin_x = +59.5 mm
//     -> Thick end world X   = +25.8 mm (10.0 mm from socket edge at +15.8 mm)
//     -> Pointed tip world X = +98.2 mm (pointing toward right +X face at +138.1125 mm)
//   pod_side = -1: pod_rot_z = 180, pod_origin_x = -59.5 mm
pod_dir      = (pod_side >= 0) ? 1 : -1;
pod_rot_z    = (pod_dir  >= 0) ? 0 : 180;
pod_origin_x = pod_dir * ((socket_radius + pod_socket_gap) - rear_x); // +59.5 mm when pod_side = +1

// M4 bolt parameters
m4_clear_r    = 2.25;
cbore_r       = 4.75;
cbore_floor_z = base_floor_t + 2.0;  // 3.4 mm
cbore_chamfer = 0.5;
bolt_x_rear   = -19.0 - len_shift;   // -26.2 mm
bolt_x_front  =  19.0 + len_shift;   // +26.2 mm

// Side USB-C cutout (-Y in pod-local coordinates)
usbc_x         = xiao_x;
usbc_z         = xiao_pcb_top_z + 1.6;
usbc_shell_w   = 8.94;
usbc_shell_d   = 7.35;
usbc_shell_h   = 3.20;
usbc_in_w      = 10.5;
usbc_in_top_z  = usbc_z + 2.1;
usbc_out_w     = 13.2;
usbc_out_top_z = usbc_z + 2.8;
usbc_out_r     = 2.0;

// Reset & LED positions
reset_dx         = 8.9 - 3.2;
reset_y          = -10.5 + 1.9;
reset_x          = xiao_x + reset_dx;
reset_btn_top_z  = xiao_pcb_top_z + 1.3;
reset_tube_gap   = 0.40;
reset_tube_bot_z = reset_btn_top_z + reset_tube_gap;
reset_tube_or    = 1.55;
reset_bore_r     = 0.70;
reset_chamfer_h  = 0.45;

led_dx          = 8.9 - 3.0;
led_x           = xiao_x - led_dx;
led_chg_y       = -10.5 + 0.5;
led_rgb_y       = -10.5 + 3.0;
led_y           = -7.90;
led_span_y      = 1.00;
led_waist_r     = 0.75;
led_top_chamf   = 0.40;
led_inner_r     = 1.00;
led_bridge_y    = (led_chg_y + led_rgb_y) / 2;
led_bridge_w    = 0.00;
filament_pipe_r = 0.925;

// Top-face LE logo parameters
logo_x     = -9.5;
logo_y     =  0.0;
logo_w     = 13.0;
logo_h     = 13.5;
logo_depth =  0.40;
logo_rot   =  0;

// =========================================================================
// --- 4. MALLET HEAD MODULES ---
// =========================================================================
module mallet_section_2d(inset = 0) {
    w = mallet_width;
    h = mallet_height;
    c = (edge_chamfer > 0) ? min(edge_chamfer, w / 2 - 0.1, h / 2 - 0.1) : 0;

    offset(delta = -inset) {
        if (c <= 0) {
            square([w, h], center = true);
        } else {
            polygon([
                [ w/2 - c,  h/2    ],
                [ w/2,      h/2 - c],
                [ w/2,     -h/2 + c],
                [ w/2 - c, -h/2    ],
                [-w/2 + c, -h/2    ],
                [-w/2,     -h/2 + c],
                [-w/2,      h/2 - c],
                [-w/2 + c,  h/2    ]
            ]);
        }
    }
}

module mallet_slice(pos_x, inset = 0) {
    translate([pos_x, 0, 0])
        rotate([90, 0, 90])
            linear_extrude(height = 0.02, center = true)
                mallet_section_2d(inset = inset);
}

module rectangular_head_body() {
    fc = (end_face_chamfer > 0)
        ? min(end_face_chamfer, mallet_length / 2 - 0.5, mallet_width / 2 - 0.5, mallet_height / 2 - 0.5)
        : 0;
    half_l = mallet_length / 2;

    if (fc <= 0) {
        rotate([90, 0, 90])
            linear_extrude(height = mallet_length, center = true)
                mallet_section_2d(inset = 0);
    } else {
        hull() {
            mallet_slice(-(half_l - 0.01), inset = fc);
            mallet_slice(-(half_l - fc),   inset = 0);
            mallet_slice( (half_l - fc),   inset = 0);
            mallet_slice( (half_l - 0.01), inset = fc);
        }
    }
}

module shaft_socket_cutouts() {
    translate([0, 0, top_z - socket_depth])
        cylinder(h = socket_depth + 0.1, r = socket_radius, $fn = socket_fn);

    if (include_bottom_countersink) {
        cylinder(h = mallet_height + 1.0, r = bottom_bore_r, center = true, $fn = max(12, socket_fn / 2));

        translate([0, 0, foot_z - 0.1])
            cylinder(h = csink_depth + 0.1, r = csink_r, $fn = socket_fn);

        translate([0, 0, foot_z - 0.1])
            cylinder(h = bottom_bevel + 0.1, r1 = csink_r + bottom_bevel, r2 = csink_r, $fn = socket_fn);
    }
}

module pod_mounting_holes() {
    translate([pod_origin_x, 0, top_z])
        rotate([0, 0, pod_rot_z])
            for (bx = [bolt_x_rear, bolt_x_front]) {
                translate([bx, 0, -10.0])
                    cylinder(h = 10.5, r = 1.65, $fn = detail_fn);
            }
}

module simple_rectangular_mallet() {
    core_len = mallet_length - 2 * end_face_thickness;

    color(mallet_body_color)
    difference() {
        intersection() {
            rectangular_head_body();
            cube([core_len, mallet_width + 2.0, mallet_height + 2.0], center = true);
        }
        if (include_shaft_socket) {
            shaft_socket_cutouts();
        }
        if (show_telemetry_pod && include_pod_bolt_holes) {
            pod_mounting_holes();
        }
    }

    color(end_face_color)
    for (sx = [-1, 1]) {
        intersection() {
            rectangular_head_body();
            translate([sx * (mallet_length / 2 - end_face_thickness / 2), 0, 0])
                cube([end_face_thickness, mallet_width + 2.0, mallet_height + 2.0], center = true);
        }
    }
}

// =========================================================================
// --- 5. SHARED POD GEOMETRY HELPERS (LOW-POLY PARAMETERIZED) ---
// =========================================================================
module rounded_rect(l, w, h, r) {
    hull() {
        for (x = [-l/2 + r, l/2 - r])
            for (y = [-w/2 + r, w/2 - r])
                translate([x, y, 0])
                    cylinder(r = r, h = h, center = true, $fn = corner_fn);
    }
}

module rounded_rect_slice(l, w, r, z) {
    translate([0, 0, z])
        rounded_rect(l, w, 0.02, r);
}

module leveledge_logo_2d(w = logo_w, h = logo_h) {
    t        = h / 6.0;
    r        = t / 2.0;
    xL       = -w / 2;
    xR       =  w / 2;
    yB       = -h / 2;
    yT       =  h / 2;
    pill_gap = 1.15 * t;
    pill_x0  = xL + t + pill_gap + r;
    pill_x1  = xR - r;

    union() {
        hull() {
            translate([xL + r, yB + r]) circle(r = r, $fn = logo_fn);
            translate([xL + r, yT - r]) circle(r = r, $fn = logo_fn);
        }
        hull() {
            translate([xL + r, yB + r]) circle(r = r, $fn = logo_fn);
            translate([xR - r, yB + r]) circle(r = r, $fn = logo_fn);
        }
        hull() {
            translate([pill_x0, yT - r]) circle(r = r, $fn = logo_fn);
            translate([pill_x1, yT - r]) circle(r = r, $fn = logo_fn);
        }
        hull() {
            translate([pill_x0, 0]) circle(r = r, $fn = logo_fn);
            translate([pill_x1, 0]) circle(r = r, $fn = logo_fn);
        }
    }
}

module pod_footprint_2d() {
    hull() {
        for (sy = [-1, 1])
            translate([rear_x + base_r, sy * (pod_w/2 - base_r)])
                circle(r = base_r, $fn = corner_fn);
        for (sy = [-1, 1])
            translate([shoulder_x, sy * (pod_w/2 - sh_r)])
                circle(r = sh_r, $fn = corner_fn);
        translate([tip_x - tip_r, 0])
            circle(r = tip_r, $fn = corner_fn);
    }
}

module pod_profile_slice(z, inset) {
    translate([0, 0, z])
        linear_extrude(height = 0.02)
            offset(delta = -inset)
                pod_footprint_2d();
}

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

// =========================================================================
// --- 6. OPTION 1: SOLID EXTERIOR POD SHELL (ULTRA-LIGHTWEIGHT STL) ---
// =========================================================================
module m4_bolt_head_only() {
    color("#B8C0C8", 1.0) {
        // Visible DIN 125 washer seated at cbore_floor_z (no hidden shank)
        translate([0, 0, cbore_floor_z - 0.02])
            cylinder(h = 0.84, r = 4.5, $fn = detail_fn);
        // Visible DIN 912 socket cap head flush at Z = pod_h (8.2 mm)
        translate([0, 0, cbore_floor_z + 0.78])
            difference() {
                cylinder(h = 4.02, r = 3.5, $fn = detail_fn);
                translate([0, 0, 1.52])
                    cylinder(h = 3.0, r = 1.73, $fn = 6);
            }
    }
}

module telemetry_pod_solid_shell() {
    // Watertight solid exterior shell — zero hidden cavities, lips, posts, or electronics
    color(lid_color, pod_alpha)
    difference() {
        union() {
            pod_outer_envelope(z_start = 0);

            if (logo_mode == "embossed") {
                translate([logo_x, logo_y, pod_h - 0.05])
                    rotate([0, 0, logo_rot])
                        linear_extrude(height = logo_depth + 0.05)
                            leveledge_logo_2d();
            }
        }

        // 1. Visible M4 counterbore pockets & top chamfers (closed floor at cbore_floor_z)
        for (bx = [bolt_x_rear, bolt_x_front]) {
            translate([bx, 0, cbore_floor_z])
                cylinder(h = (pod_h - cbore_floor_z) + 0.5, r = cbore_r, $fn = detail_fn);
            translate([bx, 0, pod_h - cbore_chamfer])
                cylinder(h = cbore_chamfer + 0.1, r1 = cbore_r, r2 = cbore_r + cbore_chamfer + 0.1, $fn = detail_fn);
        }

        // 2. Visible exterior micro-details (shallow closed recesses — no internal hollow)
        if (include_micro_details) {
            // Shallow USB-C port arch on -Y side (leaves solid 1.4 mm lower sill)
            translate([usbc_x, -12.0, 0])
                rotate([90, 0, 0])
                    linear_extrude(height = 3.5)
                        hull() {
                            for (sx = [-1, 1])
                                translate([sx * usbc_out_w / 2, base_floor_t])
                                    square([0.02, 0.02], center = true);
                            for (sx = [-1, 1])
                                translate([sx * (usbc_out_w / 2 - usbc_out_r), usbc_out_top_z - usbc_out_r])
                                    circle(r = usbc_out_r, $fn = max(8, detail_fn - 2));
                        }

            // Shallow top LED window dimple
            translate([led_x, led_y, pod_h - 1.2])
                linear_extrude(height = 1.4)
                    hull() {
                        for (sy = [-led_span_y / 2, led_span_y / 2])
                            translate([0, sy])
                                circle(r = led_waist_r + led_top_chamf, $fn = max(8, detail_fn - 4));
                    }

            // Shallow SIM-pin reset dimple
            translate([reset_x, reset_y, pod_h - 1.5])
                cylinder(h = 1.7, r = reset_bore_r + reset_chamfer_h * 0.5, $fn = max(8, detail_fn - 4));
        }

        // 3. Debossed top-face LE logo
        if (logo_mode == "debossed") {
            translate([logo_x, logo_y, pod_h - logo_depth])
                rotate([0, 0, logo_rot])
                    linear_extrude(height = logo_depth + 0.15)
                        leveledge_logo_2d();
        }
    }

    // Visible bolt heads & washers seated cleanly in counterbores
    if (include_bolt_heads) {
        for (bx = [bolt_x_rear, bolt_x_front]) {
            translate([bx, 0, 0])
                m4_bolt_head_only();
        }
    }
}

// =========================================================================
// --- 7. OPTION 2: FULL FUNCTIONAL POD AT REDUCED RESOLUTION ---
// =========================================================================
module snap_detent_bumps(radial_offset = 0, extra_r = 0) {
    detent_z = base_floor_t + lip_h * 0.55;
    for (dx = [-13.0, 0.0, 13.0]) {
        translate([dx, (lip_outer_w/2 - 0.30 + radial_offset), detent_z])
            hull() {
                translate([-1.2, 0, 0]) sphere(r = 0.65 + extra_r, $fn = 10);
                translate([ 1.2, 0, 0]) sphere(r = 0.65 + extra_r, $fn = 10);
            }
    }
    for (dx = [-13.0, -2.0]) {
        translate([dx, -(lip_outer_w/2 - 0.30 + radial_offset), detent_z])
            hull() {
                translate([-1.2, 0, 0]) sphere(r = 0.65 + extra_r, $fn = 10);
                translate([ 1.2, 0, 0]) sphere(r = 0.65 + extra_r, $fn = 10);
            }
    }
}

module divider_stopper(y_min, y_max) {
    len_y = y_max - y_min;
    cy    = (y_min + y_max) / 2;
    bevel = 0.4;
    union() {
        translate([stopper_x, cy, base_floor_t + (stopper_h - bevel) / 2 - 0.05])
            cube([stopper_t, len_y, (stopper_h - bevel) + 0.1], center = true);
        hull() {
            translate([stopper_x, cy, base_floor_t + stopper_h - bevel])
                cube([stopper_t, len_y, 0.02], center = true);
            translate([stopper_x, cy, base_floor_t + stopper_h])
                cube([stopper_t - 2 * bevel, len_y - 2 * bevel, 0.02], center = true);
        }
    }
}

module telemetry_pod_base_lowres() {
    rail_w         = 1.8;
    left_rail_x    = stopper_x + stopper_t / 2 + rail_w / 2;
    center_ch_ymin = -3.9;
    center_ch_ymax = -0.1;

    color(base_color, pod_alpha)
    difference() {
        union() {
            linear_extrude(height = base_floor_t)
                pod_footprint_2d();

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
                    cube([cavity_l, cavity_w, lip_h + 2.0], center = true);

                translate([usbc_x, -(cavity_w / 2 + lip_t / 2), base_floor_t + lip_h / 2 + 0.25])
                    cube([usbc_in_w, lip_t + 1.2, lip_h + 0.6], center = true);
            }

            if (enable_snap_detents) {
                snap_detent_bumps(radial_offset = 0, extra_r = 0);
            }

            divider_stopper(-10.8, -5.8);
            translate([stopper_x, -11.0, base_floor_t + (lip_h - 0.4) / 2 - 0.05])
                cube([stopper_t, 0.8, (lip_h - 0.4) + 0.1], center = true);
            divider_stopper(0.5, 5.0);

            translate([left_rail_x, (-9.5 + center_ch_ymin) / 2, base_floor_t + xiao_standoff_h / 2 - 0.05])
                cube([rail_w, center_ch_ymin - (-9.5), xiao_standoff_h + 0.05], center = true);
            translate([left_rail_x, (center_ch_ymax + 5.2) / 2, base_floor_t + xiao_standoff_h / 2 - 0.05])
                cube([rail_w, 5.2 - center_ch_ymax, xiao_standoff_h + 0.05], center = true);
            translate([cavity_l / 2 - rail_w / 2, 0, base_floor_t + xiao_standoff_h / 2 - 0.05])
                cube([rail_w, 19.0, xiao_standoff_h + 0.05], center = true);

            for (sy = [-1, 1]) {
                for (nx = [xiao_x - 6.5, xiao_x + 6.5]) {
                    translate([nx, sy * (cavity_w / 2 - 0.175 + 0.05), base_floor_t + (lip_h - 0.2) / 2 - 0.05])
                        cube([1.6, 0.35 + 0.1, (lip_h - 0.2) + 0.05], center = true);
                }
            }
        }

        translate([xiao_x, 2.0, base_floor_t - wire_recess_d / 2 + 0.05])
            rounded_rect(14.0, 13.0, wire_recess_d + 0.1, 1.5);
        translate([-0.10, (center_ch_ymin + center_ch_ymax) / 2, base_floor_t - wire_recess_d / 2 + 0.05])
            rounded_rect(6.2, center_ch_ymax - center_ch_ymin, wire_recess_d + 0.1, 1.0);
        translate([-0.25, 7.3, base_floor_t - wire_recess_d / 2 + 0.05])
            rounded_rect(6.5, 3.8, wire_recess_d + 0.1, 1.2);

        for (bx = [bolt_x_rear, bolt_x_front]) {
            translate([bx, 0, -0.5])
                cylinder(h = base_floor_t + 1.0, r = m4_clear_r, $fn = detail_fn);
        }
    }
}

module top_reset_guide_tube_outer_lowres() {
    tube_h          = cavity_ceil_z - reset_tube_bot_z;
    usbc_clear_x    = xiao_x + usbc_shell_w / 2 + 0.15;
    usbc_clear_topz = xiao_pcb_top_z + usbc_shell_h + 0.25;

    difference() {
        translate([reset_x, reset_y, reset_tube_bot_z])
            cylinder(h = tube_h + 0.25, r = reset_tube_or, $fn = detail_fn);

        translate([usbc_clear_x - 3.0, reset_y, (reset_tube_bot_z - 0.5 + usbc_clear_topz) / 2])
            cube([6.0, 8.0, (usbc_clear_topz - (reset_tube_bot_z - 0.5))], center = true);
    }
}

module top_reset_tube_bore_cutter_lowres() {
    bore_h = pod_h - reset_tube_bot_z;
    translate([reset_x, reset_y, reset_tube_bot_z - 0.2])
        cylinder(h = bore_h + 0.5, r = reset_bore_r, $fn = max(8, detail_fn - 2));
    translate([reset_x, reset_y, pod_h - reset_chamfer_h])
        cylinder(h = reset_chamfer_h + 0.15, r1 = reset_bore_r, r2 = reset_bore_r + reset_chamfer_h + 0.15, $fn = max(8, detail_fn - 2));
}

module top_led_port_cutter_lowres() {
    if (led_mode == "filament_pipe") {
        for (ly = [led_rgb_y, led_chg_y]) {
            translate([led_x, ly, cavity_ceil_z - 0.1])
                cylinder(h = lid_roof_t + 0.3, r = filament_pipe_r, $fn = detail_fn);
        }
    } else {
        waist_z = pod_h - led_top_chamf;
        difference() {
            translate([led_x, led_y, 0])
            union() {
                hull() {
                    for (sy = [-led_span_y / 2, led_span_y / 2]) {
                        translate([0, sy, cavity_ceil_z - 0.12])
                            cylinder(h = 0.04, r = led_inner_r, $fn = max(8, detail_fn - 2));
                        translate([0, sy, waist_z])
                            cylinder(h = 0.04, r = led_waist_r, $fn = max(8, detail_fn - 2));
                    }
                }
                hull() {
                    for (sy = [-led_span_y / 2, led_span_y / 2]) {
                        translate([0, sy, waist_z - 0.02])
                            cylinder(h = 0.04, r = led_waist_r, $fn = max(8, detail_fn - 2));
                        translate([0, sy, pod_h + 0.10])
                            cylinder(h = 0.04, r = led_waist_r + led_top_chamf + 0.12, $fn = max(8, detail_fn - 2));
                    }
                }
            }

            if (led_bridge_w > 0) {
                translate([led_x, led_bridge_y, (cavity_ceil_z + pod_h) / 2])
                    cube([4.0, led_bridge_w, lid_roof_t + 0.6], center = true);
            }
        }
    }
}

module usbc_port_cutter_lowres() {
    z_bot = base_floor_t - 0.30;

    translate([usbc_x, -12.90, (z_bot + usbc_in_top_z) / 2])
        cube([usbc_in_w, 4.0, usbc_in_top_z - z_bot], center = true);

    translate([usbc_x, -12.50, 0])
        rotate([90, 0, 0])
            linear_extrude(height = 3.2)
                hull() {
                    for (sx = [-1, 1])
                        translate([sx * usbc_out_w / 2, z_bot])
                            square([0.02, 0.02], center = true);
                    for (sx = [-1, 1])
                        translate([sx * (usbc_out_w / 2 - usbc_out_r), usbc_out_top_z - usbc_out_r])
                            circle(r = usbc_out_r, $fn = max(8, detail_fn - 2));
                }
}

module telemetry_pod_lid_lowres() {
    recess_h      = lip_h + lip_z_clear;
    chamfer_start = base_floor_t + recess_h;
    chamfer_rise  = (recess_inner_w - cavity_w) / 2;
    chamfer_end   = chamfer_start + chamfer_rise;
    clamp_post_h  = (cavity_ceil_z - xiao_pcb_top_z) - 0.30;

    color(lid_color, pod_alpha)
    difference() {
        union() {
            difference() {
                pod_outer_envelope(z_start = base_floor_t);

                translate([0, 0, base_floor_t + recess_h / 2 - 0.05])
                    rounded_rect(recess_inner_l, recess_inner_w, recess_h + 0.1, 2.4 + fit_tol);

                hull() {
                    translate([0, 0, chamfer_start - 0.02])
                        rounded_rect(recess_inner_l, recess_inner_w, 0.04, 2.4 + fit_tol);
                    translate([0, 0, chamfer_end + 0.02])
                        cube([cavity_l, cavity_w, 0.04], center = true);
                }

                translate([0, 0, (chamfer_end + cavity_ceil_z) / 2])
                    cube([cavity_l, cavity_w, (cavity_ceil_z - chamfer_end) + 0.04], center = true);

                if (enable_snap_detents) {
                    snap_detent_bumps(radial_offset = fit_tol, extra_r = 0.08);
                }

                usbc_port_cutter_lowres();
                top_led_port_cutter_lowres();

                for (bx = [bolt_x_rear, bolt_x_front]) {
                    bridge_gap = sacrificial_bridge ? 0.20 : -0.20;
                    translate([bx, 0, base_floor_t - 0.2])
                        cylinder(h = (cbore_floor_z - base_floor_t) - bridge_gap + 0.2, r = m4_clear_r, $fn = detail_fn);

                    translate([bx, 0, cbore_floor_z])
                        cylinder(h = (pod_h - cbore_floor_z) + 0.5, r = cbore_r, $fn = detail_fn);

                    translate([bx, 0, pod_h - cbore_chamfer])
                        cylinder(h = cbore_chamfer + 0.1, r1 = cbore_r, r2 = cbore_r + cbore_chamfer + 0.1, $fn = detail_fn);
                }

                if (enable_lightening_pockets) {
                    for (sy = [-1, 1]) {
                        hull() {
                            translate([-16.2 - len_shift, sy * 9.0, base_floor_t - 0.1])
                                cylinder(h = cavity_h - 1.3, r = 2.0, $fn = 10);
                            translate([-22.0 - len_shift, sy * 9.0, base_floor_t - 0.1])
                                cylinder(h = cavity_h - 1.3, r = 1.8, $fn = 10);
                        }
                    }
                }

                if (logo_mode == "debossed") {
                    translate([logo_x, logo_y, pod_h - logo_depth])
                        rotate([0, 0, logo_rot])
                            linear_extrude(height = logo_depth + 0.15)
                                leveledge_logo_2d();
                }
            }

            if (logo_mode == "embossed") {
                translate([logo_x, logo_y, pod_h - 0.05])
                    rotate([0, 0, logo_rot])
                        linear_extrude(height = logo_depth + 0.05)
                            leveledge_logo_2d();
            }

            for (px = [xiao_x - 7.5, xiao_x + 7.5]) {
                for (py = [-5.2, 4.5]) {
                    translate([px, py, cavity_ceil_z - clamp_post_h])
                        cylinder(h = clamp_post_h + 0.1, r = 1.2, $fn = 10);
                }
            }

            top_reset_guide_tube_outer_lowres();
        }

        top_reset_tube_bore_cutter_lowres();
    }
}

module xiao_nrf52840_dummy_lowres() {
    color("#0055AA", 1.0)
        translate([xiao_x, xiao_y, xiao_bot_z + xiao_pcb_t / 2])
            cube([xiao_l, xiao_w, xiao_pcb_t], center = true);
    color("#B0B8C0", 1.0)
        translate([xiao_x, 2.0, xiao_pcb_top_z + 0.9])
            cube([10.5, 10.0, 1.8], center = true);
    color("silver", 1.0)
        translate([xiao_x, -11.5 + usbc_shell_d / 2, xiao_pcb_top_z + usbc_shell_h / 2])
            cube([usbc_shell_w, usbc_shell_d, usbc_shell_h], center = true);
    color("#CCCCCC", 1.0)
        translate([reset_x, reset_y, xiao_pcb_top_z + 0.5])
            cube([1.6, 2.6, 1.0], center = true);
    color("#333333", 1.0)
        translate([reset_x, reset_y, xiao_pcb_top_z + 1.15])
            cylinder(h = 0.3, r = 0.30, center = true, $fn = 8);
    color("#00FF55", 1.0)
        translate([led_x, led_rgb_y, xiao_pcb_top_z + 0.5])
            cube([1.0, 1.0, 1.0], center = true);
    color("#FF2222", 1.0)
        translate([led_x, led_chg_y, xiao_pcb_top_z + 0.35])
            cube([0.8, 0.8, 0.7], center = true);
}

module lipo_151845_dummy_lowres() {
    color("silver", 1.0)
        translate([lipo_x, -2.0, base_floor_t + 2.1])
            cube([lipo_w_x, 14.0, 4.2], center = true);
    color("#D4A017", 1.0)
        translate([lipo_x, 7.0, base_floor_t + lipo_h_z / 2])
            cube([12.0, 4.0, lipo_h_z], center = true);
}

module m4_bolt_dummy_lowres() {
    shank_len = 12.0;
    color("#B8C0C8", 1.0) {
        translate([0, 0, cbore_floor_z])
            difference() {
                cylinder(h = 0.8, r = 4.5, $fn = detail_fn);
                translate([0, 0, -0.1]) cylinder(h = 1.0, r = 2.15, $fn = detail_fn);
            }
        translate([0, 0, cbore_floor_z - shank_len])
            cylinder(h = shank_len, r = 2.0, $fn = max(8, detail_fn - 2));
        translate([0, 0, cbore_floor_z + 0.8])
            difference() {
                cylinder(h = 4.0, r = 3.5, $fn = detail_fn);
                translate([0, 0, 1.5])
                    cylinder(h = 3.0, r = 1.73, $fn = 6);
            }
    }
}

module telemetry_pod_assembly_lowres(exploded = false) {
    lipo_z = exploded ? 10.0 : 0.0;
    xiao_z = exploded ? 10.0 : 0.0;
    lid_z  = exploded ? 22.0 : 0.0;
    bolt_z = exploded ? 34.0 : 0.0;

    telemetry_pod_base_lowres();

    translate([0, 0, lipo_z])
        lipo_151845_dummy_lowres();

    translate([0, 0, xiao_z])
        xiao_nrf52840_dummy_lowres();

    translate([0, 0, lid_z])
        telemetry_pod_lid_lowres();

    if (include_bolt_heads) {
        for (bx = [bolt_x_rear, bolt_x_front]) {
            translate([bx, 0, bolt_z])
                m4_bolt_dummy_lowres();
        }
    }
}

// =========================================================================
// --- 8. MAIN ASSEMBLY ---
// =========================================================================
simple_rectangular_mallet();

if (show_telemetry_pod) {
    translate([pod_origin_x, 0, top_z])
        rotate([0, 0, pod_rot_z]) {
            if (pod_detail_mode == "solid_shell") {
                telemetry_pod_solid_shell();
            } else {
                telemetry_pod_assembly_lowres(exploded = pod_exploded);
            }
        }
}

echo("======================================================================");
echo(" LIGHTWEIGHT MALLET + TELEMETRY POD v5.6 (", pod_detail_mode, ")");
echo("======================================================================");
echo("Resolution     : top_arc_steps=", top_arc_steps, " | corner_fn=", corner_fn, " | detail_fn=", detail_fn, " | socket_fn=", socket_fn);
echo("Pod Placement  : Thick end X=", pod_origin_x + pod_dir * rear_x, " mm | Arrow tip X=", pod_origin_x + pod_dir * tip_x, " mm");
echo("======================================================================");
