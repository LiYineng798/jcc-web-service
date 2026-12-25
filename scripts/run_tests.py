"""Run a named subset of the Web pytest suite without changing pytest discovery."""

import argparse
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]

# File stems keep new tests in each selected file in the same run.
QUICK = 'app_pages_service schema auth security settings perf_fixes notifications ui_routes'
MODULES = {
    'home': 'ui_routes perf_fixes notifications experience search_review seo visits',
    'accounts': 'auth security password_reset persistent_sessions account account_profile '
                'user_avatars avatar_source notification_center',
    'admin': 'admin admin_audit_service admin_audit_workspace admin_dashboard_service '
             'admin_user_service admin_report_service admin_lineup_service admin_pagination '
             'admin_score_order admin_season_display admin_live_season_display admin_live_tools '
             'admin_live_comp_service admin_patch_notes notice notice_targets settings',
    'library': 'season_reference season_visibility admin_season_display',
    'simulator': 'lineup_simulator_rebuild s19_simulator simulator_data_builder settings '
                 'season_visibility simulator_blur_images simulator_webp_images',
    'seasons': 'season_packages season_lifecycle season_visibility season_registration '
               'time_card_packages season_library_build admin_season_display',
    'automation': 'automation automation_live_upload automation_live_images notice_targets',
    'lineups': 'lineup_permissions lineup_moderation lineup_read_service lineup_search lineup_aliases lineup_write_service '
               'lineup_interaction_service lineup_account_service lineups_query lineups_serialization '
               'lineups_utils lineup_detail_ui interactions add_lineup_bug lineup_bridge_service scoring',
    'decks': 'orange_decks orange_deck_data_schema deck_codes_permissions deck_lineup_codes '
             'deck_copies deck_submissions deck_query_cost deck_analytics',
    'live': 'live_comps live_comp_versions live_comp_upload_admin live_comp_manual_codes '
            'admin_live_tools admin_live_comp_service admin_live_season_display '
            'automation_live_upload automation_live_images',
    'db': 'config db_adapter db_connection_modes db_pool_lifecycle db_migrations_module '
          'db_schema_module schema migration_bug orange_deck_data_schema backup_database',
}
CORE = (
    QUICK, MODULES['accounts'], MODULES['db'], MODULES['library'], MODULES['simulator'],
    MODULES['automation'],
    'admin admin_user_service admin_audit_workspace admin_live_season_display experience search_review '
    'lineup_permissions lineup_moderation lineup_search lineup_aliases lineup_write_service deck_codes_permissions '
    'deck_lineup_codes deck_submissions deck_copies live_comp_versions '
    'live_comp_upload_admin season_packages repository_safety suite_runner',
)


def targets(suite, modules=()):
    if suite == 'full':
        # No paths: preserve normal discovery, including tests outside tests/.
        return []
    if suite == 'module':
        groups = [MODULES[name] for name in modules]
    else:
        groups = {'quick': (QUICK,), 'core': CORE}[suite]
    return [f'tests/test_{stem}.py' for stem in dict.fromkeys(' '.join(groups).split())]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('suite', choices=('quick', 'module', 'core', 'full'))
    parser.add_argument('modules', nargs='*', metavar='MODULE', help=', '.join(MODULES))
    parser.add_argument('--collect-only', action='store_true', help='List selected tests without running them')
    args = parser.parse_args(argv)
    if args.suite == 'module':
        if not args.modules or not set(args.modules) <= MODULES.keys():
            parser.error('Choose one or more modules: ' + ', '.join(MODULES))
    elif args.modules:
        parser.error('Only the module suite accepts module names')

    paths = targets(args.suite, args.modules)
    command = [sys.executable, '-m', 'pytest', '-q', *paths]
    if args.collect_only:
        command.append('--collect-only')
    print('Running:', ' '.join(command), flush=True)
    return subprocess.call(command, cwd=ROOT)


if __name__ == '__main__':
    sys.exit(main())
