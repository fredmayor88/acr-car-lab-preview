# Setups tab — what the game files hold (Lancia Stratos HF, ACR 0.7)

Analysis notes for the Setups tab. Scripts here are scratch tools, run on a machine with the game
installed; nothing here ships in the site.

## How the files decode

- Assets are IoStore (`.utoc`/`.ucas`, Oodle). `extract.py` reuses acr-setup-engineer's
  `iostore.py` + `ooz_unpack.mjs` (read-only use; nothing there is changed).
- Properties are **unversioned**: the files hold no property names. The schemas come from
  `acr.exe` itself: UE codegen leaves every struct's and class's property table in `.rdata`
  (name, type, offset, order). `reflect.py` dumps all of them (~24,600 lists) to
  `reflect.json`; `udecode.py` decodes any asset with them.
- Schema order is **derived class first, then its parent** (UE's `TFieldIterator`).
- A property equal to its default is not written. Missing ≠ zero: it is the class default.

## Where each thing lives

| What | Asset | Class / struct |
|---|---|---|
| Mass, wheelbase, track, CG, spring K, adjuster ring, static camber, dampers, ARBs, brakes | `Data/Vehicles/LanciaStratosHF/DA_LanciaStratosHF` | car class = wheels/brakes/gears class (`0x149e4c150`) + physics class (`0x1497b1340`), see `decode_car.py` |
| Suspension hardpoints | `DA_LanciaStratosHF_Suspension_Front` / `_Rear` | custom suspension (`0x1497a9fb0`) |
| Tyre width, radius, mass | `Data/Vehicles/Common/Tires/**/DA_Pirelli*` | `TyreCompoundData.Data` = `TyreData` |
| Disc diameter, thickness, effective radius | `Data/Vehicles/Common/Discs/DA_*` | `BrakeDiscData` |
| Setup ranges and default presets | `Data/CarSetups/DA_LanciaStratosHFPresets` | already decoded by acr-setup-engineer |
| Player setups | `%LOCALAPPDATA%\acr\Saved\SaveGames\CarSetupsDataSaveSlot.sav` | GVAS; parser in acr-setup-engineer `scripts/parse_acr_save.py` |

## Stratos numbers (decoded, `stratos/*.json`)

- Mass 822.1 kg · wheelbase 2.180 m · track F 1.423 / R 1.447 m · CgLocation 0.412
- `BaseYFront` −0.183 · `BaseYRear` −0.184 (m): the hubs' height in the body's frame, whose origin is the centre of gravity (acr.exe puts hub i at (±track/2, BaseY, axle z)); so the CG is 183 mm above the wheel centres
- Hub front: spring 65000 N/m, helper 200000 N/m, adjuster ring 0.050, static camber −2.1°
- Hub rear: spring 42500 N/m, helper 20000 N/m, adjuster ring 0.065, static camber −1.9°
- ARB F 3250 / R 2500 N/m · steer lock 598° · brake bias 0.53

Coordinates: metres, relative to the wheel centre; x inboard, y up, z along the car.

**Front — double wishbone.** Upper arm: two rods, inner (0.365, 0.13, 0.124) and (0.365, 0.12, −0.056),
outer ball (0.145, 0.17, −0.011). Lower arm: a body hinged on the car about
(0.4535, −0.0985, 0.317)–(0.4535, −0.1155, −0.033), ball at (0.095, −0.105, 0.0085). Steering rod
(0.32, 0.011, 0.0925) → (0.12, 0.025, 0.115). Coilover car (0.365, 0.125, 0) → lower arm
(0.185, −0.0975, 0). Bump stop gaps 15 mm up / 50 mm down.

**Rear — strut.** Strut top (0.2145, 0.532, 0), sliding on the hub at (0.155, 0.0575, 0). Lower links
(0.3875, −0.13, 0.546) and (0.436, −0.13, 0) → ball (0.135, −0.14, 0.135). Toe link
(0.436, −0.13, 0) → (0.135, −0.14, −0.135). Bump stop gaps 55 mm up / 80 mm down.

**Tyres** (width / radius): tarmac T00 237/296 mm, T03 315/296 mm; gravel G00 203/320 mm;
snow TM00 146/313.5 mm. Every Pirelli in the game is listed by `extract.py` + the TyreData read.

**Discs:** 267 mm (ATE 9.5 mm, APLockheed 28 mm, Brembo 11 mm), Girling 271 × 22 / 271 × 20 mm.

## Open: what the setup values mean physically

- **Toe (m, ±0.001).** Most likely a change of steering-rod length. Through the front geometry, 1 mm
  turns the wheel about 0.5° (steering arm ≈ 0.11 m). The kinematic solve gives the exact figure;
  the sign (in or out) needs one check in game.
- **Adjuster ring (m): settled from acr.exe (see "Suspension code" below).** A spring seat: it adds
  to the spring's compression and nothing else. The stops and the damper do not move with it, so
  the total travel between the stops is the same for every ring; only the split changes.
- `RodLength`, `ToeOut` in the physics data are unset (default) on the Stratos.

## Suspension code (acr.exe, ACR 0.7), read with `xref.py` + capstone

The physics is Kunos' `ksPhysicsAC` (`dmkunosengine/src/ksPhysicsAC/CustomSuspension.cpp`).

- **Config layout** (from the JSON writer at `0x144ec75d0`, keys `mass`, `bumpStop.up/down`,
  `rodLength`, `adjusterRing`, `k`, `helperK`, ...): mass +0x00, bump stop up +0x04, down +0x24,
  rodLength +0x44, adjusterRing +0x48, k +0x4c, helperK +0x50, helperRange +0x54, progressiveK
  +0x58, toeOut +0x5c, staticCamber +0x60, packerRange +0x64, damper slow/fast bump/rebound
  +0x70..+0x7c, thresholds +0x80/+0x84. In the suspension object it sits at +0x7d8.
- **Spring** (`CustomSuspension::step`, `0x144ee4f80`, at `0x144ee56db`):
  `x = (restLength - length) + rodLength + adjusterRing`, `length` the distance between the
  spring's two points now; `F = (k + progressiveK * x * c) * x` for `x > 0`, nothing otherwise (a
  spring never pulls); past `packerRange` a stiff packer adds on. `restLength` (+0x650) is set at
  init (`0x144ee3120`) to the distance between the spring's points at the design position (all
  points shifted by one vector, so the distance is the design one). So the free length is the
  design length + rodLength, and the ring is the compression at the design position.
- **Damper length** (same function): `(restLength - length) + rodLength` when it shares the spring's
  line, else its own rest length (+0x658) minus its length. No adjusterRing.
- **Stops** (init `0x144ee2673`, step calls `0x144ee67f0` with "[CustSusp] bumpstop up/down"): for
  a stop on the damper, the anchor is placed so the gap to contact is `gap + rodLength` (plus the
  rubber's length) from the design damper length. No adjusterRing.
- **Anti-roll bar** (`0x144eb80b0`, "[Car] anti roll"): the two hubs' heights in the body frame,
  `F = K * (y2 - y1)` along the body's up axis on one hub, the opposite on the other, the reactions
  on the body. At the wheel, no lever ratio.
- Consequence for the page: its spring calibration (car at the design position on the default
  setup) puts the free length 14.5 mm (front) / 18.5 mm (rear) short of the game's; with the game's
  the default Stratos sits about 25 mm (front) / 19 mm (rear) higher.

## Ride height and the floor (the car's Blueprint, `BC_LanciaStratosHF`)

- The car actor class (`ride_pickup_f_reference`, `ride_pickup_r_reference`,
  `p_box_colliders_manager`, `graphic_offset`) points at components of the Blueprint:
  `RidePickupPointF/R` (scene components) and `CentralBox`, `HoodBox`, `BootBox` (box colliders),
  in cm, Y forward, Z up, relative to the Blueprint's root.
- `graphic_offset` (class defaults) = (0, 19.3, -48.85) cm: the root sits 48.85 cm below the physics
  body's origin, i.e. about at the ground (the origin is 0.183 m above the wheel centres).
- The physics copies the pickup heights into its config (`ridePickupPointHeightF/R`, +0xc8/+0xcc)
  and a state pair `ridePickupPoint[2]` = (0, height, 0) (`0x144eb3e90`); the aero (`DownForce::step`)
  reads ride heights from them. Where along the car it measures them is not traced; the page uses the
  axles.
- In the body frame: pickup front y = -0.402 m, rear -0.367 m; floor (lowest box bottom, central and
  hood boxes, within 0.6 mm) y = -0.373 m. `tools/build_setups_data.py` reads all of it into
  `setups-data/<car>.json` `body`.

## Static camber (acr.exe)

- `0x144ee10d0` (wheel transform) and `0x144ee12b0` (wheel rotation, as a quaternion) read the wheel's
  `staticCamber` (config +0x60, suspension object `car + index * 0xe0 + 0x838`), times
  -pi/180 (`0x14950b964`), sign flipped for odd wheel indices, as a rotation about the car's
  forward axis (0, 0, 1), and multiply it onto the hub body's current orientation.
- The hub bodies start square to the car (the set-up only translates the points, `0x144ee3120`).
  So the setting is the camber at the design position; the suspension's rotation of the hub
  (camber gain) adds to it, and the setting does not change the geometry. The page's "camber at
  ride height" (setting + the kinematic change from the design position) is the game's.

## Toe (acr.exe)

- Setup apply (`0x144efe67d`), per wheel i, copies the physics setup into the wheel's config
  unchanged: rodLength <- setup +0x38, adjusterRing <- +0x48, k <- "wheelRate" +0x28, dampers,
  staticCamber <- camber +0x1b8, toeOut <- toe +0x1c8.
- `CustomSuspension::setSteerLengthOffset` (`0x144ee4420`) hands the steering rod joint (method
  +0xc0 of the table at `0x149785708`, `0x144f28af0`) its anchors (the inner one moved sideways by
  the steering) and its length: `design length + toeOut * s`, with `s = -sign(rod outer end z)`
  (the joint's attachment_outside z, +0x90; z forward from the wheel centre).
- Stratos: front rod ahead of the wheel (z +0.115) -> s = -1, rear rod behind (z -0.135) -> s = +1.
  Through the game's geometry (the page's solver, x inboard): +0.001 m Toe = front rod 1 mm shorter
  -> 0.49 deg toe-in per wheel; rear rod 1 mm longer -> 0.23 deg toe-in. So in the physics a
  positive Toe is toe-IN on both axles; the sign trick makes that hold whether the rod is ahead of
  or behind the wheel.
- Confirmed end to end (2026-11-30): with the Tarmac default and Front Toe -0.001 on the setup
  screen, the running game's memory holds toeOut = -0.00100 in both front configs (and toe-out is
  what shows and what the car does). So the screen's value reaches the physics unchanged and, in
  ACR 0.7, a positive Toe is toe-in. The setup engineer's rule (positive = toe-out, "inverted",
  added 2026-08-13) does not hold for this version; the page now uses the game's formula.

## The car at rest in the running game (2026-11-30, Tarmac default, Front Toe -0.001)

- Car object: `totalMassCache` +0x2ed8 = 1036.9 kg (data `MassKG` 822.1, fuel 46 L x 0.74 kg/L =
  34.0 kg at `fuelTankPos` (0, 0.1115, -0.507) = the Blueprint's FuelTank, `ballastKG` 0; the
  other 180.8 kg presumably driver and co-driver). Fuel block in the config at +0x98.
- Standing still (handbrake, slight uphill), every spring sits within half a millimetre of its
  design length on average (front -0.35, rear +0.3 mm; a +-5 mm diagonal from the road), i.e.
  x = ring: the car rests at the design position on its default setup. That needs 922 kg sprung,
  41.4 % front (the cgLocation split); 1036.9 kg less the 164.8 kg of hubs is 872 kg, so ~50 kg
  are unaccounted (motion ratio 5 % lower in the game, or mass counted differently: the body is
  two ODE bodies joined by the flex spring).
- The page takes each corner's sprung load as what the default spring and ring push with at the
  design position, which reproduces the measured rest.
- Crew: the driver's eyes = the first-person camera (Blueprint, camera RelativeLocation, property
  36): (0.249, 0.426, -0.063) m in the body frame, on the left (LHD). No co-driver position in the
  Blueprint (crew are placed by their animations); the page mirrors the driver.

## Every car's hub data (2026-12-01, `all_cars.mjs`)

All 20 car assets (`Data/Vehicles/<folder>/DA_<Car>`), ACR 0.7.

- Each car's hub data holds one spring and one adjuster ring per axle. On every car with a Spring
  Stiffness setting (17 of them) these are its **Tarmac default** setup's values, except the Alpine
  A110 and the Fiat 131 Abarth, where they are the **Gravel default**'s. (Fulvia and Mini: a ring
  setting only, the Tarmac default's. Alfa GTA: neither setting.) On the Stratos these are the
  values the running game rests at the design position with; whether that holds on the other cars
  is not measured.
- `spring x ring` of those values is the force the spring carries at the design position: Stratos
  3250 N front, 2762 N rear.
- No car has a rod length, a packer range or a helper range (0 or unset everywhere): the helper
  spring and the packer are unused. Only the Mini has a rising-rate term (`ProgressiveK` 15e6 on
  a 550000 N/m spring).
- Bump stop gap at the damper, front: Stratos 15 mm; on the eleven other cars whose suspension
  assets sit at the usual path, 40 to 110 mm (A110 40, Xsara 40, Delta 60, S4 60, Impreza 60,
  Quattro 65, Fulvia 65, 131 70, 037 80, 208 110, 306 110).

## Numbers handed to the setup engineer skill (2026-12-01)

The skill (acr-setup-engineer) now teaches these mechanics: the rules in
`references/setup-tuning-principles.md` (Suspension), what was checked in `game-versions/0.7.md`
(Suspension mechanics), the Stratos's own numbers in `car-troubleshooting/lancia-stratos.md`.

- `stratos_numbers.mjs` prints every Stratos number in that file from the site's model
  (`js/setups/derived.js`): the ring that puts each spring at the design height, wheel rates, ride
  frequencies, travel to the stops, how stiff the corner turns on them, camber and toe against
  height, where the two defaults sit. No game install needed.
- `bumpsteer_check.py` is an independent check of the front's camber and toe against travel
  (minimal coordinates instead of the site's solver). It agrees to three decimals: 36.8 mm higher
  = 1.267 deg of toe-in per wheel and 1.062 deg less negative camber; rod 1 mm shorter = 0.494 deg
  of toe-in.
- The Gravel default sits 36.8 mm (front) and 38.7 mm (rear) above the design height: floor level
  at about 132 mm, against about 95 mm on the Tarmac default. Front camber -1.44 deg with the
  setting at -2.5; front toe-in 1.27 deg per wheel with Toe at 0, more than the toe range
  (+-0.49 deg) can cancel. From the geometry: not checked in the running game.
- At the design height the front has 25.9 mm of wheel travel before its bump stop and reaches it
  with 589 N more load per wheel than at rest (rear: 55.8 mm, 2529 N). On the stop the front
  corner goes from 23 to 154 kN/m within 5 mm.

## Open: tyre pressure

- The tyre data has a `PressureIdeal` per tyre: 28 psi on all six of the Stratos's tarmac
  compounds, 32 psi on its gravel and snow tyres. 28 psi is the tarmac hot-pressure target the
  setup engineer found by driving (0.6). What the tyre code does with the value is not read, and
  only the Stratos's tyres were looked at.
