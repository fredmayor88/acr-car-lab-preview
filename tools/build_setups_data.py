#!/usr/bin/env python3
"""Write setups-data/<slug>.json: every setup parameter of a car, its legal range or options,
and the game's default setups. Read by the Setups tab (js/setups/).

    python tools/build_setups_data.py [--car lancia-stratos] [--paks DIR]

Needs a local Assetto Corsa Rally install and an acr-setup-engineer checkout next to this repo.
It only *imports* acr-setup-engineer's readers; nothing there is written or changed.

Geometry, tyre sizes and disc sizes are not in this file: the page reads them from the
player's own install (js/game/).

Values use the game's own setting ids and raw values, the ones the save file holds:
`Suspensions.FrontLeft.AdjusterRing` = 0.05, `Brakes.FrontLeft.Disc` = an id from DT_Discs.
The page edits one value per axle and writes it to both corners.
"""
import argparse, json, os, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
ASE = os.path.abspath(os.path.join(REPO, '..', 'acr-setup-engineer', 'tools', 'car-catalog'))
sys.path.insert(0, ASE)
sys.path.insert(0, os.path.join(REPO, 'research', 'game-files'))

import extract_car_catalog as ECC            # noqa: E402
import decode_setups as D                    # noqa: E402
import extract_default_setups as EDS         # noqa: E402
import mapping as M                          # noqa: E402
from acrpkg import Package                   # noqa: E402
from datatable import rows as dt_rows        # noqa: E402

SAVE_IDS = {'lancia-stratos': 'LanciaStratosHF'}
# The car's physics and suspension assets (Content-relative, no extension). The page reads them
# from the player's install.
CAR_ASSETS = {'lancia-stratos': {
    'car': 'Data/Vehicles/LanciaStratosHF/DA_LanciaStratosHF',
    'suspensionFront': 'Data/Vehicles/LanciaStratosHF/DA_LanciaStratosHF_Suspension_Front',
    'suspensionRear': 'Data/Vehicles/LanciaStratosHF/DA_LanciaStratosHF_Suspension_Rear'}}
DB_TABLES = ['DT_WheelsSets', 'DT_Discs', 'DT_Calipers', 'DT_CalipersLists', 'DT_Pads',
             'DT_PadsLists', 'DT_TireCompounds']
# The save's value wrapper per DB table: `(Discs:<row>)`.
WRAP = {'Discs': 'Discs', 'Calipers': 'Calipers', 'Pads': 'Pads', 'Gears': 'Gears',
        'LSDRampAngles': 'LSDRampAngles', 'GearsSets': 'GearsSets'}
# The presets asset leaves camber's step unset; the setup screen moves it in 0.1° steps
# (every saved setup holds a multiple of 0.1).
STEP_FALLBACK = {'Camber': 0.1}
PADS = {'SETUP_PADS_SOFT': 'Soft', 'SETUP_PADS_MEDIUM': 'Medium', 'SETUP_PADS_HARD': 'Hard'}
COMPOUND_LABELS = {
    'TarmacSoft': 'Tarmac Soft', 'TarmacMedium': 'Tarmac Medium', 'TarmacHard': 'Tarmac Hard',
    'TarmacWet': 'Tarmac Wet', 'TarmacWinter': 'Tarmac Winter', 'TarmacSnow': 'Tarmac Snow',
    'GravelSoft': 'Gravel Soft', 'GravelMedium': 'Gravel Medium', 'GravelHard': 'Gravel Hard',
    'FullSnow': 'Snow (Studs)'}
SECTION_ORDER = ['Gearbox', 'Suspensions', 'Dampers', 'Axles', 'Differentials', 'Wheels',
                 'Brakes', 'Electronics']


def snap(v):
    return float(f'{v:.7g}')


def label_of(group, suffix, axle):
    for table in (M.SUSPENSION, M.DAMPERS, M.AXLES, M.WHEELS):
        if group in ('Suspensions', 'Dampers', 'Axles', 'Wheels') and suffix in table:
            stem, fo, ro, unit = table[suffix]
            return stem, (fo if axle == 'Front' else ro), unit
    if group == 'Differentials' and suffix in M.DIFFS:
        stem, unit, orders = M.DIFFS[suffix]
        return stem, orders.get(axle, 5000), unit
    if group == 'Gearbox' and suffix in M.GEARBOX:
        name, order, unit = M.GEARBOX[suffix]
        return name, order, unit
    if group == 'Brakes' and suffix in M.BRAKE_PARTS:
        stem, fo, ro, unit = M.BRAKE_PARTS[suffix]
        return stem, (fo if axle == 'Front' else ro), unit
    if group == 'Brakes' and suffix in M.BRAKES_MAIN:
        name, order, unit = M.BRAKES_MAIN[suffix]
        return name, order, unit
    if group == 'Other' and suffix in M.ELECTRONICS:
        name, order, unit = M.ELECTRONICS[suffix]
        return name, order, unit
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--car', default='lancia-stratos')
    ap.add_argument('--paks', default=ECC.DEFAULT_PAKS)
    args = ap.parse_args()
    slug = args.car
    import dt as DT                                    # research/game-files, exe schemas

    names = list(ECC.WANTED_TABLES) + EDS.SETUP_TABLES
    with tempfile.TemporaryDirectory() as tmp:
        paths = ECC.extract(args.paks, set(names) | set(DB_TABLES) | {ECC.CAR_MAP[slug]}, tmp)
        tables = {n: dt_rows(Package(open(paths[n], 'rb').read())) for n in names if n in paths}
        pkg = Package(open(paths[ECC.CAR_MAP[slug]], 'rb').read())
        db = {}
        for n, s in (('DT_WheelsSets', 'DBWheelsSet'), ('DT_Discs', 'DBDisc'),
                     ('DT_Calipers', 'DBCaliper'), ('DT_CalipersLists', 'DBReferencesList'),
                     ('DT_Pads', 'DBPad'), ('DT_PadsLists', 'DBReferencesList')):
            db[n], used = DT.rows(paths[n], s)
            assert used[0] == used[1], f'{n}: decoded {used[0]} of {used[1]} bytes'

    decoded = D.decode_car(pkg, tables)
    keys = D.car_keys_from(pkg)
    ranges = ECC.collapse(pkg.overrides(pkg.main_export()), pkg)
    presets = D.surfaces_and_presets(decoded)
    composed = {(s, p): D.compose(decoded, s, p) for s, p in presets}
    any_setup = composed[presets[0]]

    def calipers_for(disc):
        row = db['DT_Discs'][disc]['SupportedCalipers']['Row']
        return [r['Row'] for r in db['DT_CalipersLists'][row]['Values']]

    def pads_for(caliper):
        row = db['DT_Calipers'][caliper]['SupportedPads']['Row']
        return [r['Row'] for r in db['DT_PadsLists'][row]['Values']]

    params = []
    for (group, axle, suffix), (kind, a, b, c) in sorted(ranges.items()):
        if f'{group}.{axle}.{suffix}' in M.IGNORED or group == 'Other' and kind == 'inherit':
            continue
        named = label_of(group, suffix, axle)
        if not named:
            continue
        stem, order, unit = named
        corners = sorted(k for k in any_setup
                         if k.split('.')[0] == group and k.split('.')[2] == suffix
                         and k.split('.')[1].replace('Left', '').replace('Right', '') == axle)
        if not corners:
            continue
        section = M.SECTIONS.get(group, group)
        side = axle if axle in ('Front', 'Rear', 'Centre') else ''
        label = f'{stem} {side}'.strip() if group not in ('Gearbox', 'Other') and \
            not (group == 'Brakes' and suffix in M.BRAKES_MAIN) else stem
        p = {'id': f'{group}.{axle}.{suffix}', 'corners': corners, 'section': section,
             'label': label, 'axle': side, 'suffix': suffix, 'order': order, 'unit': unit}
        if kind == 'db':
            v = any_setup[corners[0]]
            table = v[1]
            p['kind'] = 'option'
            p['wrap'] = WRAP[table]
            if suffix == 'Disc':
                opts = D.db_options(corners[0], v, tables, keys)
                p['options'] = [{'id': o, 'label': db['DT_Discs'][o]['Name']} for o in opts]
            elif suffix == 'Caliper':
                p['dependsOn'] = f'Brakes.{axle}.Disc'
                p['optionsBy'] = {}
                for d in D.db_options(corners[0].replace('Caliper', 'Disc'),
                                      any_setup[corners[0].replace('Caliper', 'Disc')], tables, keys):
                    p['optionsBy'][d] = [{'id': o, 'label': db['DT_Calipers'][o]['Name']}
                                         for o in calipers_for(d)]
            elif suffix == 'PadCompound':
                p['dependsOn'] = f'Brakes.{axle}.Caliper'
                p['optionsBy'] = {}
                for cal in {c for p2 in params if p2['id'] == f'Brakes.{axle}.Caliper'
                            for lst in p2['optionsBy'].values() for c in (o['id'] for o in lst)}:
                    p['optionsBy'][cal] = [{'id': o, 'label': PADS.get(
                        db['DT_Pads'][o]['Name'].get('key'), o)} for o in pads_for(cal)]
            elif suffix == 'GearsSet':
                opts = D.db_options(corners[0], v, tables, keys)
                p['options'] = [{'id': o, 'label': str(i + 1)} for i, o in enumerate(opts)]
            elif suffix == 'LSDRamps':
                opts = D.db_options(corners[0], v, tables, keys)
                p['options'] = [{'id': o, 'label': o.replace('_', '/')} for o in opts]
            else:
                opts = D.db_options(corners[0], v, tables, keys)
                p['options'] = [{'id': o, 'label': o} for o in opts]
        elif kind == 'bool':
            p.update(kind='bool')
        else:
            mn, mx, step = a, b, c
            if kind == "inherit":
                mn, mx = M.DEFINITION_RANGES.get(stem, (None, None))
                step = 0.01
            if not step:
                step = STEP_FALLBACK.get(suffix, 0)
            p.update(kind='int' if kind == 'int' else 'float', min=snap(mn), max=snap(mx),
                     step=snap(step) if step else (1 if kind == 'int' else 0))
        params.append(p)
    # caliper before pads is needed for optionsBy above; the page sorts by section and order
    params.sort(key=lambda p: (SECTION_ORDER.index(p['section']), p['order']))

    def raw(v):
        return v[2] if isinstance(v, tuple) and v and v[0] == 'db' else v

    setups = []
    for (surface, preset), values in composed.items():
        vals = {p['id']: raw(values[p['corners'][0]]) for p in params if p['corners'][0] in values}
        setups.append({'name': f'{surface} · {preset}', 'surface': surface, 'preset': preset,
                       'values': vals})

    wheels = db['DT_WheelsSets'][keys['wheels']]['Wheels']
    compounds = [{'id': c['Row'], 'label': COMPOUND_LABELS.get(c['Row'], c['Row'])}
                 for c, _ in wheels]

    out = {'slug': slug, 'saveId': SAVE_IDS[slug], 'gameVersion': ECC.GAME_VERSION,
           'assets': CAR_ASSETS[slug], 'wheelsSet': keys['wheels'], 'compounds': compounds,
           'defaultCompound': {'Tarmac': 'TarmacSoft', 'Gravel': 'GravelSoft'},
           'params': params, 'setups': setups}
    path = os.path.join(REPO, 'setups-data', slug + '.json')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(out, fh, indent=1, ensure_ascii=False)
        fh.write('\n')
    print(f'{path}: {len(params)} parameters, {len(setups)} default setups')


if __name__ == '__main__':
    main()
