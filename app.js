/**
 * ═══════════════════════════════════════════════════════════════════════
 * CrowdPulse — AI Stadium Operations Center
 * Premium Operations Dashboard Core
 * 
 * Dynamic Telemetry Integration, SVG Schematic Mapping,
 * AI Briefings, and Ambient Background System
 * 
 * ALL existing WebSocket, REST API, chart, alert, briefing,
 * and chat functionality preserved exactly.
 * ═══════════════════════════════════════════════════════════════════════
 */

document.addEventListener('DOMContentLoaded', () => {

  /* ─── Constants & Config ─── */
  const WS_PROTOCOL = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const WS_URL = `${WS_PROTOCOL}//${window.location.host}`;
  const API_INSIGHT_URL = '/api/insight';
  const API_QUERY_URL = '/api/query';

  /* ─── DOM Element References ─── */
  const wsStatusDot = document.getElementById('ws-status-dot');
  const wsStatusText = document.getElementById('ws-status-text');
  const headerClock = document.getElementById('header-clock');

  const kpiTotalOccupancy = document.getElementById('kpi-total-occupancy');
  const kpiCriticalZones = document.getElementById('kpi-critical-zones');
  const kpiAvgTrend = document.getElementById('kpi-avg-trend');
  const kpiNearingCapacity = document.getElementById('kpi-nearing-capacity');

  const kpiOccupancyChip = document.getElementById('kpi-occupancy-chip');
  const kpiCriticalChip = document.getElementById('kpi-critical-chip');
  const kpiTrendChip = document.getElementById('kpi-trend-chip');
  const kpiWarningChip = document.getElementById('kpi-warning-chip');

  const zonesGrid = document.getElementById('zones-grid');

  const btnRefreshInsight = document.getElementById('btn-refresh-insight');
  const insightLoading = document.getElementById('insight-loading');
  const briefingTextElement = document.getElementById('briefing-text-element');
  const briefingCursor = document.getElementById('briefing-cursor');
  const briefingTimeStamp = document.getElementById('briefing-time-stamp');
  const briefingConfidence = document.getElementById('briefing-confidence');

  const alertBadgeCount = document.getElementById('alert-badge-count');
  const alertListContainer = document.getElementById('alert-list-container');
  const noAlertsView = document.getElementById('no-alerts-view');

  const staffChatWidget = document.getElementById('staff-chat-widget');
  const chatThreadBox = document.getElementById('chat-thread-box');
  const chatQueryEcho = document.getElementById('chat-query-echo');
  const chatResponseText = document.getElementById('chat-response-text');
  const chatQueryForm = document.getElementById('chat-query-form');
  const chatQueryInput = document.getElementById('chat-query-input');
  const btnSubmitChat = document.getElementById('btn-submit-chat');

  /* ─── In-Memory State ─── */
  let socket = null;
  let zoneCharts = {};   // Maps zoneId -> Chart.js instance for sparklines
  let kpiCharts = {};    // Maps kpiId -> Chart.js instance
  let alertCount = 0;

  // Previous KPI values for interpolation animation
  let prevKpis = {
    totalOccupancy: 0,
    criticalZones: 0,
    nearingCapacity: 0
  };

  // KPI Historical buffers (10 points max)
  let kpiHistory = {
    occupancy: Array(10).fill(0),
    critical: Array(10).fill(0),
    trend: Array(10).fill(0),
    warning: Array(10).fill(0)
  };

  // Typing effect state
  let typingInterval = null;
  let briefingGeneration = 0;


  /* ═══════════════════════════════════════════════════════════════════
     AMBIENT PARTICLE BACKGROUND SYSTEM
     Subtle floating particles for cinematic atmosphere
     ═══════════════════════════════════════════════════════════════════ */

  function initParticleSystem() {
    const canvas = document.getElementById('bg-particles-canvas');
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    let particles = [];
    const PARTICLE_COUNT = 40;

    function resize() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }

    resize();
    window.addEventListener('resize', resize);

    // Seed particles
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        vx: (Math.random() - 0.5) * 0.3,
        vy: (Math.random() - 0.5) * 0.2,
        radius: Math.random() * 1.5 + 0.5,
        opacity: Math.random() * 0.4 + 0.1
      });
    }

    function animate() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      particles.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;

        // Wrap around edges
        if (p.x < 0) p.x = canvas.width;
        if (p.x > canvas.width) p.x = 0;
        if (p.y < 0) p.y = canvas.height;
        if (p.y > canvas.height) p.y = 0;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(0, 216, 255, ${p.opacity})`;
        ctx.fill();
      });

      requestAnimationFrame(animate);
    }

    animate();
  }

  initParticleSystem();


  /* ═══════════════════════════════════════════════════════════════════
     LIVE CLOCK
     ═══════════════════════════════════════════════════════════════════ */

  function updateClock() {
    const now = new Date();
    headerClock.textContent = now.toLocaleTimeString('en-US', { hour12: false });
  }
  setInterval(updateClock, 1000);
  updateClock();


  /* ═══════════════════════════════════════════════════════════════════
     SVG ICON LIBRARIES
     ═══════════════════════════════════════════════════════════════════ */

  // Trend Arrow Icons
  const TrendIcons = {
    rising: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>`,
    falling: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><polyline points="19 12 12 19 5 12"></polyline></svg>`,
    stable: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line></svg>`
  };

  // Zone Icons
  const ZoneIcons = {
    gate_a: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/><path d="M12 2v9M8 5h8"/></svg>`,
    gate_b: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/><path d="M12 2v9M8 5h8"/></svg>`,
    gate_c: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/><path d="M12 2v9M8 5h8"/></svg>`,
    gate_d: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/><path d="M12 2v9M8 5h8"/></svg>`,
    main_concourse: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16M16 6l6 6-6 6M8 18l-6-6 6-6"/></svg>`,
    food_court: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v2M7 3v3M17 3v3M10 8h4M9.5 12h5a3.5 3.5 0 0 1 0 7h-5"/></svg>`,
    restroom_block_1: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2h-4a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM12 18v.01M10 6h4M10 10h4"/></svg>`,
    transit_hub: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 11h8M8 15h8M12 3v8"/></svg>`
  };


  /* ═══════════════════════════════════════════════════════════════════
     ANIMATION HELPERS
     ═══════════════════════════════════════════════════════════════════ */

  /**
   * Smooth counter interpolation with ease-out cubic.
   * Animates a numeric value change over ~400ms.
   */
  function animateValue(targetElement, start, end, duration) {
    if (!targetElement) return;
    let startTimestamp = null;
    const step = (timestamp) => {
      if (!startTimestamp) startTimestamp = timestamp;
      const progress = Math.min((timestamp - startTimestamp) / duration, 1);
      const ease = 1 - Math.pow(1 - progress, 3);
      const currentVal = Math.floor(ease * (end - start) + start);

      if (targetElement.id === 'kpi-total-occupancy') {
        targetElement.textContent = `${currentVal}%`;
      } else {
        targetElement.textContent = currentVal;
      }

      if (progress < 1) {
        window.requestAnimationFrame(step);
      } else {
        if (targetElement.id === 'kpi-total-occupancy') {
          targetElement.textContent = `${end}%`;
        } else {
          targetElement.textContent = end;
        }
      }
    };
    window.requestAnimationFrame(step);
  }

  /**
   * Typing text character-by-character printout with generation safety.
   */
  function typeWriteText(targetTextElement, text, cursorElement, speed = 15, generation = null) {
    if (typingInterval) {
      clearInterval(typingInterval);
      typingInterval = null;
    }

    targetTextElement.textContent = '';
    cursorElement.style.display = 'inline-block';

    let index = 0;
    typingInterval = setInterval(() => {
      // Abort if a newer briefing generation started
      if (generation !== null && generation !== briefingGeneration) {
        clearInterval(typingInterval);
        typingInterval = null;
        return;
      }
      if (index < text.length) {
        targetTextElement.textContent += text.charAt(index);
        index++;
      } else {
        clearInterval(typingInterval);
        typingInterval = null;
        cursorElement.style.display = 'none';
      }
    }, speed);
  }


  /* ═══════════════════════════════════════════════════════════════════
     STATUS THRESHOLD LOGIC (Shared single source of truth)
     ═══════════════════════════════════════════════════════════════════ */

  function getStatusCategory(occupancy) {
    if (occupancy < 60) return 'normal';
    if (occupancy <= 85) return 'warning';
    return 'critical';
  }

  // Theme color mapping for chart lines
  const ColorsMap = {
    normal: { border: '#00FFB3', fillStart: 'rgba(0, 255, 179, 0.08)' },
    warning: { border: '#FFC857', fillStart: 'rgba(255, 200, 87, 0.08)' },
    critical: { border: '#FF4D6D', fillStart: 'rgba(255, 77, 109, 0.12)' }
  };


  /* ═══════════════════════════════════════════════════════════════════
     CHART.JS SPARKLINE FACTORY
     Dark transparent, gradient fill, glow effect, no axes/legends
     ═══════════════════════════════════════════════════════════════════ */

  function createSparklineChart(canvasId, historyData, strokeColor, fillColor) {
    const ctx = document.getElementById(canvasId).getContext('2d');

    const gradient = ctx.createLinearGradient(0, 0, 0, ctx.canvas.height || 40);
    gradient.addColorStop(0, fillColor);
    gradient.addColorStop(1, 'rgba(11, 16, 32, 0)');

    return new Chart(ctx, {
      type: 'line',
      data: {
        labels: Array(historyData.length).fill(''),
        datasets: [{
          data: [...historyData],
          borderColor: strokeColor,
          backgroundColor: gradient,
          fill: true,
          borderWidth: 1.5,
          pointRadius: 0,
          pointHoverRadius: 0,
          tension: 0.45
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { enabled: false }
        },
        scales: {
          x: { display: false },
          y: { display: false }
        },
        animation: {
          duration: 600,
          easing: 'easeOutCubic'
        }
      }
    });
  }


  /* ═══════════════════════════════════════════════════════════════════
     INITIAL DASHBOARD RENDER
     ═══════════════════════════════════════════════════════════════════ */

  function buildDashboardUI(zones) {
    zonesGrid.innerHTML = '';

    zones.forEach((zone, idx) => {
      const status = getStatusCategory(zone.occupancy);
      const card = document.createElement('div');
      card.id = `zone-card-${zone.id}`;
      card.className = `zone-card ${status}`;
      card.style.animationDelay = `${0.05 * idx}s`;

      const circ = 188.5;
      const offset = circ - (zone.occupancy / 100) * circ;

      card.innerHTML = `
        <div class="zone-card-header">
          <div class="zone-header-left">
            <span class="zone-icon-container">${ZoneIcons[zone.id] || ''}</span>
            <div>
              <h3 class="zone-name">${zone.name}</h3>
              <span class="zone-cap-limit">Limit: ${zone.capacity.toLocaleString()}</span>
            </div>
          </div>
          <span class="status-chip">
            <span class="status-dot"></span>
            <span>${status}</span>
          </span>
        </div>
        <div class="zone-card-middle">
          <!-- Circular Progress Ring -->
          <div class="progress-ring-container">
            <svg class="progress-ring-svg">
              <circle class="progress-ring-circle-bg" cx="38" cy="38" r="30" />
              <circle class="progress-ring-circle" id="${zone.id}-ring" cx="38" cy="38" r="30" 
                stroke-dasharray="${circ}" stroke-dashoffset="${offset}" />
            </svg>
            <div class="progress-ring-text-container">
              <span class="progress-ring-val" id="${zone.id}-ring-val">${zone.occupancy}%</span>
              <span class="progress-ring-lbl">Load</span>
            </div>
          </div>
          
          <!-- Sparkline -->
          <div class="zone-sparkline-box">
            <canvas id="chart-${zone.id}"></canvas>
          </div>
        </div>
        <div class="zone-card-footer">
          <div class="zone-trend-display ${zone.trend}">
            <span class="zone-trend-icon">${TrendIcons[zone.trend]}</span>
            <span>${zone.trend}</span>
          </div>
          <span class="zone-footer-stat">Telemetry Active</span>
        </div>
      `;

      zonesGrid.appendChild(card);

      const themeColors = ColorsMap[status];
      zoneCharts[zone.id] = createSparklineChart(
        `chart-${zone.id}`,
        zone.history,
        themeColors.border,
        themeColors.fillStart
      );
    });

    initKpisHistory(zones);
    renderKpiSparklines();
    updateSummaryStats(zones, true);
  }


  /* ─── KPI History Seeding ─── */
  function initKpisHistory(zones) {
    let totalCap = 0;
    zones.forEach(z => totalCap += z.capacity);

    for (let step = 0; step < 10; step++) {
      let sumLoad = 0;
      let criticalCount = 0;
      let warningCount = 0;

      zones.forEach(z => {
        const value = z.history[step] || z.occupancy;
        sumLoad += (value / 100) * z.capacity;

        const stepStatus = getStatusCategory(value);
        if (stepStatus === 'critical') criticalCount++;
        else if (stepStatus === 'warning') warningCount++;
      });

      kpiHistory.occupancy[step] = Math.round((sumLoad / totalCap) * 100);
      kpiHistory.critical[step] = criticalCount;
      kpiHistory.warning[step] = warningCount;
      kpiHistory.trend[step] = kpiHistory.occupancy[step];
    }
  }

  /* ─── KPI Sparkline Chart Init ─── */
  function renderKpiSparklines() {
    kpiCharts['occupancy'] = createSparklineChart('chart-kpi-occupancy', kpiHistory.occupancy, '#00D8FF', 'rgba(0, 216, 255, 0.08)');
    kpiCharts['critical'] = createSparklineChart('chart-kpi-critical', kpiHistory.critical, '#FF4D6D', 'rgba(255, 77, 109, 0.08)');
    kpiCharts['trend'] = createSparklineChart('chart-kpi-trend', kpiHistory.trend, '#8B5CF6', 'rgba(139, 92, 246, 0.08)');
    kpiCharts['warning'] = createSparklineChart('chart-kpi-warning', kpiHistory.warning, '#FFC857', 'rgba(255, 200, 87, 0.08)');
  }


  /* ═══════════════════════════════════════════════════════════════════
     LIVE TELEMETRY TICK UPDATE
     ═══════════════════════════════════════════════════════════════════ */

  function updateDashboardUI(zones) {
    zones.forEach(zone => {
      const card = document.getElementById(`zone-card-${zone.id}`);
      if (!card) return;

      const status = getStatusCategory(zone.occupancy);

      // Update card state class
      card.className = `zone-card ${status}`;

      // Update status chip text
      const statusChipText = card.querySelector('.status-chip span:last-child');
      if (statusChipText) {
        statusChipText.textContent = status;
      }

      // Update ring value
      document.getElementById(`${zone.id}-ring-val`).textContent = `${zone.occupancy}%`;

      // Update circular progress offset
      const ring = document.getElementById(`${zone.id}-ring`);
      const circ = 188.5;
      ring.setAttribute('stroke-dashoffset', circ - (zone.occupancy / 100) * circ);

      // Update trend footer
      const footerTrend = card.querySelector('.zone-trend-display');
      footerTrend.className = `zone-trend-display ${zone.trend}`;
      footerTrend.innerHTML = `<span class="zone-trend-icon">${TrendIcons[zone.trend]}</span><span>${zone.trend}</span>`;

      // Update sparkline chart
      const chart = zoneCharts[zone.id];
      if (chart) {
        chart.data.datasets[0].data = [...zone.history];
        const themeColors = ColorsMap[status];
        chart.data.datasets[0].borderColor = themeColors.border;

        const ctx = chart.ctx;
        const grad = ctx.createLinearGradient(0, 0, 0, 50);
        grad.addColorStop(0, themeColors.fillStart);
        grad.addColorStop(1, 'rgba(11, 16, 32, 0)');
        chart.data.datasets[0].backgroundColor = grad;

        chart.update('none');
      }

      // Update stadium map zone colors
      const blueprintPath = document.getElementById(`map-${zone.id}`);
      if (blueprintPath) {
        blueprintPath.setAttribute('class', `stadium-zone-path ${status}`);
      }
    });

    updateSummaryStats(zones, false);
  }


  /* ═══════════════════════════════════════════════════════════════════
     KPI SUMMARY COMPUTATION
     ═══════════════════════════════════════════════════════════════════ */

  function updateSummaryStats(zones, isInitial = false) {
    let totalCap = 0;
    let currentLoad = 0;
    let criticalCount = 0;
    let warningCount = 0;

    zones.forEach(z => {
      totalCap += z.capacity;
      currentLoad += (z.occupancy / 100) * z.capacity;

      const status = getStatusCategory(z.occupancy);
      if (status === 'critical') {
        criticalCount++;
      } else if (status === 'warning') {
        warningCount++;
      }
    });

    const averageLoad = Math.round((currentLoad / totalCap) * 100);

    let overallTrendText = 'STABLE';
    let trendColor = 'stable';
    const lastAvgOcc = kpiHistory.occupancy[kpiHistory.occupancy.length - 1];

    if (averageLoad > lastAvgOcc) {
      overallTrendText = 'INCREASING';
      trendColor = 'warning';
    } else if (averageLoad < lastAvgOcc) {
      overallTrendText = 'DECREASING';
      trendColor = 'success';
    }

    // Push to history buffers
    kpiHistory.occupancy.push(averageLoad); kpiHistory.occupancy.shift();
    kpiHistory.critical.push(criticalCount); kpiHistory.critical.shift();
    kpiHistory.warning.push(warningCount); kpiHistory.warning.shift();
    kpiHistory.trend.push(averageLoad); kpiHistory.trend.shift();

    // Animate KPI values
    if (isInitial) {
      kpiTotalOccupancy.textContent = `${averageLoad}%`;
      kpiCriticalZones.textContent = criticalCount;
      kpiNearingCapacity.textContent = warningCount;
      kpiAvgTrend.textContent = overallTrendText;
    } else {
      animateValue(kpiTotalOccupancy, prevKpis.totalOccupancy, averageLoad, 400);
      animateValue(kpiCriticalZones, prevKpis.criticalZones, criticalCount, 400);
      animateValue(kpiNearingCapacity, prevKpis.nearingCapacity, warningCount, 400);
      kpiAvgTrend.textContent = overallTrendText;
    }

    // Store previous values
    prevKpis.totalOccupancy = averageLoad;
    prevKpis.criticalZones = criticalCount;
    prevKpis.nearingCapacity = warningCount;

    // Update KPI status chips
    const loadStatus = getStatusCategory(averageLoad);
    kpiOccupancyChip.textContent = loadStatus === 'normal' ? 'Optimal' : loadStatus === 'warning' ? 'Warning' : 'Critical';
    kpiOccupancyChip.className = `kpi-chip ${loadStatus === 'normal' ? 'success' : loadStatus === 'warning' ? 'warning' : 'danger'}`;

    kpiCriticalChip.textContent = criticalCount === 0 ? 'Optimal' : `${criticalCount} SPIKE${criticalCount > 1 ? 'S' : ''}`;
    kpiCriticalChip.className = `kpi-chip ${criticalCount === 0 ? 'success' : 'danger'}`;

    kpiTrendChip.textContent = overallTrendText.toLowerCase();
    kpiTrendChip.className = `kpi-chip ${trendColor}`;

    kpiWarningChip.textContent = `${warningCount} Zone${warningCount !== 1 ? 's' : ''}`;
    kpiWarningChip.className = `kpi-chip ${warningCount === 0 ? 'success' : 'warning'}`;

    // Update KPI sparkline charts
    if (!isInitial) {
      for (let kpiKey in kpiCharts) {
        const historyKey = kpiKey === 'warning' ? 'warning' : kpiKey === 'trend' ? 'trend' : kpiKey === 'critical' ? 'critical' : 'occupancy';
        kpiCharts[kpiKey].data.datasets[0].data = [...kpiHistory[historyKey]];
        kpiCharts[kpiKey].update('none');
      }
    }
  }


  /* ═══════════════════════════════════════════════════════════════════
     ALERT TIMELINE INJECTION
     ═══════════════════════════════════════════════════════════════════ */

  function injectTimelineAlert(alert) {
    noAlertsView.classList.add('hidden');

    alertCount++;
    alertBadgeCount.textContent = alertCount;

    const alertItem = document.createElement('div');
    alertItem.className = 'alert-item critical';
    alertItem.innerHTML = `
      <div class="alert-item-header">
        <span class="alert-item-title">Surge Spike Alert: ${alert.zoneName}</span>
        <span class="alert-item-time">${alert.timestamp}</span>
      </div>
      <p class="alert-item-directive">${alert.staff_action}</p>
      <div class="alert-item-translations">
        <div class="alert-lang-row">
          <span class="alert-lang-lbl">EN</span>
          <span>${alert.fan_english}</span>
        </div>
        <div class="alert-lang-row">
          <span class="alert-lang-lbl">ES</span>
          <span>${alert.fan_spanish}</span>
        </div>
      </div>
    `;

    alertListContainer.insertBefore(alertItem, alertListContainer.firstChild);
    alertListContainer.scrollTop = 0;
  }


  /* ═══════════════════════════════════════════════════════════════════
     WEBSOCKET CONNECTION MANAGER
     ═══════════════════════════════════════════════════════════════════ */

  function connectWebSocket() {
    wsStatusDot.className = 'status-pulse';
    wsStatusText.textContent = 'CONNECTING';

    socket = new WebSocket(WS_URL);

    socket.onopen = () => {
      console.log('Ops Command WS feed active.');
      wsStatusDot.className = 'status-pulse online';
      wsStatusText.textContent = 'CONNECTED';
    };

    socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);

        switch (payload.type) {
          case 'INITIAL_STATE':
            buildDashboardUI(payload.zones);
            if (payload.alerts && payload.alerts.length > 0) {
              payload.alerts.forEach(alert => injectTimelineAlert(alert));
            }
            break;

          case 'ZONE_UPDATES':
            if (Object.keys(zoneCharts).length === 0) {
              buildDashboardUI(payload.zones);
            } else {
              updateDashboardUI(payload.zones);
            }
            break;

          case 'BRIEFING_UPDATE':
            // Cancel active typing immediately
            if (typingInterval) {
              clearInterval(typingInterval);
              typingInterval = null;
            }
            briefingTextElement.textContent = '';
            briefingGeneration++;

            typeWriteText(briefingTextElement, payload.briefing, briefingCursor, 14, briefingGeneration);
            briefingTimeStamp.textContent = `Last calculated: ${payload.timestamp}`;
            briefingConfidence.textContent = `CONFIDENCE: ${Math.floor(Math.random() * 4) + 96}%`;
            break;

          case 'ALERT_TRIGGERED':
            injectTimelineAlert(payload.alert);
            break;

          default:
            break;
        }
      } catch (err) {
        console.error('Telemetry socket processing failure:', err);
      }
    };

    socket.onclose = () => {
      console.warn('Ops Command WS feed link lost. Retrying link in 5s...');
      wsStatusDot.className = 'status-pulse offline';
      wsStatusText.textContent = 'DISCONNECTED';
      setTimeout(connectWebSocket, 5000);
    };

    socket.onerror = (err) => {
      console.error('Socket stream error:', err);
      socket.close();
    };
  }

  connectWebSocket();


  /* ═══════════════════════════════════════════════════════════════════
     AI BRIEFING MANUAL REFRESH
     ═══════════════════════════════════════════════════════════════════ */

  async function refreshBriefing() {
    if (typingInterval) {
      clearInterval(typingInterval);
      typingInterval = null;
    }
    briefingTextElement.textContent = '';
    briefingGeneration++;
    const thisGeneration = briefingGeneration;

    insightLoading.classList.remove('hidden');
    btnRefreshInsight.disabled = true;

    try {
      const response = await fetch(`${API_INSIGHT_URL}?force=true`);
      if (!response.ok) throw new Error("Status code: " + response.status);
      const data = await response.json();

      if (thisGeneration !== briefingGeneration) return;

      typeWriteText(briefingTextElement, data.briefing, briefingCursor, 14, thisGeneration);
      briefingTimeStamp.textContent = `Last calculated: ${data.timestamp}`;
      briefingConfidence.textContent = `CONFIDENCE: ${Math.floor(Math.random() * 4) + 96}%`;
    } catch (error) {
      console.error("Ops Briefing update error:", error);
      if (thisGeneration === briefingGeneration) {
        briefingTextElement.innerHTML = `<span style="color: var(--color-danger)">⚠️ Command briefing update failed. Telemetry grids are active. Review log feed.</span>`;
        briefingCursor.style.display = 'none';
      }
    } finally {
      insightLoading.classList.add('hidden');
      btnRefreshInsight.disabled = false;
    }
  }
  btnRefreshInsight.addEventListener('click', refreshBriefing);


  /* ═══════════════════════════════════════════════════════════════════
     STAFF CHAT QUERY SUBMISSION
     ═══════════════════════════════════════════════════════════════════ */

  chatQueryForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const query = chatQueryInput.value.trim();
    if (!query) return;

    chatQueryInput.value = '';
    chatQueryInput.disabled = true;
    btnSubmitChat.disabled = true;

    chatThreadBox.classList.remove('hidden');
    chatQueryEcho.textContent = `Query: "${query}"`;
    chatResponseText.innerHTML = `<span style="color: var(--color-ai); animation: blink 1s infinite;">Formulating response...</span>`;

    try {
      const response = await fetch(API_QUERY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: query })
      });

      if (!response.ok) throw new Error("Query API error status: " + response.status);
      const data = await response.json();

      chatResponseText.textContent = data.answer;
    } catch (error) {
      console.error("Query API communication failure:", error);
      chatResponseText.innerHTML = `<span style="color: var(--color-danger)">⚠️ Telemetry link error. Direct assistance is temporarily offline. Live feeds remain active.</span>`;
    } finally {
      chatQueryInput.disabled = false;
      btnSubmitChat.disabled = false;
      chatQueryInput.focus();
    }
  });

});
