window.JccAssistantLiveUpload = function ({ api, account, isCurrent }) {
  const { el, button } = window.JccAdminCore;
  const box = el('section', 'assistant-panel assistant-live-upload');
  const title = el('h2', '', '实时阵容上传');
  const form = el('form');
  const seasonField = el('div', 'assistant-field');
  const seasonLabel = el('label', '', '赛季'); seasonLabel.htmlFor = 'liveUploadSeason';
  const season = el('select'); season.name = 'season_id'; season.id = seasonLabel.htmlFor;
  for (const s of account.live_comp_upload_seasons) season.add(new Option(s.name, s.id));
  season.disabled = season.options.length === 1;
  seasonField.append(seasonLabel, season);
  const fileField = el('label', 'assistant-field', '阵容 JSON');
  const file = el('input'); file.type = 'file'; file.name = 'file'; file.required = true;
  file.accept = '.json,application/json'; fileField.append(file);
  const parse = el('button', 'small-button is-active', '解析文件'); parse.type = 'submit';
  const summary = el('div'); summary.id = 'liveUploadPreview';
  const actions = el('div', 'card-actions');
  const status = el('p', 'assistant-message'); status.setAttribute('role', 'status');
  const base = '/live-comps/uploads', key = 'jcc-live-upload-' + account.user_id;
  let job, busy = false, generation = 0;
  form.append(seasonField, fileField, parse);
  box.append(title, form, summary, actions, status);

  function setBusy(value) {
    busy = value; parse.disabled = file.disabled = value;
    season.disabled = value || season.options.length === 1;
    actions.querySelectorAll('button').forEach(b => { b.disabled = value; });
  }
  function message(value, error = false) {
    status.textContent = value;
    status.classList.toggle('assistant-error', error);
  }
  function reset() {
    generation++; job = null; sessionStorage.removeItem(key);
    summary.replaceChildren(); actions.replaceChildren(); message(''); parse.hidden = false;
  }
  function render(next) {
    job = next; sessionStorage.setItem(key, next.job_id);
    season.value = next.season_id; parse.hidden = true;
    actions.replaceChildren();
    summary.replaceChildren(el('strong', '', next.filename), el('p', '',
      `${next.total} 套 · 新增 ${next.added} · 变更 ${next.changed} · 移除 ${next.removed}`));
    if (next.missing_ids.length) {
      const missing = el('details'); missing.append(el('summary', '', `缺码 ${next.missing_ids.length} 套`),
        el('p', '', next.missing_ids.join('、'))); summary.append(missing);
    }
    if (next.status === 'preview') {
      message('');
      actions.append(button('保存草稿', () => start(false)));
      if (account.live_comp_upload_access === 'publish' && !next.missing_ids.length)
        actions.append(button('直接上线', () => start(true), 'small-button is-active'));
    } else if (next.status === 'running' || next.status === 'queued') {
      message(next.stage === 'committing' ? '正在保存版本' : next.status === 'queued' ? '已排队' :
        `准备图片 ${next.image_done}/${next.image_total}`);
    } else {
      const outcomes = { published: '已上线', draft: '已保存草稿', draft_conflict: '线上已更新，已保存草稿' };
      const errors = { session_invalid: '账号已失效', invalid_image: '图片不可用', upload_forbidden: '上传授权已撤销', grant_changed: '上传授权已变更',
        worker_interrupted: '处理已中断', input_changed: '文件已变化', missing_codes: '文件仍有缺码', preview_expired: '解析已过期' };
      message(next.error_code === 'publish_interrupted' ? '上线中断，已保存草稿' :
        outcomes[next.outcome] || errors[next.error_code] || '上传失败', next.status === 'failed');
      if (next.outcome === 'published') {
        const link = el('a', 'small-button', '查看线上榜单');
        link.href = '/?live_season=' + encodeURIComponent(next.season_id); actions.append(link);
      }
      actions.append(button('选择新文件', () => { form.reset(); reset(); file.focus(); }));
    }
  }
  async function poll(id, token) {
    let seconds = 3;
    while (isCurrent() && generation === token) {
      await new Promise(resolve => setTimeout(resolve, seconds * 1000));
      if (!isCurrent() || generation !== token) return;
      try {
        const next = await api(base + '/' + id);
        if (!isCurrent() || generation !== token) return;
        render(next);
        if (!['queued', 'running'].includes(next.status)) { setBusy(false); return; }
        seconds = Math.min(10, seconds + 1);
      } catch (err) {
        if (!isCurrent() || generation !== token) return;
        if (err.status === 429 || !err.status || err.status >= 500) { seconds = err.retryAfter || 10; continue; }
        setBusy(false); reset(); message(err.message, true); return;
      }
    }
  }
  async function start(publish) {
    if (busy || !job) return;
    setBusy(true);
    try {
      const next = await api(base + '/' + job.job_id + '/start', { method: 'POST', body: JSON.stringify({ publish }) });
      if (!isCurrent()) return;
      render(next);
      if (['queued', 'running'].includes(next.status)) poll(next.job_id, generation);
      else setBusy(false);
    } catch (err) { setBusy(false); message(err.message, true); }
  }
  form.addEventListener('change', reset);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !file.files.length) return;
    if (file.files[0].size > account.live_comp_max_bytes) { message('文件超过上传大小限制', true); return; }
    const data = new FormData(); data.append('season_id', season.value); data.append('file', file.files[0]);
    setBusy(true); message('正在解析');
    try {
      const next = await api(base + '/preview', { method: 'POST', body: data });
      if (isCurrent()) { render(next); actions.querySelector('button')?.focus(); }
    } catch (err) { message(err.message, true); }
    finally { setBusy(false); }
  });
  const previous = sessionStorage.getItem(key);
  if (previous) {
    setBusy(true);
    api(base + '/' + previous).then(next => {
      if (!isCurrent()) return;
      render(next);
      if (['queued', 'running'].includes(next.status)) poll(previous, generation);
      else setBusy(false);
    }).catch(err => { if (isCurrent()) { reset(); setBusy(false); message(err.message, true); } });
  }
  return [box];
};
