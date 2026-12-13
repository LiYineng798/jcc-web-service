"""Same-patch corrections are deliberately narrower than a global sell-price fallback."""
import pytest

from scripts.season_library.prepare_s19_simulator import apply_champions
from season_package_format import PackageError


def test_seven_costs_and_bands_are_independent_of_the_shop_group():
    bands = ['K/DA', '五杀乐队', '真实伤害', '离子火花', '心之钢']
    traits = [
        {'id': str(index), 'name': name, 'description': '', 'extensions': {}}
        for index, name in enumerate(bands + ['音乐总监'])
    ]
    traits[-1]['description'] = '客串：' + '、'.join(bands)
    kda = traits[0]
    kda['description'] = '按照总星级发布新歌。 (3)《第一首》 (5)《第二首》'
    kda['breakpoints'] = [{'min_units': n, 'effect': kda['description']} for n in (3, 5)]
    champions, heroes = [], []
    for i, name in enumerate(['迦娜', '提莫', '娑娜', '洛', '史密奇', '纳什男爵']):
        price = 5 if i < 2 else 7
        champions.append({'id': str(i), 'name': name, 'cost': 5, 'extensions': {},
                          'stats_by_star': {'1': {'sell_price': price}}})
        heroes.append({'chessId': i, 'price': price, 'role': '魔法术师'})
    apply_champions(champions, traits, heroes)
    assert [c['cost'] for c in champions] == [5, 5, 7, 7, 7, 7]
    assert all(c['role'] == '魔法术师' for c in champions)
    assert champions[2]['extensions']['simulator']['guest_trait_ids'] == ['0', '1', '2', '3', '4']
    assert kda['extensions']['simulator']['count_mode'] == 'star_sum'
    assert [p['effect'] for p in kda['breakpoints']] == ['《第一首》', '《第二首》']


def test_seven_cost_correction_stops_on_conflicting_data():
    champion = {'id': '1', 'name': '测试', 'cost': 5, 'stats_by_star': {'1': {'sell_price': 7}}}
    with pytest.raises(PackageError, match='七费数据冲突'):
        apply_champions([champion], [], [{'chessId': 1, 'price': 5}])
