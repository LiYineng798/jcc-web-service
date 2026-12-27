async function writeClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) { /* A browser may still allow copying a selection. */ }
  const focused = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none;font-size:16px';
  document.body.append(field);
  try {
    field.select();
    field.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch (_) {
    return false;
  } finally {
    field.remove();
    focused?.focus({ preventScroll: true });
  }
}

async function copyLiveCompCode(item, control, { seasonId, source, csrfToken, onCopied }) {
  if (!item.jccCode || !await writeClipboard(item.jccCode)) {
    window.jccNotify.show('复制失败，请手动复制阵容码', { variant: 'error' });
    return false;
  }
  if (onCopied) {
    onCopied();
  } else {
    window.jccNotify.show('阵容码已复制', { variant: 'success', title: '复制成功' });
    window.jccChristmas?.snowman(control);
  }

  // The public detail page has no session data. Keep the clipboard gesture synchronous
  // and obtain a token only for the subsequent, best-effort statistics request.
  try {
    if (!csrfToken) {
      const response = await fetch('/api/me', { cache: 'no-store' });
      if (response.ok) csrfToken = (await response.json()).csrf_token;
    }
    if (csrfToken) {
      const query = new URLSearchParams({ season: seasonId, source });
      await fetch(`/api/live-comps/${encodeURIComponent(item.id)}/copy?${query}`, {
        method: 'POST', headers: { 'X-CSRF-Token': csrfToken }, keepalive: true,
      });
    }
  } catch (_) { /* The code is already on the clipboard. */ }
  return true;
}
