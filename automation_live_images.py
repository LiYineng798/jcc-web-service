"""Restricted upload image policy. Only this downloader makes outbound requests."""
import hashlib
import http.client
import io
import ipaddress
import os
import re
import socket
import ssl
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

from flask import current_app
from PIL import Image

from automation_service import AutomationError
from live_comps_helpers import LIVE_COMP_ASSET_ROUTE

IMAGE_LIMIT = 2 * 1024 * 1024
TOTAL_LIMIT = 64 * 1024 * 1024
URL_LIMIT = 512
GLOBAL_UNICAST_V6 = ipaddress.ip_network('2000::/3')
FORMATS = {'JPEG': 'jpg', 'PNG': 'png', 'GIF': 'gif', 'WEBP': 'webp'}


def image_error(message='图片地址或内容无效'):
    return AutomationError(message, 400, 'invalid_image')


def image_target(value):
    if not isinstance(value, str) or len(value) > 2048:
        raise image_error()
    prefix = LIVE_COMP_ASSET_ROUTE + '/'
    if value.startswith(prefix):
        name = value[len(prefix):]
        root = Path(current_app.config['LIVE_COMPS_ASSET_DIR']).resolve()
        if not re.fullmatch(r'[\w-][\w.-]{0,200}\.(?:jpg|jpeg|gif|webp|png)', name, re.I):
            raise image_error('请选择本站已有图片')
        target = (root / name).resolve()
        if target.parent != root or not target.is_file():
            raise image_error('本站图片不存在')
        return None

    # A literal, canonical directory path avoids proxy/origin differences in decoding.
    if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(?::443)?/[a-zA-Z0-9_./~-]+', value):
        raise image_error('图片来源未获授权')
    parsed = urlsplit(value)
    host = parsed.hostname
    if not host or host.endswith('.') or set(parsed.path.split('/')) & {'.', '..'} or '//' in parsed.path:
        raise image_error()
    try:
        socket.inet_aton(host)  # Includes numeric and legacy IPv4 spellings.
    except OSError:
        pass
    else:
        raise image_error()
    for origin in current_app.config['AUTOMATION_LIVE_IMAGE_SOURCES'].split(','):
        source = urlsplit(origin.strip())
        if (source.scheme == 'https' and source.netloc.lower() == host
                and parsed.path.startswith(source.path.rstrip('/') + '/') and not source.query and not source.fragment):
            return parsed
    raise image_error('图片来源未获授权')


def public_address(host):
    answers = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    for _, _, _, _, addr in answers:
        ip = ipaddress.ip_address(addr[0])
        if (not ip.is_global or ip.is_multicast or (ip.version == 6 and ip not in GLOBAL_UNICAST_V6)
                or getattr(ip, 'ipv4_mapped', None)
                or getattr(ip, 'sixtofour', None) or getattr(ip, 'teredo', None)):
            raise image_error('图片源不可访问')
    if not answers:
        raise image_error('图片源不可访问')
    return answers[0][4][0]


def remaining(deadline):
    timeout = min(10, deadline - time.monotonic())
    if timeout <= 0:
        raise image_error('图片处理超时')
    return timeout


def download_image(parsed, limit, deadline):
    address = public_address(parsed.hostname)
    context = ssl.create_default_context()
    # Connect to the checked IP. Verify TLS and send Host for the original hostname.
    with socket.create_connection((address, 443), timeout=remaining(deadline)) as raw:
        with context.wrap_socket(raw, server_hostname=parsed.hostname) as tls:
            connection = http.client.HTTPSConnection(parsed.hostname, context=context)
            connection.sock = tls
            try:
                connection.request('GET', parsed.path, headers={'Accept-Encoding': 'identity'})
                response = connection.getresponse()
                if response.status != 200 or response.getheader('Content-Encoding', 'identity') != 'identity':
                    raise image_error('图片源未返回可用图片')
                content_length = response.getheader('Content-Length')
                if content_length and int(content_length) > limit:
                    raise image_error('图片超过大小限制')
                data = bytearray()
                while len(data) <= limit:
                    tls.settimeout(remaining(deadline))
                    chunk = response.read1(min(65536, limit + 1 - len(data)))
                    if not chunk:
                        if content_length and len(data) != int(content_length):
                            raise image_error('图片下载不完整')
                        return bytes(data)
                    data.extend(chunk)
                raise image_error('图片超过大小限制')
            finally:
                connection.close()


class ImageCache:
    def __init__(self):
        self.urls = {}
        self.total = 0
        self.deadline = time.monotonic() + 120

    def __call__(self, url):
        parsed = image_target(url)
        if parsed is None:
            return url
        if url in self.urls:
            return self.urls[url]
        if len(self.urls) >= URL_LIMIT:
            raise image_error('远程图片数量过多')
        try:
            data = download_image(parsed, min(IMAGE_LIMIT, TOTAL_LIMIT - self.total), self.deadline)
            with Image.open(io.BytesIO(data), formats=list(FORMATS)) as bitmap:
                if bitmap.width * bitmap.height > 16_000_000:
                    raise image_error('图片尺寸过大')
                ext = FORMATS[bitmap.format]
                bitmap.verify()
        except (OSError, http.client.HTTPException, ValueError, Image.DecompressionBombError) as error:
            if isinstance(error, AutomationError):
                raise
            raise image_error('图片下载或解析失败') from error
        self.total += len(data)
        name = hashlib.sha256(data).hexdigest() + '.' + ext
        directory = Path(current_app.config['LIVE_COMPS_ASSET_DIR'])
        directory.mkdir(parents=True, exist_ok=True)
        target = directory / name
        if not target.exists():
            file = tempfile.NamedTemporaryFile(dir=directory, delete=False)
            temp = Path(file.name)
            try:
                with file:
                    file.write(data)
                # Nginx serves this public asset under a separate user.
                os.chmod(temp, 0o644)
                os.replace(temp, target)
            finally:
                temp.unlink(missing_ok=True)
        self.urls[url] = f'{LIVE_COMP_ASSET_ROUTE}/{name}'
        return self.urls[url]
