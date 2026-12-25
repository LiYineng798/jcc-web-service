(function (global) {
  'use strict';

  const { el, button, todayInputValue } = global.JccAdminCore;
  const endpoint = '/api/admin/experience/search-review';
  const scopes = { regular: '常规排序', latest: '最新', hot: '最热', rising: '上升', recommended: '推荐', ss: 'SS' };
  const devices = { mobile: '手机', tablet: '平板', desktop: '电脑', unknown: '未知设备' };

  function select(name, label, options) {
    const control = el('select');
    control.name = name;
    control.setAttribute('aria-label', label);
    control.append(new Option(label, ''));
    for (const [value, text] of Object.entries(options)) control.append(new Option(text, value));
    return control;
  }

  function dateField(label, name) {
    const input = el('input');
    input.type = 'date';
    input.name = name;
    input.required = true;
    input.max = todayInputValue();
    input.setAttribute('aria-label', label);
    return input;
  }

  function inventory(data, seasons, item, addAlias) {
    const content = el('div', 'review-inventory');
    const current = data.total == null ? '本赛季已下架' : '本赛季 ' + data.total + ' 套';
    const ss = data.ss == null || data.total == null ? '' : ' · SS ' + data.ss + ' 套';
    const local = el('div');
    local.append(el('strong', '', current + ss));
    if (data.titles.length) {
      const titles = el('ul');
      for (const name of data.titles) titles.append(el('li', '', name));
      local.append(titles);
    }
    const elsewhere = Object.entries(data.other_seasons);
    const other = el('div');
    other.append(el('strong', '', '其他赛季'));
    if (elsewhere.length) {
      const list = el('ul');
      for (const [id, count] of elsewhere) list.append(el('li', '', (seasons[id] || id) + ' · ' + count + ' 套'));
      other.append(list);
    } else {
      other.append(el('p', '', '暂无匹配'));
    }
    const advice = el('div');
    advice.append(el('strong', '', '当前复查'));
    let reason = '暂未匹配，核对叫法或检查阵容是否收录。';
    if (data.total == null) reason = '该赛季当前未公开，无法复查当时的结果。';
    else if (data.total && data.ss === 0) reason = '本赛季有匹配，SS 范围内没有。';
    else if (data.total) reason = '当前已能搜到，建议抽查匹配的标题。';
    else if (elsewhere.length) reason = '仅在其他赛季有匹配，建议核对所属赛季。';
    else if (item.followup) reason = '核对改搜词与原词是否指同一阵容。';
    advice.append(el('p', '', reason));
    if (data.total === 0 && !elsewhere.length) advice.append(button('添加别名', addAlias));
    content.append(local, other, advice);
    return content;
  }

  function create({ api, workbenchPanel, shiftExperienceDate, aliases }) {
    let panel, results, status, season, scope, device, start, end, week, month;
    let controller, activeDetail, loadedAt = 0;
    let period = '7';

    function comparison(item, signal) {
      const box = el('details', 'review-comparison');
      const form = el('form');
      const change = dateField('调整日期', 'change');
      change.max = shiftExperienceDate(todayInputValue(), -8);
      const days = select('days', '前后各 7 天', { 30: '前后各 30 天' });
      days.setAttribute('aria-label', '对比周期');
      days.addEventListener('change', () => {
        change.max = shiftExperienceDate(todayInputValue(), -Number(days.value || 7) - 1);
      });
      const label = el('label', '', '调整日期');
      label.append(change);
      const submit = el('button', 'small-button', '对比');
      submit.type = 'submit';
      form.append(label, days, submit);
      const output = el('div', 'review-periods');
      output.setAttribute('role', 'status');
      form.addEventListener('input', () => output.replaceChildren());
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const payload = { query: item.query, season: item.season_id, scope: item.scope,
          device: device.value, change: change.value, days: Number(days.value || 7) };
        form.inert = true;
        output.textContent = '查询中…';
        try {
          const data = await api(endpoint + '/compare', {
            method: 'POST', signal, body: JSON.stringify(payload),
          });
          const enough = Math.min(data.before.searches, data.after.searches) >= 20;
          output.replaceChildren();
          for (const [title, values] of [['调整前', data.before], ['调整后', data.after]]) {
            const block = el('div');
            const rate = enough ? ' · 无结果率 ' + (100 * values.zero_results / values.searches).toFixed(1) + '%' : '';
            block.append(el('strong', '', title + ' · ' + values.start + ' 至 ' + values.end),
              el('p', '', '搜索 ' + values.searches + ' 次 · 无结果 ' + values.zero_results +
                ' 次 · 影响 ' + values.affected + ' 人' + rate));
            output.append(block);
          }
          if (!enough) output.append(el('small', '', '单侧不足 20 次，仅展示样本数。'));
        } catch (error) {
          if (!signal.aborted) output.textContent = error.message;
        } finally {
          form.inert = false;
        }
      });
      box.append(el('summary', '', '对比调整前后'), form, output);
      return box;
    }

    function closeDetail() {
      if (!activeDetail) return;
      activeDetail.request.abort();
      activeDetail.trigger.setAttribute('aria-expanded', 'false');
      activeDetail.trigger.removeAttribute('aria-controls');
      activeDetail.row.remove();
      activeDetail = null;
    }

    async function toggleDetail(trigger, anchor, item, seasons) {
      const wasOpen = trigger === activeDetail?.trigger;
      closeDetail();
      if (wasOpen) return;
      const request = new AbortController();
      const row = el('tr', 'review-detail');
      const cell = el('td');
      cell.colSpan = anchor.cells.length;
      cell.id = 'review-public-inventory';
      cell.setAttribute('aria-live', 'polite');
      cell.textContent = '正在复查公开阵容…';
      row.append(cell);
      anchor.after(row);
      trigger.setAttribute('aria-expanded', 'true');
      trigger.setAttribute('aria-controls', cell.id);
      activeDetail = { trigger, row, request };
      try {
        const data = await api(endpoint + '/check', {
          method: 'POST', signal: request.signal,
          body: JSON.stringify({ query: item.query, season: item.season_id, scope: item.scope }),
        });
        if (!request.signal.aborted) {
          const addAlias = (_, control) => aliases.suggest(item, control, () => {
            if (request.signal.aborted || !row.isConnected) return;
            closeDetail();
            trigger.focus({ preventScroll: true });
            toggleDetail(trigger, anchor, item, seasons);
          });
          cell.replaceChildren(inventory(data, seasons, item, addAlias), comparison(item, request.signal));
        }
      } catch (error) {
        if (request.signal.aborted) return;
        const retry = button('重试', () => {
          closeDetail();
          trigger.focus({ preventScroll: true });
          toggleDetail(trigger, anchor, item, seasons);
        });
        cell.replaceChildren(el('span', '', '复查失败 '), retry);
      }
    }

    function renderTable(data) {
      const headers = ['关键词', '赛季与范围', '搜索次数', '无结果', '无结果率', '影响人数'];
      if (data.followups) headers.push('后续改搜');
      headers.push('建议排查');
      const table = el('table', 'review-table');
      table.setAttribute('aria-label', '需要排查的搜索');
      const header = table.createTHead().insertRow();
      for (const label of headers) {
        const th = el('th', '', label);
        th.scope = 'col';
        header.append(th);
      }
      const body = table.createTBody();
      for (const item of data.items) {
        const row = body.insertRow();
        row.className = 'review-record';
        const trigger = button('', () => toggleDetail(trigger, row, item, data.seasons), 'review-term');
        trigger.append(el('bdi', '', item.query));
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-label', '复查 ' + item.query);
        const where = el('span', '', data.seasons[item.season_id] || item.season_id);
        where.append(el('small', '', scopes[item.scope]));
        const cells = [trigger, where, item.searches, item.zero_results, item.zero_pct + '%', item.affected];
        if (data.followups) {
          const next = item.followup;
          const label = el('span', '', next ? next.query : '—');
          if (next) label.append(el('small', '', next.visitors + ' 人'));
          cells.push(label);
        }
        cells.push(item.scope === 'ss' ? '核对 SS' : item.followup ? '核对别名' : '核对赛季');
        cells.forEach((value, index) => {
          const cell = row.insertCell();
          cell.dataset.label = headers[index];
          cell.append(value instanceof Node ? value : String(value));
        });
        row.addEventListener('click', event => {
          if (!event.target.closest('button') && !window.getSelection()?.toString()) trigger.click();
        });
      }
      return table;
    }

    async function load(days = '', refresh = false) {
      controller?.abort();
      closeDetail();
      controller = new AbortController();
      const { signal } = controller;
      period = days;
      const params = new URLSearchParams({ season: season.value, scope: scope.value, device: device.value });
      if (days) params.set('days', days);
      else { params.set('start', start.value); params.set('end', end.value); }
      if (refresh) params.set('refresh', '1');
      week.setAttribute('aria-pressed', String(days === '7'));
      month.setAttribute('aria-pressed', String(days === '30'));
      results.setAttribute('aria-busy', 'true');
      results.inert = true;
      status.textContent = '查询中…';
      try {
        const data = await api(endpoint + '?' + params, { signal });
        if (signal.aborted) return;
        start.value = data.start;
        end.value = data.end;
        const selected = season.value;
        const options = Object.entries(data.seasons).map(([id, name]) => new Option(name, id));
        if (selected && !options.some(o => o.value === selected)) options.push(new Option(season.selectedOptions[0].text, selected));
        season.replaceChildren(new Option('全部赛季', ''), ...options);
        season.value = selected;
        loadedAt = Date.now();
        status.textContent = data.items.length === 20 ? '前 20 项' : data.items.length + ' 项';
        if (data.items.length) results.replaceChildren(renderTable(data));
        else results.replaceChildren(el('p', 'review-empty', data.summary.searches
          ? '该范围内暂无需要排查的搜索' : '该范围内暂无搜索记录'));
      } catch (error) {
        if (signal.aborted) return;
        loadedAt = 0;
        status.textContent = '';
        const errorBox = el('div', 'review-empty');
        errorBox.setAttribute('role', 'alert');
        errorBox.append(el('span', '', error.message), button('重试', () => load(period, true)));
        results.replaceChildren(errorBox);
      } finally {
        if (!signal.aborted) {
          controller = null;
          results.removeAttribute('aria-busy');
          results.inert = false;
        }
      }
    }

    function setup() {
      const form = el('form', 'review-dates');
      start = dateField('开始日期', 'start');
      end = dateField('结束日期', 'end');
      start.value = shiftExperienceDate(todayInputValue(), -7);
      end.value = shiftExperienceDate(todayInputValue(), -1);
      const presets = el('div', 'review-presets');
      week = button('近 7 天', () => load('7', true));
      month = button('近 30 天', () => load('30', true));
      presets.append(week, month);
      const submit = el('button', 'small-button', '查询');
      submit.type = 'submit';
      form.append(presets, start, el('span', '', '至'), end, submit);
      form.addEventListener('submit', event => { event.preventDefault(); load('', true); });
      form.addEventListener('input', () => {
        period = '';
        week.setAttribute('aria-pressed', 'false');
        month.setAttribute('aria-pressed', 'false');
      });
      panel = workbenchPanel('需要排查的搜索', '搜索 ≥ 5 次，至少 3 人未搜到，无结果率 ≥ 60%', form);
      panel.classList.add('search-review');
      const filters = el('div', 'review-filters');
      season = select('season', '全部赛季', {});
      scope = select('scope', '全部范围', scopes);
      device = select('device', '全部设备', devices);
      status = el('span', 'admin-meta');
      status.setAttribute('role', 'status');
      filters.append(season, scope, device, status);
      filters.addEventListener('change', () => { if (form.reportValidity()) load(period); });
      results = el('div', 'review-results');
      panel.querySelector('.admin-workspace-body').append(filters, results);
    }

    return {
      view() {
        if (!panel) setup();
        if (!panel.isConnected) closeDetail();
        if (!controller && Date.now() - loadedAt > 30000) load(period);
        return panel;
      },
    };
  }
  global.JccSearchReview = { create };
})(window);
