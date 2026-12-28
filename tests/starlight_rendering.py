"""Run against serve_home_cards_preview.py outside Christmas with Python Playwright.

Exercise the decoration API without changing the preview account or clipboard.
"""
import os

from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get('HOME_CARD_PREVIEW_URL', 'http://127.0.0.1:5136')


def check_header(browser):
    page = browser.new_page(viewport={'width': 1360, 'height': 900}, device_scale_factor=2)
    page.add_init_script("""
        Object.defineProperty(navigator, 'deviceMemory', { value: 8 });
        Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 });
        const schedule = window.setTimeout;
        window.setTimeout = (fn, ms, ...args) =>
            schedule(fn, ms >= 11000 && ms <= 19000 ? 1250 : ms, ...args);
    """)
    requests = []
    page.on('request', lambda r: requests.append(r.url) if '/starlight/' in r.url else None)
    page.goto(BASE)
    expect(page.locator('.starlight-sticker.is-idle')).to_have_count(1)
    # The idle nod needs no animated resource, including at double density.
    assert len(requests) == 3 and all('-hd.webp' in url and '-motion' not in url for url in requests)
    button = page.locator('.starlight-sticker[data-reaction="copy"]')
    box = button.bounding_box()
    for direction in (-1, 1):
        page.mouse.move(box['x'] + box['width'] * (.5 + .28 * direction), box['y'] + box['height'] / 2)
        page.wait_for_function("""direction => {
          const button = document.querySelector('.starlight-sticker.is-pointed');
          return button && direction * parseFloat(button.style.getPropertyValue('--lean')) > 0;
        }""", arg=direction, timeout=2500)
    motion = button.locator('.starlight-motion')
    expect(motion).to_be_visible()
    assert 'cheer-motion-hd.webp' in motion.get_attribute('src')
    assert button.evaluate("""b => {
        const clip = b.querySelector('.starlight-motion');
        if (!b.classList.contains('is-peeking') || !clip.naturalWidth) return false;
        b.click();
        return !b.classList.contains('is-peeking') && clip === b.querySelector('.starlight-motion');
    }""")
    expect(button.locator('.starlight-flecks')).to_have_count(1)
    expect(motion).to_have_count(0)
    assert len(requests) == 4
    page.mouse.move(1, 1)
    expect(page.locator('.is-pointed')).to_have_count(0)
    page.close()


def check_stickers(page):
    page.goto(BASE)
    assert page.locator('#starlightStickers').count(), 'This check needs the post-Christmas preview.'
    page.get_by_role('tab', name='最新', exact=True).click()
    card = page.locator('.home-lineup-card').first
    expect(card.locator('[data-slot="icon"]').first).to_be_visible()
    copy = card.locator('.home-card-copy')
    favorite = card.locator('[data-card-action="bookmark"]')
    visitor = page.locator('.starlight-visitor')
    motion = page.locator('.starlight-motion')

    # Repeated successes must not replace the running gesture.
    assert copy.evaluate("""button => {
        window.jccSeasonal.react(button);
        const first = document.querySelector('.starlight-visitor');
        window.jccSeasonal.react(button);
        return first && first === document.querySelector('.starlight-visitor');
    }""")
    expect(visitor.locator('.starlight-motion')).to_be_visible()
    favorite.evaluate("button => window.jccSeasonal.react(button, 'favorite')")
    expect(visitor).to_have_attribute('data-reaction', 'favorite')
    expect(visitor.locator('.starlight-motion')).to_be_visible()
    expect(motion).to_have_count(1)
    # The destination must track the bookmark glyph, including on narrow cards.
    assert favorite.evaluate("""button => {
        const node = document.querySelector('.starlight-visitor');
        const icon = button.querySelector('svg').getBoundingClientRect();
        const x = parseFloat(node.style.left) + parseFloat(node.style.getPropertyValue('--goal-x'));
        const y = parseFloat(node.style.top) + parseFloat(node.style.getPropertyValue('--goal-y'));
        return Math.abs(x - scrollX - icon.left - icon.width / 2) < 1 &&
            Math.abs(y - scrollY - icon.top - icon.height / 2) < 1;
    }""")
    assert favorite.evaluate("""button => {
        window.jccSeasonal.unfavorite(button);
        return !!document.querySelector('.starlight-return') && !document.querySelector('.starlight-visitor');
    }""")
    expect(page.locator('.starlight-return')).to_have_count(0)

    copy.evaluate('button => window.jccSeasonal.react(button)')
    expect(visitor).to_be_visible()
    page.evaluate("window.scrollBy({top: 180, behavior: 'instant'})")
    expect(visitor).to_have_count(0, timeout=1000)
    page.evaluate("window.scrollTo({top: 0, behavior: 'instant'})")
    sticker = page.locator('.starlight-sticker[data-reaction=like]')
    sticker.tap()
    expect(motion).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.locator('#seasonFilterToggle').tap()
    expect(page.locator('#seasonFilterToggle')).to_have_attribute('aria-expanded', 'true')
    expect(motion).to_have_count(0)
    sticker.evaluate('button => button.dispatchEvent(new PointerEvent("pointerenter", {pointerType: "mouse"}))')
    expect(motion).to_have_count(0)
    page.locator('#seasonFilterToggle').tap()
    page.emulate_media(reduced_motion='reduce')
    expect(sticker).to_be_disabled()
    favorite.evaluate('button => window.jccSeasonal.unfavorite(button)')
    expect(page.locator('.starlight-return')).to_have_count(0)


if __name__ == '__main__':
    with sync_playwright() as pw:
        for engine in (pw.chromium, pw.webkit):
            browser = engine.launch()
            check_header(browser)
            for width in (390, 535, 1280):
                page = browser.new_page(viewport={'width': width, 'height': 1000}, has_touch=True)
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                check_stickers(page)
                assert not errors, errors
                page.close()
                print(engine.name, width, 'OK')
            browser.close()
