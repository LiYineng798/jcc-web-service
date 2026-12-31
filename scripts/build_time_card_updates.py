"""Build the public new-card list from two local 大橘大利 season packages."""
import argparse
import hashlib
from pathlib import Path
import shutil
import sys
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from orange_fortune_service import CARD_SEASON, CATEGORIES, UPDATES
from season_package_format import dump, inspect_zip, parse_json, require, validate_time_cards


def read_checked(package, manifest, name):
    data = package.read(name)
    require(hashlib.sha256(data).hexdigest() == manifest['files'][name]['sha256'], f'文件校验失败：{name}')
    return data


def snapshot(path):
    manifest = inspect_zip(path)
    require(manifest['season_id'] == CARD_SEASON, '请选择大橘大利赛季包')
    with ZipFile(path) as package:
        index = parse_json(read_checked(package, manifest, 'data/index.json'))
        doc = parse_json(read_checked(package, manifest, 'data/time_cards.json'))
    rows = validate_time_cards(doc, index)
    return manifest, doc['time'][:10], rows


def build_name_font(cards, output):
    """Subset the site's display face offline. The Web app doesn't need fonttools."""
    from fontTools import subset

    fonts = ROOT / 'static/tools/orange-fortune/creator/fonts'
    names = ''.join(card['name'] for card in cards)
    subset.main([
        str(fonts / 'jcc-editorial-serif-semibold.woff2'),
        f'--text={names}', '--flavor=woff2', '--name-IDs=*',
        f'--output-file={output / "card-names.woff2"}',
    ])
    shutil.copyfile(fonts / 'LICENSE.txt', output / 'LICENSE.txt')


def build(previous, current, output, *, with_font=False):
    _, _, old = snapshot(previous)
    manifest, date, new = snapshot(current)
    existing = {card['id'] for card in old}
    cards, images = [], {}
    with ZipFile(current) as package:
        for card in new:
            if card['id'] in existing:
                continue
            key = card['id']
            display = card.get('source', {}).get('client_display')
            require(isinstance(display, dict) and display.get('category') and type(display.get('value')) is int,
                    f'缺少卡册分类或价值：{key}')
            require(card['category_id'] in CATEGORIES and card['rounds'], f'站内分类或生效回合无效：{key}')
            require(key.isdigit() and card['image'] == f'assets/time-cards/{key}.png', f'卡图路径无效：{key}')
            require(display.get('energy') == card['tier'], f'卡片能量与品阶不符：{key}')
            images[key] = read_checked(package, manifest, card['image'])
            # Exclude internal source, inferred arguments and superseded summaries.
            row = {k: card[k] for k in ('id', 'name', 'tier', 'category_id', 'rounds', 'description')}
            row.update(category=display['category'], value=display['value'], detail=display.get('detail'))
            cards.append(row)
    require(cards, '两个版本之间没有新增时间卡片')
    output.mkdir(parents=True, exist_ok=True)
    if with_font:
        build_name_font(cards, output)
    for key, data in images.items():
        (output / f'{key}.png').write_bytes(data)
    dump(output / 'cards.json', {'date': date, 'cards': cards})
    return len(cards)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('previous', type=Path)
    parser.add_argument('current', type=Path)
    parser.add_argument('--output', type=Path, default=UPDATES)
    parser.add_argument('--with-font', action='store_true', help='同时从站内宋体生成卡名字体，需 fonttools[woff]')
    args = parser.parse_args()
    count = build(args.previous, args.current, args.output, with_font=args.with_font)
    print(f'新增 {count} 张时间卡片')
