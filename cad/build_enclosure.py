#!/usr/bin/env python3
"""Parametric 3D CAD generator (v2) for the ES3C28P Smart Room AIoT enclosure.

Upgraded for measured real hardware:
  - ES3C28P 2.8" Capacitive Touch board: 50.00 x 86.00 x 10.60 mm (MIC top-right, USB-C bottom-center)
  - Real measured cavity speaker: 41.0 x 28.5 x 11.0 mm (horizontal cradle at lower BackCover, face-down
    directly onto 28-cell honeycomb acoustic grille, wire exit facing SPEAKER JST on Back-LEFT)
  - Dedicated 3.7V LiPo flat pouch battery bay: 52.6 x 34.8 x 11.5 mm (fits 103450 2000mAh 50x34x10 mm,
    803040 1000mAh, 603048 1000mAh; separated by 2.0 mm divider wall from speaker & isolated from wall screw)
  - Isolated upper wall-mount keyhole zone (above battery bay so wall screw can NEVER puncture LiPo!)
  - Sleek 22-deg angled support-free A-frame DeskStand matching the 28.8 mm case depth

Generates `es3c28p_enclosure.json` with 3 printable bodies: FrontBezel, BackCover, DeskStand.
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

SC_SCRIPTS = Path("/home/vuloi/prj/IOT/docs/solidcraft/skills/solidcraft-checking/scripts")
sys.path.insert(0, str(SC_SCRIPTS))
from scb import Script  # noqa: E402


def add_centered_rect(s: Script, sketch: str, w_expr: str, h_expr: str, cx: str, cy: str,
                      r_expr: str | None = None, offset: str | None = None, plane: str = "XY") -> None:
    """Create a fully-constrained axis-aligned rectangle (optionally rounded) via expression corners."""
    params = {"plane": plane, "name": sketch}
    if offset is not None:
        params["offset"] = offset
    s.cmd("sketch.create", **params)
    x0 = f"({cx}) - ({w_expr})/2"
    x1 = f"({cx}) + ({w_expr})/2"
    y0 = f"({cy}) - ({h_expr})/2"
    y1 = f"({cy}) + ({h_expr})/2"
    if r_expr is not None:
        s.cmd("sketch.rectangle.rounded", p0=[x0, y0], p1=[x1, y1], radius=r_expr)
    else:
        s.cmd("sketch.rectangle.two_point", p0=[x0, y0], p1=[x1, y1])
    s.cmd("sketch.finish")


def add_circle_sketch(s: Script, sketch: str, cx: str, cy: str, d_expr: str,
                      offset: str | None = None, approx_c: tuple[float, float] = (0.0, 0.0),
                      approx_d: float = 4.0) -> None:
    """Create a fully-constrained circle on XY at (cx, cy) with diameter d_expr."""
    params = {"plane": "XY", "name": sketch}
    if offset is not None:
        params["offset"] = offset
    s.cmd("sketch.create", **params)
    s.cmd("sketch.circle.center", center=[approx_c[0], approx_c[1]], radius=approx_d / 2.0)
    s.cmd("sketch.dimension", entities=["c1"], type="diameter", value=d_expr)
    if cx == "0":
        s.cmd("sketch.constraint.horizontal_vertical", points=["origin", "c1.center"], mode="vertical")
    else:
        s.cmd("sketch.dimension", entities=["origin", "c1.center"], type="horizontal", value=cx)
    if cy == "0":
        s.cmd("sketch.constraint.horizontal_vertical", points=["origin", "c1.center"], mode="horizontal")
    else:
        s.cmd("sketch.dimension", entities=["origin", "c1.center"], type="vertical", value=cy)
    s.cmd("sketch.finish")


def add_ring_sketch(s: Script, sketch: str, cx: str, cy: str, od_expr: str, id_expr: str,
                    offset: str | None = None, approx_c: tuple[float, float] = (21.0, 39.0),
                    approx_od: float = 6.0, approx_id: float = 3.0) -> None:
    """Create two concentric fully-constrained circles (a ring profile) on XY."""
    params = {"plane": "XY", "name": sketch}
    if offset is not None:
        params["offset"] = offset
    s.cmd("sketch.create", **params)
    s.cmd("sketch.circle.center", center=[approx_c[0], approx_c[1]], radius=approx_od / 2.0)
    s.cmd("sketch.dimension", entities=["c1"], type="diameter", value=od_expr)
    s.cmd("sketch.dimension", entities=["origin", "c1.center"], type="horizontal", value=cx)
    s.cmd("sketch.dimension", entities=["origin", "c1.center"], type="vertical", value=cy)
    s.cmd("sketch.circle.center", center=[approx_c[0], approx_c[1]], radius=approx_id / 2.0)
    s.cmd("sketch.constraint.concentric", a="c1", b="c2")
    s.cmd("sketch.dimension", entities=["c2"], type="diameter", value=id_expr)
    s.cmd("sketch.finish")


def build_script() -> Script:
    s = Script()

    # =========================================================================
    # 1. PARAMETERS (all driving dimensions exposed & editable in SolidCraft)
    # =========================================================================
    # --- ES3C28P PCB & Display (official drawing + verified real board photos) ---
    s.parameter("pcb_w", "50.0 mm", comment="ES3C28P PCB width (fixed 50 mm)")
    s.parameter("pcb_h", "86.0 mm", comment="ES3C28P PCB height (fixed 86 mm)")
    s.parameter("pcb_t", "1.6 mm", comment="ES3C28P PCB thickness (fixed 1.6 mm)")
    s.parameter("glass_h", "4.35 mm", comment="Front glass+LCD stackup above PCB (4.30 mm + 0.05 mm relief)")
    s.parameter("smd_h", "4.7 mm", comment="Max back-side SMD component height (4.70 mm)")
    s.parameter("hole_dx", "42.0 mm", comment="M3 mounting hole horizontal pitch (42.00 mm)")
    s.parameter("hole_dy", "78.0 mm", comment="M3 mounting hole vertical pitch (78.00 mm)")

    # --- Display window & MIC (right-handed XY: Back view = +Z->-Z -> Front-RIGHT = -X) ---
    s.parameter("win_w", "45.2 mm", comment="Screen bezel cutout width (44.0..46.5 mm, clears 43.6 mm VA)")
    s.parameter("win_h", "59.6 mm", comment="Screen bezel cutout height (58.5..61.0 mm, clears 58.05 mm VA)")
    s.parameter("win_cy", "3.02 mm", comment="Screen window vertical center offset (+Y toward MIC edge)")
    s.parameter("win_r", "1.2 mm", comment="Screen cutout inner corner radius")
    s.parameter("mic_x", "15.0 mm", comment="MIC hole X distance from PCB center (Front-RIGHT: X=-15.00 mm)")
    s.parameter("mic_y", "39.0 mm", comment="MIC hole Y from PCB center (+39.00 mm)")
    s.parameter("mic_d", "3.6 mm", comment="MIC front acoustic opening diameter (3.0..4.5 mm)")

    # --- Enclosure walls & clearances ---
    s.parameter("side_clr", "6.2 mm", comment="Internal side clearance left/right of PCB (5.5..8.0 mm, fits SPEAKER & BAT plugs)")
    s.parameter("end_clr_bot", "1.0 mm", comment="Internal clearance below PCB bottom (USB-C side, 0.8..1.6 mm)")
    s.parameter("end_clr_top", "7.0 mm", comment="Internal clearance above PCB top (isolated wall-mount keyhole zone, 6.0..10.0 mm)")
    s.parameter("wall", "2.8 mm", comment="Outer perimeter wall thickness (2.4..3.6 mm)")
    s.parameter("bezel_t", "2.0 mm", comment="Front bezel face thickness (1.6..2.6 mm)")
    s.parameter("back_t", "2.6 mm", comment="Back cover plate thickness (2.2..3.2 mm)")
    s.parameter("corner_r", "6.5 mm", comment="Outer enclosure corner radius (4.5..8.0 mm)")
    s.parameter("lip_h", "1.0 mm", comment="Mating alignment lip height (0.8..1.5 mm)")
    s.parameter("lip_clr", "0.25 mm", comment="Mating lip radial print clearance (0.2..0.4 mm)")

    # --- Real Measured 4028 Speaker (41.0 x 28.5 x 11.0 mm) & LiPo Battery Bay ---
    s.parameter("rear_bay_h", "11.55 mm", comment="Internal height for 11.0 mm speaker & <=10.5 mm LiPo battery (11.0..13.5 mm)")
    s.parameter("air_gap", "2.0 mm", comment="Protective air gap between PCB SMDs and speaker/battery (1.5..4.0 mm)")
    s.parameter("spk_w", "42.0 mm", comment="Horizontal speaker cradle inner width (41.0 mm speaker + 1.0 mm clearance)")
    s.parameter("spk_h", "30.0 mm", comment="Horizontal speaker cradle inner height (28.5 mm speaker + 1.5 mm clearance)")
    s.parameter("spk_cy", "-18.0 mm", comment="Speaker cradle & honeycomb center Y (lower half: -33..-3 mm)")
    s.parameter("bat_w", "52.6 mm", comment="LiPo battery bay inner width (fits 50 mm 103450 / 48 mm 603048 / 40 mm 803040)")
    s.parameter("bat_h", "34.8 mm", comment="LiPo battery bay inner height (fits 34 mm 103450 / 30 mm 803040, Y: -1.0..+33.8)")
    s.parameter("bat_cy", "16.4 mm", comment="LiPo battery bay center Y (upper half, below top M3 bosses & keyhole)")
    s.parameter("rib_t", "2.0 mm", comment="Internal cradle & safety divider rib thickness (1.6..2.6 mm)")
    s.parameter("rib_h", "6.0 mm", comment="Internal cradle retention wall height (4.5..8.0 mm)")

    # --- 28-cell Horizontal Honeycomb Acoustic Grille ---
    s.parameter("hex_d", "3.2 mm", comment="Honeycomb hexagon flat-to-flat size (2.6..3.8 mm)")
    s.parameter("hex_pitch", "4.6 mm", comment="Honeycomb horizontal pitch (hex_d + 1.4 mm web)")
    s.parameter("hex_row2", "7.97 mm", comment="Honeycomb double-row vertical pitch (pitch * sqrt(3))")

    # --- Fasteners (4x M3 x 12 mm screws) ---
    s.parameter("boss_od", "6.0 mm", comment="Front boss & back clamping pillar OD (5.6..6.4 mm)")
    s.parameter("boss_pilot_d", "2.85 mm", comment="M3 self-tapping pilot hole in FrontBezel (2.8..2.95 mm; 4.0 mm for brass insert)")
    s.parameter("m3_clr_d", "3.4 mm", comment="M3 clearance hole in BackCover (3.2..3.6 mm)")
    s.parameter("m3_cb_d", "6.2 mm", comment="M3 socket-head counterbore diameter (6.0..6.5 mm)")
    s.parameter("m3_barrel_od", "8.8 mm", comment="BackCover outer barrel OD around M3 counterbore")
    s.parameter("m3_seat_z", "14.2 mm", comment="Z plane where M3x12 screw head seats (14.2 - 12 = 2.2 mm tip)")

    # --- Ports, Vents & Isolated Wall-Mount Keyhole ---
    s.parameter("usbc_w", "13.6 mm", comment="USB-C cutout width (fits plug overmold)")
    s.parameter("usbc_h", "7.6 mm", comment="USB-C cutout height")
    s.parameter("usbc_cz", "9.6 mm", comment="USB-C center Z from front face")
    s.parameter("sd_y", "7.97 mm", comment="MicroSD card slot center Y (+7.97 mm)")
    s.parameter("sd_w", "15.5 mm", comment="MicroSD cutout width along Y")
    s.parameter("sd_h", "3.4 mm", comment="MicroSD cutout height along Z")
    s.parameter("btn_dx", "11.57 mm", comment="RESET/BOOT button X offset from center")
    s.parameter("btn_y_abs", "39.74 mm", comment="RESET/BOOT button distance below PCB center (43 - 3.26 mm)")
    s.parameter("btn_d", "2.6 mm", comment="RESET/BOOT pinhole diameter")
    s.parameter("kh_y", "40.8 mm", comment="Isolated wall-mount keyhole entry center Y (1.0 mm clear above battery barrier!)")
    s.parameter("kh_head_d", "8.0 mm", comment="Keyhole screw-head entry diameter (7.5..8.6 mm)")
    s.parameter("kh_slot_w", "4.4 mm", comment="Keyhole screw-shaft slot width (4.0..5.0 mm)")
    s.parameter("kh_len", "6.2 mm", comment="Keyhole vertical slide length (top arc reaches +49.2 mm < 50.0 mm wall)")
    s.parameter("vent_w", "6.8 mm", comment="Top vent slot width flanking keyhole")
    s.parameter("vent_h", "2.4 mm", comment="Top vent slot height")
    s.parameter("vent_x", "11.5 mm", comment="Top vent X offset flanking keyhole")
    s.parameter("vent_y", "45.5 mm", comment="Top vent center Y")
    s.parameter("vent_r", "1.0 mm", comment="Top vent corner radius")

    # --- Derived Case Dimensions ---
    s.parameter("inner_w", "pcb_w + 2*side_clr", comment="Derived internal cavity width (62.4 mm)")
    s.parameter("inner_h", "pcb_h + end_clr_bot + end_clr_top", comment="Derived internal cavity height (93.0 mm)")
    s.parameter("case_cy", "(end_clr_top - end_clr_bot)/2", comment="Case Y center offset (+2.5 mm, makes front bezel top/bottom balanced)")
    s.parameter("case_w", "inner_w + 2*wall", comment="Derived outer case width (68.0 mm)")
    s.parameter("case_h", "inner_h + 2*wall", comment="Derived outer case height (98.6 mm)")
    s.parameter("pcb_front_z", "bezel_t + glass_h", comment="Z of PCB front face (6.35 mm)")
    s.parameter("pcb_back_z", "pcb_front_z + pcb_t", comment="Z of PCB back face (7.95 mm)")
    s.parameter("split_z", "7.5 mm", comment="Outer split seam Z between FrontBezel and BackCover")
    s.parameter("back_inner_z", "pcb_back_z + smd_h + air_gap + rear_bay_h", comment="Inner Z of BackCover plate (26.2 mm)")
    s.parameter("case_d", "back_inner_z + back_t", comment="Total outer case depth (28.8 mm)")

    # --- Desk Stand Parameters (22-deg tilted A-frame, placed at X = stand_x0 beside case) ---
    s.parameter("stand_x0", "110.0 mm", comment="DeskStand layout X offset beside main case")
    s.parameter("stand_clr", "0.4 mm", comment="Per-side cradle clearance for smooth slide-in (0.3..0.6 mm)")
    s.parameter("stand_cheek", "3.2 mm", comment="DeskStand side cheek wall thickness (2.8..4.0 mm)")
    s.parameter("stand_arch_w", "40.0 mm", comment="Central open bay width for USB-C cable & 28-cell speaker honeycomb (36..44 mm)")
    s.parameter("stand_base_t", "5.5 mm", comment="DeskStand solid base plate thickness (4.5..7.0 mm)")
    s.parameter("stand_w", "case_w + 2*stand_clr + 2*stand_cheek", comment="Total DeskStand width (75.2 mm)")

    for fav in ("rear_bay_h", "bat_w", "bat_h", "spk_w", "spk_h", "boss_pilot_d", "stand_clr"):
        s.cmd("parameters.favorite", name=fav, favorite=True)

    # =========================================================================
    # 2. BODY 1: FRONT BEZEL (Z = 0.0 .. 7.5 mm, inner lip to 8.5 mm)
    # =========================================================================
    add_centered_rect(s, "FB_OuterSk", "case_w", "case_h", "0", "case_cy", r_expr="corner_r")
    s.cmd("solid.extrude", sketch="FB_OuterSk", distance="split_z", operation="new",
          name="FB_Outer", body_name="FrontBezel")

    add_centered_rect(s, "FB_CavSk", "inner_w", "inner_h", "0", "case_cy",
                      r_expr="corner_r - wall", offset="bezel_t")
    s.cmd("solid.extrude", sketch="FB_CavSk", distance="split_z - bezel_t + 1.0",
          operation="cut", targets=["FrontBezel"], name="FB_Cavity")

    s.cmd("sketch.create", plane="XY", name="FB_LipSk", offset="split_z")
    s.cmd("sketch.rectangle.rounded",
          p0=["-(inner_w/2 + wall/2 - lip_clr)", "case_cy - (inner_h/2 + wall/2 - lip_clr)"],
          p1=["(inner_w/2 + wall/2 - lip_clr)", "case_cy + (inner_h/2 + wall/2 - lip_clr)"],
          radius="corner_r - wall/2 - lip_clr")
    s.cmd("sketch.rectangle.rounded",
          p0=["-inner_w/2", "case_cy - inner_h/2"],
          p1=["inner_w/2", "case_cy + inner_h/2"],
          radius="corner_r - wall")
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="FB_LipSk", distance="lip_h",
          operation="join", targets=["FrontBezel"], name="FB_Lip")

    add_centered_rect(s, "FB_WinSk", "win_w", "win_h", "0", "win_cy",
                      r_expr="win_r", offset="-0.5")
    s.cmd("solid.extrude", sketch="FB_WinSk", distance="bezel_t + 1.0",
          operation="cut", targets=["FrontBezel"], name="FB_ScreenCut")

    s.cmd("solid.chamfer", edges=[[0.0, 3.02 + 59.6 / 2.0, 0.0]], distance="1.0",
          body="FrontBezel", tangent_chain=True, name="FB_WinChamfer")
    # Outer top edge Y = case_cy + case_h/2 = 3.0 + 49.8 = 52.8 mm
    s.cmd("solid.chamfer", edges=[[0.0, 52.8, 0.0]], distance="1.0",
          body="FrontBezel", tangent_chain=True, name="FB_EdgeChamfer")

    # MIC hole: Front-RIGHT = Back-LEFT -> X = -15.00 mm, Y = +39.00 mm
    add_circle_sketch(s, "FB_MicSk", "mic_x", "mic_y", "mic_d",
                      offset="-0.5", approx_c=(-15.0, 39.0), approx_d=3.6)
    s.cmd("solid.extrude", sketch="FB_MicSk", distance="bezel_t + 1.0",
          operation="cut", targets=["FrontBezel"], name="FB_MicHole")
    s.cmd("solid.chamfer", edges=[[-15.0, 39.0 + 1.8, 0.0]], distance="0.5",
          body="FrontBezel", tangent_chain=True, name="FB_MicChamfer")

    # Bottom USB-C notch (bottom outer wall at Y = case_cy - case_h/2 = -46.8 mm)
    s.cmd("sketch.create", plane="XZ", name="FB_UsbcSk", offset="case_cy - case_h/2 - 1.0")
    s.cmd("sketch.rectangle.two_point",
          p0=["-usbc_w/2", "-(split_z + lip_h + 1.0)"],
          p1=["usbc_w/2", "-(usbc_cz - usbc_h/2)"])
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="FB_UsbcSk", distance="wall + 2.0",
          operation="cut", targets=["FrontBezel"], name="FB_UsbcNotch")

    # MicroSD lip notch at Back-RIGHT / Front-LEFT edge (+X wall)
    s.cmd("sketch.create", plane="YZ", name="FB_SdLipSk", offset="case_w/2 + 1.0")
    s.cmd("sketch.rectangle.two_point",
          p0=["sd_y - sd_w/2", "split_z - 0.1"],
          p1=["sd_y + sd_w/2", "split_z + lip_h + 1.0"])
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="FB_SdLipSk", distance="wall + 2.0",
          direction="negative", operation="cut", targets=["FrontBezel"], name="FB_SdLipNotch")

    # 4x M3 Bosses on FrontBezel at (±21.0, ±39.0)
    add_ring_sketch(s, "FB_BossRingSk", "hole_dx/2", "hole_dy/2", "boss_od", "boss_pilot_d",
                    offset="bezel_t", approx_c=(21.0, 39.0), approx_od=6.0, approx_id=2.85)
    s.cmd("solid.extrude", sketch="FB_BossRingSk", distance="glass_h",
          operation="join", targets=["FrontBezel"], name="FB_Boss1")
    add_circle_sketch(s, "FB_PilotSk", "hole_dx/2", "hole_dy/2", "boss_pilot_d",
                      offset="1.2", approx_c=(21.0, 39.0), approx_d=2.85)
    s.cmd("solid.extrude", sketch="FB_PilotSk", distance="bezel_t - 1.0",
          operation="cut", targets=["FrontBezel"], name="FB_Pilot1")
    s.cmd("solid.pattern.rectangular", features=["FB_Boss1", "FB_Pilot1"],
          dir1=[-1, 0, 0], count1=2, spacing1="hole_dx",
          dir2=[0, -1, 0], count2=2, spacing2="hole_dy", name="FB_Bosses")

    # =========================================================================
    # 3. BODY 2: BACK COVER (Z = 7.5 .. 28.8 mm)
    # =========================================================================
    add_centered_rect(s, "BC_OuterSk", "case_w", "case_h", "0", "case_cy",
                      r_expr="corner_r", offset="split_z")
    s.cmd("solid.extrude", sketch="BC_OuterSk", distance="case_d - split_z",
          operation="new", name="BC_Outer", body_name="BackCover")

    add_centered_rect(s, "BC_CavSk", "inner_w", "inner_h", "0", "case_cy",
                      r_expr="corner_r - wall", offset="split_z - 0.5")
    s.cmd("solid.extrude", sketch="BC_CavSk", distance="back_inner_z - split_z + 0.5",
          operation="cut", targets=["BackCover"], name="BC_Cavity")

    add_centered_rect(s, "BC_RabSk", "inner_w + wall", "inner_h + wall", "0", "case_cy",
                      r_expr="corner_r - wall/2", offset="split_z - 0.2")
    s.cmd("solid.extrude", sketch="BC_RabSk", distance="lip_h + 0.4",
          operation="cut", targets=["BackCover"], name="BC_Rabbet")

    s.cmd("solid.chamfer", edges=[[0.0, 52.8, 28.8]], distance="1.0",
          body="BackCover", tangent_chain=True, name="BC_EdgeChamfer")

    # 3a. 4x M3 Counterbored Screw Bosses & Clamping Standoffs at (±21.0, ±39.0)
    add_circle_sketch(s, "BC_BarrelSk", "hole_dx/2", "hole_dy/2", "m3_barrel_od",
                      offset="m3_seat_z - 1.4", approx_c=(21.0, 39.0), approx_d=8.8)
    s.cmd("solid.extrude", sketch="BC_BarrelSk", distance="back_inner_z - m3_seat_z + 1.9",
          operation="join", targets=["BackCover"], name="BC_Barrel1")

    add_circle_sketch(s, "BC_StandSk", "hole_dx/2", "hole_dy/2", "boss_od",
                      offset="pcb_back_z", approx_c=(21.0, 39.0), approx_d=6.0)
    s.cmd("solid.extrude", sketch="BC_StandSk", distance="m3_seat_z - 1.0 - pcb_back_z",
          operation="join", targets=["BackCover"], name="BC_Standoff1")

    add_circle_sketch(s, "BC_M3ClrSk", "hole_dx/2", "hole_dy/2", "m3_clr_d",
                      offset="pcb_back_z - 0.5", approx_c=(21.0, 39.0), approx_d=3.4)
    s.cmd("solid.extrude", sketch="BC_M3ClrSk", distance="m3_seat_z - pcb_back_z + 1.0",
          operation="cut", targets=["BackCover"], name="BC_M3Clr1")

    add_circle_sketch(s, "BC_M3CbSk", "hole_dx/2", "hole_dy/2", "m3_cb_d",
                      offset="m3_seat_z", approx_c=(21.0, 39.0), approx_d=6.2)
    s.cmd("solid.extrude", sketch="BC_M3CbSk", distance="case_d - m3_seat_z + 0.5",
          operation="cut", targets=["BackCover"], name="BC_M3Cb1")

    s.cmd("solid.pattern.rectangular",
          features=["BC_Barrel1", "BC_Standoff1", "BC_M3Clr1", "BC_M3Cb1"],
          dir1=[-1, 0, 0], count1=2, spacing1="hole_dx",
          dir2=[0, -1, 0], count2=2, spacing2="hole_dy", name="BC_M3Bosses")

    # 3b. Molded Horizontal Speaker Cradle (42.0 x 30.0 mm at Y = -18.0, rib_h = 6.0 mm)
    # Concentric rectangle ring: outer (spk_w + 2*rib_t) x (spk_h + 2*rib_t), inner spk_w x spk_h
    s.cmd("sketch.create", plane="XY", name="BC_SpkCradleSk", offset="back_inner_z - rib_h")
    s.cmd("sketch.rectangle.two_point",
          p0=["-(spk_w/2 + rib_t)", "spk_cy - (spk_h/2 + rib_t)"],
          p1=["(spk_w/2 + rib_t)", "spk_cy + (spk_h/2 + rib_t)"])
    s.cmd("sketch.rectangle.two_point",
          p0=["-spk_w/2", "spk_cy - spk_h/2"],
          p1=["spk_w/2", "spk_cy + spk_h/2"])
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="BC_SpkCradleSk", distance="rib_h + 0.5",
          operation="join", targets=["BackCover"], name="BC_SpkCradle")

    # Speaker wire exit notch on Back-LEFT (-X) cradle wall facing SPEAKER JST (-6.65 mm)
    add_centered_rect(s, "BC_SpkWireSk", "rib_t + 3.0 mm", "12.0 mm",
                      "-(spk_w/2 + rib_t/2)", "spk_cy", offset="back_inner_z - rib_h - 0.5")
    s.cmd("solid.extrude", sketch="BC_SpkWireSk", distance="rib_h + 0.5",
          operation="cut", targets=["BackCover"], name="BC_SpkWireNotch")

    # 3c. Molded 3.7V LiPo Battery Bay (52.6 x 34.8 mm at Y = +16.4 -> Y: -1.0..+33.8 mm)
    # Note: Bottom rib at Y=-3.0..-1.0 seamlessly merges with top rib of speaker cradle!
    # Top rib at Y=+33.8..+35.8 acts as solid protective barrier separating battery from wall-mount keyhole!
    s.cmd("sketch.create", plane="XY", name="BC_BatBaySk", offset="back_inner_z - rib_h")
    s.cmd("sketch.rectangle.two_point",
          p0=["-(bat_w/2 + rib_t)", "bat_cy - (bat_h/2 + rib_t)"],
          p1=["(bat_w/2 + rib_t)", "bat_cy + (bat_h/2 + rib_t)"])
    s.cmd("sketch.rectangle.two_point",
          p0=["-bat_w/2", "bat_cy - bat_h/2"],
          p1=["bat_w/2", "bat_cy + bat_h/2"])
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="BC_BatBaySk", distance="rib_h + 0.5",
          operation="join", targets=["BackCover"], name="BC_BatBay")

    # Battery wire exit notch on Back-RIGHT (+X) bay wall leading cleanly down to BAT JST (-19.82 mm)
    add_centered_rect(s, "BC_BatWireSk", "rib_t + 3.0 mm", "12.0 mm",
                      "(bat_w/2 + rib_t/2)", "bat_cy - 8.0 mm", offset="back_inner_z - rib_h - 0.5")
    s.cmd("solid.extrude", sketch="BC_BatWireSk", distance="rib_h + 0.5",
          operation="cut", targets=["BackCover"], name="BC_BatWireNotch")

    # 3d. Bottom USB-C cutout U-notch in BackCover
    s.cmd("sketch.create", plane="XZ", name="BC_UsbcSk", offset="case_cy - case_h/2 - 1.0")
    s.cmd("sketch.rectangle.two_point",
          p0=["-usbc_w/2", "-(usbc_cz + usbc_h/2)"],
          p1=["usbc_w/2", "-(split_z - 0.5)"])
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="BC_UsbcSk", distance="wall + 2.0",
          operation="cut", targets=["BackCover"], name="BC_UsbcCut")

    # 3e. MicroSD card slot U-notch at Back-RIGHT / Front-LEFT (+X wall)
    s.cmd("sketch.create", plane="YZ", name="BC_SdSk", offset="case_w/2 + 1.0")
    s.cmd("sketch.rectangle.two_point",
          p0=["sd_y - sd_w/2", "split_z - 0.5"],
          p1=["sd_y + sd_w/2", "split_z + sd_h"])
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="BC_SdSk", distance="wall + 2.0",
          direction="negative", operation="cut", targets=["BackCover"], name="BC_SdCut")

    # 3f. RESET (-11.57, -39.74) & BOOT (+11.57, -39.74) access pinholes
    add_circle_sketch(s, "BC_ResetSk", "btn_dx", "btn_y_abs", "btn_d",
                      offset="back_inner_z - 0.5", approx_c=(-11.57, -39.74), approx_d=2.6)
    s.cmd("solid.extrude", sketch="BC_ResetSk", distance="back_t + 1.0",
          operation="cut", targets=["BackCover"], name="BC_ResetHole")

    add_circle_sketch(s, "BC_BootSk", "btn_dx", "btn_y_abs", "btn_d",
                      offset="back_inner_z - 0.5", approx_c=(11.57, -39.74), approx_d=2.6)
    s.cmd("solid.extrude", sketch="BC_BootSk", distance="back_t + 1.0",
          operation="cut", targets=["BackCover"], name="BC_BootHole")

    # 3g. Isolated Upper Wall-Mount Keyhole Slot (X=0, Y=+40.8..+47.0, 100% above battery bay!)
    add_circle_sketch(s, "BC_KhEntrySk", "0", "kh_y", "kh_head_d",
                      offset="back_inner_z - 0.5", approx_c=(0.0, 40.8), approx_d=8.0)
    s.cmd("solid.extrude", sketch="BC_KhEntrySk", distance="back_t + 1.0",
          operation="cut", targets=["BackCover"], name="BC_KhEntry")

    add_centered_rect(s, "BC_KhSlotSk", "kh_slot_w", "kh_len", "0", "kh_y + kh_len/2",
                      offset="back_inner_z - 0.5")
    s.cmd("solid.extrude", sketch="BC_KhSlotSk", distance="back_t + 1.0",
          operation="cut", targets=["BackCover"], name="BC_KhSlot")

    add_circle_sketch(s, "BC_KhTopSk", "0", "kh_y + kh_len", "kh_slot_w",
                      offset="back_inner_z - 0.5", approx_c=(0.0, 47.0), approx_d=4.4)
    s.cmd("solid.extrude", sketch="BC_KhTopSk", distance="back_t + 1.0",
          operation="cut", targets=["BackCover"], name="BC_KhTop")

    # 3h. Twin upper thermal vents flanking keyhole (X = ±11.5, Y = +44.5)
    add_centered_rect(s, "BC_VentLSk", "vent_w", "vent_h", "-vent_x", "vent_y",
                      r_expr="vent_r", offset="back_inner_z - 0.5")
    s.cmd("solid.extrude", sketch="BC_VentLSk", distance="back_t + 1.0",
          operation="cut", targets=["BackCover"], name="BC_VentL")

    add_centered_rect(s, "BC_VentRSk", "vent_w", "vent_h", "vent_x", "vent_y",
                      r_expr="vent_r", offset="back_inner_z - 0.5")
    s.cmd("solid.extrude", sketch="BC_VentRSk", distance="back_t + 1.0",
          operation="cut", targets=["BackCover"], name="BC_VentR")

    # 3i. 28-cell Horizontal Honeycomb Acoustic Grille centered directly under oval 4028 cone (0, -18.0)
    # Lattice A: 6 cols x 3 rows (18 cells) starting at (-2.5*4.6, -18.0 - 7.97) = (-11.5, -25.97)
    s.hexagon("BC_HexASk", across_flats="hex_d", at=(-11.5, -25.97),
              x="2.5*hex_pitch", y="hex_row2 - spk_cy",
              offset="back_inner_z - 0.5", approx=3.2)
    s.cmd("solid.extrude", sketch="BC_HexASk", distance="back_t + 1.0",
          operation="cut", targets=["BackCover"], name="BC_HexA1")
    s.cmd("solid.pattern.rectangular", features=["BC_HexA1"],
          dir1=[1, 0, 0], count1=6, spacing1="hex_pitch",
          dir2=[0, 1, 0], count2=3, spacing2="hex_row2", name="BC_HoneycombA")

    # Lattice B: 5 cols x 2 rows (10 interleaved cells) starting at (-2.0*4.6, -18.0 - 0.5*7.97) = (-9.2, -21.985)
    s.hexagon("BC_HexBSk", across_flats="hex_d", at=(-9.2, -21.985),
              x="2.0*hex_pitch", y="0.5*hex_row2 - spk_cy",
              offset="back_inner_z - 0.5", approx=3.2)
    s.cmd("solid.extrude", sketch="BC_HexBSk", distance="back_t + 1.0",
          operation="cut", targets=["BackCover"], name="BC_HexB1")
    s.cmd("solid.pattern.rectangular", features=["BC_HexB1"],
          dir1=[1, 0, 0], count1=5, spacing1="hex_pitch",
          dir2=[0, 1, 0], count2=2, spacing2="hex_row2", name="BC_HoneycombB")

    # =========================================================================
    # 4. BODY 3: DESK STAND (Sleek 22-deg A-frame dock for 28.8 mm deep case)
    # =========================================================================
    # Tilt = 22 deg back from vertical (68 deg from desk surface)
    #   Cradle pocket depth = case_d (28.8) + 0.8 = 29.6 mm (smooth slip fit!)
    #   Bottom-front of case sits at P0 = (-22.0, 41.0) -> 41 mm vertical USB-C room!
    tilt = math.radians(22.0)
    ux, uz = math.sin(tilt), math.cos(tilt)
    vx, vz = math.cos(tilt), -math.sin(tilt)
    slot_d = 29.6

    p0 = (-22.0, 41.0)                                # Case front-bottom corner
    p1 = (p0[0] + slot_d * vx, p0[1] + slot_d * vz)   # Case back-bottom corner (+5.44, 29.91)
    f_lip_in = (p0[0] + 10.0 * ux, p0[1] + 10.0 * uz) # Front lip top inside (-18.25, 50.27)
    f_lip_out = (f_lip_in[0] - 4.2 * vx, f_lip_in[1] - 4.2 * vz)  # (-22.15, 51.85)
    b_top_in = (p1[0] + 64.0 * ux, p1[1] + 64.0 * uz) # Back rest top inside (+29.42, 89.25)
    b_top_out = (b_top_in[0] + 7.5 * vx, b_top_in[1] + 7.5 * vz)  # (+36.37, 86.44)

    stand_profile = [
        [-30.0, 0.0],
        [50.0, 0.0],
        [round(b_top_out[0], 3), round(b_top_out[1], 3)],
        [round(b_top_in[0], 3), round(b_top_in[1], 3)],
        [round(p1[0], 3), round(p1[1], 3)],
        [round(p0[0], 3), round(p0[1], 3)],
        [round(f_lip_in[0], 3), round(f_lip_in[1], 3)],
        [round(f_lip_out[0], 3), round(f_lip_out[1], 3)],
    ]

    s.cmd("sketch.create", plane="YZ", name="DS_ProfSk", offset="stand_x0")
    s.cmd("sketch.line", points=stand_profile, closed=True)
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="DS_ProfSk", distance="case_w + 2*stand_clr",
          direction="symmetric", operation="new", name="DS_Main", body_name="DeskStand")

    # Open 40 mm central bay above 5.5 mm base plate -> USB-C cable & 28-cell speaker honeycomb 100% open!
    add_centered_rect(s, "DS_ArchSk", "stand_arch_w", "98.0 mm", "stand_x0", "10.0 mm",
                      offset="stand_base_t")
    s.cmd("solid.extrude", sketch="DS_ArchSk", distance="98.0 mm",
          operation="cut", targets=["DeskStand"], name="DS_CenterArch")

    # Side cheek walls staying cleanly BELOW MicroSD slot bottom (47.0 mm up from case bottom!)
    c_front = (p0[0] + 28.0 * ux, p0[1] + 28.0 * uz)
    c_front_out = (c_front[0] - 4.2 * vx, c_front[1] - 4.2 * vz)
    c_back = (p1[0] + 43.0 * ux, p1[1] + 43.0 * uz)
    c_back_out = (c_back[0] + 7.5 * vx, c_back[1] + 7.5 * vz)
    cheek_profile = [
        [-30.0, 0.0],
        [50.0, 0.0],
        [round(c_back_out[0], 3), round(c_back_out[1], 3)],
        [round(c_back[0], 3), round(c_back[1], 3)],
        [round(c_front_out[0], 3), round(c_front_out[1], 3)],
        [round(f_lip_out[0], 3), round(f_lip_out[1], 3)],
    ]
    s.cmd("sketch.create", plane="YZ", name="DS_CheekLSk", offset="stand_x0 - stand_w/2")
    s.cmd("sketch.line", points=cheek_profile, closed=True)
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="DS_CheekLSk", distance="stand_cheek",
          operation="join", targets=["DeskStand"], name="DS_CheekL")

    s.cmd("sketch.create", plane="YZ", name="DS_CheekRSk", offset="stand_x0 + stand_w/2")
    s.cmd("sketch.line", points=cheek_profile, closed=True)
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="DS_CheekRSk", distance="stand_cheek",
          direction="negative", operation="join", targets=["DeskStand"], name="DS_CheekR")

    # Support-free architectural A-frame side cutout (< 45 deg slopes everywhere!)
    window_poly = [
        [-11.0, 8.0],
        [37.0, 8.0],
        [27.0, 56.0],
        [6.0, 21.5],
    ]
    s.cmd("sketch.create", plane="YZ", name="DS_WinSk", offset="stand_x0 - stand_w/2 - 2.0")
    s.cmd("sketch.line", points=window_poly, closed=True)
    s.cmd("sketch.finish")
    s.cmd("solid.extrude", sketch="DS_WinSk", distance="stand_w + 4.0",
          operation="cut", targets=["DeskStand"], name="DS_LegCutout")

    # Smooth outer corner fillets + chamfered cradle lead-in rails
    # Outer X of DeskStand = 110 ± 75.2/2 = 72.4 and 147.6
    # Front slope (-30, 0) -> (-22.15, 51.85): at Z=25, Y = -30 + (25/51.85)*7.85 = -26.22
    # Rear cheek slope (50, 0) -> c_back_out: at Z=30, Y = 50 - (30/c_back_out[1])*(50 - c_back_out[0])
    rear_y_mid = round(50.0 - (30.0 / c_back_out[1]) * (50.0 - c_back_out[0]), 2)
    s.cmd("solid.fillet",
          edges=[[72.4, -26.22, 25.0], [147.6, -26.22, 25.0],
                 [72.4, rear_y_mid, 30.0], [147.6, rear_y_mid, 30.0]],
          radius="3.0 mm", tangent_chain=False, body="DeskStand", name="DS_OuterFillets")
    s.cmd("solid.chamfer",
          edges=[[82.0, round(f_lip_in[0], 3), round(f_lip_in[1], 3)],
                 [138.0, round(f_lip_in[0], 3), round(f_lip_in[1], 3)]],
          distance="1.2 mm", tangent_chain=False, body="DeskStand", name="DS_CradleChamfers")

    # =========================================================================
    # 5. APPEARANCES & 3D PRINT FACES
    # =========================================================================
    s.cmd("appearance.assign", bodies=["FrontBezel"], color="#2b303a")
    s.cmd("appearance.assign", bodies=["BackCover"], color="#3e4656")
    s.cmd("appearance.assign", bodies=["DeskStand"], color="#4f6d8a")

    s.cmd("body.print_face", body="FrontBezel", point=[0.0, -38.0, 0.0])
    s.cmd("body.print_face", body="BackCover", point=[0.0, -36.0, 28.8])
    s.cmd("body.print_face", body="DeskStand", point=[110.0, 10.0, 0.0])

    return s


def main() -> None:
    out_dir = Path(__file__).resolve().parent
    out_json = out_dir / "es3c28p_enclosure.json"
    script = build_script()
    script.save(out_json)
    print(f"Wrote {len(script.commands)} commands to {out_json}")


if __name__ == "__main__":
    main()
