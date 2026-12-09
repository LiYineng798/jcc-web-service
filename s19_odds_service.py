"""Fixed S19 tables shared by all visitors, independent of uploaded season packages."""
import json
import re
from functools import lru_cache
from itertools import groupby
from pathlib import Path


@lru_cache(maxsize=1)
def odds_catalog():
    path = Path(__file__).resolve().parent / 'static/s19-odds/tables.json'
    catalog = json.loads(path.read_text(encoding='utf-8'))
    extra = json.loads(path.with_name('details.json').read_text(encoding='utf-8'))
    catalog['stats'] = extra['stats']
    catalog['art'] = extra['icons']
    catalog['details'] = extra['details']
    catalog['stars'] = {
        name: int(match[1]) for name in catalog['icons']
        if (match := re.match(r'^([23])星[1-5]费卡$', name))
    }
    subjects = {topic['name'] for topic in catalog['topics']}
    for topic in catalog['topics']:
        rewards = {name for table in topic['tables'] for row in table['rows']
                   for cell in row if isinstance(cell, list) for name, _ in cell}
        for table in topic['tables']:
            if topic['id'] in ('true-damage', 'hyperpop'):
                table['bands'] = [(level, list(rows)) for level, rows in groupby(table['rows'], lambda r: r[0])]
            else:
                table['bands'] = [(None, table['rows'])]
        if topic['id'] == 'seraphine':
            rewards.update(('独立音乐人', '明日新星', '超级巨星'))
        topic['cards'] = sorted((subjects | rewards) & extra['details'].keys())
        topic['searchable'] = sum(len(t['rows']) for t in topic['tables']) > 12
    return catalog
