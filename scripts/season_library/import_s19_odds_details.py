"""Build only the S19 odds artwork and plain-text detail cards from the matching HARs."""
import argparse
import json
import re
import sys
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.season_library.import_datatft_har import decode_har, display_text, response_bytes, trait_symbols

TARGET = ROOT / 'static/s19-odds'
STATS = dict(AD='攻击力', AP='法术强度', ARMOR='护甲', AS='攻速', CRIT='暴击率',
             DA='伤害增幅', DR='伤害减免', GOLD='金币', HP='生命值', MR='魔抗')


def clean(value):
    text = display_text(value)
    for key, label in STATS.items():
        text = text.replace(f'【{key}】', label)
    return '\n'.join(line.strip() for line in text.splitlines() if line.strip())


def name(record):
    return record.get('jccname') or record['name']


def build(paths):
    catalog = json.loads((TARGET / 'tables.json').read_text(encoding='utf8'))
    names = set(catalog['icons']) | {t['name'] for t in catalog['topics']}
    data, _, scripts, _ = decode_har(paths[0], asset_host='jcc.datatft.com')
    images = {}
    for path in paths:
        for entry in json.loads(path.read_text(encoding='utf-8-sig'))['log']['entries']:
            url = urlsplit(entry['request']['url'])
            if url.hostname == 'static.datatft.com' and url.path.startswith('/images/hex2/'):
                images[url.path] = response_bytes(entry)

    art = TARGET / 'art'
    art.mkdir(exist_ok=True)
    details = {}
    icons = {'崔斯特': catalog['icons']['崔斯特'], '窃贼手套': catalog['icons']['秘法手套']}
    portrait = ROOT / 'static/season-data/s19/assets/optimized/s19__pbe/champions/919147.webp'
    with Image.open(portrait) as image:
        image.thumbnail((88, 88))
        image.save(art / 'seraphine.webp', quality=90)
    icons['萨勒芬妮'] = 'art/seraphine.webp'

    traits = {t['key']: t for t in data['races19'] + data['jobs19'] if t['name'] in {'合奏', '高能流行', '8比特音乐', '真实伤害'}}
    for key, box, paths_svg in trait_symbols(scripts, traits):
        t = traits[key]
        title = t['name']
        glyph = ''.join(f'<path d="{path}"/>' for path in paths_svg)
        (art / f'{key}.svg').write_text(
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}" fill="white">{glyph}</svg>\n',
            encoding='utf8')
        icons[title] = f'art/{key}.svg'
        levels = [f"({r['level']}) {clean(r['levelDesc'])}" for r in t['level']]
        details[title] = dict(meta='羁绊', body=clean(t.get('introduce')) or '', lines=levels)

    for hero in data['heros19']:
        title = hero['displayName']
        if title not in names:
            continue
        skill = hero['skillDetail2'].split("<div class='skill-divider'>")[0]
        traits = ' · '.join(hero['races'] + hero['jobs'])
        mana = f"{hero['startMagic']}/{hero['magic']}" if hero.get('magic') else ''
        details[title] = dict(cost=hero['price'], meta=f"{hero['price']}费 · {hero['role']}",
                              body=traits, skill=hero['skillName'], mana=mana,
                              lines=[clean(skill)], unlock=clean(hero.get('unlockDesc')))

    equips = {str(e['equipId']): name(e) for e in data['equips19']}
    for equip in data['equips19']:
        title = name(equip)
        if title not in names:
            continue
        parts = [equips[k] for k in (equip.get('formula') or '').split(',') if k in equips]
        stats = clean(equip.get('effectAttr'))
        effect = clean(equip.get('effect'))
        details[title] = dict(meta=' + '.join(parts) or '装备', body=stats,
                              lines=[effect] if effect and effect != stats else [])
    details['窃贼手套'] = details['秘法手套']

    for tier, group in zip(('白银', '黄金', '棱彩'), data['hexs19'], strict=True):
        for augment in group:
            title = name(augment)
            if title not in names:
                continue
            src = f"/images/hex2/{augment['img']}.png"
            if src not in images:
                continue
            filename = Path(src).stem + '.webp'
            with Image.open(BytesIO(images[src])) as image:
                image.thumbnail((88, 88))
                image.save(art / filename, quality=90)
            icons[title] = 'art/' + filename
            rounds = ' / '.join(augment.get('round', []))
            details[title] = dict(meta=f'{tier}强化 · {rounds}', body=clean(augment['desc']), lines=[])

    required = {t['name'] for t in catalog['topics'] if t['group'] != '对局'}
    if missing := required - icons.keys():
        raise ValueError(f'Missing topic artwork: {missing}')
    (TARGET / 'details.json').write_text(
        json.dumps(dict(icons=icons, details=details), ensure_ascii=False, indent=2) + '\n', encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    build(sorted(parser.parse_args().folder.glob('*.har')))
