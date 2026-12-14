"""Keep the short commands honest without running a nested pytest process."""

import pytest

from scripts import run_tests


def test_named_suites_resolve_and_core_contains_quick_checks():
    quick = run_tests.targets('quick')
    core = run_tests.targets('core')
    assert quick and set(quick) < set(core)
    for files in [quick, core, *(run_tests.targets('module', [name]) for name in run_tests.MODULES)]:
        assert files and len(files) == len(set(files))
        assert all((run_tests.ROOT / path).is_file() for path in files)


def test_combined_modules_run_each_file_once():
    library = run_tests.targets('module', ['library'])
    simulator = run_tests.targets('module', ['simulator'])
    both = run_tests.targets('module', ['library', 'simulator'])
    assert set(both) == set(library) | set(simulator)
    assert len(both) == len(set(both))


def test_full_keeps_default_discovery_and_exit_status(monkeypatch):
    def check_command(command, cwd):
        assert command == [run_tests.sys.executable, '-m', 'pytest', '-q']
        assert cwd == run_tests.ROOT
        return 1

    monkeypatch.setattr(run_tests.subprocess, 'call', check_command)
    assert run_tests.main(['full']) == 1


def test_invalid_suite_arguments_never_start_pytest(monkeypatch):
    monkeypatch.setattr(run_tests.subprocess, 'call', lambda *a, **kw: pytest.fail('unexpected pytest invocation'))
    for argv in (['module'], ['module', 'unknown'], ['quick', 'library'], ['full', 'accounts']):
        with pytest.raises(SystemExit) as exc:
            run_tests.main(argv)
        assert exc.value.code == 2
