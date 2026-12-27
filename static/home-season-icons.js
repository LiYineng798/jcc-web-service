// Presentation only. The two home lists keep their own public season IDs and defaults.
window.JccHomeSeasonIcons = (() => {
  const script = new URL(document.currentScript.src);
  // Add a main season here and provide home-icons/s<number>.png. A decimal uses "_".
  const themes = new Map([
    ['1', ['时空裂痕']], ['3.5', ['激战星海', '再战星海']], ['4.5', ['天选福星']],
    ['6', ['双城传说', '霓虹之夜']], ['7', ['巨龙之巢', '隐秘之海']],
    ['8', ['怪兽入侵', '怪物入侵', '铲铲市危机']], ['9', ['符文大陆传奇', '志在天际']],
    ['10', ['强音对决']], ['11', ['画之灵']], ['12', ['魔法乱斗']],
    ['13', ['双城传说II', '双城传说2']], ['14', ['赛博城市']], ['15', ['天下无双格斗大会']],
    ['16', ['英雄联盟传奇']], ['17', ['星神']], ['18', ['自然之力']], ['19', ['棱彩音乐盛典']],
  ]);
  const ids = new Map([
    ['lucky-lantern', '4.5'], ['s8-monsters-attack', '8'], ['s16-archive', '16'],
    ['s16-legends', '16'], ['s16-5-legends', '16.5'], ['s17-star-god', '17'],
  ]);
  // Only known shared artwork. Do not silently round an unfamiliar half-season down.
  const shared = new Map([['6.5', '6'], ['7.5', '7'], ['8.5', '8'], ['9.5', '9'], ['16.5', '16']]);
  const names = new Map();
  for (const [number, labels] of themes) {
    for (const name of labels) names.set(name, number);
  }

  function identify(season) {
    const id = String(season.id || '').trim().toLowerCase();
    const name = String(season.name || '').trim();
    const normalized = name.normalize('NFKC');
    const byId = ids.get(id) || /^s(\d+(?:[._-]\d+)?)(?=-|$)/.exec(id)?.[1].replace(/[_-]/, '.');
    const byName = /^s\s*(\d+(?:[._-]\d+)?)(?=$|[\s·:：-]|\p{Script=Han})/iu.exec(normalized)?.[1].replace(/[_-]/, '.');
    const number = byId || byName;
    const conflict = byId && byName && byId !== byName;
    const theme = number ? shared.get(number) || number : names.get(normalized);
    // Never construct paths from an arbitrary ID, title, or a client's internal set code.
    const icon = !conflict && themes.has(theme) ? 's' + theme.replace('.', '_') : '';
    const code = number && !conflict ? 'S' + number : '';
    const label = code && !byName && name && name.toLowerCase() !== id ? code + ' · ' + name : name || season.id;
    return { icon, code, label };
  }

  function describe(seasons) {
    const entries = seasons.map(identify);
    const counts = new Map();
    for (const { icon } of entries) counts.set(icon, (counts.get(icon) || 0) + 1);
    return entries.map(entry => ({ ...entry, showCode: counts.get(entry.icon) > 1 }));
  }

  const loaded = new Map();
  function load(icon) {
    if (!loaded.has(icon)) {
      const url = new URL('home-icons/' + icon + '.png' + script.search, script);
      loaded.set(icon, new Promise(resolve => {
        const image = new Image();
        image.onload = () => resolve(url.href);
        image.onerror = () => resolve(null);
        image.src = url.href;
      }));
    }
    return loaded.get(icon);
  }

  function mark(entry, compact = false) {
    const node = document.createElement('span');
    node.className = 'home-season-mark';
    node.setAttribute('aria-hidden', 'true');
    if (compact) {
      const short = document.createElement('span');
      short.textContent = entry.code || entry.label;
      node.append(short);
      node.classList.toggle('has-code', Boolean(entry.code));
      node.classList.toggle('show-code', entry.showCode);
    }
    if (entry.icon && (CSS.supports('mask-image', 'none') || CSS.supports('-webkit-mask-image', 'none'))) {
      // Each render owns its node. A slow previous image cannot overwrite a newer selection.
      load(entry.icon).then(url => {
        if (!url) return;
        node.style.setProperty('--season-icon', 'url("' + url + '")');
        node.classList.add('has-icon');
      });
    }
    return node;
  }

  return { describe, mark };
})();
