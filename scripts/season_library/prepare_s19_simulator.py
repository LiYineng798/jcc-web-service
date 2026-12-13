"""Prepare an S19 same-patch revision from the official archive and a local simulator HAR.

Use the previous full ZIP for the stable board IDs, codebook and already verified
image files. Neither the archive nor the ZIP is modified. No HAR scripts are run.
"""
import argparse
import json
import re
import shutil
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from season_package_format import dump, extract_package, inspect_zip, read_json, require, validate_data
from scripts.season_library.import_datatft_har import decode_har, response_bytes
from scripts.season_library.import_from_archive import import_season


def ocean_variants(data, entries, version):
    """Use the six portraits supplied with the simulator, never similarly named Baron units."""
    pictures = {}
    for entry in entries:
        url = urlsplit(entry['request']['url'])
        match = re.fullmatch(r'/images/heros/default/(99900[5-9]|999010)\.jpg', url.path)
        if (match and url.hostname == 'static.datatft.com' and entry['response']['status'] in (200, 304)
                and entry['response']['content'].get('text')):
            pictures[int(match[1])] = response_bytes(entry)
    names = {row['id']: row['name'] for row in data['summons19']}
    variants = []
    for number in range(999005, 999011):
        require(number in pictures and names.get(number), f'HAR 缺失海之歌乐器或图片 {number}')
        path = f'assets/board-units/ocean-{number}.jpg'
        target = version / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(pictures[number])
        with Image.open(target) as image:
            require(image.format == 'JPEG' and max(image.size) <= 1024, '乐器图片格式或尺寸无效')
            image.verify()
        variants.append({'id': str(number), 'name': names[number], 'image': {'local_path': path}})
    return variants


def apply_champions(champions, traits, heroes):
    """S19 groups some unlocks at price 5. Require agreement with one-star sale and HAR."""
    by_id = {str(hero['chessId']): hero for hero in heroes}
    by_name = {trait['name']: trait for trait in traits}
    for champion in champions:
        source = by_id.get(champion['id'])
        require(source is not None, f'HAR 缺失弈子 {champion["name"]}')
        if not champion.get('role') and source.get('role'):
            champion['role'] = source['role']
        if champion['cost'] == 5 and champion['stats_by_star']['1']['sell_price'] == 7:
            require(source['price'] == 7, f'七费数据冲突：{champion["name"]}')
            champion['cost'] = 7
        if champion['name'] == '娑娜':
            bands = ['K/DA', '五杀乐队', '真实伤害', '离子火花', '心之钢']
            require(all(name in by_name['音乐总监']['description'] for name in bands), '请重新核对客串乐队')
            champion['extensions'].setdefault('simulator', {})['guest_trait_ids'] = [
                by_name[name]['id'] for name in bands
            ]
    kda = by_name['K/DA']
    require('总星级' in kda['description'], '请重新核对 K/DA 计数')
    kda['extensions']['simulator'] = {'count_mode': 'star_sum', 'count_label': '星'}
    # The official snapshot repeats the entire song list at each threshold.
    intro, *parts = re.split(r'\((\d+)\)(?=《)', kda['description'])
    songs = dict(zip(parts[::2], parts[1::2]))
    if songs and all(str(p['min_units']) in songs for p in kda['breakpoints']):
        kda['description'] = intro.strip()
        for point in kda['breakpoints']:
            point['effect'] = songs.pop(str(point['min_units'])).strip()
        # Keep text-only bonuses without inventing an extra activation threshold.
        for level, song in songs.items():
            kda['breakpoints'][-1]['effect'] += f' （{level}星）{song.strip()}'


def prepare(args):
    manifest = inspect_zip(args.previous)
    require(manifest['season_id'] == 's19', '仅支持 S19 同补丁修订')
    season_path = Path('data/seasons/s19')
    season = read_json(args.source / season_path / 'season.json')
    ref = next(v for v in season['versions'] if v['version_id'] == season['default_version_id'])
    require(ref['game_version'] == manifest['game_version'], '源档案与上一修订补丁不同')
    require(not (args.output_root / 's19').exists(), '请指定未使用的制作目录')
    data, entries, _, source = decode_har(args.har)
    with TemporaryDirectory(prefix='s19-source-') as directory:
        root = Path(directory)
        previous = root / 'previous'
        extract_package(args.previous, previous, manifest)
        validate_data(previous, manifest)
        archive = root / 'archive'
        shutil.copytree(args.source / season_path, archive / season_path)
        version = (archive / season_path / ref['path']).parent
        for folder in ('board-units', 'augments'):
            shutil.copytree(previous / 'assets' / folder, version / 'assets' / folder, dirs_exist_ok=True)
        champions = read_json(version / 'champions.json')
        traits = read_json(version / 'traits.json')
        old = read_json(previous / 'data/champions.json')['champions']
        require({h['id'] for h in old} == {h['id'] for h in champions['champions']}, '请核对历史弈子 ID')
        apply_champions(champions['champions'], traits['traits'], data['heros19'])
        dump(version / 'champions.json', champions)
        dump(version / 'traits.json', traits)
        units = {u['id']: u for u in read_json(previous / 'data/board_units.json')['board_units']}
        ocean = units['ocean-song-instrument']
        variants = ocean_variants(data, entries, version)
        ocean['aliases'] = list(dict.fromkeys(ocean['aliases'] + [v['name'] for v in variants]))
        ocean['extensions']['simulator'] = dict(unit_slots=0, auto_place=True, adjacent=True, variants=variants)
        ocean['extensions']['representation'] = '六种乐器共用放置上限。外观不影响邻格效果。'
        dump(version / 'simulator_units.json', {'board_units': [units['rakan-clone'], ocean]})
        mechanic_path = version / 'mechanics/index.json'
        mechanics = read_json(mechanic_path)
        module = next(m for m in mechanics['mechanics'] if m['id'] == 'ocean-instruments')
        sea = next(t for t in traits['traits'] if t['id'] == ocean['trait_ids'][0])
        module['description'] = sea['description'].strip() + ' 模拟器可切换六种乐器外观，共用放置上限。'
        dump(mechanic_path, mechanics)
        cards = version / 'mechanics' / module['file']
        records = read_json(cards)
        records['records'].extend({
            'id': v['id'], 'name': v['name'], 'image': v['image'],
            'description': '强化邻格友军，占 1 格、0 人口。效果由海之歌档位决定。',
            'data': {'category': 'variant', 'category_label': '乐器外观'},
        } for v in variants)
        dump(cards, records)
        status = read_json(previous / 'data/season.json')['status']
        catalog = {'season_id': 's19', 'path': 'seasons/s19/season.json', 'status': status}
        summary = import_season(archive, catalog, official_only=True, target_root=args.output_root)
        shutil.copyfile(previous / 'data/tft-codebook.json', args.output_root / 's19/tft-codebook.json')
        sources = [s for s in read_json(previous / 'provenance.json')['sources']
                   if s['id'] not in ('prepared-local-data', 'ocean-placement', source['id'])]
        source['note'] = '用户提供的模拟器资料，仅补充定位、乐器名称及图标，并交叉核对七费。解锁条件和技能沿用金铲铲官方档案。'
        sources += [source, {'id': 'ocean-placement', 'type': 'local_rule',
                             'note': '海之歌 508 的 3/5/7 档分别放置 1/2/2 件。站内按每件 0 人口、仅占棋格处理，六种外观共用上限。'}]
        dump(args.output_root / 'provenance.json', {'sources': sources})
        return summary


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('source', 'previous', 'har', 'output-root'):
        parser.add_argument(f'--{name}', type=Path, required=True)
    print(json.dumps(prepare(parser.parse_args()), ensure_ascii=False))
