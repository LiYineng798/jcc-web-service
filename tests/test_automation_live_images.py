"""Transport contract tests run entirely offline."""
import io
import os
import stat
import time
from contextlib import nullcontext
from unittest.mock import Mock

import pytest
from flask import Flask
from PIL import Image

import automation_live_images as images
from automation_service import AutomationError


@pytest.fixture
def image_app():
    # These offline tests need only current_app.config.
    return Flask(__name__)


def test_cached_image_is_readable_before_publication(image_app, tmp_path, monkeypatch):
    encoded = io.BytesIO()
    Image.new('RGB', (1, 1)).save(encoded, format='JPEG')
    data = encoded.getvalue()
    monkeypatch.setattr(images, 'download_image', lambda *args: data)
    chmod = Mock(wraps=os.chmod)
    replace = os.replace

    def publish(temp, target):
        chmod.assert_called_once_with(temp, 0o644)
        assert temp.read_bytes() == data
        replace(temp, target)

    monkeypatch.setattr(images.os, 'chmod', chmod)
    monkeypatch.setattr(images.os, 'replace', publish)
    with image_app.app_context():
        image_app.config.update(AUTOMATION_LIVE_IMAGE_SOURCES='https://images.example/art', LIVE_COMPS_ASSET_DIR=tmp_path)
        url = images.ImageCache()('https://images.example/art/hero.jpg')
    cached = tmp_path / url.rsplit('/', 1)[1]
    assert cached.read_bytes() == data
    if os.name == 'posix':
        assert stat.S_IMODE(cached.stat().st_mode) == 0o644


@pytest.mark.parametrize(('status', 'body', 'length', 'allowed'), [
    (302, b'', None, False), (200, b'abcd', '4', False),
    (200, b'abcd', None, False), (200, b'abc', None, True),
])
def test_fetch_pins_peer_uses_tls_hostname_and_stream_limit(image_app, monkeypatch, status, body, length, allowed):
    with image_app.app_context():
        image_app.config['AUTOMATION_LIVE_IMAGE_SOURCES'] = 'https://images.example/units'
        parsed = images.image_target('https://images.example/units/hero.png')
    monkeypatch.setattr(images, 'public_address', lambda host: '192.0.2.1')
    raw, tls, context = Mock(), Mock(), Mock()
    connect = Mock(return_value=nullcontext(raw))
    monkeypatch.setattr(images.socket, 'create_connection', connect)
    monkeypatch.setattr(images.ssl, 'create_default_context', lambda: context)
    context.wrap_socket.return_value = nullcontext(tls)
    conn, response = Mock(), Mock()
    monkeypatch.setattr(images.http.client, 'HTTPSConnection', lambda *args, **kwargs: conn)
    conn.getresponse.return_value = response
    response.status = status
    response.getheader.side_effect = lambda name, default=None: length if name == 'Content-Length' else default
    response.read1.side_effect = io.BytesIO(body).read1
    if allowed:
        assert images.download_image(parsed, 3, time.monotonic() + 30) == body
    else:
        with pytest.raises(AutomationError):
            images.download_image(parsed, 3, time.monotonic() + 30)
    assert connect.call_args.args == (('192.0.2.1', 443),)
    context.wrap_socket.assert_called_once_with(raw, server_hostname='images.example')
    assert conn.request.call_count == 1
    conn.close.assert_called_once()


def test_image_sources_reject_literal_and_unsafe_paths(image_app):
    with image_app.app_context():
        image_app.config['AUTOMATION_LIVE_IMAGE_SOURCES'] = 'https://192.0.2.1,https://images.example/art'
        for url in ('https://192.0.2.1/a', 'https://images.example/artifact/a', 'https://images.example/art/%2e/a',
                    'https://images.example/art/a?url=other', 'https://other.example/art/a',
                    'https://images.example:8443/art/a', 'file:///tmp/a'):
            with pytest.raises(AutomationError):
                images.image_target(url)
