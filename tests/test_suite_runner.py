"""Keep the short commands honest without running a nested pytest process."""

from unittest.mock import Mock

import pytest

from scripts import run_tests


def test_named_suites_resolve_and_core_contains_quick_checks():
    quick = run_tests.targets('quick')
    core = run_tests.targets('core')
    assert quick and set(quick) < set(core)
    critical = (
        'auth', 'security', 'persistent_sessions', 'admin_audit_workspace', 'admin_live_season_display',
        'lineup_permissions', 'lineup_moderation', 'deck_lineup_codes', 'deck_submissions',
        'live_comp_versions', 'season_packages', 'config', 'db_migrations_module', 'migration_bug',
    )
    assert {f'tests/test_{name}.py' for name in critical} <= set(core)
    for files in [quick, core, *(run_tests.targets('module', [name]) for name in run_tests.MODULES)]:
        assert files and len(files) == len(set(files))
        assert all((run_tests.ROOT / path).is_file() for path in files)


def test_combined_modules_run_each_file_once(monkeypatch):
    library = run_tests.targets('module', ['library'])
    simulator = run_tests.targets('module', ['simulator'])
    both = run_tests.targets('module', ['library', 'simulator'])
    assert set(both) == set(library) | set(simulator)
    assert len(both) == len(set(both))

    invoke = Mock(return_value=0)
    monkeypatch.setattr(run_tests.subprocess, 'call', invoke)
    assert run_tests.main(['module', 'library', 'simulator', '--collect-only']) == 0
    invoke.assert_called_once_with(
        [run_tests.sys.executable, '-m', 'pytest', '-q', *both, '--collect-only'], cwd=run_tests.ROOT,
    )


def test_full_keeps_default_discovery_and_exit_status(monkeypatch):
    invoke = Mock(return_value=1)
    monkeypatch.setattr(run_tests.subprocess, 'call', invoke)
    assert run_tests.main(['full']) == 1
    invoke.assert_called_once_with([run_tests.sys.executable, '-m', 'pytest', '-q'], cwd=run_tests.ROOT)


def test_invalid_suite_arguments_never_start_pytest(monkeypatch):
    monkeypatch.setattr(run_tests.subprocess, 'call', lambda *a, **kw: pytest.fail('unexpected pytest invocation'))
    for argv in (['module'], ['module', 'unknown'], ['quick', 'library'], ['full', 'accounts']):
        with pytest.raises(SystemExit) as exc:
            run_tests.main(argv)
        assert exc.value.code == 2
