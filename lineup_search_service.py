"""Rank visible lineup titles. No user, season, result or query data in the title caches."""
from bisect import bisect_right
from functools import lru_cache, partial
import re
from unicodedata import normalize

from pypinyin import lazy_pinyin

from lineup_search_aliases import NAME_GROUPS


_SEPARATORS = re.compile(r"[\s·・'’【】\[\]（）()]+")
_HAN = re.compile(r'[\u3400-\u9fff]+')
_WORDS = re.compile(r'[a-zü]+|[0-9]+|[^\sa-zü0-9]+')

# Keep recency inside a relevance band. Separated words score up to 22.
# Short spellings start at 24 (infix), 34 (prefix), 39 (whole name).
# Text, equivalent names and full syllables start at 44, 64 and 84 respectively.
_MATCH_BANDS = (10, 14, 18, 24, 34, 39, 44, 64, 84)


def _alternatives(names):
    return '|'.join(re.escape(name) for name in sorted(names, key=len, reverse=True)) or r'(?!)'


class AliasIndex:
    """Each search uses one immutable snapshot, including for cached title readings."""
    def __init__(self, groups):
        self.names = {name: group for group in groups for name in group}
        # Longest first (卡牌大师 before 卡牌). Match Latin handles and numbers as units.
        self.pattern = re.compile(
            _alternatives(n for n in self.names if not n.isascii())
            + r'|(?<![a-z])(?:' + _alternatives(n for n in self.names if n.isascii() and not n.isdigit()) + r')(?![a-z])'
            + r'|(?<!\d)(?:' + _alternatives(n for n in self.names if n.isdigit()) + r')(?!\d)'
        )

        # Drop cached titles and derived spellings when this snapshot expires.
        self.title = lru_cache(maxsize=8192)(partial(_title, self.pattern, self.names))
        self.readings = lru_cache(maxsize=4096)(partial(_readings, self.names))

    def canonical(self, text):
        # Avoid treating the character in 容易 as a champion.
        if text == '易':
            return '易大师'
        return self.pattern.sub(lambda m: self.names[m[0]][0], text)


def _compact(value):
    text = normalize('NFKC', value).casefold().strip()
    return _SEPARATORS.sub('', text) or text


def _title(pattern, names, name):
    text = _compact(name)
    if text == '易':
        return text, '易大师', [(0, 1)] * 3, ((0, 1),)
    units = tuple((m.start(), m.end()) for m in pattern.finditer(text))
    # Each normalized character points back to its original compact title span.
    spans = []
    segments = []
    last = 0
    for start, end in units:
        spans.extend((i, i + 1) for i in range(last, start))
        canonical = names[text[start:end]][0]
        segments.extend((text[last:start], canonical))
        if canonical == text[start:end]:
            spans.extend((i, i + 1) for i in range(start, end))
        else:
            spans.extend([(start, end)] * len(canonical))
        last = end
    spans.extend((i, i + 1) for i in range(last, len(text)))
    segments.append(text[last:])
    return text, ''.join(segments), spans, units


@lru_cache(maxsize=4096)
def _chinese_syllables(text):
    return tuple(lazy_pinyin(text))


def _syllables(text):
    parts = list(text)
    for match in _HAN.finditer(text):
        parts[match.start():match.end()] = _chinese_syllables(match[0])
    return tuple(parts)


def _reading(parts, start=0, stop=0, delta=0):
    offsets = [0]
    for part in parts:
        offsets.append(offsets[-1] + len(part))
    return parts, ''.join(parts), ''.join(s[0] for s in parts), tuple(offsets), start, stop, delta


def _readings(names, text, units):
    """Expand one unit at a time. Track the replaced span to map hits back to the title."""
    original = _syllables(text)
    keys = [_reading(original)]
    for start, end in units:
        name = text[start:end]
        for alias in names['易大师' if name == '易' else name]:
            if alias == name or (alias.isascii() and not alias.isdigit()):
                continue
            parts = original[:start] + _syllables(alias) + original[end:]
            stop = start + len(alias)
            keys.append(_reading(parts, start, stop, stop - end))
    return keys


def _position(length, start, end):
    return 1 if start else 3 if end == length else 2


def _mixed_end(parts, start, term):
    """Match a sequence of whole syllables or initials, never arbitrary letter fragments."""
    positions = {0}
    for index in range(start, len(parts)):
        part = parts[index]
        following = set()
        for pos in positions:
            if part[0] == term[pos]:
                following.add(pos + 1)
                if len(part) > 1 and term.startswith(part, pos):
                    following.add(pos + len(part))
        if len(term) in following:
            return index + 1
        if not following:
            break
        positions = following
    return 0


def _phonetic_hits(reading, term):
    parts, full, initials, offsets, left, right, delta = reading
    # Match only at syllable boundaries. A replacement must be covered in full.
    start = initials.find(term[0])
    while start >= 0:
        if right and start > left:
            return
        offset = offsets[start]
        end = 0
        if full.startswith(term, offset) and offset + len(term) in offsets:
            end = offsets.index(offset + len(term))
            weights = (0, 45, 65, 85)
        elif initials.startswith(term, start):
            end = start + len(term)
            weights = (0, 25, 35, 40)
        elif len(term) >= 3:
            end = _mixed_end(parts, start, term)
            weights = (0, 32, 42, 55)
        if end and end >= right:
            yield weights[_position(len(parts), start, end)] - bool(right), start, end - delta
        start = initials.find(term[0], start + 1)


class _Term:
    def __init__(self, query, index):
        self.index = index
        self.term = _compact(query)
        self.canonical = index.canonical(self.term)
        self.latin = self.term.replace('ü', 'v').replace('nuqiang', 'nvqiang')
        self.use_pinyin = len(self.latin) >= 2 and self.latin.isascii() and self.latin.isalnum() and not self.latin.isdigit()

    def match(self, title):
        text, canonical, spans, units = title
        best = (0, 0, 0)
        start = text.find(self.term)
        if start >= 0:
            end = start + len(self.term)
            best = ((0, 60, 80, 100)[_position(len(text), start, end)], start, end)
        if best[0] < 90 and (len(self.term) >= 2 or self.term in self.index.names or self.term != self.canonical):
            start = canonical.find(self.canonical)
            if start >= 0:
                end = start + len(self.canonical)
                score = (0, 50, 70, 90)[_position(len(canonical), start, end)]
                if score > best[0]:
                    best = (score, spans[start][0], spans[end - 1][1])
        if self.use_pinyin and best[0] < 85:
            for reading in self.index.readings(text, units):
                for score, start, end in _phonetic_hits(reading, self.latin):
                    # Short initials must not cut through a known name (ks in 贾克斯).
                    if len(self.latin) <= 3 and score <= 40:
                        if any(a < start < b or a < end < b for a, b in units):
                            continue
                        if (start, end) in units:
                            score += 2
                    if score > best[0]:
                        best = score, start, end
        return best


DEFAULT_ALIASES = AliasIndex(NAME_GROUPS)


class LineupSearch:
    def __init__(self, query, index=DEFAULT_ALIASES):
        self.index = index
        self.phrase = _Term(query, index)
        words = dict.fromkeys(_WORDS.findall(normalize('NFKC', query).casefold()))
        self.words = [_Term(word, index) for word in words] if 1 < len(words) <= 8 else []

    def _match(self, name):
        title = self.index.title(name)
        score, start, end = self.phrase.match(title)
        if score:
            return score, [(start, end)]
        hits = []
        for word in self.words:
            quality, start, end = word.match(title)
            if not quality:
                return 0, []
            hits.append((start, end))
        if not hits:
            return 0, []
        # Rank separated words independently of their input order. Prefer nearby
        # matches that together cover the title, then use the tab's own ordering.
        ranges = []
        for start, end in sorted(hits):
            if ranges and start <= ranges[-1][1]:
                ranges[-1] = (ranges[-1][0], max(end, ranges[-1][1]))
            else:
                ranges.append((start, end))
        covered = sum(end - start for start, end in ranges)
        gap = ranges[-1][1] - ranges[0][0] - covered
        return 1 + 12 * covered / len(title[0]) + 8 / (1 + gap) + (ranges[0][0] == 0), ranges

    def score(self, name):
        return self._match(name)[0]

    def sort_key(self, name, updated_at):
        """Newest version first within comparable matches, before pagination."""
        score = self.score(name)
        if not score:
            return None
        return bisect_right(_MATCH_BANDS, score), updated_at or '', score

    def highlights(self, name):
        """Return code point offsets in the untouched title, never markup."""
        _, ranges = self._match(name)
        if not ranges:
            return []
        positions = []
        for index, char in enumerate(name):
            normalized = normalize('NFKC', char).casefold()
            positions.extend([index] * len(_SEPARATORS.sub('', normalized)))
        if len(positions) != len(self.index.title(name)[0]):
            return []
        return [[positions[a], positions[b - 1] + 1] for a, b in ranges]
