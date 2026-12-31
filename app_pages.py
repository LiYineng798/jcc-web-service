import os
from time import monotonic

from flask import Response, abort, jsonify, redirect, request, send_from_directory, render_template, g, url_for

from auth import current_user, login_required
from db import get_db
from lineup_account_service import build_author_profile_payload
from lineup_read_service import build_lineup_detail_payload
from lineups_utils import lineup_season_manifest
from notice_service import get_active_notice
from lucky_openings import build_lucky_openings
from s11_items_service import recommendation_guide
from s11_artifacts_service import artifact_guide
from witch_rewards_service import reward_tiers, select_reward_tier
from s19_odds_service import odds_catalog
from golden_egg_service import golden_egg_rewards
from orange_fortune_service import PORTALS, card_guide, card_updates
from orange_creator_service import creator_config
from trait_ladder_service import calculator_data, reward_tiers as ladder_reward_tiers
from seo import (
    DEFAULT_DESCRIPTION,
    DEFAULT_TITLE,
    absolute_url,
    breadcrumb_json_ld,
    make_seo,
    robots_txt,
    season_label,
    sitemap_xml,
    truncate_text,
    webpage_json_ld,
    website_json_ld,
)
from scoring import score_map
from season_data_repository import asset_url
from season_reference_service import (
    build_champion_detail as build_season_champion_detail,
    catalog_seasons,
    champion_ids as season_champion_ids,
    find_champion_id_by_name,
    normalize_season_id,
    season_page_context,
    strip_scaling_tokens,
)
from season_visibility import DEFAULT_KINDS as DEFAULT_SURFACES, KINDS as SEASON_SURFACES, default_season_id, get_season, public_seasons
from settings_service import get_setting
from toolbox_service import check_tool_access, list_toolbox_tools, toolbox_state_version
from visits import tracked_template_response


def _guard_tool(tool_id):
    state, noindex = check_tool_access(
        tool_id,
        user=current_user(),
        preview=request.args.get('preview') == '1',
    )
    if state == 'not_found':
        abort(404)
    g.tool_preview = state == 'preview'
    return g.tool_preview, noindex


def _apply_preview_headers(response, is_preview):
    if is_preview:
        response.headers['Cache-Control'] = 'private, no-store'
        response.headers['X-Robots-Tag'] = 'noindex'
    return response


def _sitemap_entries():
    db = get_db()
    entries = [
        {'loc': absolute_url('/'), 'lastmod': None},
        {'loc': absolute_url('/patch-notes'), 'lastmod': None},
    ]
    for tool in list_toolbox_tools(db):
        entries.append({'loc': absolute_url(tool['url']), 'lastmod': None})
    for season in catalog_seasons():
        season_id = season['season_id']
        entries.append({'loc': absolute_url(f'/tools/seasons/{season_id}'), 'lastmod': None})
        entries.extend({
            'loc': absolute_url(f'/tools/seasons/{season_id}/champions/{champion_id}'),
            'lastmod': None,
        } for champion_id in season_champion_ids(season_id))

    lineup_rows = db.execute(
        "SELECT id, updated_at FROM lineups WHERE status = 'normal' ORDER BY updated_at DESC, id DESC"
    ).fetchall()
    entries.extend({'loc': absolute_url(f"/lineup/{row['id']}"), 'lastmod': row['updated_at']} for row in lineup_rows)

    author_rows = db.execute(
        '''
        SELECT users.username, MAX(lineups.updated_at) AS lastmod
        FROM users
        JOIN lineups ON lineups.user_id = users.id
        WHERE users.role != 'admin' AND lineups.status = 'normal'
        GROUP BY users.id, users.username
        ORDER BY users.username
        '''
    ).fetchall()
    entries.extend({'loc': absolute_url(f"/author/{row['username']}"), 'lastmod': row['lastmod']} for row in author_rows)

    from orange_deck_service import published_deck_entries
    entries.extend({'loc': absolute_url(f"/orange-decks/{row['id']}"), 'lastmod': row['updated_at']} for row in published_deck_entries())

    note_rows = db.execute(
        "SELECT id, published_at, updated_at FROM patch_notes WHERE status = 'published' ORDER BY published_at DESC, id DESC"
    ).fetchall()
    entries.extend({'loc': absolute_url(f"/patch-notes/{row['id']}"), 'lastmod': row['updated_at'] or row['published_at']} for row in note_rows)
    return entries


SITEMAP_CACHE_SECONDS = 3600


def register_page_routes(app):
    @app.template_global()
    def tool_page_url(**params):
        if g.get('tool_preview'):
            params['preview'] = '1'
        if request.args.get('preview_release'):
            params['preview_release'] = request.args['preview_release']
        return url_for(request.endpoint, **params)

    sitemap_cache = {'built_at': 0.0, 'xml': None, 'key': None}

    @app.get('/ui/seasonal-assets')
    def seasonal_assets():
        # A page open across midnight only needs the new artwork and next timer.
        response = app.make_response(render_template('seasonal_assets.html', seasonal_fragment=True))
        response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Robots-Tag'] = 'noindex'
        return response

    @app.get('/avatar-source')
    def avatar_source():
        available = os.path.isfile(os.path.join(app.instance_path, 'avatar-source', 'source.zip'))
        response = app.make_response(render_template('avatar_source.html', source_available=available))
        response.headers['X-Robots-Tag'] = 'noindex'
        response.headers['Cache-Control'] = 'no-cache'
        return response

    @app.get('/avatar-source/download')
    def avatar_source_download():
        return send_from_directory(os.path.join(app.instance_path, 'avatar-source'), 'source.zip',
                                   as_attachment=True, download_name='jcc-avatar-corresponding-source.zip', max_age=0)

    @app.get('/api/season-catalog')
    def public_season_catalog():
        surface = request.args.get('surface', 'library')
        if surface not in SEASON_SURFACES:
            return jsonify({'error': '展示类型无效'}), 400
        payload = {'seasons': public_seasons(surface)}
        if surface in DEFAULT_SURFACES:
            payload['default_season_id'] = default_season_id(surface)
        return jsonify(payload)

    @app.get('/robots.txt')
    def robots():
        return Response(robots_txt(), mimetype='text/plain')

    @app.get('/sitemap.xml')
    def sitemap():
        # Each worker observes release/visibility changes on its next request.
        # Retain the TTL for unrelated business records without retaining a
        # hidden season or a previous release's champion URLs for an hour.
        key = (request.url_root, tuple(
            (item['season_id'], item.get('release_id'), item.get('version_id'))
            for item in catalog_seasons()
        ), get_setting(get_db(), 'simulator_enabled', 'true'), toolbox_state_version(get_db()))
        now = monotonic()
        if sitemap_cache['xml'] is None or sitemap_cache['key'] != key or now - sitemap_cache['built_at'] > SITEMAP_CACHE_SECONDS:
            sitemap_cache['xml'] = sitemap_xml(_sitemap_entries())
            sitemap_cache.update(built_at=now, key=key)
        response = Response(sitemap_cache['xml'], mimetype='application/xml')
        response.headers['Cache-Control'] = 'public, max-age=0, must-revalidate'
        return response

    @app.get('/')
    def index():
        db = get_db()
        simulator_enabled = get_setting(db, 'simulator_enabled', 'true') == 'true'
        notice = get_active_notice(db)
        seo = make_seo(
            title=DEFAULT_TITLE,
            description=DEFAULT_DESCRIPTION,
            path='/',
            json_ld=[website_json_ld()],
        )
        return tracked_template_response(
            'index.html',
            'home',
            simulator_enabled=simulator_enabled,
            notice=notice,
            reference_seasons=catalog_seasons(),
            # The deck library is a sibling of the lineup library; render the requested one first.
            home_library='decks' if request.args.get('library') == 'decks' else 'lineups',
            deck_portals=PORTALS,
            seo=seo,
        )

    @app.get('/tools/s19-odds')
    def s19_odds_page():
        is_preview, noindex = _guard_tool('s19-odds')
        catalog = odds_catalog()
        topics = catalog['topics']
        key = request.args.get('topic', topics[0]['id'])
        topic = next((item for item in topics if item['id'] == key), None)
        if topic is None:
            abort(404)
        path = request.path if topic is topics[0] else f'{request.path}?topic={key}'
        return _apply_preview_headers(tracked_template_response(
            's19_odds.html', 's19_odds', topics=topics, topic=topic,
            icons=catalog['icons'], art=catalog['art'], details=catalog['details'],
            stars=catalog['stars'], stats=catalog['stats'], preview=is_preview,
            seo=make_seo(title=f"{topic['name']} · S19 概率表 - 金铲铲阵容库",
                         description='查询 S19 羁绊与弈子奖励、城邦、窃贼手套和强化符文概率。',
                         path=path, noindex=noindex),
        ), is_preview)

    @app.get('/tools/s19-smeech')
    def smeech_page():
        is_preview, tool_noindex = _guard_tool('s19-smeech')
        ensemble = next(topic for topic in odds_catalog()['topics'] if topic['id'] == 'ensemble')
        return _apply_preview_headers(tracked_template_response(
            'smeech.html', 'smeech', ensemble_rows=ensemble['tables'][0]['rows'], seo=make_seo(
                title='S19 史密奇解锁器 - 金铲铲阵容库',
                description='选择必选弈子、排除弈子和纹章，查找激活九个非唯一羁绊的阵容。',
                path='/tools/s19-smeech', noindex=tool_noindex),
        ), is_preview)

    @app.get('/tools/s18-trait-ladder')
    def trait_ladder_page():
        is_preview, tool_noindex = _guard_tool('s18-trait-ladder')
        return _apply_preview_headers(tracked_template_response(
            'trait_ladder.html', 'trait_ladder', ladder_data=calculator_data(), tiers=ladder_reward_tiers(),
            simulator_enabled=get_setting(get_db(), 'simulator_enabled', 'true') == 'true',
            seo=make_seo(title='S18 羁绊天梯计算器 - 金铲铲阵容库',
                         description='计算转职、拉克丝双倍贡献与螳螂进化下的多羁绊阵容，查询2至14羁绊阶段奖励。',
                         path='/tools/s18-trait-ladder', noindex=tool_noindex),
        ), is_preview)

    @app.get('/api/tools/orange-fortune-creator')
    def orange_creator_api():
        _guard_tool('orange-fortune-creator')
        response = jsonify(creator_config())
        response.headers['Cache-Control'] = 'no-store'
        return response

    @app.get('/tools/orange-fortune-creator')
    def orange_creator_page():
        is_preview, tool_noindex = _guard_tool('orange-fortune-creator')
        deck = request.args.get('deck', '')
        return _apply_preview_headers(tracked_template_response(
            'orange_creator.html', 'orange_creator', creator_data=creator_config(),
            import_deck_id=deck if deck.isdigit() else '',
            seo=make_seo(title='大橘大利创作者工具', description='搭配三张时间卡片与阵容，创作专属 3:4 卡组海报。',
                         path='/tools/orange-fortune-creator', noindex=tool_noindex),
        ), is_preview)

    @app.get('/tools/orange-fortune')
    def orange_fortune_page():
        is_preview, tool_noindex = _guard_tool('orange-fortune')
        guide = card_guide(request.args.get('q', ''), request.args.get('tier', ''),
                           request.args.get('category', ''), request.args.get('round', ''))
        return _apply_preview_headers(tracked_template_response(
            'orange_fortune.html', 'orange_fortune', **guide,
            simulator_enabled=get_setting(get_db(), 'simulator_enabled', 'true') == 'true',
            seo=make_seo(title='大橘大利 · 时间卡片图鉴 - 金铲铲阵容库',
                         description='英雄联盟传奇大橘大利时间卡片图鉴，按品阶、能量、类型和生效回合查找卡片，查看完整效果与三座传送门的准入规则。',
                         path='/tools/orange-fortune',
                         noindex=tool_noindex or bool(guide['query'] or guide['tier'] or guide['category'] or guide['round_value'])),
        ), is_preview)

    @app.get('/tools/time-card-updates')
    def time_card_updates_page():
        is_preview, noindex = _guard_tool('time-card-updates')
        updates = card_updates(request.args.get('card', ''))
        return _apply_preview_headers(tracked_template_response(
            'time_card_updates.html', 'time_card_updates', **updates,
            seo=make_seo(title='时间卡片更新 · 大橘大利 - 金铲铲阵容库',
                         description='查看大橘大利新增时间卡片的卡面、品阶、生效回合、能量、价值与完整效果。',
                         path=request.path, noindex=noindex),
        ), is_preview)

    @app.get('/tools/golden-egg')
    def golden_egg_page():
        is_preview, tool_noindex = _guard_tool('golden-egg')
        return _apply_preview_headers(tracked_template_response(
            'golden_egg.html', 'golden_egg', rewards=golden_egg_rewards(),
            simulator_enabled=get_setting(get_db(), 'simulator_enabled', 'true') == 'true',
            seo=make_seo(title='金蛋奖励 - 金铲铲阵容库',
                         description='查看金蛋海克斯与8组奖励组合，包含概率、物品图片和数量。',
                         path='/tools/golden-egg', noindex=tool_noindex),
        ), is_preview)

    @app.get('/tools/s18-witch-rewards')
    def witch_rewards_page():
        is_preview, tool_noindex = _guard_tool('s18-witch-rewards')
        selected = select_reward_tier(request.args.get('stacks', '365'))
        if selected is None:
            abort(400, description='请选择有效的魔女层数档位。')
        return _apply_preview_headers(tracked_template_response(
            'witch_rewards.html', 'witch_rewards', tiers=reward_tiers(), selected=selected,
            simulator_enabled=get_setting(get_db(), 'simulator_enabled', 'true') == 'true',
            seo=make_seo(title='S18 魔女层数奖励查询 - 金铲铲阵容库',
                         description='查询魔女各层数奖励概率、弈子星级、物品数量和预计价值。',
                         path='/tools/s18-witch-rewards', noindex=tool_noindex),
        ), is_preview)

    @app.get('/tools/s11-items')
    def s11_items_page():
        is_preview, tool_noindex = _guard_tool('s11-items')
        return _apply_preview_headers(tracked_template_response(
            's11_items.html', 's11_items', groups=recommendation_guide(),
            simulator_enabled=get_setting(get_db(), 'simulator_enabled', 'true') == 'true',
            seo=make_seo(title='S11 画之灵 · 全弈子推荐出装 - 金铲铲阵容库',
                         description='按费用查找画之灵60位弈子的推荐装备、备选装备与合成路径。',
                         path='/tools/s11-items', noindex=tool_noindex),
        ), is_preview)

    @app.get('/tools/s11-artifacts')
    def s11_artifacts_page():
        is_preview, tool_noindex = _guard_tool('s11-artifacts')
        # The hidden current value retains the fee for no-JS text searches;
        # a clicked fee button appends its new value after that field.
        costs = request.args.getlist('cost')
        cost = costs[-1] if costs else ''
        if cost not in ('', '1', '2', '3', '4', '5'):
            abort(400, description='请选择1至5费的推荐弈子。')
        guide = artifact_guide(request.args.get('q', ''), cost)
        return _apply_preview_headers(tracked_template_response(
            's11_artifacts.html', 's11_artifacts', **guide,
            simulator_enabled=get_setting(get_db(), 'simulator_enabled', 'true') == 'true',
            seo=make_seo(title='S11 画之灵 · 全神器装备推荐 - 金铲铲阵容库',
                         description='查找画之灵31件神器的效果与推荐弈子，支持神器名称、效果关键词、弈子名称与费用筛选。',
                         path='/tools/s11-artifacts', noindex=tool_noindex or bool(guide['query'] or cost)),
        ), is_preview)

    @app.get('/tools/s16-5-lucky-openings')
    def lucky_openings_page():
        is_preview, tool_noindex = _guard_tool('s16-5-lucky-openings')
        title = 'S16.5恭喜发财开局阵容码推荐'
        description = '查看九位五费弈子的福气临门专属效果，一键复制对应的恭喜发财开局阵容码。'
        path = '/tools/s16-5-lucky-openings'
        return _apply_preview_headers(tracked_template_response(
            'lucky_openings.html', 'lucky_openings',
            openings=build_lucky_openings(),
            simulator_enabled=get_setting(get_db(), 'simulator_enabled', 'true') == 'true',
            seo=make_seo(title=f'{title} - 金铲铲阵容库', description=description, path=path, noindex=tool_noindex,
                         json_ld=[webpage_json_ld(title, description, path), breadcrumb_json_ld([
                             {'name': '首页', 'path': '/'}, {'name': title, 'path': path},
                         ])]),
        ), is_preview)

    @app.get('/auth')
    def auth_page():
        return tracked_template_response(
            'auth.html',
            'auth',
            page_mode='login',
            seo=make_seo(title='登录 - 金铲铲阵容库', description='登录金铲铲阵容库账号。', path='/auth', noindex=True),
        )

    @app.get('/auth/register')
    def register_page():
        return tracked_template_response(
            'auth.html',
            'auth',
            page_mode='register',
            seo=make_seo(title='注册 - 金铲铲阵容库', description='注册金铲铲阵容库账号。', path='/auth/register', noindex=True),
        )

    @app.get('/favicon.ico')
    def favicon():
        return send_from_directory(
            os.path.join(app.root_path, 'static'),
            'favicon.ico',
            mimetype='image/vnd.microsoft.icon',
        )

    @app.get('/lineup/new')
    def lineup_create_page():
        # Two-code deck submission by default; explicit links retain ordinary and full editors.
        from deck_submission_service import LIMITS as SUBMISSION_LIMITS
        from orange_deck_service import LIMITS
        publish_type = request.args.get('type') if request.args.get('type') in ('lineup', 'deck') else 'submit'
        return tracked_template_response(
            'lineup_form.html',
            'lineup_editor',
            lineup_id='',
            page_mode='create',
            publish_type=publish_type, submission_limits=SUBMISSION_LIMITS,
            deck_id='', creator_data=creator_config(), limits=LIMITS,
            seo=make_seo(title='发布阵容或卡组 - 金铲铲阵容库', description='发布金铲铲阵容码或大橘大利卡组。', path='/lineup/new', noindex=True),
        )

    @app.get('/lineup/<int:lineup_id>/edit')
    def lineup_edit_page(lineup_id):
        return tracked_template_response(
            'lineup_form.html',
            'lineup_editor',
            lineup_id=lineup_id,
            page_mode='edit',
            publish_type='lineup',
            seo=make_seo(title='编辑阵容 - 金铲铲阵容库', description='编辑金铲铲阵容。', path=f'/lineup/{lineup_id}/edit', noindex=True),
        )

    @app.get('/lineup/<int:lineup_id>')
    def lineup_detail_page(lineup_id):
        payload, service_error, status_code = build_lineup_detail_payload(lineup_id, current_user())
        if service_error:
            abort(status_code)
        detail_season_label = next(
            (season['name'] for season in lineup_season_manifest()['seasons'] if season['id'] == payload['season_id']),
            season_label(payload['season_id']),
        )
        title = f"{payload['name']} - 金铲铲阵容码 - 金铲铲阵容库"
        description = truncate_text(
            f"{payload['name']}，{detail_season_label}阵容，作者{payload['owner_nickname']}，"
            f"评级{payload['rank_level']}，累计点赞{payload['like_count']}，累计复制{payload['copy_count']}。"
        )
        path = f'/lineup/{lineup_id}'
        seo = make_seo(
            title=title,
            description=description,
            path=path,
            noindex=payload['status'] != 'normal',
            json_ld=[
                webpage_json_ld(payload['name'], description, path),
                breadcrumb_json_ld([
                    {'name': '首页', 'path': '/'},
                    {'name': payload['name'], 'path': path},
                ]),
            ],
        )
        response = tracked_template_response(
            'lineup_detail.html',
            'lineup_detail',
            lineup_id=lineup_id,
            lineup=payload,
            lineup_season_label=detail_season_label,
            seo=seo,
        )
        if payload['status'] != 'normal':
            response.headers['Cache-Control'] = 'private, no-store'
        return response

    @app.get('/author/<username>')
    def author_page(username):
        payload, service_error, status_code = build_author_profile_payload(username, current_user(), score_map())
        if service_error:
            abort(status_code)
        profile = payload['profile']
        summary = payload['summary']
        noindex = summary['published_lineups'] == 0
        title = f"{profile['nickname']}的金铲铲阵容 - 金铲铲阵容库"
        description = truncate_text(
            f"{profile['nickname']}在金铲铲阵容库发布了{summary['published_lineups']}套公开阵容，"
            f"累计点赞{summary['total_likes']}，累计复制{summary['total_copies']}。"
        )
        return tracked_template_response(
            'author.html',
            'author',
            username=username,
            author_payload=payload,
            author_public_lineups=payload['lineups'][:6],
            seo=make_seo(title=title, description=description, path=f'/author/{username}', noindex=noindex),
        )

    @app.get('/tools/lineup-simulator')
    def lineup_simulator_page():
        creator_mode = request.args.get('creator') == 'orange-fortune'
        if creator_mode:
            if get_setting(get_db(), 'simulator_enabled', 'true') != 'true':
                abort(404)
            config = creator_config()
            if not config['simulator_available']:
                abort(404)
            # This editor is part of the creator page, not another page visit.
            return render_template(
                'lineup_simulator.html', creator_mode=True, creator_season=config['season_id'],
                seo=make_seo(title='大橘大利阵容配置', description='配置卡组的基础阵容。', path='/tools/orange-fortune-creator'),
            )
        is_preview, tool_noindex = _guard_tool('lineup-simulator')
        if not public_seasons('simulator'):
            abort(404)
        return _apply_preview_headers(tracked_template_response(
            'lineup_simulator.html',
            'lineup_simulator',
            creator_mode=False, creator_season='',
            seo=make_seo(title='阵容模拟器', description='在线搭配金铲铲阵容棋盘、弈子、装备和羁绊。',
                         path='/tools/lineup-simulator', noindex=tool_noindex),
        ), is_preview)

    @app.get('/live-comps/<season_id>/<live_comp_id>')
    def live_comp_detail_page(season_id, live_comp_id):
        from live_comps_helpers import find_live_comp, load_live_comps_manifest, public_live_comps_manifest, read_live_comps_payload_for_season
        manifest = public_live_comps_manifest(load_live_comps_manifest())
        if not any(item['id'] == season_id for item in manifest['seasons']):
            abort(404)
        payload, _, _, _, _ = read_live_comps_payload_for_season(season_id)
        item = find_live_comp(payload, live_comp_id)
        if not item or not item.get('hasFormationDetails'):
            abort(404)
        title = str(item.get('title') or '实时阵容站位')
        return tracked_template_response(
            'live_comp_detail.html',
            'live_comp_detail',
            item=item,
            season_id=season_id,
            live_comp_id=live_comp_id,
            seo=make_seo(title=f'{title}站位详情', description=f'查看{title}的弈子站位、装备与星级。', path=f'/live-comps/{season_id}/{live_comp_id}'),
        )

    @app.get('/tools/special-mechanics')
    def special_mechanics_page():
        is_preview, tool_noindex = _guard_tool('special-mechanics')
        return _apply_preview_headers(tracked_template_response(
            'special_mechanics.html',
            'special_mechanics',
            seo=make_seo(title='S8·怪兽入侵 特殊机制', description='查看S8怪兽入侵回归赛季特殊机制、战力形态和经济形态。',
                         path='/tools/special-mechanics', noindex=tool_noindex),
        ), is_preview)

    @app.get('/tools/artifact-guide')
    def artifact_guide_page():
        is_preview, tool_noindex = _guard_tool('artifact-guide')
        return _apply_preview_headers(tracked_template_response(
            'artifact_guide.html',
            'artifact_guide',
            seo=make_seo(title='S8·怪兽入侵 神器搭配指南', description='查看S8怪兽入侵英雄与神器的实战搭配推荐。',
                         path='/tools/artifact-guide', noindex=tool_noindex),
        ), is_preview)

    @app.get('/tools/returning-equipment')
    def returning_equipment_page():
        is_preview, tool_noindex = _guard_tool('returning-equipment')
        return _apply_preview_headers(tracked_template_response(
            'returning_equipment.html',
            'returning_equipment',
            seo=make_seo(title='S8·怪兽入侵 回归装备', description='查看S8怪兽入侵回归装备属性、组件和效果说明。',
                         path='/tools/returning-equipment', noindex=tool_noindex),
        ), is_preview)

    @app.get('/tools/seasons/<season_id>')
    def season_reference_page(season_id):
        normalized = normalize_season_id(season_id)
        if get_season('library', normalized) is None:
            abort(404)
        context = season_page_context(normalized)
        if context is None:
            abort(404)
        if season_id != normalized:
            return redirect(f'/tools/seasons/{normalized}', 301)
        season = context['season']
        mechanic_names = '、'.join(item['display_name'] for item in context['mechanics'] if item.get('display_name'))
        extra_sections = [name for name in ('强化符文' if context.get('has_augments') else '', mechanic_names) if name]
        section_text = f"弈子、羁绊{'与' + '、'.join(extra_sections) if extra_sections else ''}"
        return tracked_template_response(
            'season_reference.html',
            'season_reference',
            seo=make_seo(
                title=f"{season['display_name']}资料 - {section_text} - 金铲铲阵容库",
                description=f"查看金铲铲{season['display_name']}赛季的{section_text}资料。",
                path=f'/tools/seasons/{normalized}',
            ),
            **context,
        )

    @app.get('/tools/seasons/<season_id>/champions/<champion_id>')
    def season_champion_detail_page(season_id, champion_id):
        normalized = normalize_season_id(season_id)
        detail = build_season_champion_detail(normalized, champion_id)
        if detail is None:
            abort(404)
        if season_id != normalized:
            return redirect(f'/tools/seasons/{normalized}/champions/{champion_id}', 301)
        season = detail['season']
        champion = detail['champion']
        path = f'/tools/seasons/{normalized}/champions/{champion["id"]}'
        trait_names = '、'.join(trait['name'] for trait in detail['traits'])
        description = truncate_text(
            f"{season['display_name']} {champion['name']}，{champion['cost']}费弈子"
            f"{'，羁绊为' + trait_names if trait_names else ''}。"
            f"技能：{champion['skill']['name'] or ''}，{strip_scaling_tokens(champion['skill']['description'])}"
        )
        splash = champion['splash'] or champion['icon']
        return tracked_template_response(
            'season_champion_detail.html',
            'season_champion_detail',
            detail=detail,
            asset_root=asset_url(season['season_id']),
            seo=make_seo(
                title=f"{champion['name']} - {season['display_name']}弈子详情 - 金铲铲阵容库",
                description=description,
                path=path,
                image_path=f"{asset_url(season['season_id'])}/{splash}" if splash else None,
                json_ld=[
                    webpage_json_ld(champion['name'], description, path),
                    breadcrumb_json_ld([
                        {'name': '首页', 'path': '/'},
                        {'name': f"{season['display_name']}资料", 'path': f'/tools/seasons/{normalized}'},
                        {'name': champion['name'], 'path': path},
                    ]),
                ],
            ),
        )

    @app.get('/tools/s18-preview')
    def legacy_s18_preview_page():
        return redirect('/tools/seasons/s18', 301)

    @app.get('/tools/s16-5-preview')
    def legacy_s16_5_preview_page():
        return redirect('/tools/seasons/s16_5', 301)

    @app.get('/tools/s18-preview/champions/<champion_name>')
    def legacy_s18_champion_detail_page(champion_name):
        champion_id = find_champion_id_by_name('s18', champion_name)
        if champion_id is None:
            abort(404)
        return redirect(f'/tools/seasons/s18/champions/{champion_id}', 301)

    @app.get('/me')
    def account_page():
        user, error = login_required()
        if error:
            return error
        return tracked_template_response(
            'account.html',
            'account',
            seo=make_seo(title='个人中心 - 金铲铲阵容库', description='金铲铲阵容库个人中心。', path='/me', noindex=True),
        )

    @app.get('/me/lineup-notifications/<int:lineup_id>')
    def lineup_notification_page(lineup_id):
        user, error = login_required()
        if error:
            return error
        owned = get_db().execute(
            '''SELECT 1 FROM lineups l JOIN lineup_moderation m ON m.lineup_id=l.id
               WHERE l.id=? AND l.user_id=?''', (lineup_id, user['id']),
        ).fetchone()
        if not owned:
            abort(404)
        response = tracked_template_response(
            'lineup_notification.html', 'lineup_notification', lineup_id=lineup_id,
            seo=make_seo(title='阵容处理通知 - 金铲铲阵容库', description='查看阵容处理结果并提交修改。',
                         path=f'/me/lineup-notifications/{lineup_id}', noindex=True),
        )
        response.headers['Cache-Control'] = 'private, no-store'
        return response

    @app.get('/api/site-config')
    def site_config():
        db = get_db()
        return jsonify({
            'simulator_enabled': get_setting(db, 'simulator_enabled', 'true') == 'true',
            'notice': get_active_notice(db),
        })

    @app.get('/api/health')
    def health():
        return jsonify({'ok': True})


def register_test_helpers(app, get_table_names_func, lookup_captcha_answer_func):
    app.get_table_names = get_table_names_func
    app.lookup_captcha_answer_for_tests = lookup_captcha_answer_func
