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
- `BaseYFront` −0.183 · `BaseYRear` −0.184 (m; chassis reference below the wheel centre — to confirm)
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
- **Adjuster ring (m).** A spring seat. Ride height *change* follows from it through the motion
  ratio of the geometry. The *absolute* ride height needs the game's spring model (free length,
  where the ring is measured from) — to be confirmed against a telemetry reading at two or three
  ring settings.
- `RodLength`, `ToeOut` in the physics data are unset (default) on the Stratos.
