window.JccAssistantLiveUpload = function ({ api, account, isCurrent }) {
  const { el, button } = window.JccAdminCore;
  const box = document.querySelector('#assistantLiveUpload').content.firstElementChild.cloneNode(true);
  const seasonField = box.querySelector('.upload-season');
  const zone = box.querySelector('.upload-dropzone'), file = zone.querySelector('input');
  const preview = box.querySelector('#liveUploadPreview'), status = preview.querySelector('[role=status]');
  const counts = preview.querySelector('dl'), progress = preview.querySelector('progress');
  const missing = preview.querySelector('details'), actions = preview.querySelector('.upload-actions');
  const base = '/live-comps/uploads', key = 'jcc-live-upload-' + account.user_id;
  const seasons = account.live_comp_upload_seasons;
  let seasonId = seasons[0].id, selected = null, job = null, locked = false, generation = 0;

  if (seasons.length === 1) {
    const name = el('span', 'upload-season-name', seasons[0].name);
    name.id = 'liveUploadSeason'; name.title = seasons[0].name;
    seasonField.append(name);
  } else if (seasons.length <= 4) {
    const group = el('fieldset', 'upload-segments');
    group.id = 'liveUploadSeason';
    group.append(el('legend', 'upload-native', '赛季'));
    for (const season of seasons) {
      const label = el('label'), radio = el('input', 'upload-native');
      radio.type = 'radio'; radio.name = 'season_id'; radio.value = season.id;
      radio.checked = season.id === seasonId;
      label.append(radio, el('span', '', season.name)); group.append(label);
    }
    seasonField.append(group);
  } else {
    const select = el('select'); select.id = 'liveUploadSeason'; select.name = 'season_id'; select.setAttribute('aria-label', '赛季');
    for (const season of seasons) select.add(new Option(season.name, season.id));
    seasonField.append(select);
  }

  function setLocked(value) {
    locked = file.disabled = value;
    seasonField.querySelectorAll('fieldset, select').forEach(control => { control.disabled = value; });
    actions.querySelectorAll('button').forEach(control => { control.disabled = value; });
    delete zone.dataset.dragging;
  }
  function showFile(name, bytes) {
    zone.classList.toggle('has-file', Boolean(name));
    zone.querySelector('strong').textContent = name || '选择或拖入 JSON';
    const size = bytes < 1024 ? bytes + ' B' : bytes < 1024 * 1024 ?
      (bytes / 1024).toFixed(1) + ' KB' : (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    zone.querySelector('.upload-size').textContent = name && Number.isFinite(bytes) ? ' · ' + size : '';
    zone.querySelector('.upload-replace').hidden = !name;
  }
  function message(text, tone = '') {
    preview.hidden = false; status.textContent = text; status.dataset.tone = tone;
  }
  function resetPreview() {
    generation++; job = null; sessionStorage.removeItem(key);
    counts.hidden = progress.hidden = missing.hidden = preview.hidden = true;
    missing.open = false; actions.replaceChildren(); status.textContent = '';
  }
  const current = token => isCurrent() && token === generation;

  async function parse(chosen) {
    resetPreview();
    selected = chosen;
    showFile(chosen?.name, chosen?.size);
    if (!chosen) return;
    if (chosen.size > account.live_comp_max_bytes) { message('文件超过上传大小限制', 'error'); return; }
    const token = generation;
    const data = new FormData(); data.append('season_id', seasonId); data.append('file', chosen);
    message('正在解析');
    try {
      const next = await api(base + '/preview', { method: 'POST', body: data });
      if (current(token)) render(next);
    } catch (err) {
      if (current(token)) message(err.message, 'error');
    }
  }
  seasonField.addEventListener('change', event => {
    seasonId = event.target.value;
    parse(selected);
  });
  file.addEventListener('change', () => {
    const chosen = file.files[0];
    file.value = ''; // Selecting the same file again should retry the preview.
    if (chosen) parse(chosen);
  });
  zone.addEventListener('dragover', event => {
    event.preventDefault();
    if (!locked && event.dataTransfer.types.includes('Files')) {
      event.dataTransfer.dropEffect = 'copy'; zone.dataset.dragging = 'true';
    }
  });
  zone.addEventListener('dragleave', event => {
    if (!zone.contains(event.relatedTarget)) delete zone.dataset.dragging;
  });
  zone.addEventListener('drop', event => {
    event.preventDefault(); delete zone.dataset.dragging;
    if (locked) return;
    const files = event.dataTransfer.files;
    if (files.length === 1) parse(files[0]);
    else if (files.length) { parse(null); message('请选择一个 JSON 文件', 'error'); }
  });

  function render(next) {
    if (next.unchanged) {
      resetPreview();
      setLocked(false);
      message('与当前线上一致，无需上传', 'done');
      actions.append(button('选择新文件', () => file.click()));
      return false;
    }
    job = next;
    sessionStorage.setItem(key, next.job_id);
    seasonId = next.season_id;
    seasonField.querySelectorAll('input').forEach(radio => { radio.checked = radio.value === seasonId; });
    const select = seasonField.querySelector('select');
    if (select) select.value = seasonId;
    showFile(next.filename, next.total_bytes);
    counts.hidden = false;
    counts.querySelectorAll('dd').forEach(node => { node.textContent = next[node.dataset.count]; });
    missing.hidden = !next.missing_ids.length;
    if (!missing.hidden && missing.dataset.job !== next.job_id) {
      missing.querySelector('summary').textContent = `缺码 ${next.missing_ids.length} 套`;
      missing.querySelector('ul').replaceChildren(...next.missing_ids.map(id => el('li', '', id)));
      missing.dataset.job = next.job_id;
    }
    actions.replaceChildren();
    const working = next.status === 'running' || next.status === 'queued';
    setLocked(working);
    progress.hidden = !(working && next.image_total && next.stage === 'downloading_images');
    if (!progress.hidden) { progress.max = next.image_total; progress.value = next.image_done; }
    if (next.status === 'preview') {
      message('已解析');
      const direct = account.live_comp_upload_access === 'publish';
      actions.append(button('保存草稿', () => start(false), direct ? 'small-button' : 'small-button is-active'));
      if (direct) actions.append(button('直接上线', () => start(true), 'small-button is-active'));
    } else if (working) {
      message(next.stage === 'committing' ? '正在保存版本' : next.status === 'queued' ? '已排队' :
        `准备图片 ${next.image_done}/${next.image_total}`);
    } else {
      const outcomes = { published: '已上线', draft: '已保存草稿', draft_conflict: '线上已更新，已保存草稿' };
      const errors = { session_invalid: '账号已失效', invalid_image: '图片不可用', upload_forbidden: '上传授权已撤销', grant_changed: '上传授权已变更',
        worker_interrupted: '处理已中断', input_changed: '文件已变化', missing_codes: '文件仍有缺码', preview_expired: '解析已过期' };
      message(next.error_code === 'publish_interrupted' ? '上线中断，已保存草稿' :
        outcomes[next.outcome] || errors[next.error_code] || '上传失败', next.status === 'failed' ? 'error' : 'done');
      if (next.outcome === 'published') {
        const link = el('a', 'small-button', '查看线上榜单');
        link.href = '/?live_season=' + encodeURIComponent(next.season_id); actions.append(link);
      }
      actions.append(button('选择新文件', () => file.click()));
    }
    return working;
  }
  async function poll(id, token) {
    let seconds = 3;
    while (current(token)) {
      await new Promise(resolve => setTimeout(resolve, seconds * 1000));
      if (!current(token)) return;
      try {
        const next = await api(base + '/' + id);
        if (!current(token) || !render(next)) return;
        seconds = Math.min(10, seconds + 1);
      } catch (err) {
        if (!current(token)) return;
        if (err.status === 429 || !err.status || err.status >= 500) { seconds = err.retryAfter || 10; continue; }
        setLocked(false); resetPreview(); message(err.message, 'error'); return;
      }
    }
  }
  async function start(publish) {
    if (locked || job?.status !== 'preview') return;
    const token = generation;
    setLocked(true); message('正在提交');
    try {
      const next = await api(base + '/' + job.job_id + '/start', { method: 'POST', body: JSON.stringify({ publish }) });
      if (current(token) && render(next)) poll(next.job_id, token);
    } catch (err) { if (current(token)) { setLocked(false); message(err.message, 'error'); } }
  }
  const previous = sessionStorage.getItem(key);
  if (previous) {
    const token = generation;
    setLocked(true);
    api(base + '/' + previous).then(next => {
      if (current(token) && render(next)) poll(previous, token);
    }).catch(err => {
      if (current(token)) { setLocked(false); resetPreview(); message(err.message, 'error'); }
    });
  }
  return [box];
};
