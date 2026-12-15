"""Fixed S19 tables shared by all visitors, independent of uploaded season packages."""
import json
import re
from collections import deque
from functools import lru_cache
from itertools import groupby
from pathlib import Path


_NUMBER = re.compile(r'\d+(?:\.\d+)?%?')
_SERIES = re.compile(rf'{_NUMBER.pattern}(?:/{_NUMBER.pattern}){{2,}}')


def _highlight_ranges(text, index):
    """Mark the selected position in every bracket, even when two values coincide."""
    parts, ranges = [], []
    start = 0
    for match in _SERIES.finditer(text):
        values = match[0].split('/')
        ranges.append(values)
        offset = match.start() + sum(len(v) + 1 for v in values[:index])
        parts.extend([('', text[start:offset]), ('current', values[index])])
        start = offset + len(values[index])
    parts.append(('', text[start:]))
    return parts, ranges


def _scale_label(label, ranges, index):
    # Match terms in order, leaving fixed bonuses intact. Two identical
    # coefficients at two stars can have different three-star values.
    pending = deque(ranges)

    def select(match):
        if pending and match[0] == pending[0][1]:
            return pending.popleft()[index]
        return match[0]

    return [(style, _NUMBER.sub(select, text)) for style, text in label]


def _skill_scaling(card, tier):
    """Resolve skillDetail2's two-star examples against the captured star ranges."""
    index = tier - 1
    # Formula totals include base stats and rounding. Use the skill text's totals
    # instead of reconstructing them from the individual scaling coefficients.
    totals = {}
    for style, text in card['effect']:
        for series in _SERIES.findall(text):
            values = series.split('/')
            totals[style, values[1]] = values

    rows = []
    extra = []
    for label, values in card['scaling']:
        right, ranges = _highlight_ranges(''.join(text for _, text in values), index)
        if not ranges:
            rows.append((label, values))
            extra = []
            continue
        # Some AD + AP formulas put their AP range on a separate label-only row.
        first = next(((style, m[0]) for style, text in label if (m := _NUMBER.search(text))), None)
        if not first:
            rows.append((label, right))
            extra = ranges if any(k == 'stat' and v == 'AP' for k, v in label) else []
            continue
        if any('=' in text for _, text in label):
            if first not in totals:
                # A future snapshot may omit a computed total. Keep the label
                # and the selected ranges rather than a stale two-star total.
                rows.append((label[:1], right))
                extra = []
                continue
            ranges = [totals[first], *ranges, *extra]
        extra = []
        rows.append((_scale_label(label, ranges, index), right))
    return rows


def _topic_cards(labels, details, stars):
    cards = {}
    for label in sorted(labels):
        tier = stars.get(label, 1)
        name = label[2:] if label in stars else label
        card = details.get(name)
        if card:
            scaling = _skill_scaling(card, tier) if card.get('portrait') else None
            cards.setdefault(name, {})[tier] = scaling
    return cards


@lru_cache(maxsize=1)
def odds_catalog():
    path = Path(__file__).resolve().parent / 'static/s19-odds/tables.json'
    catalog = json.loads(path.read_text(encoding='utf-8'))
    extra = json.loads(path.with_name('details.json').read_text(encoding='utf-8'))
    catalog['stats'] = extra['stats']
    catalog['art'] = extra['icons']
    catalog['details'] = extra['details']
    catalog['stars'] = {}
    for topic in catalog['topics']:
        rewards = {name for table in topic['tables'] for row in table['rows']
                   for cell in row if isinstance(cell, list) for name, _ in cell}
        # A star level belongs to the reward, not to every occurrence of the champion.
        for label in rewards:
            if match := re.fullmatch(r'([123])星.+', label):
                catalog['stars'][label] = int(match[1])
        for table in topic['tables']:
            if topic['id'] in ('true-damage', 'hyperpop'):
                table['bands'] = [(level, list(rows)) for level, rows in groupby(table['rows'], lambda r: r[0])]
            else:
                table['bands'] = [(None, table['rows'])]
        if topic['id'] == 'seraphine':
            rewards.update(('独立音乐人', '明日新星', '超级巨星'))
        topic['cards'] = _topic_cards({topic['name']} | rewards, extra['details'], catalog['stars'])
        topic['searchable'] = sum(len(t['rows']) for t in topic['tables']) > 12
    return catalog
