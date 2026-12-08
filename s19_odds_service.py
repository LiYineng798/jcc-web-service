"""Fixed S19 tables shared by all visitors, independent of uploaded season packages."""
import json
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def odds_catalog():
    path = Path(__file__).resolve().parent / 'static/s19-odds/tables.json'
    catalog = json.loads(path.read_text(encoding='utf-8'))
    for topic in catalog['topics']:
        topic['searchable'] = sum(len(t['rows']) for t in topic['tables']) > 12
    return catalog
