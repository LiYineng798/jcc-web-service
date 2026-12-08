"""Fixed S19 tables shared by all visitors, independent of uploaded season packages."""
import json
import re
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def odds_catalog():
    path = Path(__file__).resolve().parent / 'static/s19-odds/tables.json'
    catalog = json.loads(path.read_text(encoding='utf-8'))
    extra = json.loads(path.with_name('details.json').read_text(encoding='utf-8'))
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
        topic['cards'] = sorted((subjects | rewards) & extra['details'].keys())
        topic['searchable'] = sum(len(t['rows']) for t in topic['tables']) > 12
    return catalog
