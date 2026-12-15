"""Build only the S19 odds artwork and plain-text detail cards from the matching HARs."""
import argparse
import json
import re
import sys
from html.parser import HTMLParser
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.season_library.import_datatft_har import decode_har, display_text, response_bytes, trait_symbols

TARGET = ROOT / 'static/s19-odds'
STATS = dict(AD='攻击力', AP='法术强度', ARMOR='护甲', AS='攻速', CRIT='暴击率',
             DA='伤害增幅', DR='伤害减免', GOLD='金币', HP='生命值', MR='魔抗', SV='全能吸血', MANAREGEN='法力回复', MANA='法力值')
FORMS = {'独立音乐人', '明日新星', '超级巨星'}


def clean(value):
    text = display_text(value)
    for key, label in STATS.items():
        text = text.replace(f'【{key}】', label)
    return '\n'.join(line.strip() for line in text.splitlines() if line.strip())


def name(record):
    return record.get('jccname') or record['name']


class CardText(HTMLParser):
    """Keep text and known presentation roles. Never copy captured markup into HTML."""
    colors = {'physicaldamage': 'physical', 'magicdamage': 'magic', 'scalehealth': 'health',
              'rules': 'note', 'tftitemrules': 'note', 'tftkeyword': 'gold',
              'colorphysical': 'physical', 'colorhealth': 'health', 'colormagic': 'magic'}
    classes = {'miplus-radiant': 'gold', 'skill-text-white2': 'values', 'skill-text-white1': 'current'}

    def __init__(self):
        super().__init__()
        self.stack = []
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag == 'br':
            self.stack = [(t, v) for t, v in self.stack if not t.startswith('color')]
            self.parts.append(['break', ''])
            return
        if tag == 'div' or (tag == 'tftitemrules' and self.parts and self.parts[-1][0] != 'note'):
            self.parts.append(['break', ''])
        style = self.classes.get(dict(attrs).get('class')) or self.colors.get(tag, '')
        self.stack.append((tag, style))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break

    def handle_data(self, text):
        style = next((v for _, v in reversed(self.stack) if v), '')
        for part in re.split(r'(【[A-Z]+】)', text):
            if not part:
                continue
            key = part[1:-1] if part.startswith('【') else ''
            if key in STATS:
                self.parts.append(['stat', key])
            elif key == 'DIST':
                self.parts.append(['', '  '])
            else:
                self.parts.append([style, part])

    @classmethod
    def parse(cls, value):
        parser = cls()
        parser.feed(value or '')
        return [part for i, part in enumerate(parser.parts)
                if part[0] != 'break' or (i and parser.parts[i-1][0] != 'break')]


def scaling_rows(raw):
    rows = []
    for row in raw.split("<div class='skill-flex'>"):
        label, _, values = row.partition("<div class='skill-text-white2'>")
        pair = [CardText.parse(label), CardText.parse(values)]
        if any(pair):
            rows.append(pair)
    return rows


def thumbnail(source, target, size):
    with Image.open(source) as image:
        image.thumbnail(size)
        image.save(target, quality=88)


def build(paths, media):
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
    for key in STATS:
        thumbnail(media / 'heros/other' / (key.lower() + '.png'), art / (key + '.webp'), (40, 40))
    for key in ('mana', 'gold'):
        thumbnail(media / 'web/system' / (key + '.png'), art / ('ui-' + key + '.webp'), (40, 40))
    details = {}
    icons = {'崔斯特': catalog['icons']['崔斯特'], '窃贼手套': catalog['icons']['秘法手套']}
    portrait = ROOT / 'static/season-data/s19/assets/optimized/s19__pbe/champions/919147.webp'
    with Image.open(portrait) as image:
        image.thumbnail((88, 88))
        image.save(art / 'seraphine.webp', quality=90)
    icons['萨勒芬妮'] = 'art/seraphine.webp'

    subjects = {'合奏', '高能流行', '8比特音乐', '真实伤害'} | FORMS
    heroes = [h for h in data['heros19'] if h['displayName'] in names
              and h['chessId'] != 919952]  # The captured Akali reward uses her True Damage form.
    used = subjects | {n for h in heroes for n in h['races'] + h['jobs']}
    traits = {t['key']: t for t in data['races19'] + data['jobs19'] if t['name'] in used}
    glyphs = {}
    for key, box, paths_svg in trait_symbols(scripts, traits):
        t = traits[key]
        title = t['name']
        glyph = ''.join(f'<path d="{path}"/>' for path in paths_svg)
        (art / f'{key}.svg').write_text(
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}" fill="white">{glyph}</svg>\n',
            encoding='utf8')
        glyphs[title] = f'art/{key}.svg'
        if title not in subjects:
            continue
        icons[title] = glyphs[title]
        levels = [f"({r['level']}) {clean(r['levelDesc'])}" for r in t['level']]
        details[title] = dict(meta='羁绊', body=clean(t.get('introduce')) or '', lines=levels)

    for hero in heroes:
        title = hero['displayName']
        ident = str(int(hero['chessId']))
        splash = media / 'heros/bg/s6' / (ident + '.jpg')
        thumbnail(splash, art / (ident + '.webp'), (640, 380))
        thumbnail(media / 'skill' / (ident + '.jpg'), art / (ident + '-skill.webp'), (88, 88))
        skill, _, scaling = hero['skillDetail2'].partition("<div class='skill-divider'></div>")
        mana = f"{hero['startMagic']}/{hero['magic']}" if hero.get('magic') else ''
        details[title] = dict(cost=hero['price'], role=hero['role'], reach=hero['attackRange'],
                              traits={t: glyphs[t] for t in hero['races'] + hero['jobs']}, portrait=ident,
                              skill=hero['skillName'], mana=mana, effect=CardText.parse(skill),
                              scaling=scaling_rows(scaling), unlock=clean(hero.get('unlockDesc')))

    equips = {str(e['equipId']): name(e) for e in data['equips19']}
    for equip in data['equips19']:
        title = name(equip)
        if title not in names:
            continue
        parts = [equips[k] for k in (equip.get('formula') or '').split(',') if k in equips]
        details[title] = dict(recipe=' + '.join(parts), stats=CardText.parse(equip.get('effectAttr')),
                              effect=CardText.parse(equip.get('effect')), quality=equip.get('type2', ''))
    details['窃贼手套'] = details['秘法手套']

    icons['合奏奖励'] = icons['合奏']
    details['合奏奖励'] = details['合奏']
    add_augments(data['hexs19'], names, images, icons, details)
    write_details(catalog, icons, details)


def add_augments(groups, names, images, icons, details):
    for tier, group in zip(('白银', '黄金', '棱彩'), groups, strict=True):
        for augment in group:
            title = name(augment)
            if augment['hexId'] == 'DA_ReunionShowII' and '重聚演出' in details:
                card = details['重聚演出']
                card['meta'] = card['meta'].replace('白银强化', '强化符文')
                card['lines'] = ['白银 · ' + card['body'], '黄金 · ' + clean(augment['desc'])]
                card['body'] = ''
                continue
            if title not in names:
                continue
            src = f"/images/hex2/{augment['img']}.png"
            if src not in images:
                continue
            filename = Path(src).stem + '.webp'
            with Image.open(BytesIO(images[src])) as image:
                image.thumbnail((88, 88))
                image.save(TARGET / 'art' / filename, quality=90)
            icons[title] = 'art/' + filename
            rounds = ' / '.join(augment.get('round', []))
            details[title] = dict(meta=f'{tier}强化 · {rounds}', body=clean(augment['desc']), lines=[])


def write_details(catalog, icons, details):
    required = {t['name'] for t in catalog['topics'] if t['group'] != '对局'}
    if missing := required - icons.keys():
        raise ValueError(f'Missing topic artwork: {missing}')
    # One record per line keeps a changed champion or item easy to locate in a diff.
    def dump(value):
        return json.dumps(value, ensure_ascii=False)

    groups = []
    for key, records in [('icons', icons), ('details', details), ('stats', STATS)]:
        lines = [f'    {dump(k)}: {dump(v)}' for k, v in records.items()]
        groups.append('  ' + dump(key) + ': {\n' + ',\n'.join(lines) + '\n  }')
    (TARGET / 'details.json').write_text('{\n' + ',\n'.join(groups) + '\n}\n', encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    parser.add_argument('media', type=Path, help='Local copies of skill, heros/bg/s6, heros/other and web/system images')
    args = parser.parse_args()
    build(sorted(args.folder.glob('*.har')), args.media)
