require('dotenv').config();
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const { Anthropic } = require('@anthropic-ai/sdk');

// Express App setup
const app = express();
const port = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(__dirname));

// Create HTTP server & WebSocket server
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Anthropic API client setup
const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || 'MOCK_KEY_IF_NOT_SET'
});

// Stadium Zones initial configuration
const initialZones = [
  { id: 'gate_a', name: 'Gate A', capacity: 15000, baseOccupancy: 45 },
  { id: 'gate_b', name: 'Gate B', capacity: 15000, baseOccupancy: 50 },
  { id: 'gate_c', name: 'Gate C', capacity: 12000, baseOccupancy: 35 },
  { id: 'gate_d', name: 'Gate D', capacity: 12000, baseOccupancy: 40 },
  { id: 'main_concourse', name: 'Main Concourse', capacity: 25000, baseOccupancy: 55 },
  { id: 'food_court', name: 'Food Court', capacity: 8000, baseOccupancy: 60 },
  { id: 'restroom_block_1', name: 'Restroom Block 1', capacity: 1500, baseOccupancy: 30 },
  { id: 'transit_hub', name: 'Transit Hub', capacity: 20000, baseOccupancy: 40 }
];

// Single source of truth status thresholds helper
function getStatusCategory(occupancy) {
  if (occupancy < 60) return 'normal';
  if (occupancy <= 85) return 'warning';
  return 'critical';
}

// In-memory state of the stadium zones
let zones = initialZones.map(zone => {
  const history = [];
  for (let i = 0; i < 10; i++) {
    const variance = Math.floor(Math.random() * 11) - 5;
    history.push(Math.max(10, Math.min(95, zone.baseOccupancy + variance)));
  }
  const currentOccupancy = history[history.length - 1];
  return {
    id: zone.id,
    name: zone.name,
    capacity: zone.capacity,
    occupancy: currentOccupancy,
    trend: 'stable',
    history: history
  };
});

// In-memory timestamps tracking last-alerted per zone
let lastAlertedTimestamps = {};

// Cache for GenAI Operational Briefings
let cachedBriefing = {
  text: "Initializing system briefings. Please wait for first data cycle...",
  timestamp: 0
};

// Queue for pending alerts to send to clients
let alertsLog = [];

// ═══════════════════════════════════════════════════════════════
// OPERATIONS LOG — Tracks all quick operations executed
// ═══════════════════════════════════════════════════════════════
let operationsLog = [];

// Match metadata (simulated)
const matchInfo = {
  matchName: 'Group B — USA vs BRA',
  venue: 'MetLife Stadium',
  temperature: 24,
  weather: 'Clear',
  kickoff: '20:00',
  matchday: 'Matchday 3'
};

// Gate states tracking
let gateStates = {
  gate_a: { status: 'open', secondaryOpen: false },
  gate_b: { status: 'open', secondaryOpen: false },
  gate_c: { status: 'open', secondaryOpen: false },
  gate_d: { status: 'open', secondaryOpen: false }
};

// Staff deployment tracking
let staffDeployments = [];

// PA System state
let paSystemActive = false;

// Medical requests
let medicalRequests = [];


// Helper to broadcast JSON payload to all connected WebSocket clients
function broadcast(payload) {
  const message = JSON.stringify(payload);
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}

// Check if API key is configured
function hasValidApiKey() {
  return process.env.ANTHROPIC_API_KEY &&
    process.env.ANTHROPIC_API_KEY !== 'MOCK_KEY_IF_NOT_SET' &&
    process.env.ANTHROPIC_API_KEY.trim() !== '';
}

// Compute live attendance from zone data
function computeAttendance() {
  let total = 0;
  zones.forEach(z => {
    total += Math.round((z.occupancy / 100) * z.capacity);
  });
  return total;
}

// Generate fallback alert (rule-based)
function getFallbackAlert(zoneName, occupancy, capacity) {
  return {
    zoneId: zoneName.toLowerCase().replace(/\s+/g, '_'),
    zoneName: zoneName,
    occupancy: occupancy,
    timestamp: new Date().toLocaleTimeString(),
    staff_action: `[AUTOALERT] Congestion spike at ${zoneName} (${occupancy}%). Redirect queues, open secondary turnstiles, and deploy 2 backup supervisors immediately.`,
    fan_english: `Announcer: ${zoneName} is currently congested. To save time, please follow the arrows to alternate gates or seating areas.`,
    fan_spanish: `Anuncio: La zona de ${zoneName} está congestionada. Para ingresar más rápido, siga las señales hacia los accesos alternativos.`
  };
}

// Generate GenAI Alert via Claude
async function generateClaudeAlert(zoneName, occupancy, capacity) {
  if (!hasValidApiKey()) {
    console.log("No API key configured for AI services. Using fallback alert engine.");
    return getFallbackAlert(zoneName, occupancy, capacity);
  }

  const prompt = `You are a stadium crowd flow AI assistant for the FIFA World Cup 2026.
A critical crowd bottleneck has occurred:
Zone Name: "${zoneName}"
Current Occupancy: ${occupancy}% of its ${capacity} limit.

Generate a JSON object with exactly the three fields below, with no formatting wrappers (like \`\`\`json) or extra text:
{
  "staff_action": "a short, 1-sentence action directive for stadium staff detailing where to go or what to do (e.g. redirect, open gates, deploy supervisors).",
  "fan_english": "a clear, polite 1-sentence public announcement in English directing fans on how to bypass this congestion.",
  "fan_spanish": "a precise, polite translation of the fan announcement in Spanish."
}

Constraints:
- Keep response brief, direct, professional, and do not invent other zone names.
- IMPORTANT: If you choose to embed the occupancy percentage anywhere in your messages, you MUST write exactly "${occupancy}%". Do not hallucinate or use any other percentage value.`;

  try {
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-5-20250514',
      max_tokens: 400,
      messages: [{ role: 'user', content: prompt }]
    });

    let responseText = response.content[0].text.trim();
    if (responseText.startsWith('```')) {
      responseText = responseText.replace(/^```(json)?/, '').replace(/```$/, '').trim();
    }

    const parsedAlert = JSON.parse(responseText);

    const sanitizePercentage = (text) => {
      return text.replace(/(\d+)%/g, (match, num) => {
        const n = parseInt(num, 10);
        if (n >= 20 && n <= 100 && n !== occupancy) {
          return `${occupancy}%`;
        }
        return match;
      });
    };

    return {
      zoneId: zoneName.toLowerCase().replace(/\s+/g, '_'),
      zoneName: zoneName,
      occupancy: occupancy,
      timestamp: new Date().toLocaleTimeString(),
      staff_action: sanitizePercentage(parsedAlert.staff_action),
      fan_english: sanitizePercentage(parsedAlert.fan_english),
      fan_spanish: sanitizePercentage(parsedAlert.fan_spanish)
    };
  } catch (error) {
    console.error("Error generating alert via AI Assistant:", error.message);
    return getFallbackAlert(zoneName, occupancy, capacity);
  }
}

// Update loop (every 4 seconds)
setInterval(async () => {
  let spikedZoneId = null;

  // 15% chance to simulate a sudden crowd surge
  if (Math.random() < 0.15) {
    const randomIndex = Math.floor(Math.random() * zones.length);
    spikedZoneId = zones[randomIndex].id;
  }

  // Update each zone
  for (let zone of zones) {
    const oldOccupancy = zone.occupancy;
    let newOccupancy;

    if (zone.id === spikedZoneId) {
      newOccupancy = Math.floor(Math.random() * 13) + 86;
      console.log(`[SIMULATOR] Spiking surge at ${zone.name}: ${newOccupancy}%`);
    } else {
      const change = Math.floor(Math.random() * 9) - 4;
      newOccupancy = Math.max(10, Math.min(95, oldOccupancy + change));
    }

    let trend = 'stable';
    if (newOccupancy > oldOccupancy) trend = 'rising';
    else if (newOccupancy < oldOccupancy) trend = 'falling';

    const oldStatus = getStatusCategory(oldOccupancy);
    const newStatus = getStatusCategory(newOccupancy);
    const crossedToRed = (oldStatus !== 'critical' && newStatus === 'critical');

    zone.occupancy = newOccupancy;
    zone.trend = trend;
    zone.history.push(newOccupancy);
    if (zone.history.length > 10) {
      zone.history.shift();
    }

    if (crossedToRed) {
      const now = Date.now();
      const lastAlerted = lastAlertedTimestamps[zone.id] || 0;
      const cooldownPeriod = 60000;

      if (now - lastAlerted > cooldownPeriod) {
        lastAlertedTimestamps[zone.id] = now;
        console.log(`[ALERT TRIGGER] ${zone.name} crossed to critical (${newOccupancy}%). Firing AI alert...`);

        generateClaudeAlert(zone.name, newOccupancy, zone.capacity).then(alertData => {
          alertsLog.unshift(alertData);
          if (alertsLog.length > 30) alertsLog.pop();
          broadcast({ type: 'ALERT_TRIGGERED', alert: alertData });
        });
      } else {
        console.log(`[ALERT COOLDOWN] Suppressed duplicate alert for ${zone.name}. Last alerted ${Math.round((now - lastAlerted) / 1000)}s ago.`);
      }
    }
  }

  broadcast({ type: 'ZONE_UPDATES', zones: zones });

}, 4000);

// Generate Operational Briefing using AI
async function getOperationalBriefing(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && (now - cachedBriefing.timestamp < 10000)) {
    return cachedBriefing.text;
  }

  if (!hasValidApiKey()) {
    const redZones = zones.filter(z => getStatusCategory(z.occupancy) === 'critical');
    const yellowZones = zones.filter(z => getStatusCategory(z.occupancy) === 'warning');

    let summaryText = "";
    if (redZones.length > 0) {
      summaryText = `CRITICAL: ${redZones.map(z => `${z.name} (${z.occupancy}%)`).join(', ')} are severely congested. Deploy emergency stewards immediately to clear blockages and redirect incoming flows. `;
    } else if (yellowZones.length > 0) {
      summaryText = `Caution: High traffic in progress at ${yellowZones.map(z => `${z.name} (${z.occupancy}%)`).join(', ')}. Monitor entry lines and staff coverage. `;
    } else {
      summaryText = "All stadium zones are operating normally. Flow rates are optimal. ";
    }
    summaryText += "Transit Hub flow is stable. Continue standard operations routine.";

    cachedBriefing = { text: summaryText, timestamp: now };
    return summaryText;
  }

  const snapshot = zones.map(z => `${z.name}: ${z.occupancy}% Occupancy (Trend: ${z.trend}, Capacity: ${z.capacity})`).join('\n');
  const prompt = `You are a Senior Stadium Operations Analyst for the FIFA World Cup 2026.
Here is the current real-time occupancy and congestion status of the stadium:
${snapshot}

Write a short, highly operational briefing (2-3 sentences) for the command center wallboard.
Structure it to clearly outline:
1. Which areas are currently experiencing bottlenecks/surges (occupancy > 85%) or are at risk.
2. The operational risk/consequence if not addressed.
3. 1 or 2 concrete, direct directives for the stadium staff.

Constraints:
- Be concise, direct, and professional.
- Do NOT invent any zone names. Only refer to the ones provided in the list.
- Do NOT use greeting phrases or markdown headers. Just return the short paragraph.`;

  try {
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-5-20250514',
      max_tokens: 300,
      messages: [{ role: 'user', content: prompt }]
    });

    cachedBriefing = {
      text: response.content[0].text.trim(),
      timestamp: now
    };
    return cachedBriefing.text;
  } catch (error) {
    console.error("Error calling AI for briefing:", error.message);
    return "Operational Briefing unavailable due to API communication issue. Live data streams remain operational. Review dashboard alerts above.";
  }
}


// ═══════════════════════════════════════════════════════════════
// REST API ENDPOINTS
// ═══════════════════════════════════════════════════════════════

// --- Existing: AI Briefing ---
app.get('/api/insight', async (req, res) => {
  const force = req.query.force === 'true';
  const briefing = await getOperationalBriefing(force);
  res.json({ briefing, timestamp: new Date().toLocaleTimeString() });
});

// --- Existing: Chat Query ---
app.post('/api/query', async (req, res) => {
  const { question } = req.body;
  if (!question) {
    return res.status(400).json({ error: "Question is required." });
  }

  // Input validation: max 500 characters
  if (typeof question !== 'string' || question.length > 500) {
    return res.status(400).json({ error: "Question must be a string under 500 characters." });
  }

  // Strip HTML tags for safety
  const sanitizedQuestion = question.replace(/<[^>]*>/g, '').trim();
  if (!sanitizedQuestion) {
    return res.status(400).json({ error: "Question cannot be empty after sanitization." });
  }

  if (!hasValidApiKey()) {
    const redZones = zones.filter(z => getStatusCategory(z.occupancy) === 'critical');
    const yellowZones = zones.filter(z => getStatusCategory(z.occupancy) === 'warning');

    let answer = `[Offline Assistant] I'm currently running in offline fallback mode. Based on current telemetry:\n`;
    if (redZones.length > 0) {
      answer += `- Critical areas: ${redZones.map(z => `${z.name} at ${z.occupancy}%`).join(', ')}. Action is required here.\n`;
    }
    if (yellowZones.length > 0) {
      answer += `- Elevated traffic: ${yellowZones.map(z => `${z.name} at ${z.occupancy}%`).join(', ')}.\n`;
    }
    if (redZones.length === 0 && yellowZones.length === 0) {
      answer += `- All 8 zones are currently under 60% capacity and flowing well.\n`;
    }
    answer += `Please resolve the ANTHROPIC_API_KEY environment variable in your .env file to restore full operational chat assistant capabilities.`;
    return res.json({ answer });
  }

  const snapshot = zones.map(z => `- ${z.name}: Occupancy: ${z.occupancy}%, capacity limit: ${z.capacity}, current trend: ${z.trend}. Last readings: ${z.history.join(', ')}`).join('\n');
  const prompt = `You are the FIFA World Cup 2026 Smart Stadium Operations Assistant.
You have access to the current real-time telemetry metrics:
${snapshot}

The operations director is asking this question:
"${sanitizedQuestion}"

Provide a short, direct, actionable answer (2-3 sentences max).
- Refer strictly to the telemetry data above.
- Never invent zone names.
- Keep the tone professional, prompt, and operationally focused.`;

  try {
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-5-20250514',
      max_tokens: 400,
      messages: [{ role: 'user', content: prompt }]
    });

    res.json({ answer: response.content[0].text.trim() });
  } catch (error) {
    console.error("Error answering query:", error.message);
    res.json({
      answer: "I encountered an error retrieving insights from the AI Assistant. Current status summary: " +
        zones.map(z => `${z.name} (${z.occupancy}%)`).join(', ')
    });
  }
});


// --- NEW: Get all zones ---
app.get('/api/zones', (req, res) => {
  res.json({
    zones: zones.map(z => ({
      ...z,
      status: getStatusCategory(z.occupancy),
      currentCount: Math.round((z.occupancy / 100) * z.capacity)
    }))
  });
});


// --- NEW: Get single zone detail ---
app.get('/api/zones/:id', (req, res) => {
  const zoneId = req.params.id;
  const zone = zones.find(z => z.id === zoneId);

  if (!zone) {
    return res.status(404).json({ error: `Zone '${zoneId}' not found.` });
  }

  const status = getStatusCategory(zone.occupancy);
  const currentCount = Math.round((zone.occupancy / 100) * zone.capacity);
  const remaining = zone.capacity - currentCount;

  // Find the lowest-occupancy gate for redirect suggestion
  const gates = zones.filter(z => z.id.startsWith('gate_'));
  const clearest = gates.reduce((a, b) => a.occupancy < b.occupancy ? a : b);

  // Compute estimated queue time based on occupancy
  let queueMinutes = 0;
  if (zone.occupancy >= 85) queueMinutes = Math.floor(Math.random() * 8) + 12;
  else if (zone.occupancy >= 60) queueMinutes = Math.floor(Math.random() * 6) + 3;
  else queueMinutes = Math.floor(Math.random() * 2) + 1;

  // Recent alerts for this zone
  const zoneAlerts = alertsLog.filter(a => a.zoneId === zoneId).slice(0, 3);

  // AI recommendation based on current data
  let recommendation = '';
  if (status === 'critical') {
    recommendation = `URGENT: ${zone.name} is at ${zone.occupancy}% capacity. Immediately deploy stewards and redirect incoming traffic to ${clearest.name} (${clearest.occupancy}%). Open secondary turnstiles.`;
  } else if (status === 'warning') {
    recommendation = `CAUTION: ${zone.name} is approaching capacity at ${zone.occupancy}%. Consider pre-positioning staff. ${clearest.name} is the clearest alternative at ${clearest.occupancy}%.`;
  } else {
    recommendation = `${zone.name} is operating normally at ${zone.occupancy}%. No action required. Continue monitoring.`;
  }

  res.json({
    id: zone.id,
    name: zone.name,
    capacity: zone.capacity,
    occupancy: zone.occupancy,
    currentCount: currentCount,
    remaining: remaining,
    status: status,
    trend: zone.trend,
    history: zone.history,
    queueTimeMinutes: queueMinutes,
    redirectSuggestion: { name: clearest.name, id: clearest.id, occupancy: clearest.occupancy },
    recentAlerts: zoneAlerts,
    recommendation: recommendation,
    gateState: gateStates[zoneId] || null,
    lastUpdated: new Date().toISOString()
  });
});


// --- NEW: Quick Operations ---
app.post('/api/operations/:action', (req, res) => {
  const action = req.params.action;
  const validActions = ['open-gates', 'deploy-staff', 'pa-system', 'medical'];

  if (!validActions.includes(action)) {
    return res.status(400).json({
      success: false,
      error: `Invalid operation '${action}'. Valid operations: ${validActions.join(', ')}`
    });
  }

  const timestamp = new Date().toISOString();
  const timeStr = new Date().toLocaleTimeString();
  let result = {};

  switch (action) {
    case 'open-gates': {
      // Open all secondary gates
      Object.keys(gateStates).forEach(gateId => {
        gateStates[gateId].secondaryOpen = true;
      });

      result = {
        success: true,
        action: 'open-gates',
        message: 'All secondary gates have been opened. Stewards have been notified.',
        detail: 'Gates A, B, C, D secondary turnstiles activated. Expected flow increase: +35%.',
        timestamp: timeStr,
        affectedZones: ['gate_a', 'gate_b', 'gate_c', 'gate_d']
      };

      // Broadcast operation event to all clients
      broadcast({
        type: 'OPERATION_EXECUTED',
        operation: result
      });

      // Simulate occupancy reduction at gates after 8 seconds
      setTimeout(() => {
        zones.forEach(z => {
          if (z.id.startsWith('gate_') && z.occupancy > 50) {
            z.occupancy = Math.max(40, z.occupancy - Math.floor(Math.random() * 10 + 5));
          }
        });
      }, 8000);

      break;
    }

    case 'deploy-staff': {
      // Find the most critical zone
      const criticalZones = zones
        .filter(z => getStatusCategory(z.occupancy) === 'critical')
        .sort((a, b) => b.occupancy - a.occupancy);

      const warningZones = zones
        .filter(z => getStatusCategory(z.occupancy) === 'warning')
        .sort((a, b) => b.occupancy - a.occupancy);

      const targetZones = criticalZones.length > 0 ? criticalZones : warningZones;
      const deployedTo = targetZones.slice(0, 3).map(z => z.name);

      const deployment = {
        id: `DEP-${Date.now()}`,
        zones: deployedTo,
        staffCount: deployedTo.length * 4,
        timestamp: timeStr
      };
      staffDeployments.unshift(deployment);
      if (staffDeployments.length > 20) staffDeployments.pop();

      result = {
        success: true,
        action: 'deploy-staff',
        message: `${deployment.staffCount} emergency stewards deployed to ${deployedTo.length} zone(s).`,
        detail: `Deployed to: ${deployedTo.join(', ')}. ETA: 2-4 minutes. Supervisor notified.`,
        timestamp: timeStr,
        affectedZones: targetZones.slice(0, 3).map(z => z.id),
        deploymentId: deployment.id
      };

      broadcast({
        type: 'OPERATION_EXECUTED',
        operation: result
      });

      break;
    }

    case 'pa-system': {
      paSystemActive = true;

      // Build a contextual announcement
      const critZones = zones.filter(z => getStatusCategory(z.occupancy) === 'critical');
      const clearestGate = zones
        .filter(z => z.id.startsWith('gate_'))
        .reduce((a, b) => a.occupancy < b.occupancy ? a : b);

      let announcement = '';
      if (critZones.length > 0) {
        announcement = `Attention all fans: ${critZones.map(z => z.name).join(' and ')} ${critZones.length > 1 ? 'are' : 'is'} experiencing high volume. For faster entry, please use ${clearestGate.name}. Thank you for your cooperation.`;
      } else {
        announcement = `Attention fans: All areas are flowing smoothly. Enjoy the match. For assistance, please contact the nearest steward.`;
      }

      result = {
        success: true,
        action: 'pa-system',
        message: 'Public announcement broadcast initiated.',
        detail: `Announcement: "${announcement}"`,
        timestamp: timeStr,
        announcement: announcement
      };

      broadcast({
        type: 'OPERATION_EXECUTED',
        operation: result
      });

      // Auto-deactivate PA after 30 seconds
      setTimeout(() => { paSystemActive = false; }, 30000);

      break;
    }

    case 'medical': {
      // Find zone with highest crowd density for priority dispatch
      const highestZone = zones.reduce((a, b) => a.occupancy > b.occupancy ? a : b);

      const request = {
        id: `MED-${Date.now()}`,
        zone: highestZone.name,
        zoneId: highestZone.id,
        priority: getStatusCategory(highestZone.occupancy) === 'critical' ? 'HIGH' : 'STANDARD',
        timestamp: timeStr,
        status: 'DISPATCHED'
      };
      medicalRequests.unshift(request);
      if (medicalRequests.length > 20) medicalRequests.pop();

      result = {
        success: true,
        action: 'medical',
        message: `Medical unit dispatched to ${highestZone.name}.`,
        detail: `Priority: ${request.priority}. Request ID: ${request.id}. ETA: 3-5 minutes. Nearest medical bay notified.`,
        timestamp: timeStr,
        affectedZones: [highestZone.id],
        requestId: request.id
      };

      broadcast({
        type: 'OPERATION_EXECUTED',
        operation: result
      });

      break;
    }
  }

  // Log the operation
  operationsLog.unshift({
    ...result,
    executedAt: timestamp
  });
  if (operationsLog.length > 50) operationsLog.pop();

  res.json(result);
});


// --- NEW: Export zones as CSV ---
app.get('/api/export/zones', (req, res) => {
  const headers = ['Zone ID', 'Zone Name', 'Capacity', 'Occupancy %', 'Current Count', 'Remaining', 'Status', 'Trend', 'Last 10 Readings'];
  const rows = zones.map(z => {
    const status = getStatusCategory(z.occupancy);
    const currentCount = Math.round((z.occupancy / 100) * z.capacity);
    return [
      z.id,
      z.name,
      z.capacity,
      z.occupancy,
      currentCount,
      z.capacity - currentCount,
      status.toUpperCase(),
      z.trend,
      `"${z.history.join(', ')}"`
    ].join(',');
  });

  const csv = [headers.join(','), ...rows].join('\n');
  const filename = `crowdpulse_zones_${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
});


// --- NEW: Match Info ---
app.get('/api/match-info', (req, res) => {
  res.json({
    matchName: matchInfo.matchName,
    venue: matchInfo.venue,
    temperature: matchInfo.temperature,
    weather: matchInfo.weather,
    attendance: computeAttendance(),
    kickoff: matchInfo.kickoff,
    matchday: matchInfo.matchday,
    totalCapacity: zones.reduce((sum, z) => sum + z.capacity, 0)
  });
});


// --- NEW: Operations history ---
app.get('/api/operations', (req, res) => {
  res.json({ operations: operationsLog });
});


// Periodic Briefing Generation (Every 20 seconds)
let lastBriefingText = "";
setInterval(async () => {
  if (wss.clients.size > 0) {
    const briefing = await getOperationalBriefing(true);
    if (briefing !== lastBriefingText) {
      lastBriefingText = briefing;
      broadcast({ type: 'BRIEFING_UPDATE', briefing, timestamp: new Date().toLocaleTimeString() });
    }
  }
}, 20000);

// WebSocket handling
wss.on('connection', ws => {
  console.log('Client connected to telemetry broadcast.');

  // Send initial state with match info included
  ws.send(JSON.stringify({
    type: 'INITIAL_STATE',
    zones: zones,
    alerts: alertsLog,
    matchInfo: {
      matchName: matchInfo.matchName,
      venue: matchInfo.venue,
      temperature: matchInfo.temperature,
      weather: matchInfo.weather,
      attendance: computeAttendance(),
      kickoff: matchInfo.kickoff
    }
  }));

  getOperationalBriefing().then(briefing => {
    ws.send(JSON.stringify({
      type: 'BRIEFING_UPDATE',
      briefing: briefing,
      timestamp: new Date(cachedBriefing.timestamp || Date.now()).toLocaleTimeString()
    }));
  });

  ws.on('close', () => {
    console.log('Client disconnected from telemetry broadcast.');
  });
});

// Start Server
server.listen(port, () => {
  console.log(`================================================================`);
  console.log(`  CrowdPulse Dashboard Backend is running on port ${port}`);
  console.log(`  URL: http://localhost:${port}`);
  console.log(`================================================================`);
});
