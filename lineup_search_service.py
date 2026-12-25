"""Rank visible lineup titles. No user, season, result or query data in the title caches."""
from functools import lru_cache
import re
from unicodedata import normalize

from pypinyin import lazy_pinyin

from lineup_search_aliases import NAME_GROUPS


_GROUP = {name: group for group in NAME_GROUPS for name in group}
_SEPARATORS = re.compile(r"[\s·・'’【】\[\]（）()]+")
_HAN = re.compile(r'[\u3400-\u9fff]+')
_WORDS = re.compile(r'[a-zü]+|[0-9]+|[^\sa-zü0-9]+')


def _alternatives(names):
    return '|'.join(re.escape(name) for name in sorted(names, key=len, reverse=True))


# Longest first (卡牌大师 before 卡牌). Match Latin handles and numbers as units.
_ALIASES = re.compile(
    _alternatives(n for n in _GROUP if not n.isascii())
    + r'|(?<![a-z])(?:' + _alternatives(n for n in _GROUP if n.isascii() and not n.isdigit()) + r')(?![a-z])'
    + r'|(?<!\d)(?:' + _alternatives(n for n in _GROUP if n.isdigit()) + r')(?!\d)'
)


def _compact(value):
    text = normalize('NFKC', value).casefold().strip()
    return _SEPARATORS.sub('', text) or text


def _canonical(text):
    # The one-character champion name is also common in words such as 容易.
    if text == '易':
        return '易大师'
    return _ALIASES.sub(lambda m: _GROUP[m[0]][0], text)


@lru_cache(maxsize=8192)
def _title(name):
    text = _compact(name)
    return text, _canonical(text)


@lru_cache(maxsize=4096)
def _chinese_syllables(text):
    return tuple(lazy_pinyin(text))


def _syllables(text):
    # Reuse readings across numbered variants. Leave digits and Latin characters intact.
    parts = list(text)
    for match in _HAN.finditer(text):
        parts[match.start():match.end()] = _chinese_syllables(match[0])
    return parts


def _reading(syllables, replacement=()):
    full = ''.join(syllables)
    initials = ''.join(part[0] for part in syllables)
    offsets = [0]
    for part in syllables:
        offsets.append(offsets[-1] + len(part))
    return full, initials, tuple(offsets), ''.join(replacement), ''.join(s[0] for s in replacement)


@lru_cache(maxsize=4096)
def _readings(text):
    """Expand one named unit at a time, never the product of all aliases in a title."""
    original = _syllables(text)
    keys = [_reading(original)]
    if text == '易':
        text = '易大师'
    unit_initials = set()
    for match in _ALIASES.finditer(text):
        before, after = original[:match.start()], original[match.end():]
        unit_initials.add(''.join(s[0] for s in original[match.start():match.end()]))
        for alias in _GROUP[match[0]]:
            # English handles already match via canonical names. Do not turn e.g. Jax
            # into a phonetic match for "ax" (暗星).
            if alias == match[0] or (alias.isascii() and not alias.isdigit()):
                continue
            replacement = _syllables(alias)
            keys.append(_reading(before + replacement + after, replacement))
    return tuple(keys), frozenset(unit_initials)


def _position(text, term):
    if text == term:
        return 3
    if text.startswith(term):
        return 2
    return int(term in text)


def _pinyin_position(full, offsets, term):
    # Avoid inner-syllable hits (e.g. an in shan), including at join points.
    index = full.find(term)
    while index >= 0:
        if index in offsets and index + len(term) in offsets:
            return 3 if term == full else 2 if index == 0 else 1
        index = full.find(term, index + 1)
    return 0


class _Term:
    def __init__(self, query):
        self.term = _compact(query)
        self.canonical = _canonical(self.term)
        self.latin = self.term.replace('ü', 'v').replace('nuqiang', 'nvqiang')
        self.use_pinyin = len(self.latin) >= 2 and self.latin.isascii() and self.latin.isalnum() and not self.latin.isdigit()

    def score(self, text, canonical):
        """Full title > prefix > infix. Prefer direct text, then equivalent names, then spelling."""
        literal = _position(text, self.term)
        if literal == 3:
            return 100
        score = (0, 60, 80)[literal]
        if len(self.term) >= 2 or self.term in _GROUP or self.term != self.canonical:
            score = max(score, (0, 50, 70, 90)[_position(canonical, self.canonical)])
        if self.use_pinyin and score < 85:
            readings, unit_initials = _readings(text)
            for full, initials, offsets, alias, short in readings:
                # An expanded alias must be covered in full. "jie" alone should
                # not find 女枪 just because 厄运小姐 ends in 姐.
                if alias in self.latin:
                    position = _pinyin_position(full, offsets, self.latin)
                    score = max(score, (0, 45, 65, 85)[position] - bool(alias))
                if short in self.latin:
                    position = _position(initials, self.latin)
                    if position:
                        # For "ks", prefer 卡莎 over the tail of 贾克斯.
                        unit = self.latin == short or self.latin in unit_initials
                        score = max(score, (0, 25, 35, 40)[position] + 2 * unit - bool(short))
        return score


class LineupSearch:
    def __init__(self, query):
        self.phrase = _Term(query)
        # Also allow mixed input (暗星lw) or separate keywords (卡莎 暗星).
        words = dict.fromkeys(_WORDS.findall(normalize('NFKC', query).casefold()))
        self.words = [_Term(word) for word in words] if 1 < len(words) <= 8 else []

    def score(self, name):
        title = _title(name)
        score = self.phrase.score(*title)
        if not score and self.words and all(word.score(*title) for word in self.words):
            return 10
        return score
