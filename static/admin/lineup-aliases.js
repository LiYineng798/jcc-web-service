(function (global) {
  'use strict';

  const { el, button } = global.JccAdminCore;
  const url = '/api/admin/lineup-aliases';
  const normalize = word => word.normalize('NFKC').trim().toLowerCase();
  const terms = group => [group.name, ...group.builtin, ...group.custom];
  const primary = 'small-button alias-primary';
  const pageSize = 12;

  function field(label, control) {
    const wrap = el('label', '', label);
    wrap.append(control);
    return wrap;
  }

  function previewResult(data) {
    const box = el('div', 'alias-preview');
    box.append(el('strong', '', '「' + data.query + '」  ' + data.before + ' → ' + data.after + ' 套'),
      el('span', '', '全部公开赛季'));
    if (data.added.length) box.append(el('p', '', '新增  ' + data.added.join('、')));
    if (data.removed.length) box.append(el('p', '', '不再匹配  ' + data.removed.join('、')));
    return box;
  }

  function create({ api, workbenchPanel }) {
    let panel, search, scope, list, add, status, library, loading;
    let page = 1;

    function editor(snapshot, { group, term = '', suggestion = '' }, onSave) {
      const owners = new Map();
      const options = el('datalist');
      options.id = 'alias-names';
      for (const entry of snapshot.groups) {
        for (const word of terms(entry)) owners.set(word, entry);
        options.append(new Option('', entry.name));
      }
      const modal = el('dialog', 'alias-editor');
      modal.setAttribute('aria-labelledby', 'alias-heading');
      const heading = el('h2', '', group?.custom.length ? '编辑自定义别名' : '添加自定义别名');
      heading.id = 'alias-heading';
      const name = el('input');
      name.maxLength = 24;
      name.value = group?.name || owners.get(normalize(suggestion))?.name || suggestion;
      name.setAttribute('list', options.id);
      name.readOnly = Boolean(group);
      name.autocomplete = 'off';
      const known = el('div', 'alias-known');
      const words = el('textarea');
      words.rows = 3;
      words.spellcheck = false;
      words.placeholder = '多个别名用空格或顿号分隔';
      words.value = group ? group.custom.join('、') : term;
      const result = el('div', 'alias-result');
      result.setAttribute('role', 'status');
      const actions = el('div', 'alias-actions');
      const preview = button('预览匹配', () => submit(true));
      const save = button('保存', () => submit(false), primary);
      const cancel = button('取消', () => modal.close());
      actions.append(preview, cancel, save);
      modal.append(heading, field('名称', name), options, known, field('自定义别名', words), result, actions);

      function update() {
        const key = normalize(name.value);
        const owner = owners.get(key);
        known.replaceChildren();
        if (owner && key !== owner.name) known.append(el('div', '', '归入「' + owner.name + '」'));
        if (owner?.builtin.length) known.append(el('div', '', '内置别名　' + owner.builtin.join('、')));
        if (!group && owner?.custom.length) known.append(el('div', '', '已有自定义别名　' + owner.custom.join('、')));
        result.replaceChildren();
        save.disabled = preview.disabled = !key || (!group?.custom.length && !words.value.trim());
      }

      let busy = false;
      async function submit(isPreview) {
        if (busy) return;
        const key = normalize(name.value);
        const owner = owners.get(key);
        const entered = normalize(words.value).split(/[\s、,]+/).filter(Boolean);
        if (!group?.custom.length && !entered.length) {
          result.replaceChildren(el('div', 'alias-error', '请填写自定义别名'));
          return;
        }
        const existing = owner?.custom || [];
        // The review shortcut and the global Add button only append to an existing group.
        const custom = group ? entered : [...existing, ...entered];
        const target = owner?.name || key;
        if (!isPreview && !custom.length && !confirm('清空「' + target + '」的全部自定义别名？')) return;
        const payload = { name: target, custom, version: snapshot.version };
        if (isPreview) {
          payload.query = custom.find(word => !existing.includes(word)) ||
            existing.find(word => !custom.includes(word)) || custom[0] || target;
        }
        busy = true;
        name.readOnly = words.readOnly = save.disabled = preview.disabled = true;
        cancel.disabled = true;
        result.textContent = isPreview ? '正在预览…' : '正在保存…';
        try {
          const data = await api(isPreview ? url + '/preview' : url, {
            method: isPreview ? 'POST' : 'PUT', body: JSON.stringify(payload),
          });
          if (isPreview) {
            result.replaceChildren(previewResult(data));
          } else {
            modal.close();
            global.jccNotify.show('已保存「' + target + '」的自定义别名', { variant: 'success' });
            onSave(data, target);
          }
        } catch (error) {
          const alert = el('div', 'alias-error', error.message);
          if (error.status === 409) {
            alert.append(button('重新加载', () => {
              modal.close();
              onSave(null);
            }));
          }
          result.replaceChildren(alert);
        } finally {
          busy = false;
          name.readOnly = Boolean(group);
          words.readOnly = save.disabled = preview.disabled = cancel.disabled = false;
        }
      }

      modal.addEventListener('input', update);
      modal.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
      modal.addEventListener('close', () => modal.remove(), { once: true });
      document.body.append(modal);
      update();
      modal.showModal();
      (name.value ? words : name).focus();
    }

    function edit(group) {
      editor(library, { group }, (data, target) => {
        if (!data) return load();
        library = data;
        // Keep the edited group visible even when the filter was the old spelling.
        const saved = data.groups.find(g => g.name === target);
        if (saved && (!group || !matches(saved, normalize(search.value)))) {
          search.value = target;
          scope.value = '';
          page = 1;
        }
        draw();
        search.focus({ preventScroll: true });
      });
    }

    function matches(group, key) {
      return (!scope.value || group[scope.value].length) && terms(group).some(word => word.includes(key));
    }

    function draw() {
      if (!library) return;
      const key = normalize(search.value);
      const rows = library.groups.filter(g => matches(g, key));
      const pages = Math.ceil(rows.length / pageSize);
      page = Math.max(1, Math.min(pages, page));
      status.textContent = rows.length + ' 个词组';
      if (!rows.length) {
        list.replaceChildren(el('p', 'alias-empty', key ? '未找到匹配的词组' : '暂无自定义别名'));
        return;
      }
      const table = el('table', 'alias-table');
      table.setAttribute('aria-label', '别名库');
      const head = table.createTHead().insertRow();
      for (const text of ['名称', '内置别名', '自定义别名', '']) head.append(el('th', '', text));
      const body = table.createTBody();
      for (const entry of rows.slice((page - 1) * pageSize, page * pageSize)) {
        const row = body.insertRow();
        row.append(el('th', '', entry.name));
        for (const values of [entry.builtin, entry.custom]) {
          row.append(el('td', values.length ? '' : 'alias-absent', values.join('、') || '—'));
        }
        const label = entry.custom.length ? '编辑' : '添加';
        const open = button(label, () => edit(entry), 'alias-edit');
        open.setAttribute('aria-label', label + '「' + entry.name + '」的自定义别名');
        row.insertCell().append(open);
      }
      list.replaceChildren(table);
      if (pages > 1) {
        const nav = el('div', 'alias-pages');
        const turn = delta => {
          page += delta;
          draw();
          search.focus({ preventScroll: true });
          panel.scrollIntoView({ block: 'start' });
        };
        nav.append(button('上一页', () => turn(-1), 'small-button', page === 1),
          el('span', '', page + ' / ' + pages), button('下一页', () => turn(1), 'small-button', page === pages));
        list.append(nav);
      }
    }

    async function load() {
      if (loading) return;
      loading = true;
      add.disabled = true;
      list.inert = true;
      status.textContent = '加载中…';
      try {
        library = await api(url);
        add.disabled = false;
        draw();
      } catch (error) {
        library = null;
        status.textContent = '';
        list.replaceChildren(el('span', '', error.message), button('重试', load));
      } finally {
        loading = false;
        list.inert = false;
      }
    }

    function setup() {
      add = button('新增别名', () => edit(), primary);
      panel = workbenchPanel('别名库', '', add);
      panel.classList.add('alias-library');
      status = panel.querySelector('.admin-section-title p');
      status.setAttribute('role', 'status');
      search = el('input');
      search.type = 'search';
      search.placeholder = '搜索名称或别名';
      search.setAttribute('aria-label', search.placeholder);
      scope = el('select');
      scope.setAttribute('aria-label', '词组范围');
      scope.append(new Option('全部词组', ''), new Option('内置词组', 'builtin'), new Option('含自定义别名', 'custom'));
      const controls = el('div', 'alias-controls');
      controls.append(search, scope);
      controls.addEventListener('input', () => { page = 1; draw(); });
      list = el('div', 'alias-list');
      panel.querySelector('.admin-workspace-body').append(controls, list);
    }

    return {
      view() {
        if (!panel) setup();
        if (!panel.isConnected) load();
        return panel;
      },
      async suggest(item, control, refresh) {
        control.disabled = true;
        try {
          const data = await api(url);
          if (control.isConnected) editor(data, { term: item.query, suggestion: item.followup?.query }, refresh);
        } finally {
          control.disabled = false;
        }
      },
    };
  }

  global.JccLineupAliases = { create };
})(window);
