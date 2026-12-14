from pathlib import Path
from zipfile import ZipFile

from werkzeug.http import parse_options_header


def test_avatar_source_page_is_public_and_not_indexed(client):
    response = client.get('/avatar-source')
    assert response.status_code == 200
    assert response.headers['X-Robots-Tag'] == 'noindex'
    assert b'AGPL' in response.data
    assert b'avatar-lab/THIRD_PARTY_NOTICES.txt' in response.data


def test_avatar_source_download_uses_fixed_filename(client):
    instance = Path(client.application.instance_path)
    assert instance == Path(client.application.config['DATABASE']).parent
    assert client.get('/avatar-source/download').status_code == 404

    archive = instance / 'avatar-source' / 'source.zip'
    archive.parent.mkdir()
    with ZipFile(archive, 'w') as bundle:
        bundle.writestr('README.txt', 'avatar source')
    with client.get('/avatar-source/download') as response:
        assert response.status_code == 200
        disposition, options = parse_options_header(response.headers['Content-Disposition'])
        assert disposition == 'attachment'
        assert options['filename'] == 'jcc-avatar-corresponding-source.zip'
        assert response.data == archive.read_bytes()
    assert client.get('/avatar-source/download/../../config.py').status_code == 404
