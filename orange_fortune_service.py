"""Time cards from the request's published/preview season release."""
import json
import re
from functools import lru_cache
from pathlib import Path
from flask import has_request_context
from assets_version import static_v
from time_card_art import presentation
from season_data_repository import data_directory, asset_url, selected_release

CARD_SEASON = 'orange_s400001'

CATEGORIES = {'1001': '经济', '1002': '弈子', '1003': '装备', '1004': '强化', '1005': '羁绊', '1006': '特殊'}
# Mode rules confirmed for launch. A card's energy equals its rarity tier, so
# three Legendary cards (15) fill the Unknown portal exactly.
TIERS = {1: '基础', 2: '勇士', 3: '王者', 4: '史诗', 5: '传说'}
DECK_SIZE = 3
PORTALS = (
    {'id': 'stable', 'name': '稳定传送门', 'energy_limit': 8, 'entry_fee': 0, 'loss_cards': 0, 'loss': '不损失卡片'},
    {'id': 'volatile', 'name': '波动传送门', 'energy_limit': 10, 'entry_fee': 400, 'loss_cards': 2, 'loss': '随机损失两张卡片'},
    {'id': 'unknown', 'name': '未知传送门', 'energy_limit': 15, 'entry_fee': 2000, 'loss_cards': 3, 'loss': '随机损失三张卡片'},
)
CATALOG = Path(__file__).resolve().parent / 'static/tools/orange-fortune/cards.json'
UPDATES = CATALOG.parent.parent / 'time-card-updates'
ROUND = re.compile(r'\d+-\d+')


def parse_arguments(value):
    """Keep case and values intact: similarly named parameters are not interchangeable."""
    return dict(part.split('=', 1) for part in value.split('^') if '=' in part)


def catalog():
    path = data_directory(CARD_SEASON) / 'time_cards.json'
    if path.is_file():
        from season_visibility import is_public_anywhere

        if has_request_context() and not is_public_anywhere(CARD_SEASON):
            return {'version': 'unavailable', 'season': 'S400001', 'setId': '16', 'time': '', 'cards': []}
        stat = path.stat()
        data = _read_time_cards(str(path), stat.st_mtime_ns, stat.st_size)
        release = selected_release(CARD_SEASON)
        return {**data, 'release_id': release,
                'cards': [{**card, 'image_url': f"{asset_url(CARD_SEASON)}/{card['image']}" if card['image'] else None}
                          for card in data['cards']]}
    # Compatibility for the bundled baseline and releases published before this module existed.
    stat = CATALOG.stat()
    data = _read_catalog(str(CATALOG), stat.st_mtime_ns, stat.st_size)
    return {**data, 'release_id': None,
            'cards': [{**card, 'image_url': (static_v(card['image']) if has_request_context() else '/static/' + card['image'])
                      if card['image'] else None} for card in data['cards']]}


@lru_cache(maxsize=2)
def _read_catalog(path, stamp, size):
    payload = json.loads(Path(path).read_text(encoding='utf-8'))
    data = parse_catalog(payload)
    for card in data['cards']:
        card.update(presentation(Path(path).parents[2] / card['image']) if card['image'] else {'framed': False, 'art_style': ''})
    return data


def _tag_category_id(value):
    # Both scope|category and scope|category|extra use the second field.
    tags = value.split('|', 2)
    return tags[1] if len(tags) > 1 else tags[0]


def parse_catalog(payload, image_prefix='tools/orange-fortune'):
    """Normalize an archived official card response without any network access."""
    cards = []
    for source in payload['data'].values():
        args = parse_arguments(source['sArgs'])
        category_id = _tag_category_id(source['sTags'])
        round_keys = sorted((key for key in args if re.fullmatch(r'round\d*', key)),
                            key=lambda key: int(key[5:] or 0))
        rounds = [args[key] for key in round_keys if ROUND.fullmatch(args[key])]
        asset = payload['assets'].get(source['id'])
        cards.append({
            'id': source['id'], 'tier': int(source['iRarityTier']), 'name': source['sName'],
            'tier_name': TIERS[int(source['iRarityTier'])], 'energy': int(source['iRarityTier']),
            'description': source['sDesc'], 'category': CATEGORIES.get(category_id, '其他'),
            'category_id': category_id, 'round': args.get('round', ''), 'rounds': rounds,
            'image': f"{image_prefix}/{asset['file']}" if asset else None,
            'layout': asset['layout'] if asset else 'missing', 'source': source,
        })
    # Lead the five-star gallery with recognizable mode-specific art, not a ranking.
    showcase = ('7250036', '7250046', '7250034', '7250042', '7250061')
    order = {card_id: index for index, card_id in enumerate(showcase)}
    cards.sort(key=lambda c: (-c['tier'], order.get(c['id'], len(showcase)), int(c['id'])))
    return {**{key: payload[key] for key in ('version', 'season', 'setId', 'time')}, 'cards': cards}


def _packaged_category_id(card):
    # Older importers stored the last tag. Repair only that mismatch, in memory.
    stored = card['category_id']
    source = card.get('source')
    if stored in CATEGORIES or not isinstance(source, dict):
        return stored
    tags = source.get('sTags')
    if isinstance(tags, str) and tags.endswith('|' + stored):
        category_id = _tag_category_id(tags)
        if category_id in CATEGORIES:
            return category_id
    return stored


@lru_cache(maxsize=8)
def _read_time_cards(path, stamp, size):
    payload = json.loads(Path(path).read_text(encoding='utf-8'))
    manifest = Path(path).parent.parent / 'manifest.json'
    # ZIPs store data/time_cards.json and assets/ as siblings; bundled data keeps assets below its data directory.
    asset_root = manifest.parent if manifest.is_file() else Path(path).parent
    cards = payload['time_cards']
    for card in cards:
        category_id = _packaged_category_id(card)
        card.update(tier_name=TIERS[card['tier']], energy=card['tier'],
                    category_id=category_id, category=CATEGORIES.get(category_id, '其他'))
        card.update(presentation(asset_root / card['image']) if card['image'] else {'framed': False, 'art_style': ''})
    result = {**{key: payload[key] for key in ('version', 'season', 'setId', 'time')}, 'cards': cards}
    if manifest.is_file():
        revision = json.loads(manifest.read_text(encoding='utf-8'))['data_revision']
        result['version'] = f"{payload['version']} · r{revision}"
    return result


@lru_cache(maxsize=1)
def _read_updates():
    # The dated changelog stays fixed even if the live season is rolled back.
    data = json.loads((UPDATES / 'cards.json').read_text(encoding='utf-8'))
    for card in data['cards']:
        card.update(presentation(UPDATES / f"{card['id']}.png"))
        card.update(tier_name=TIERS[card['tier']], site_category=CATEGORIES[card['category_id']])
    return data


def card_updates(card_id=''):
    data = _read_updates()
    cards = [{**card, 'image_url': static_v(f"tools/time-card-updates/{card['id']}.png")}
             for card in data['cards']]
    selected = next((card for card in cards if card['id'] == card_id), cards[0])
    return {'date': data['date'], 'cards': cards, 'selected': selected}


def card_guide(query='', tier='', category='', round_value=''):
    data = catalog()
    query = str(query).strip()[:100]
    tier = tier if tier in ('1', '2', '3', '4', '5') else ''
    category = category if category in CATEGORIES else ''
    rounds = sorted({r for card in data['cards'] for r in card['rounds']}, key=lambda r: tuple(map(int, r.split('-'))))
    round_value = round_value if round_value in rounds else ''
    terms = query.casefold().split()
    visible_ids = {card['id'] for card in data['cards'] if
                   (not tier or card['tier'] == int(tier)) and
                   (not category or card['category_id'] == category) and
                   (not round_value or round_value in card['rounds']) and
                   all(term in f"{card['name']} {card['description']} {card['id']}".casefold() for term in terms)}
    return {
        'catalog': data, 'tiers': TIERS, 'portals': PORTALS, 'deck_size': DECK_SIZE,
        'groups': [{'tier': t, 'tier_name': TIERS[t], 'cards': [c for c in data['cards'] if c['tier'] == t],
                                   'visible': sum(c['id'] in visible_ids and c['tier'] == t for c in data['cards'])}
                                  for t in range(5, 0, -1)],
        'visible_ids': visible_ids, 'query': query, 'tier': tier, 'category': category,
        'round_value': round_value, 'round_options': rounds, 'categories': CATEGORIES,
    }
