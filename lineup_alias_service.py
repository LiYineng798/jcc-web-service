"""Manage custom search aliases without mutating the built-in vocabulary."""
from functools import lru_cache
import json
import re
from unicodedata import normalize

from audit import write_audit
from db import get_db, now_text
from lineup_search_aliases import NAME_GROUPS
from lineup_search_service import AliasIndex, DEFAULT_ALIASES, LineupSearch
from lineups_query import cross_season_titles
from lineups_utils import lineup_season_manifest
from settings_service import get_setting, LINEUP_ALIASES_KEY


_BUILTINS = {name: aliases for name, *aliases in NAME_GROUPS}
_RESERVED = {word: group[0] for word, group in DEFAULT_ALIASES.names.items()}
_RESERVED['易'] = '易大师'
_STALE = '别名库已更新，请重新加载后再编辑'


class AliasConflict(ValueError):
    pass


def _state(raw):
    if raw is None:
        return {'version': 0, 'custom': {}}
    state = json.loads(raw)
    # A later release may promote a custom spelling to the built-in library.
    custom = {}
    for name, aliases in state['custom'].items():
        if _RESERVED.get(name, name) != name:
            continue
        words = [word for word in aliases if word not in _RESERVED]
        if words:
            custom[name] = words
    return {'version': state['version'], 'custom': custom}


def _groups(custom):
    for name in dict.fromkeys((*_BUILTINS, *custom)):
        yield {'name': name, 'builtin': _BUILTINS.get(name, []), 'custom': custom.get(name, [])}


@lru_cache(maxsize=2)
def _compile(raw):
    custom = _state(raw)['custom']
    if not custom:
        return DEFAULT_ALIASES
    return AliasIndex([(g['name'], *g['builtin'], *g['custom']) for g in _groups(custom)])


def active_search(db, query):
    return LineupSearch(query, _compile(get_setting(db, LINEUP_ALIASES_KEY, None)))


def _payload(state):
    return {'version': state['version'], 'groups': list(_groups(state['custom']))}


def list_aliases():
    return _payload(_state(get_setting(get_db(), LINEUP_ALIASES_KEY, None)))


def _word(value):
    if not isinstance(value, str):
        raise ValueError('请输入有效的名称或别名')
    word = normalize('NFKC', value).strip().casefold()
    if not re.fullmatch(r'[a-z0-9\u3400-\u9fff]{1,24}', word):
        raise ValueError('名称和别名仅支持中文、字母和数字，最多 24 个字符')
    return word


def _edit(state, data):
    if not isinstance(data, dict) or type(data.get('version')) is not int:
        raise ValueError('请提供别名库版本')
    if data['version'] != state['version']:
        raise AliasConflict(_STALE)
    if data.keys() - {'name', 'custom', 'version', 'query'}:
        raise ValueError('只允许编辑自定义别名')
    name = _word(data.get('name'))
    words = data.get('custom')
    if not isinstance(words, list) or len(words) > 24:
        raise ValueError('每组最多 24 个自定义别名')
    custom = state['custom']
    before = custom.get(name, [])
    if not words and not before:
        raise ValueError('请填写自定义别名')
    if not before and len(custom) >= 512:
        raise ValueError('自定义词组已达上限')
    owners = {word: key for key, values in custom.items() for word in (key, *values)}
    aliases = [_word(word) for word in words]
    seen = set()
    for word in (name, *aliases):
        if word in seen:
            raise ValueError(f'「{word}」重复了')
        owner = _RESERVED.get(word) or owners.get(word)
        if owner and owner != name:
            raise ValueError(f'「{word}」已属于「{owner}」')
        if word != name and word in _RESERVED:
            raise ValueError(f'「{word}」已是内置别名')
        if len(word) < 2 and word not in _BUILTINS:
            raise ValueError('新名称和别名至少需要 2 个字符，避免单字误匹配')
        seen.add(word)
    if aliases:
        custom[name] = aliases
    else:
        custom.pop(name)
    return name, before, aliases


def edit_aliases(actor_id, data, *, preview=False):
    db = get_db()
    raw = get_setting(db, LINEUP_ALIASES_KEY, None)
    state = _state(raw)
    name, before, after = _edit(state, data)
    if before != after:
        state['version'] += 1
    updated = json.dumps(state, ensure_ascii=False, separators=(',', ':'))
    if preview:
        term = _word(data.get('query') or name)
        return _preview(db, term, _compile(raw), _compile(updated))
    if before == after:
        return _payload(state)

    # Compare and swap also covers two first-time edits in different workers.
    now = now_text()
    if raw is None:
        cursor = db.execute('''INSERT INTO app_settings (setting_key, setting_value, updated_at)
            VALUES (?, ?, ?) ON CONFLICT(setting_key) DO NOTHING''', (LINEUP_ALIASES_KEY, updated, now))
    else:
        cursor = db.execute('''UPDATE app_settings SET setting_value=?, updated_at=?
            WHERE setting_key=? AND setting_value=?''', (updated, now, LINEUP_ALIASES_KEY, raw))
    if cursor.rowcount != 1:
        db.rollback()
        raise AliasConflict(_STALE)
    db.execute("UPDATE cache_state SET revision=revision+1, updated_at=? WHERE cache_key='home'", (now,))
    action = 'update_lineup_aliases' if before else 'create_lineup_aliases'
    write_audit(actor_id, action, 'lineup_aliases', target_key=name,
                before={'name': name, 'custom': before}, after={'name': name, 'custom': after})
    db.commit()
    return _payload(state)


def _preview(db, query, current, proposed):
    seasons = [s['id'] for s in lineup_season_manifest()['seasons']]
    old, new = LineupSearch(query, current), LineupSearch(query, proposed)
    result = {'query': query, 'before': 0, 'after': 0, 'added': [], 'removed': []}
    if seasons:
        for row in cross_season_titles(db, None, seasons):
            name = row['name']
            was, now = bool(old.score(name)), bool(new.score(name))
            result['before'] += was
            result['after'] += now
            if was != now:
                titles = result['added' if now else 'removed']
                if len(titles) < 5 and name not in titles:
                    titles.append(name)
    return result
