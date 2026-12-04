(() => {
  'use strict';

  const DATA_URL = 'data/dashboard.json';
  const AUTO_REFRESH_MS = 60_000;
  const STALE_AFTER_MS = 15 * 60_000;
  const statuses = [
    ['passed', 'Passed', '#1ca77d'],
    ['failed', 'Failed', '#eb4657'],
    ['blocked', 'Blocked', '#8e3bc5'],
    ['retest', 'Retest', '#ffad26'],
    ['test_paused', 'Test Paused', '#f57a9a'],
    ['untested', 'Untested', '#aebbc7'],
    ['skipped', 'Skipped', '#4d91d7']
  ];

  const ui = {
    selector: document.querySelector('[data-run-selector]'),
    project: document.querySelector('[data-project-filter]'),
    message: document.querySelector('[data-message]'),
    runName: document.querySelector('[data-run-name]'),
    passRate: document.querySelector('[data-pass-rate]'),
    passedRatio: document.querySelector('[data-passed-ratio]'),
    donut: document.querySelector('[data-donut]'),
    statusGrid: document.querySelector('[data-status-grid]'),
    tooltip: document.querySelector('[data-overview-tooltip]'),
    tooltipLabel: document.querySelector('[data-tooltip-label]'),
    tooltipCount: document.querySelector('[data-tooltip-count]'),
    tooltipPercentage: document.querySelector('[data-tooltip-percentage]'),
    testerList: document.querySelector('[data-tester-list]'),
    table: document.querySelector('[data-run-table]'),
    progressFill: document.querySelector('[data-progress-fill]'),
    progressText: document.querySelector('[data-progress-text]'),
    lastUpdated: document.querySelector('[data-last-updated]'),
    syncDot: document.querySelector('[data-sync-dot]'),
    refresh: document.querySelector('[data-refresh]')
  };

  function ensureProjectFirst() {
    const card = document.querySelector('.run-selector-card');
    const projectLabel = card?.querySelector('label[for="project-filter"]');
    if (!card || !projectLabel || !ui.project) return;
    card.prepend(projectLabel, ui.project);
  }

  ensureProjectFirst();

  let dashboard = null;
  let selectedRunId = null;

  function number(value, fallback = 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  }

  function text(value, fallback = '') {
    return typeof value === 'string' ? value : fallback;
  }

  function statusValue(source, key) {
    if (key !== 'test_paused') return number(source[key]);
    return number(
      source.test_paused
      ?? source.testPaused
      ?? source['test-paused']
      ?? source['test paused']
      ?? source.paused
    );
  }

  function normaliseRun(raw, index) {
    if (!raw || typeof raw !== 'object') throw new Error(`test_runs[${index}] must be an object.`);
    const status = raw.status && typeof raw.status === 'object' ? raw.status : {};
    const normalStatus = Object.fromEntries(statuses.map(([key]) => [key, statusValue(status, key)]));
    const statusTotal = Object.values(normalStatus).reduce((sum, value) => sum + value, 0);
    const totalCases = number(raw.total_cases, statusTotal);
    const executedCases = Math.min(number(raw.executed_cases, totalCases - normalStatus.untested), totalCases);
    const testers = Array.isArray(raw.testers) ? raw.testers.map((tester, testerIndex) => {
      if (!tester || typeof tester !== 'object') throw new Error(`testers[${testerIndex}] must be an object.`);
      const testerStatus = Object.fromEntries(statuses.map(([key]) => [key, statusValue(tester, key)]));
      const testerTotal = number(tester.total_cases, Object.values(testerStatus).reduce((a, b) => a + b, 0));
      return {
        display_name: text(tester.display_name, `Tester ${testerIndex + 1}`),
        total_cases: testerTotal,
        ...testerStatus
      };
    }) : [];

    return {
      run_id: String(raw.run_id ?? index + 1),
      run_name: text(raw.run_name, `Test Run ${index + 1}`),
      project: text(raw.project, '-'),
      plan_name: text(raw.plan_name, '-'),
      build: text(raw.build, '-'),
      run_status: text(raw.run_status, 'Running'),
      estimated_time: text(raw.estimated_time, '00:00:00'),
      executed_time: text(raw.executed_time, '00:00:00'),
      total_cases: totalCases,
      executed_cases: executedCases,
      status: normalStatus,
      testers
    };
  }

  function parseDashboard(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('Dashboard JSON root must be an object.');
    if (!Array.isArray(raw.test_runs)) throw new Error('Dashboard JSON requires a test_runs array.');
    const generatedAt = new Date(raw.generated_at);
    if (Number.isNaN(generatedAt.getTime())) throw new Error('generated_at must be a valid ISO date/time.');
    return { generated_at: generatedAt, test_runs: raw.test_runs.map(normaliseRun) };
  }

  function percentage(value, total) {
    return total > 0 ? Math.max(0, Math.min(100, value / total * 100)) : 0;
  }

  function formatPercent(value) {
    return `${Number(value.toFixed(1))}%`;
  }

  function setMessage(message = '') {
    ui.message.hidden = !message;
    ui.message.textContent = message;
  }

  function renderSyncState() {
    const age = Date.now() - dashboard.generated_at.getTime();
    ui.syncDot.className = `sync-dot ${age > STALE_AFTER_MS ? 'stale' : 'fresh'}`;
    ui.lastUpdated.textContent = `Last updated: ${dashboard.generated_at.toLocaleString()}${age > STALE_AFTER_MS ? ' — Data may be outdated' : ''}`;
  }

  function renderStatus(run) {
    ui.statusGrid.replaceChildren(...statuses.map(([key, label, colour]) => {
      const item = document.createElement('div');
      item.className = 'status-item';
      item.dataset.status = key;
      item.dataset.label = label;
      item.dataset.count = String(run.status[key]);
      item.dataset.percentage = String(percentage(run.status[key], run.total_cases));
      item.tabIndex = 0;
      item.innerHTML = `<span class="status-dot"></span><div class="status-copy"><strong></strong><small></small></div><span class="status-count"></span>`;
      item.querySelector('.status-dot').style.background = colour;
      item.querySelector('strong').textContent = label;
      item.querySelector('small').textContent = `${formatPercent(percentage(run.status[key], run.total_cases))} of cases`;
      item.querySelector('.status-count').textContent = run.status[key];
      return item;
    }));
  }

  function renderDonut(run) {
    ui.donut.querySelector('.donut-svg')?.remove();
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    svg.setAttribute('class', 'donut-svg');
    svg.setAttribute('viewBox', '0 0 190 190');
    svg.setAttribute('aria-hidden', 'true');
    let cursor = 0;

    statuses.forEach(([key, , colour]) => {
      const size = percentage(run.status[key], run.total_cases);
      if (size <= 0) return;
      const segment = document.createElementNS(namespace, 'circle');
      segment.setAttribute('class', 'donut-segment');
      segment.dataset.status = key;
      segment.setAttribute('cx', '95');
      segment.setAttribute('cy', '95');
      segment.setAttribute('r', '73');
      segment.setAttribute('pathLength', '100');
      segment.setAttribute('stroke', colour);
      segment.setAttribute('stroke-dasharray', `${size} ${100 - size}`);
      segment.setAttribute('stroke-dashoffset', `${-cursor}`);
      svg.append(segment);
      cursor += size;
    });

    if (!svg.children.length) {
      const empty = document.createElementNS(namespace, 'circle');
      empty.setAttribute('class', 'donut-empty');
      empty.setAttribute('cx', '95');
      empty.setAttribute('cy', '95');
      empty.setAttribute('r', '73');
      svg.append(empty);
    }
    ui.donut.prepend(svg);
  }

  function bindOverviewInteractions() {
    if (!ui.tooltip || !ui.tooltipLabel || !ui.tooltipCount || !ui.tooltipPercentage) return;
    const items = Array.from(ui.statusGrid.querySelectorAll('.status-item'));
    const segments = Array.from(ui.donut.querySelectorAll('.donut-segment'));
    const positionTooltip = event => {
      const offset = 14;
      const width = ui.tooltip.offsetWidth || 160;
      const height = ui.tooltip.offsetHeight || 90;
      ui.tooltip.style.left = `${Math.min(event.clientX + offset, window.innerWidth - width - 8)}px`;
      ui.tooltip.style.top = `${Math.min(event.clientY + offset, window.innerHeight - height - 8)}px`;
    };
    const show = (item, event) => {
      if (!item) return;
      items.forEach(entry => entry.classList.toggle('active', entry === item));
      segments.forEach(segment => segment.classList.toggle('active', segment.dataset.status === item.dataset.status));
      ui.tooltipLabel.textContent = item.dataset.label || '';
      ui.tooltipCount.textContent = item.dataset.count || '0';
      ui.tooltipPercentage.textContent = `${formatPercent(Number(item.dataset.percentage || 0))}`;
      ui.tooltip.hidden = false;
      positionTooltip(event);
    };
    const hide = () => {
      items.forEach(item => item.classList.remove('active'));
      segments.forEach(segment => segment.classList.remove('active'));
      ui.tooltip.hidden = true;
    };
    const bind = (element, item) => {
      element.addEventListener('mouseenter', event => show(item, event));
      element.addEventListener('mousemove', positionTooltip);
      element.addEventListener('mouseleave', hide);
    };
    items.forEach(item => {
      bind(item, item);
      item.addEventListener('focus', () => {
        const bounds = item.getBoundingClientRect();
        show(item, { clientX: bounds.right, clientY: bounds.bottom });
      });
      item.addEventListener('blur', hide);
    });
    segments.forEach(segment => bind(segment, items.find(item => item.dataset.status === segment.dataset.status)));
  }

  function renderTesters(run) {
    if (!run.testers.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No tester progress available.';
      ui.testerList.replaceChildren(empty);
      return;
    }
    ui.testerList.replaceChildren(...run.testers.map(tester => {
      const row = document.createElement('div');
      row.className = 'tester-row';
      const name = document.createElement('span');
      name.className = 'tester-name';
      name.textContent = tester.display_name;
      name.title = tester.display_name;
      const bar = document.createElement('div');
      bar.className = 'tester-bar';
      statuses.forEach(([key, , colour]) => {
        const count = tester[key];
        if (!count) return;
        const segment = document.createElement('span');
        segment.className = 'tester-segment';
        segment.style.width = `${percentage(count, tester.total_cases)}%`;
        segment.style.background = colour;
        segment.textContent = count;
        segment.title = `${key}: ${count}`;
        bar.append(segment);
      });
      row.append(name, bar);
      return row;
    }));
  }

  function renderOverview(run) {
    selectedRunId = run.run_id;
    ui.selector.value = run.run_id;
    ui.runName.textContent = run.run_name;
    const passRate = percentage(run.status.passed, run.total_cases);
    ui.passRate.textContent = formatPercent(passRate);
    ui.passedRatio.textContent = `${run.status.passed} / ${run.total_cases} passed`;
    renderDonut(run);
    ui.donut.setAttribute('aria-label', `${run.run_name}: ${formatPercent(passRate)} pass rate`);
    const progress = percentage(run.executed_cases, run.total_cases);
    ui.progressFill.style.width = `${progress}%`;
    ui.progressText.textContent = `${run.executed_cases} / ${run.total_cases}`;
    renderStatus(run);
    bindOverviewInteractions();
    renderTesters(run);
    renderTable();
    history.replaceState(null, '', `#run-${encodeURIComponent(run.run_id)}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function filteredRuns() {
    const project = ui.project.value;
    return dashboard.test_runs.filter(run => !project || run.project === project);
  }

  function renderRunSelector(preferredRunId = selectedRunId) {
    const runs = filteredRuns();
    ui.selector.replaceChildren(...runs.map(run => new Option(run.run_name, run.run_id)));
    const selected = runs.find(run => run.run_id === preferredRunId) || runs[0];
    ui.selector.disabled = runs.length === 0;
    if (selected) {
      renderOverview(selected);
    } else {
      selectedRunId = null;
      renderTable();
      setMessage('No Test Run is available for the selected Project.');
    }
  }

  function statusClass(value) {
    const candidate = value.toLowerCase().replace(/[^a-z]/g, '');
    return ['running', 'approving', 'completed', 'draft'].includes(candidate) ? candidate : 'draft';
  }

  function refreshReviewTooltips(root = document) {
    root.querySelectorAll('.recent-review-text').forEach(element => {
      const fullText = element.dataset.fullText || element.textContent.trim();
      const isOverflowing = element.scrollWidth > element.clientWidth + 1;
      if (isOverflowing) {
        element.title = fullText;
        element.setAttribute('aria-label', fullText);
      } else {
        element.removeAttribute('title');
        element.removeAttribute('aria-label');
      }
    });
  }

  function setReviewText(element, value) {
    element.textContent = value;
    element.dataset.fullText = value;
    element.classList.add('recent-review-text');
  }

  function renderTable() {
    const runs = filteredRuns();
    ui.table.replaceChildren(...runs.map(run => {
      const row = document.createElement('tr');
      const progress = percentage(run.executed_cases, run.total_cases);
      row.innerHTML = `<td class="centre"><button class="view-button" type="button" title="View overview" aria-label="View overview">◉</button></td><td><button class="run-link" type="button"></button></td><td></td><td></td><td class="centre"><div class="mini-progress"><span></span><strong></strong></div></td><td class="centre"></td><td class="centre"></td><td class="centre"><span class="badge"></span></td>`;
      ['Overview', 'Recent Run', 'Plan', 'Build', 'Progress', 'Estimated time', 'Executed time', 'Status']
        .forEach((label, index) => { row.children[index].dataset.label = label; });
      const buttons = [row.querySelector('.view-button'), row.querySelector('.run-link')];
      buttons.forEach(button => button.addEventListener('click', () => renderOverview(run)));
      row.querySelector('.view-button').classList.toggle('active', run.run_id === selectedRunId);
      setReviewText(row.querySelector('.run-link'), run.run_name);
      const planText = document.createElement('span');
      setReviewText(planText, run.plan_name);
      row.children[2].replaceChildren(planText);
      row.children[3].textContent = run.build;
      row.querySelector('.mini-progress span').style.width = `${progress}%`;
      row.querySelector('.mini-progress strong').textContent = formatPercent(progress);
      row.children[5].textContent = run.estimated_time;
      row.children[6].textContent = run.executed_time;
      const badge = row.querySelector('.badge');
      badge.classList.add(statusClass(run.run_status));
      badge.textContent = run.run_status;
      return row;
    }));
    requestAnimationFrame(() => refreshReviewTooltips(ui.table));
  }

  function renderControls() {
    const projects = [...new Set(dashboard.test_runs.map(run => run.project))].sort();
    ui.project.replaceChildren(new Option('All projects', ''), ...projects.map(project => new Option(project, project)));
    const hashId = decodeURIComponent(location.hash.replace(/^#run-/, ''));
    const selected = dashboard.test_runs.find(run => run.run_id === hashId) || dashboard.test_runs[0];
    if (selected) {
      ui.project.value = selected.project;
      renderRunSelector(selected.run_id);
    }
    else setMessage('No Test Run data is available.');
  }

  async function loadDashboard() {
    ui.refresh.disabled = true;
    setMessage();
    try {
      const response = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Unable to load dashboard.json (HTTP ${response.status}).`);
      const source = (await response.text()).replace(/^\uFEFF/, '');
      if (/^(<<<<<<<|=======|>>>>>>>)/m.test(source)) {
        throw new Error('dashboard.json contains unresolved Git merge conflict markers. Run Autosync Dashboard > Sync Now to publish a clean JSON file.');
      }
      let raw;
      try {
        raw = JSON.parse(source);
      } catch (parseError) {
        const detail = parseError instanceof Error ? parseError.message : 'Unknown JSON syntax error.';
        throw new Error(`dashboard.json is invalid JSON: ${detail}`);
      }
      dashboard = parseDashboard(raw);
      renderSyncState();
      renderControls();
    } catch (error) {
      ui.syncDot.className = 'sync-dot error';
      ui.lastUpdated.textContent = 'Dashboard data unavailable';
      setMessage(error instanceof Error ? error.message : 'Unable to parse dashboard data.');
      console.error(error);
    } finally {
      ui.refresh.disabled = false;
    }
  }

  function hardRefresh() {
    ui.refresh.disabled = true;
    ui.refresh.textContent = 'Refreshing…';
    const refreshUrl = new URL(window.location.href);
    refreshUrl.searchParams.set('_refresh', Date.now().toString());
    window.location.replace(refreshUrl.toString());
  }

  ui.selector.addEventListener('change', () => {
    const run = dashboard.test_runs.find(item => item.run_id === ui.selector.value);
    if (run) renderOverview(run);
  });
  ui.project.addEventListener('change', () => {
    setMessage();
    renderRunSelector();
  });
  ui.refresh.title = 'Reload the page and request the latest dashboard data (Ctrl+F5 equivalent)';
  ui.refresh.addEventListener('click', hardRefresh);
  let reviewTooltipResizeFrame = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(reviewTooltipResizeFrame);
    reviewTooltipResizeFrame = requestAnimationFrame(() => refreshReviewTooltips(ui.table));
  });
  setInterval(loadDashboard, AUTO_REFRESH_MS);
  loadDashboard();
})();
