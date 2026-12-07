/**
 * Aelita 3D Living Brain & Processes Engine (Three.js)
 * Unified interactive 3D office (3rd-person exploration, live stations, stands & subagents).
 * Driven by REAL live telemetry from /api/inner-world/brain-live (+ fallback to live_state.json).
 */
(() => {
  'use strict';

  const STATIONS = [
    { id: 'core',      icon: '⚡', name: 'Нейронное Ядро',  color: 0xd97757, hex: '#d97757', desc: 'Нейронные процессы Аэлиты: анализ, планирование, выбор инструментов и генерация ответа' },
    { id: 'memory',    icon: '📖', name: 'Память Аэлиты',   color: 0xf0c475, hex: '#f0c475', desc: 'Системные модули и документация 3D Mine' },
    { id: 'forge',     icon: '🛠️', name: 'Кузница Кода',    color: 0xe6845e, hex: '#e6845e', desc: 'Правка и генерация кода (edit_file / write_file)' },
    { id: 'terminal',  icon: '💻', name: 'Терминал VPS',    color: 0x67c8e2, hex: '#67c8e2', desc: 'Живые логи и интерактивный bash / ПК cmd (нажми, чтобы открыть)' },
    { id: 'agents',    icon: '🤖', name: 'Субагенты',       color: 0x8be29a, hex: '#8be29a', desc: 'Запущенные субагенты и параллельные воркеры' },
    { id: 'portal',    icon: '📡', name: 'Портал ТГ',       color: 0x7aa4f0, hex: '#7aa4f0', desc: '@KOTEHOKbot, 3D-пространство и чат' },
    { id: 'pc_bridge', icon: '🖥️', name: 'Шлюз 3D',        color: 0x87c97e, hex: '#87c97e', desc: 'Состояние подключения 3D Mine' },
  ];

  // Target 3D coordinates for the Cosmic Amphitheater Layout (symmetric arcs around Core [0, 0])
  const WORLD_LAYOUT = {
    cam: { theta: 0.0, phi: 1.05, radius: 8.4, target: [0, 0.9, 6.2] },
    pos: {
      core:      [ 0.0, 0.72,  0.0],
      portal:    [-8.1, 0.44,  5.1],
      terminal:  [-9.3, 0.44, -2.3],
      memory:    [-4.5, 0.44, -8.5],
      agents:    [ 4.5, 0.44, -8.5],
      forge:     [ 9.3, 0.44, -2.3],
      pc_bridge: [ 8.1, 0.44,  5.1],
    },
    // Outer west VPS racks curved smoothly behind Terminal VPS
    tanks: { ram: [-9.8, -0.22, -7.2], disk: [-11.4, -0.22, -4.4] },
  };

  const LINKS = [
    ['portal', 'core', 0x7aa4f0],
    ['core', 'memory', 0xf0c475],
    ['core', 'forge', 0xe6845e],
    ['core', 'terminal', 0x67c8e2],
    ['core', 'agents', 0x8be29a],
    ['terminal', 'pc_bridge', 0x87c97e],
    ['forge', 'terminal', 0x99b8d9],
  ];

  function createBrain3D(opts) {
    const container = opts.container;
    const labelsLayer = opts.labelsLayer;
    const mineOnly = Boolean(opts.mineOnly);
    const getInitData = opts.getInitData || (() => '');
    const getGuestToken = opts.getGuestToken || (() => '');
    const getLiveState = opts.getLiveState || (() => ({}));
    const onSelectNode = opts.onSelectNode || (() => {});
    const onTelemetryUpdate = opts.onTelemetryUpdate || (() => {});
    const onWalkProximity = opts.onWalkProximity || (() => {});
    const onChatDeskProximity = opts.onChatDeskProximity || (() => {});
    const onSkyFocusChange = opts.onSkyFocusChange || (() => {});
    const onMarketZoneChange = opts.onMarketZoneChange || (() => {});
    const onLocationChange = opts.onLocationChange || (() => {});
    const onAdminDeskZoneChange = opts.onAdminDeskZoneChange || (() => {});
    const onNearFreeSlotChange = opts.onNearFreeSlotChange || (() => {});
    const onElevatorOpen = opts.onElevatorOpen || (() => {});
    const onElevatorZoneChange = opts.onElevatorZoneChange || (() => {});
    const onMarketFloorChange = opts.onMarketFloorChange || (() => {});
    const onGuestsBeaconUpdate = opts.onGuestsBeaconUpdate || (() => {});
    const onShopFocusChange = opts.onShopFocusChange || (() => {});
    const onShopSlideChange = opts.onShopSlideChange || (() => {});
    const onAelitaPerception = opts.onAelitaPerception || (() => {});
    const haptic = opts.haptic || (() => {});

    if (!window.THREE || !container) {
      return {
        setActive() {},
        setShowLabels() {},
        resetCamera() {},
        focusStation() {},
        triggerChatPulse() {},
        setWalkInput() {},
        triggerJump() {},
        interactNearby() {},
        resize() {},
        isReady: false,
      };
    }

    const THREE = window.THREE;
    let active = false;
    let showLabels = localStorage.getItem('aelita_3d_labels') !== '0';
    let rafId = 0;
    let pollTimer = null;
    let simTime = 0;
    let lastMs = performance.now();
    let seenTimelineIds = new Set();
    let lastTelemetry = null;

    // --- Three.js Scene / Camera / Renderer ---
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x111214);
    scene.fog = new THREE.FogExp2(0x111214, 0.0082);

    const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 280);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    // Warm studio lighting (matching #141413 / #d97757 / #6799E2 aesthetic)
    scene.add(new THREE.AmbientLight(0xd8d6d0, 0.65));
    const keyLight = new THREE.DirectionalLight(0xffe7d6, 0.95);
    keyLight.position.set(10, 16, 10);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x67c8e2, 0.62);
    rimLight.position.set(-12, 6, -10);
    scene.add(rimLight);
    const corePointLight = new THREE.PointLight(0xd97757, 1.8, 22);
    corePointLight.position.set(0, 1.4, 0);
    scene.add(corePointLight);

    // Subtle ambient starfield / energy dust
    const starCount = 240;
    const starGeo = new THREE.BufferGeometry();
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 14 + Math.random() * 26;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      starPos[i * 3]     = r * Math.sin(ph) * Math.cos(th);
      starPos[i * 3 + 1] = r * Math.cos(ph) * 0.72;
      starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({ color: 0xfaf0dc, size: 0.11, transparent: true, opacity: 0.48 });
    const starField = new THREE.Points(starGeo, starMat);
    scene.add(starField);

    const clickableMeshes = [];

    // --- Giant Panoramic Semi-Circular Sky Telemetry Screen floating in the starry night sky ---
    let skyFocus = false;
    let skyFocusSavedCam = null;
    let shopFocus = false;
    let shopFocusSavedCam = null;

    function createSkyTelemetryScreen() {
      const group = new THREE.Group();
      const W = 19.4;
      const H = 7.4;
      const curveK = 0.028;

      const geo = new THREE.PlaneGeometry(W, H, 32, 1);
      const posAttr = geo.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        posAttr.setZ(i, vx * vx * curveK);
      }
      geo.computeVertexNormals();

      const canvas = document.createElement('canvas');
      canvas.width = 1440;
      canvas.height = 580;
      const ctx = canvas.getContext('2d');
      ctx.scale(1440 / 1024, 580 / 420);
      const tex = new THREE.CanvasTexture(canvas);
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;

      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.97,
        side: THREE.DoubleSide,
        fog: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData = { nodeKind: 'sky_screen' };
      clickableMeshes.push(mesh);
      group.add(mesh);

      // Curved glowing top & bottom horizon rails framing the semi-circular sky screen
      function makeCurvedRail(yVal, colorHex, opacity) {
        const pts = [];
        const segs = 36;
        for (let i = 0; i <= segs; i++) {
          const x = -W * 0.505 + (W * 1.01) * (i / segs);
          pts.push(new THREE.Vector3(x, yVal, x * x * curveK + 0.04));
        }
        return new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(pts),
          new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity, fog: false })
        );
      }
      group.add(
        makeCurvedRail(H * 0.5 + 0.06, 0x67c8e2, 0.82),
        makeCurvedRail(-H * 0.5 - 0.06, 0xd97757, 0.68)
      );

      // Vertical left/right side accent posts
      [-W * 0.505, W * 0.505].forEach((sx) => {
        const sz = sx * sx * curveK + 0.04;
        const sidePts = [new THREE.Vector3(sx, -H * 0.5 - 0.06, sz), new THREE.Vector3(sx, H * 0.5 + 0.06, sz)];
        group.add(new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(sidePts),
          new THREE.LineBasicMaterial({ color: 0x67c8e2, transparent: true, opacity: 0.48, fog: false })
        ));
      });

      group.position.set(0, 7.0, -16.8);
      group.rotation.x = 0.08;
      scene.add(group);

      const stationHexMap = Object.fromEntries(STATIONS.map((s) => [s.id, s.hex]));
      const stationShortMap = {
        core: 'ЯДРО', memory: 'ПАМЯТЬ', forge: 'КОД', terminal: 'VPS',
        agents: 'АГЕНТЫ', portal: 'ТГ', pc_bridge: 'ПК',
      };

      function clipTxt(str, maxChars) {
        const s = String(str || '').replace(/\s+/g, ' ').trim();
        return s.length > maxChars ? (s.slice(0, maxChars - 1) + '…') : s;
      }

      function drawSkyScreen(data) {
        const d = data || {};
        const sys = d.sys || {};
        const stats = d.station_stats || {};
        const activeTools = Array.isArray(d.active_tools) ? d.active_tools : [];
        const timeline = Array.isArray(d.timeline) ? d.timeline : [];
        const procs = Array.isArray(d.processes) ? d.processes : [];
        const subs = Array.isArray(d.subagents) ? d.subagents : [];
        const tokens = d.tokens || {};
        const busy = (d.core_state && d.core_state !== 'idle') || activeTools.length > 0;

        // Deep cosmic obsidian glass background
        ctx.clearRect(0, 0, 1024, 420);
        const bgGrad = ctx.createLinearGradient(0, 0, 0, 420);
        bgGrad.addColorStop(0, 'rgba(8, 12, 22, 0.92)');
        bgGrad.addColorStop(0.5, 'rgba(9, 13, 21, 0.88)');
        bgGrad.addColorStop(1, 'rgba(12, 14, 22, 0.94)');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, 1024, 420);

        // Subtle telemetry grid / scanlines
        ctx.fillStyle = 'rgba(103, 200, 226, 0.025)';
        for (let sy = 4; sy < 420; sy += 6) ctx.fillRect(0, sy, 1024, 1);

        // Outer neon frame
        ctx.strokeStyle = busy ? 'rgba(217, 119, 87, 0.72)' : 'rgba(103, 200, 226, 0.52)';
        ctx.lineWidth = 2;
        ctx.strokeRect(2, 2, 1020, 416);

        // --- TOP HEADER BAR ---
        ctx.fillStyle = 'rgba(15, 22, 36, 0.92)';
        ctx.fillRect(4, 4, 1016, 48);
        ctx.fillStyle = busy ? '#d97757' : '#8be29a';
        ctx.beginPath();
        ctx.arc(24, 28, 6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 18px monospace';
        const phaseTxt = clipTxt(d.current_phase || 'МОНИТОР ЖИВЫХ ПРОЦЕССОВ', 32);
        ctx.fillText(phaseTxt, 40, 34);

        ctx.fillStyle = '#7dd3fc';
        ctx.font = 'bold 14px monospace';
        const modelLabel = clipTxt(d.model || d.engine || 'AGY Core', 22);
        ctx.fillText(modelLabel, 430, 33);

        // Right header system gauges
        const ramPct = sys.ram_total_mb ? Math.round((sys.ram_used_mb / sys.ram_total_mb) * 100) : null;
        const nowStr = new Date().toTimeString().slice(0, 8);
        const sysLine = `LOAD ${sys.load1 != null ? sys.load1 : '—'}  ·  RAM ${ramPct != null ? ramPct + '%' : '--'}  ·  DISK ${sys.disk_pct != null ? sys.disk_pct + '%' : '--'}  ·  ПК ${d.pc_bridge_online ? 'ON' : 'OFF'}  ·  ${nowStr}`;
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '13px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(sysLine, 1006, 33);
        ctx.textAlign = 'left';

        // Column dividers
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(4, 52); ctx.lineTo(1020, 52);
        ctx.moveTo(476, 56); ctx.lineTo(476, 376);
        ctx.moveTo(784, 56); ctx.lineTo(784, 376);
        ctx.moveTo(4, 378); ctx.lineTo(1020, 378);
        ctx.stroke();

        // --- COL 1: LIVE TIMELINE & ACTIVE TOOLS (x: 16..466) ---
        ctx.fillStyle = '#67c8e2';
        ctx.font = 'bold 13px monospace';
        ctx.fillText('⚡ ЛЕНТА ПРОЦЕССОВ И ИНСТРУМЕНТОВ', 18, 76);

        const feedRows = [];
        activeTools.slice(0, 3).forEach((at) => {
          feedRows.push({
            running: true,
            station: at.station || 'core',
            label: at.label || at.detail || 'Выполнение инструмента',
            meta: 'LIVE',
          });
        });
        timeline.slice(0, 9 - feedRows.length).forEach((ev) => {
          feedRows.push({
            running: ev.status === 'running',
            err: ev.status === 'error',
            station: ev.station || 'core',
            label: ev.label || ev.detail || 'Событие',
            meta: ev.duration_sec ? `${ev.duration_sec}s` : (ev.time_str || '✓'),
          });
        });

        if (feedRows.length === 0) {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '14px monospace';
          ctx.fillText('Ожидание новых вызовов и событий системы…', 18, 114);
          ctx.fillStyle = '#64748b';
          ctx.font = '13px monospace';
          ctx.fillText(clipTxt(d.current_detail || 'Все сервисы на VPS работают штатно', 48), 18, 140);
        } else {
          feedRows.slice(0, 9).forEach((row, idx) => {
            const ry = 92 + idx * 31;
            const stCol = stationHexMap[row.station] || '#67c8e2';
            ctx.fillStyle = row.running ? 'rgba(217, 119, 87, 0.16)' : (idx % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.01)');
            ctx.fillRect(14, ry - 4, 452, 26);

            ctx.fillStyle = stCol;
            ctx.fillRect(14, ry - 4, 4, 26);

            ctx.fillStyle = row.running ? '#ffd2be' : (row.err ? '#f87171' : '#8be29a');
            ctx.font = 'bold 12px monospace';
            const tag = stationShortMap[row.station] || 'SYS';
            ctx.fillText(tag, 25, ry + 13);

            ctx.fillStyle = row.running ? '#ffffff' : '#e2e8f0';
            ctx.font = row.running ? 'bold 13px monospace' : '13px monospace';
            ctx.fillText(clipTxt(row.label, 38), 86, ry + 13);

            ctx.fillStyle = row.running ? '#f0c475' : '#94a3b8';
            ctx.font = '12px monospace';
            ctx.textAlign = 'right';
            ctx.fillText(clipTxt(row.meta, 8), 458, ry + 13);
            ctx.textAlign = 'left';
          });
        }

        // --- COL 2: LIVE VPS LINUX PROCESSES (x: 490..774) ---
        ctx.fillStyle = '#f0c475';
        ctx.font = 'bold 13px monospace';
        ctx.fillText('🖥️ ПРОЦЕССЫ VPS (LIVE)', 490, 76);

        const topProcs = procs.slice(0, 8);
        if (topProcs.length === 0) {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '13px monospace';
          ctx.fillText('Загрузка процессов VPS…', 490, 114);
        } else {
          topProcs.forEach((pr, idx) => {
            const py = 96 + idx * 34;
            const pname = clipTxt(pr.label || pr.name || 'proc', 17);
            const cpu = Number(pr.cpu || 0);
            const ramMb = Number(pr.ram_mb || 0);

            ctx.fillStyle = pr.key ? '#f8fafc' : '#cbd5e1';
            ctx.font = pr.key ? 'bold 13px monospace' : '13px monospace';
            ctx.fillText(pname, 490, py + 4);

            ctx.fillStyle = cpu > 15 ? '#f97316' : '#67c8e2';
            ctx.font = '12px monospace';
            ctx.textAlign = 'right';
            ctx.fillText(`${cpu.toFixed(1)}% · ${Math.round(ramMb)}M`, 772, py + 4);
            ctx.textAlign = 'left';

            // Mini resource bar
            ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
            ctx.fillRect(490, py + 11, 282, 6);
            const barFill = Math.max(0.04, Math.min(1, (ramMb / 380) + (cpu / 100)));
            ctx.fillStyle = cpu > 20 ? '#d97757' : (pr.key ? '#67c8e2' : '#7aa4f0');
            ctx.fillRect(490, py + 11, Math.round(282 * barFill), 6);
          });
        }

        // --- COL 3: STATIONS & SUBAGENTS (x: 798..1010) ---
        ctx.fillStyle = '#8be29a';
        ctx.font = 'bold 13px monospace';
        ctx.fillText('🤖 СТАНЦИИ И АГЕНТЫ', 798, 76);

        STATIONS.forEach((sp, idx) => {
          const sy = 94 + idx * 24;
          const st = stats[sp.id] || {};
          const isOn = Boolean(st.active) || (sp.id === 'pc_bridge' && Boolean(d.pc_bridge_online));
          ctx.fillStyle = isOn ? sp.hex : 'rgba(148, 163, 184, 0.35)';
          ctx.beginPath();
          ctx.arc(805, sy + 7, 4, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = isOn ? '#ffffff' : '#cbd5e1';
          ctx.font = isOn ? 'bold 12px monospace' : '12px monospace';
          ctx.fillText(clipTxt(sp.name, 14), 817, sy + 11);

          ctx.fillStyle = isOn ? '#8be29a' : '#64748b';
          ctx.font = '11px monospace';
          ctx.textAlign = 'right';
          const cntTxt = sp.id === 'pc_bridge' ? (d.pc_bridge_online ? 'ON' : 'OFF') : (st.active ? 'RUN' : `${st.count || 0}`);
          ctx.fillText(cntTxt, 1006, sy + 11);
          ctx.textAlign = 'left';
        });

        // Subagents mini block below stations
        ctx.strokeStyle = 'rgba(139, 226, 154, 0.25)';
        ctx.beginPath();
        ctx.moveTo(798, 268); ctx.lineTo(1008, 268);
        ctx.stroke();
        ctx.fillStyle = '#8be29a';
        ctx.font = 'bold 12px monospace';
        ctx.fillText(`СУБАГЕНТЫ (${subs.length})`, 798, 286);

        if (subs.length === 0) {
          ctx.fillStyle = '#64748b';
          ctx.font = '12px monospace';
          ctx.fillText('В режиме ожидания', 798, 308);
        } else {
          subs.slice(0, 3).forEach((sa, idx) => {
            const ay = 306 + idx * 23;
            const run = sa.status === 'running';
            ctx.fillStyle = run ? '#67e8f9' : '#94a3b8';
            ctx.font = run ? 'bold 12px monospace' : '12px monospace';
            const dot = run ? '▶' : '●';
            ctx.fillText(`${dot} ${clipTxt(sa.role || sa.type || 'Agent', 18)}`, 798, ay);
          });
        }

        // --- BOTTOM TICKER BAR ---
        ctx.fillStyle = 'rgba(13, 18, 29, 0.94)';
        ctx.fillRect(4, 380, 1016, 36);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '13px monospace';
        const footDetail = clipTxt(d.current_detail || 'Прямая трансляция всех процессов VPS и ядра Аэлиты', 68);
        ctx.fillText(`› ${footDetail}`, 18, 403);

        const tokTxt = (tokens.input || tokens.cache || tokens.output)
          ? `TOKENS  IN ${tokens.input || 0} · CACHE ${tokens.cache || 0} · OUT ${tokens.output || 0}`
          : `UPTIME ${sys.uptime_h || 0}H · @KOTEHOKbot`;
        ctx.fillStyle = '#7aa4f0';
        ctx.font = 'bold 12px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(tokTxt, 1006, 402);
        ctx.textAlign = 'left';

        tex.needsUpdate = true;
      }

      drawSkyScreen(null);
      return { group, drawSkyScreen };
    }
    const skyScreen = createSkyTelemetryScreen();

    // --- Cosmic Amphitheater Floor: concentric bridge rings, sector arcs & radial walkways ---
    const walkBackdrop = new THREE.Group();
    const walkGrid = new THREE.GridHelper(32, 32, 0x4b423b, 0x1b1d24);
    walkGrid.position.y = -0.22;
    walkBackdrop.add(walkGrid);
    const walkFloor = new THREE.Mesh(
      new THREE.CircleGeometry(15.2, 64),
      new THREE.MeshStandardMaterial({ color: 0x12141a, roughness: 0.88, metalness: 0.14 })
    );
    walkFloor.rotation.x = -Math.PI / 2;
    walkFloor.position.y = -0.23;
    walkBackdrop.add(walkFloor);

    // 3 Concentric Amphitheater Deck Rings (Inner Core 4.2m, Main Arc 9.6m, Outer Perimeter 13.8m)
    [
      { rIn: 4.10, rOut: 4.24, col: 0xd97757, op: 0.34 },
      { rIn: 9.52, rOut: 9.68, col: 0x67c8e2, op: 0.24 },
      { rIn: 13.70, rOut: 13.88, col: 0xd97757, op: 0.38 },
    ].forEach((rg) => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(rg.rIn, rg.rOut, 72),
        new THREE.MeshBasicMaterial({ color: rg.col, side: THREE.DoubleSide, transparent: true, opacity: rg.op })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(0, -0.205, 0);
      walkBackdrop.add(ring);
    });

    // Subtle colored sector arcs on the floor (Telegram SW, VPS W, Library NW, Subagents NE, Forge E, PC SE)
    function addSectorArc(rIn, rOut, degStart, degEnd, colorHex) {
      const a0 = (degStart * Math.PI) / 180;
      const aLen = ((degEnd - degStart) * Math.PI) / 180;
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(rIn, rOut, 28, 1, a0, aLen),
        new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.068 })
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(0, -0.208, 0);
      walkBackdrop.add(mesh);
    }
    // RingGeometry angle 0 = +X, PI/2 = -Z (north), PI = -X (west), 3PI/2 = +Z (south)
    addSectorArc(7.6, 13.4, 184, 232, 0x2aabee); // SW: Telegram (Portal + Bots + Media)
    addSectorArc(7.6, 13.4, 134, 182, 0x67c8e2); // W: VPS (Terminal + Explorer + RAM + DISK)
    addSectorArc(7.6, 13.4, 92, 132, 0xf0c475);  // NW: Library & Memory (GEMINI + Soul + Skills)
    addSectorArc(7.6, 13.4, 48, 88, 0x8be29a);   // NE: Subagents Office
    addSectorArc(7.6, 13.4, -2, 46, 0xe6845e);   // E: Code Forge + Forge Log
    addSectorArc(7.6, 13.4, -52, -4, 0x87c97e);  // SE: Gateway
    addSectorArc(7.6, 13.4, 238, 302, 0xf472b6); // S: Entertainment & Arcade Zone

    // Unified twin-console base & bridge joining Боты Telegram (blue) + Медиа-Плеер (violet) into ONE stand!
    const TG_TWIN_CENTER = { x: -10.8, z: 2.8 };
    const tgTwinAngle = Math.atan2(-TG_TWIN_CENTER.x, -TG_TWIN_CENTER.z);
    const tgTwinBaseGroup = new THREE.Group();
    tgTwinBaseGroup.position.set(TG_TWIN_CENTER.x, -0.22, TG_TWIN_CENTER.z);
    tgTwinBaseGroup.rotation.y = tgTwinAngle;
    const twinDeckMat = new THREE.MeshStandardMaterial({ color: 0x171a22, metalness: 0.78, roughness: 0.28 });
    const twinPlinth = new THREE.Mesh(new THREE.BoxGeometry(2.72, 0.16, 1.24), twinDeckMat);
    twinPlinth.position.y = 0.08;
    const twinBridge = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.12, 0.36), twinDeckMat);
    twinBridge.position.y = 1.92;
    const twinBlueTrim = new THREE.Mesh(
      new THREE.BoxGeometry(1.28, 0.04, 1.28),
      new THREE.MeshBasicMaterial({ color: 0x2aabee, transparent: true, opacity: 0.75 })
    );
    twinBlueTrim.position.set(-0.66, 0.17, 0);
    const twinVioletTrim = new THREE.Mesh(
      new THREE.BoxGeometry(1.28, 0.04, 1.28),
      new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.82 })
    );
    twinVioletTrim.position.set(0.66, 0.17, 0);
    tgTwinBaseGroup.add(twinPlinth, twinBridge, twinBlueTrim, twinVioletTrim);
    walkBackdrop.add(tgTwinBaseGroup);

    // Sleek radial sunbeam walkways from Core [0, 0] to every Amphitheater station & outer stand
    const walkPathMat = new THREE.MeshBasicMaterial({ color: 0x67c8e2, transparent: true, opacity: 0.09 });
    [
      { a: [0, 0], b: [0, 3.6] },
      { a: [0, 0], b: [-3.6, -2.0] },
      { a: [0, 0], b: [3.6, -2.0] },
      { a: [0, 0], b: [-8.1, 5.1] },
      { a: [-8.1, 5.1], b: [-10.8, 2.8] },
      { a: [0, 0], b: [-9.3, -2.3] },
      { a: [-9.3, -2.3], b: [-11.8, -0.3] },
      { a: [-9.3, -2.3], b: [-11.4, -4.4] },
      { a: [-9.3, -2.3], b: [-9.8, -7.2] },
      { a: [0, 0], b: [-4.5, -8.5] },
      { a: [-4.5, -8.5], b: [-6.8, -9.9] },
      { a: [-4.5, -8.5], b: [-4.2, -11.3] },
      { a: [-4.5, -8.5], b: [-1.5, -11.8] },
      { a: [0, 0], b: [4.5, -8.5] },
      { a: [4.5, -8.5], b: [2.2, -11.5] },
      { a: [4.5, -8.5], b: [5.0, -11.0] },
      { a: [4.5, -8.5], b: [7.5, -9.6] },
      { a: [0, 0], b: [9.3, -2.3] },
      { a: [9.3, -2.3], b: [11.6, -0.4] },
      { a: [0, 0], b: [8.1, 5.1] },
      { a: [0, 0], b: [0, 11.0] },
      { a: [0, 11.0], b: [-3.4, 10.6] },
      { a: [0, 0], b: [7.6, 10.9] },
    ].forEach((seg) => {
      const dx = seg.b[0] - seg.a[0];
      const dz = seg.b[1] - seg.a[1];
      const len = Math.hypot(dx, dz);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.015, len), walkPathMat);
      strip.position.set((seg.a[0] + seg.b[0]) * 0.5, -0.21, (seg.a[1] + seg.b[1]) * 0.5);
      strip.rotation.y = Math.atan2(dx, dz);
      walkBackdrop.add(strip);
    });
    scene.add(walkBackdrop);

    // --- Resource Server Racks (RAM & DISK 3D servers with live OLED CanvasTexture screens) ---
    function createTank(tankId, labelText, colorHex) {
      const group = new THREE.Group();
      const hexStr = '#' + colorHex.toString(16).padStart(6, '0');
      const rackMat = new THREE.MeshStandardMaterial({
        color: 0x1a1d24, metalness: 0.78, roughness: 0.28
      });
      const trimMat = new THREE.MeshStandardMaterial({
        color: colorHex, emissive: colorHex, emissiveIntensity: 0.55, metalness: 0.3, roughness: 0.2
      });

      // Server rack body + top/bottom bezels
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.18, 2.25, 0.92), rackMat);
      body.position.y = 1.14;
      group.add(body);

      const base = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.14, 1.06), rackMat);
      base.position.y = 0.07;
      const topCap = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.12, 0.98), rackMat);
      topCap.position.y = 2.3;
      const topStrip = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.045, 0.04), trimMat);
      topStrip.position.set(0, 2.18, 0.47);
      group.add(base, topCap, topStrip);

      // Blinking server bay LEDs along the bottom bays
      const leds = [];
      for (let i = 0; i < 4; i++) {
        const slot = new THREE.Mesh(
          new THREE.BoxGeometry(0.96, 0.14, 0.04),
          new THREE.MeshStandardMaterial({ color: 0x111318, metalness: 0.6, roughness: 0.4 })
        );
        slot.position.set(0, 0.32 + i * 0.2, 0.465);
        group.add(slot);
        const ledMat = new THREE.MeshBasicMaterial({ color: i === 0 ? 0x8be29a : colorHex });
        const led = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.05), ledMat);
        led.position.set(0.38, 0.32 + i * 0.2, 0.48);
        group.add(led);
        leds.push(ledMat);
      }

      // Live OLED data screen on the front of the server
      const screenCanvas = document.createElement('canvas');
      screenCanvas.width = 256;
      screenCanvas.height = 192;
      const sCtx = screenCanvas.getContext('2d');
      const screenTex = new THREE.CanvasTexture(screenCanvas);
      screenTex.minFilter = THREE.LinearFilter;
      const screenMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1.02, 0.86),
        new THREE.MeshBasicMaterial({ map: screenTex })
      );
      screenMesh.position.set(0, 1.56, 0.472);
      group.add(screenMesh);

      // Side vertical progress bar (fill)
      const fillMat = new THREE.MeshStandardMaterial({
        color: colorHex, emissive: colorHex, emissiveIntensity: 0.75, transparent: true, opacity: 0.9
      });
      const fill = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, 0.08), fillMat);
      fill.position.set(-0.58, 0.6, 0.44);
      group.add(fill);

      function drawScreen(pct, headline, subline) {
        const p = Math.max(0, Math.min(1, pct || 0));
        sCtx.fillStyle = '#090d14';
        sCtx.fillRect(0, 0, 256, 192);
        sCtx.strokeStyle = hexStr;
        sCtx.lineWidth = 4;
        sCtx.strokeRect(4, 4, 248, 184);

        sCtx.fillStyle = hexStr;
        sCtx.font = 'bold 24px monospace';
        sCtx.fillText(labelText.replace(/^[^\wА-Яа-я]+/, '').trim(), 16, 36);

        sCtx.fillStyle = '#ffffff';
        sCtx.font = 'bold 46px monospace';
        sCtx.fillText(`${Math.round(p * 100)}%`, 16, 92);

        sCtx.fillStyle = '#9bb2c9';
        sCtx.font = 'bold 20px monospace';
        sCtx.fillText(headline || '', 16, 126);

        // Progress bar
        sCtx.fillStyle = '#1b2432';
        sCtx.fillRect(16, 142, 224, 18);
        sCtx.fillStyle = p > 0.82 ? '#e85d5d' : hexStr;
        sCtx.fillRect(16, 142, Math.max(8, Math.round(224 * p)), 18);

        if (subline) {
          sCtx.fillStyle = '#8be29a';
          sCtx.font = '16px monospace';
          sCtx.fillText(subline, 16, 178);
        }
        screenTex.needsUpdate = true;
      }
      drawScreen(0.35, 'ONLINE', 'VPS SERVER');
      // Invisible click hit-box for server rack
      const hitBox = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 2.5, 1.3),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitBox.position.y = 1.2;
      hitBox.userData = { nodeKind: 'tank', tankId };
      group.add(hitBox);
      clickableMeshes.push(hitBox);
      scene.add(group);

      const el = document.createElement('div');
      el.className = 'b3d-label tank';
      el.innerHTML = `<span class="b3d-l-title">${labelText}</span><span class="b3d-l-sub">--%</span>`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        haptic('light');
        startAutoWalkToTank(tankId);
      });
      labelsLayer.appendChild(el);
      return { id: tankId, group, fill, el, leds, drawScreen, targetPos: new THREE.Vector3(), pct: 0.4 };
    }
    const ramTank  = createTank('ram', '🎛️ RAM VPS', 0x67c8e2);
    const diskTank = createTank('disk', '💾 DISK VPS', 0xf0c475);

    // --- Memory & Soul Library 3D Monoliths (visible in 'walk' mode around Память Аэлиты) ---
    function createLibraryStand(libKey, icon, title, colorHex, posArr, defaultLines) {
      const group = new THREE.Group();
      const hexStr = '#' + colorHex.toString(16).padStart(6, '0');
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0x191b22, metalness: 0.72, roughness: 0.3 });
      const glowMat = new THREE.MeshStandardMaterial({
        color: colorHex, emissive: colorHex, emissiveIntensity: 0.55, metalness: 0.3, roughness: 0.2
      });

      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.92, 0.18, 6), bodyMat);
      plinth.position.y = 0.09;
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(0.86, 1.0, 28),
        new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.42 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.03;

      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.16, 1.72, 0.42), bodyMat);
      pillar.position.y = 1.04;
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.055, 0.46), glowMat);
      topBar.position.y = 1.92;

      const crown = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.22, 0),
        new THREE.MeshStandardMaterial({ color: colorHex, emissive: colorHex, emissiveIntensity: 0.75, wireframe: false, metalness: 0.3, roughness: 0.2 })
      );
      crown.position.y = 2.26;

      // Live OLED Library Screen on front
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 192;
      const ctx = c.getContext('2d');
      const tex = new THREE.CanvasTexture(c);
      tex.minFilter = THREE.LinearFilter;
      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(1.04, 0.88),
        new THREE.MeshBasicMaterial({ map: tex })
      );
      screen.position.set(0, 1.24, 0.22);

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 2.3, 1.0),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.y = 1.1;
      hit.userData = { nodeKind: 'library', libKey };
      clickableMeshes.push(hit);

      group.add(plinth, halo, pillar, topBar, crown, screen, hit);
      group.position.set(posArr[0], posArr[1], posArr[2]);
      scene.add(group);

      function drawScreen(header, bigTxt, line1, line2, badge) {
        ctx.fillStyle = '#090c12';
        ctx.fillRect(0, 0, 256, 192);
        ctx.strokeStyle = hexStr;
        ctx.lineWidth = 4;
        ctx.strokeRect(4, 4, 248, 184);

        ctx.fillStyle = hexStr;
        ctx.font = 'bold 20px monospace';
        ctx.fillText(header, 14, 34);

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 34px monospace';
        ctx.fillText(bigTxt, 14, 82);

        ctx.fillStyle = '#cbd5e1';
        ctx.font = '16px monospace';
        ctx.fillText(String(line1 || '').slice(0, 22), 14, 118);
        ctx.fillText(String(line2 || '').slice(0, 22), 14, 142);

        ctx.fillStyle = '#8be29a';
        ctx.font = 'bold 14px monospace';
        ctx.fillText(badge || 'ONLINE', 14, 174);
        tex.needsUpdate = true;
      }
      drawScreen(defaultLines[0], defaultLines[1], defaultLines[2], defaultLines[3], defaultLines[4]);

      const el = document.createElement('div');
      el.className = 'b3d-label tank';
      el.innerHTML = `<span class="b3d-l-title">${icon} ${title}</span><span class="b3d-l-sub">${defaultLines[1]}</span>`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        haptic('light');
        startAutoWalkToLib(libKey);
      });
      labelsLayer.appendChild(el);

      return { id: libKey, icon, title, hex: hexStr, group, halo, crown, el, drawScreen, ctx, tex };
    }

    const libStands = [
      createLibraryStand('gemini', '📜', 'SYSTEM', 0xf0c475, [-6.8, -0.22, -9.9], [
        'SYSTEM', 'ALWAYS ON', 'Душа и Правила', 'Архитектор + Код', '● В КАЖДОЙ СЕССИИ',
      ]),
      createLibraryStand('soul', '🌸', 'Soul & Память', 0xe6845e, [-4.2, -0.22, -11.3], [
        '3D MINE', 'SYSTEM', 'STATUS', 'LIVE WORLD', '● online',
      ]),
      createLibraryStand('skills', '🧩', 'Skills AGY', 0x8be29a, [-1.5, -0.22, -11.8], [
        'SKILLS', 'CATALOG', 'ru-humanizer', 'workflow · swarm', '● КАТАЛОГ СКИЛЛОВ',
      ]),
      createLibraryStand('fs_explorer', '🗂️', 'Проводник VPS', 0x67c8e2, [-11.8, -0.22, -0.3], [
        'МАРКЕТ', '3D MINE', 'витрины · ячейки', 'каталог · обзор', '● [клик / E: открыть]',
      ]),
      createLibraryStand('tg_bots', '🤖', 'Боты Telegram', 0x2aabee, [
        TG_TWIN_CENTER.x - Math.cos(tgTwinAngle) * 0.66,
        -0.22,
        TG_TWIN_CENTER.z + Math.sin(tgTwinAngle) * 0.66,
      ], [
        'TELEGRAM BOT', '3D MINE', '@KOTEHOKbot', 't.me · вход', '● [клик / E: открыть]',
      ]),
      createLibraryStand('media_player', '🎵', 'Медиа-Плеер', 0xc084fc, [
        TG_TWIN_CENTER.x + Math.cos(tgTwinAngle) * 0.66,
        -0.22,
        TG_TWIN_CENTER.z - Math.sin(tgTwinAngle) * 0.66,
      ], [
        'SOUND DECK', 'EU / 320K', 'Hearthis · Европа', 'PromoDJ · SomaFM', '● [клик / E: плеер]',
      ]),
      createLibraryStand('plan_board', '📋', 'Доска Плана', 0xf59e0b, [3.6, -0.22, -2.0], [
        'ПЛАН ЗАДАЧ', 'ГОТОВА', 'Живой чек-лист', 'шагов Аэлиты', '● update_steps',
      ]),
      createLibraryStand('web_radar', '🌐', 'Радар Веба', 0x38bdf8, [-3.6, -0.22, -2.0], [
        'WEB RADAR', 'STANDBY', 'Поиск в сети', 'живой сканер', '● search_web',
      ]),
      createLibraryStand('forge_log', '📜', 'Журнал Кузницы', 0xe6845e, [11.6, -0.22, -0.4], [
        'КУЗНИЦА КОДА', 'ЖУРНАЛ', 'Правки и файлы', 'история кода', '● [клик / E: открыть]',
      ]),
    ];
    const libStandMap = Object.fromEntries(libStands.map((s) => [s.id, s]));

    // Lock twin Telegram stand halves (tg_bots + media_player) into one unified dual-console orientation
    // and mount animated 3D violet equalizer bars on the Media Player side!
    let mediaMusicPlaying = false;
    const mediaEqBars = [];
    ['tg_bots', 'media_player'].forEach((tid) => {
      const st = libStandMap[tid];
      if (!st) return;
      st.fixedYaw = tgTwinAngle;
      st.group.rotation.y = tgTwinAngle;
      if (st.halo) st.halo.visible = false;
    });
    if (libStandMap.media_player) {
      const mp = libStandMap.media_player;
      mp.crown.visible = false;
      const eqMat = new THREE.MeshStandardMaterial({
        color: 0xc084fc, emissive: 0xa855f7, emissiveIntensity: 0.85, metalness: 0.25, roughness: 0.2,
      });
      for (let bi = 0; bi < 5; bi++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.42, 0.11), eqMat);
        bar.position.set((bi - 2) * 0.18, 2.18, 0);
        mp.group.add(bar);
        mediaEqBars.push({ mesh: bar, phase: bi * 1.15 });
      }
    }

    // Mount a real spinning 3D parabolic radar dish + sky pulse rings onto web_radar!
    const radarRig = (() => {
      const st = libStandMap.web_radar;
      if (!st) return null;
      st.crown.visible = false;
      const pivot = new THREE.Group();
      pivot.position.set(0, 2.28, 0);
      const dishMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.45,
        metalness: 0.55, roughness: 0.25, side: THREE.DoubleSide,
      });
      const dish = new THREE.Mesh(
        new THREE.SphereGeometry(0.46, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.42),
        dishMat
      );
      dish.rotation.x = Math.PI * 0.68;
      const feedStem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.02, 0.02, 0.42, 8),
        new THREE.MeshBasicMaterial({ color: 0xe0f2fe })
      );
      feedStem.position.set(0, 0.16, 0.22);
      feedStem.rotation.x = 0.62;
      const emitter = new THREE.Mesh(
        new THREE.SphereGeometry(0.065, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0x67e8f9 })
      );
      emitter.position.set(0, 0.28, 0.34);
      pivot.add(dish, feedStem, emitter);
      st.group.add(pivot);

      const waveRings = [];
      for (let wi = 0; wi < 3; wi++) {
        const wMat = new THREE.MeshBasicMaterial({
          color: 0x38bdf8, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false,
        });
        const wMesh = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.31, 24), wMat);
        wMesh.rotation.x = -Math.PI / 2;
        wMesh.position.set(0, 2.55, 0);
        st.group.add(wMesh);
        waveRings.push({ mesh: wMesh, mat: wMat, phase: wi / 3 });
      }
      return { pivot, dishMat, emitter, waveRings, activeUntil: 0 };
    })();

    function drawPlanBoardSteps(steps, fallbackData) {
      const st = libStandMap.plan_board;
      if (!st || !st.ctx || !st.tex) return;
      const ctx = st.ctx;
      const list = Array.isArray(steps) ? steps : [];
      const doneCnt = list.filter((x) => x.status === 'done').length;
      const d = fallbackData || {};
      const tl = Array.isArray(d.timeline) ? d.timeline.slice(-4).reverse() : [];
      const usingFallback = list.length === 0 && tl.length > 0;

      ctx.fillStyle = '#090c12';
      ctx.fillRect(0, 0, 256, 192);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, 248, 184);

      ctx.fillStyle = '#f59e0b';
      ctx.font = 'bold 16px monospace';
      ctx.fillText(usingFallback ? '⚡ ХОД РАБОТЫ' : '📋 ПЛАН АЭЛИТЫ', 12, 28);
      ctx.fillStyle = '#8be29a';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(list.length ? `${doneCnt}/${list.length}` : (usingFallback ? 'LIVE' : 'IDLE'), 244, 28);
      ctx.textAlign = 'left';

      // Progress bar
      ctx.fillStyle = '#1e2432';
      ctx.fillRect(12, 36, 232, 7);
      if (list.length > 0) {
        ctx.fillStyle = doneCnt === list.length ? '#8be29a' : '#f59e0b';
        ctx.fillRect(12, 36, Math.max(8, Math.round(232 * (doneCnt / list.length))), 7);
      } else if (usingFallback) {
        ctx.fillStyle = '#67c8e2';
        ctx.fillRect(12, 36, 232, 7);
      }

      if (list.length > 0) {
        list.slice(0, 5).forEach((step, idx) => {
          const y = 68 + idx * 24;
          const status = step.status || 'pending';
          const icon = status === 'done' ? '✓' : (status === 'in_progress' ? '▶' : (status === 'failed' ? '✗' : '○'));
          const col = status === 'done' ? '#8be29a' : (status === 'in_progress' ? '#ffd2be' : (status === 'failed' ? '#f87171' : '#94a3b8'));
          if (status === 'in_progress') {
            ctx.fillStyle = 'rgba(217, 119, 87, 0.22)';
            ctx.fillRect(10, y - 15, 236, 20);
          }
          ctx.fillStyle = col;
          ctx.font = status === 'in_progress' ? 'bold 13px monospace' : '13px monospace';
          const txt = String(step.title || '').slice(0, 22);
          ctx.fillText(`${icon} ${txt}`, 12, y);
        });
      } else if (usingFallback) {
        const ph = String(d.current_phase || 'На связи').replace(/^[^\s]+\s/, '').slice(0, 23);
        ctx.fillStyle = '#ffd2be';
        ctx.font = 'bold 13px monospace';
        ctx.fillText(`▶ ${ph}`, 12, 66);
        tl.slice(0, 4).forEach((ev, idx) => {
          const y = 92 + idx * 23;
          const ic = ev.status === 'running' ? '⏳' : (ev.status === 'error' ? '✗' : '✓');
          ctx.fillStyle = ev.status === 'running' ? '#67e8f9' : '#cbd5e1';
          ctx.font = '12px monospace';
          const lbl = String(ev.label || ev.detail || 'шаг').replace(/^[^\s]+\s/, '').slice(0, 23);
          ctx.fillText(`${ic} ${lbl}`, 12, y);
        });
      } else {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '14px monospace';
        ctx.fillText('Ожидание новых шагов', 12, 86);
        ctx.fillText('Напиши задачу или привет', 12, 110);
      }
      st.tex.needsUpdate = true;
      const subEl = st.el && st.el.querySelector('.b3d-l-sub');
      if (subEl) subEl.textContent = list.length ? `${doneCnt}/${list.length} шагов` : (usingFallback ? 'LIVE ход' : 'ГОТОВА');
    }

    function drawForgeLogStand(data) {
      const st = libStandMap.forge_log;
      if (!st || !st.ctx || !st.tex) return;
      const ctx = st.ctx;
      const d = data || {};
      let ops = Array.isArray(d.forge_ops) ? d.forge_ops : [];
      if (ops.length === 0 && Array.isArray(d.timeline)) {
        ops = d.timeline
          .filter((e) => e.station === 'forge')
          .reverse()
          .map((e) => ({
            file: String(e.label || 'файл').replace(/^[^\s]+\s/, ''),
            verb: e.tool === 'write_file' ? 'Запись' : 'Правка',
            diff: e.duration_sec ? `${e.duration_sec}s` : '',
            status: e.status || 'done',
          }));
      }

      ctx.fillStyle = '#090c12';
      ctx.fillRect(0, 0, 256, 192);
      ctx.strokeStyle = '#e6845e';
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, 248, 184);

      ctx.fillStyle = '#e6845e';
      ctx.font = 'bold 16px monospace';
      ctx.fillText('🛠️ КУЗНИЦА КОДА', 12, 28);
      ctx.fillStyle = '#8be29a';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(ops.length ? `${ops.length} ПР.` : 'READY', 244, 28);
      ctx.textAlign = 'left';

      ctx.fillStyle = 'rgba(230, 132, 94, 0.28)';
      ctx.fillRect(12, 36, 232, 2);

      if (ops.length === 0) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '13px monospace';
        ctx.fillText('Правок пока не было', 12, 82);
        ctx.fillText('Все edit/write будут тут', 12, 106);
      } else {
        ops.slice(0, 5).forEach((op, idx) => {
          const y = 62 + idx * 23;
          const isRun = op.status === 'running';
          const isErr = op.status === 'error';
          const ic = isRun ? '⏳' : (isErr ? '✗' : '✓');
          if (idx === 0) {
            ctx.fillStyle = 'rgba(230, 132, 94, 0.16)';
            ctx.fillRect(10, y - 14, 236, 19);
          }
          ctx.fillStyle = isRun ? '#ffd2be' : (isErr ? '#f87171' : '#e2e8f0');
          ctx.font = idx === 0 ? 'bold 12px monospace' : '12px monospace';
          const fname = String(op.file || 'файл').slice(0, 16);
          ctx.fillText(`${ic} ${fname}`, 12, y);

          if (op.diff) {
            ctx.fillStyle = isErr ? '#f87171' : '#8be29a';
            ctx.font = '11px monospace';
            ctx.textAlign = 'right';
            ctx.fillText(String(op.diff).slice(0, 9), 244, y);
            ctx.textAlign = 'left';
          }
        });
      }

      ctx.fillStyle = '#f0c475';
      ctx.font = 'bold 12px monospace';
      ctx.fillText('● [клик / E: весь журнал]', 12, 179);
      st.tex.needsUpdate = true;
      const subEl = st.el && st.el.querySelector('.b3d-l-sub');
      if (subEl) subEl.textContent = ops.length ? `${ops.length} правок` : 'журнал';
    }

    // --- 3D Interactive "Пульт Аэлиты" (Walk up -> bottom live chat pops up!) ---
    function createChatConsole(posArr) {
      const group = new THREE.Group();
      const darkMat = new THREE.MeshStandardMaterial({ color: 0x191b22, metalness: 0.74, roughness: 0.28 });
      const coralMat = new THREE.MeshStandardMaterial({
        color: 0xd97757, emissive: 0xd97757, emissiveIntensity: 0.65, metalness: 0.3, roughness: 0.22
      });
      const cyanMat = new THREE.MeshStandardMaterial({
        color: 0x67e8f9, emissive: 0x67e8f9, emissiveIntensity: 0.75, metalness: 0.2, roughness: 0.2
      });

      // Floor interaction pad & glowing halo ring
      const basePad = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.12, 0.14, 24), darkMat);
      basePad.position.y = 0.07;
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(1.16, 1.38, 36),
        new THREE.MeshBasicMaterial({ color: 0xd97757, side: THREE.DoubleSide, transparent: true, opacity: 0.52 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.025;

      // Pedestal + tilted holographic keyboard desk facing +Z (toward approaching player)
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.92, 0.42), darkMat);
      pillar.position.y = 0.56;
      const desk = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.12, 0.72), darkMat);
      desk.position.set(0, 1.02, 0.12);
      desk.rotation.x = 0.26;
      const deskTrim = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.04, 0.05), coralMat);
      deskTrim.position.set(0, 0.93, 0.46);

      // Glowing virtual keyboard keys strip on desk surface
      const keyPad = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.025, 0.36), cyanMat);
      keyPad.position.set(0, 1.06, 0.20);
      keyPad.rotation.x = 0.26;

      // Angled Live Chat OLED screen mounted on back of desk
      const scCanvas = document.createElement('canvas');
      scCanvas.width = 256;
      scCanvas.height = 160;
      const scCtx = scCanvas.getContext('2d');
      const scTex = new THREE.CanvasTexture(scCanvas);
      scTex.minFilter = THREE.LinearFilter;
      const screenFrame = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.80, 0.07), darkMat);
      screenFrame.position.set(0, 1.48, -0.14);
      screenFrame.rotation.x = -0.18;
      const screenFace = new THREE.Mesh(
        new THREE.PlaneGeometry(1.16, 0.70),
        new THREE.MeshBasicMaterial({ map: scTex })
      );
      screenFace.position.set(0, 1.48, -0.10);
      screenFace.rotation.x = -0.18;

      // Floating glowing heart/spark crystal above the console
      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), coralMat);
      beacon.position.set(0, 2.16, -0.14);

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 2.2, 1.2),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.y = 1.1;
      hit.userData = { nodeKind: 'chat_desk' };
      clickableMeshes.push(hit);

      group.add(basePad, halo, pillar, desk, deskTrim, keyPad, screenFrame, screenFace, beacon, hit);
      group.position.set(posArr[0], posArr[1], posArr[2]);
      group.visible = false;
      scene.add(group);

      function drawScreen(statusTxt, snippetTxt, busy) {
        scCtx.fillStyle = '#0c0d13';
        scCtx.fillRect(0, 0, 256, 160);
        scCtx.strokeStyle = busy ? '#67e8f9' : '#d97757';
        scCtx.lineWidth = 4;
        scCtx.strokeRect(4, 4, 248, 152);

        scCtx.fillStyle = '#d97757';
        scCtx.font = 'bold 18px monospace';
        scCtx.fillText('⚡ ПУЛЬТ АЭЛИТЫ', 14, 30);

        scCtx.fillStyle = busy ? '#67e8f9' : '#8be29a';
        scCtx.font = 'bold 16px monospace';
        scCtx.fillText((busy ? '● ДУМАЮ… ' : '● НА СВЯЗИ ') + String(statusTxt || '').slice(0, 12), 14, 64);

        scCtx.fillStyle = '#e2e8f0';
        scCtx.font = '14px sans-serif';
        scCtx.fillText(String(snippetTxt || 'Подойди, чтобы написать').slice(0, 26), 14, 102);

        scCtx.fillStyle = '#f0c475';
        scCtx.font = 'bold 13px monospace';
        scCtx.fillText('[подойди -> откроется чат]', 14, 138);
        scTex.needsUpdate = true;
      }
      drawScreen('', 'Подойди — откроется чат', false);

      const el = document.createElement('div');
      el.className = 'b3d-label';
      el.style.borderColor = 'rgba(217, 119, 87, 0.72)';
      el.innerHTML =
        `<div class="b3d-l-top"><span class="b3d-dot" style="background:#d97757"></span><span class="b3d-l-title">💬 Пульт Аэлиты</span></div>` +
        `<div class="b3d-l-sub">подойди для чата</div>`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        haptic('light');
        startAutoWalkToChatDesk();
      });
      labelsLayer.appendChild(el);

      return { group, halo, beacon, el, drawScreen };
    }
    const chatDesk = createChatConsole([0.0, -0.22, 3.6]);

    // --- 💡 Универсальная 3D неоновая вывеска (световой короб на поворотной стойке над терминалом) ---
    const _signWorldTmp = new THREE.Vector3();
    function createArcade3DLightbox(opts) {
      const {
        arcadeId,
        icon = '🎮',
        title = 'ARCADE',
        subtitle = '',
        badge = 'ARCADE',
        accentHex = '#38bdf8',
        secondaryHex = '#facc15',
        bgTop = '#0b1224',
        bgBot = '#111c36',
        pattern = 'grid',
        baseY = 2.24,
      } = opts;

      const signRoot = new THREE.Group();
      signRoot.position.set(0, baseY, 0);

      const accentColor = new THREE.Color(accentHex);
      const secColor = new THREE.Color(secondaryHex);
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x161d2e, metalness: 0.78, roughness: 0.28 });
      const glowFrameMat = new THREE.MeshBasicMaterial({ color: accentColor.clone(), transparent: true, opacity: 0.92 });
      const secTrimMat = new THREE.MeshBasicMaterial({ color: secColor.clone(), transparent: true, opacity: 0.85 });

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.085, 0.42, 12), poleMat);
      pole.position.y = 0.21;
      const poleCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.08, 16), glowFrameMat);
      poleCollar.position.y = 0.04;
      signRoot.add(pole, poleCollar);

      const pivot = new THREE.Group();
      pivot.position.y = 0.96;
      signRoot.add(pivot);

      const boxW = 3.15;
      const boxH = 1.12;
      const boxD = 0.20;
      const casingMat = new THREE.MeshStandardMaterial({ color: 0x0b1020, metalness: 0.72, roughness: 0.32 });
      const casing = new THREE.Mesh(new THREE.BoxGeometry(boxW, boxH, boxD), casingMat);
      pivot.add(casing);

      const barTop = new THREE.Mesh(new THREE.BoxGeometry(boxW + 0.09, 0.055, boxD + 0.05), glowFrameMat);
      barTop.position.y = boxH * 0.5 + 0.02;
      const barBot = new THREE.Mesh(new THREE.BoxGeometry(boxW + 0.09, 0.055, boxD + 0.05), glowFrameMat);
      barBot.position.y = -boxH * 0.5 - 0.02;
      const barL = new THREE.Mesh(new THREE.BoxGeometry(0.06, boxH + 0.06, boxD + 0.05), secTrimMat);
      barL.position.x = -boxW * 0.5 - 0.025;
      const barR = new THREE.Mesh(new THREE.BoxGeometry(0.06, boxH + 0.06, boxD + 0.05), secTrimMat);
      barR.position.x = boxW * 0.5 + 0.025;
      pivot.add(barTop, barBot, barL, barR);

      const cv = document.createElement('canvas');
      cv.width = 1024;
      cv.height = 360;
      const c = cv.getContext('2d');

      const grd = c.createLinearGradient(0, 0, 1024, 360);
      grd.addColorStop(0, bgTop);
      grd.addColorStop(0.55, bgBot);
      grd.addColorStop(1, bgTop);
      c.fillStyle = grd;
      c.fillRect(0, 0, 1024, 360);

      c.save();
      c.globalAlpha = 0.16;
      if (pattern === 'bricks') {
        c.fillStyle = accentHex;
        for (let row = 0; row < 8; row++) {
          for (let col = 0; col < 14; col++) {
            if ((row + col) % 3 === 0) {
              c.fillRect(col * 78 + (row % 2) * 34, row * 48 + 8, 62, 32);
            }
          }
        }
      } else if (pattern === 'sonar') {
        c.strokeStyle = accentHex;
        c.lineWidth = 3;
        for (let r = 60; r <= 340; r += 65) {
          c.beginPath(); c.arc(870, 180, r, 0, Math.PI * 2); c.stroke();
        }
        c.beginPath(); c.moveTo(520, 180); c.lineTo(1024, 180); c.moveTo(870, 0); c.lineTo(870, 360); c.stroke();
      } else if (pattern === 'maze') {
        c.strokeStyle = '#3b82f6';
        c.lineWidth = 5;
        for (let x = 40; x < 980; x += 140) {
          c.strokeRect(x, 36, 92, 68);
          c.strokeRect(x + 28, 252, 86, 68);
        }
        c.fillStyle = secondaryHex;
        for (let x = 60; x < 960; x += 52) {
          c.beginPath(); c.arc(x, 180, 6, 0, Math.PI * 2); c.fill();
        }
      } else if (pattern === 'notebook') {
        c.globalAlpha = 0.24;
        c.strokeStyle = '#60a5fa';
        c.lineWidth = 2;
        for (let x = 0; x <= 1024; x += 36) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 360); c.stroke(); }
        for (let y = 0; y <= 360; y += 36) { c.beginPath(); c.moveTo(0, y); c.lineTo(1024, y); c.stroke(); }
        c.strokeStyle = '#ef4444';
        c.lineWidth = 4;
        c.beginPath(); c.moveTo(92, 0); c.lineTo(92, 360); c.stroke();
      } else if (pattern === 'slots') {
        c.fillStyle = '#facc15';
        for (let sx = 720; sx <= 960; sx += 72) {
          c.fillRect(sx, 70, 56, 220);
        }
        c.strokeStyle = '#fb7185';
        c.lineWidth = 6;
        [810, 882, 954].forEach((rx) => {
          c.beginPath(); c.arc(rx, 180, 26, 0, Math.PI * 2); c.stroke();
        });
      } else if (pattern === 'roulette') {
        c.strokeStyle = '#facc15';
        c.lineWidth = 4;
        c.beginPath(); c.arc(870, 180, 128, 0, Math.PI * 2); c.stroke();
        c.beginPath(); c.arc(870, 180, 74, 0, Math.PI * 2); c.stroke();
        for (let a = 0; a < Math.PI * 2; a += Math.PI / 6) {
          c.beginPath();
          c.moveTo(870 + Math.cos(a) * 74, 180 + Math.sin(a) * 74);
          c.lineTo(870 + Math.cos(a) * 128, 180 + Math.sin(a) * 128);
          c.stroke();
        }
      }
      c.restore();

      c.strokeStyle = accentHex;
      c.lineWidth = 10;
      c.strokeRect(14, 14, 996, 332);
      c.strokeStyle = secondaryHex;
      c.lineWidth = 4;
      c.strokeRect(28, 28, 968, 304);

      if (badge) {
        c.save();
        c.font = '800 30px "Segoe UI", system-ui, monospace';
        const bw = Math.min(360, c.measureText(badge).width + 44);
        const bx = 976 - bw;
        const by = 44;
        c.fillStyle = accentHex;
        c.beginPath();
        c.roundRect ? c.roundRect(bx, by, bw, 52, 12) : c.fillRect(bx, by, bw, 52);
        c.fill();
        c.fillStyle = '#070b14';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(badge, bx + bw * 0.5, by + 27);
        c.restore();
      }

      c.save();
      c.fillStyle = 'rgba(255,255,255,0.09)';
      c.strokeStyle = secondaryHex;
      c.lineWidth = 4;
      c.beginPath();
      c.arc(112, 178, 66, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      c.font = '74px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(icon, 112, 184);
      c.restore();

      c.save();
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      const titleFontSize = title.length > 15 ? 58 : 68;
      c.font = `900 ${titleFontSize}px "Segoe UI", system-ui, sans-serif`;
      c.shadowColor = accentHex;
      c.shadowBlur = 24;
      c.fillStyle = '#ffffff';
      c.fillText(title, 206, 152, 770);
      c.shadowBlur = 0;
      c.lineWidth = 2;
      c.strokeStyle = 'rgba(255,255,255,0.22)';
      c.strokeText(title, 206, 152, 770);
      c.restore();

      c.save();
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.font = '700 34px "Segoe UI", system-ui, sans-serif';
      c.fillStyle = secondaryHex;
      c.fillText(subtitle, 208, 246, 775);
      c.restore();

      c.fillStyle = accentHex;
      c.fillRect(208, 202, 420, 4);

      const tex = new THREE.CanvasTexture(cv);
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      if (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy) {
        tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      }
      const faceMat = new THREE.MeshBasicMaterial({ map: tex });
      const faceFront = new THREE.Mesh(new THREE.PlaneGeometry(boxW - 0.08, boxH - 0.08), faceMat);
      faceFront.position.z = boxD * 0.5 + 0.008;
      const faceBack = new THREE.Mesh(new THREE.PlaneGeometry(boxW - 0.08, boxH - 0.08), faceMat);
      faceBack.position.z = -boxD * 0.5 - 0.008;
      faceBack.rotation.y = Math.PI;
      pivot.add(faceFront, faceBack);

      const signHit = new THREE.Mesh(
        new THREE.BoxGeometry(boxW + 0.25, boxH + 0.25, 0.55),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      signHit.userData = { nodeKind: 'arcade', arcadeId };
      clickableMeshes.push(signHit);
      pivot.add(signHit);

      function updateSign(simT, isNear, parentGroup) {
        pivot.position.y = 0.96 + Math.sin(simT * 2.2 + baseY) * 0.035;
        glowFrameMat.opacity = isNear ? (0.85 + 0.15 * Math.sin(simT * 7.0)) : 0.86;
        if (parentGroup) {
          signRoot.getWorldPosition(_signWorldTmp);
          const targetWorldYaw = Math.atan2(camera.position.x - _signWorldTmp.x, camera.position.z - _signWorldTmp.z);
          pivot.rotation.y = targetWorldYaw - parentGroup.rotation.y;
        }
      }

      return { root: signRoot, update: updateSign };
    }

    // --- 🎮 Entertainment & Arcade Zone (Southern Arc of the Cosmic Amphitheater) ---
    function createEntertainmentZone(cabinetPos) {
      const zoneGroup = new THREE.Group();
      const darkBodyMat = new THREE.MeshStandardMaterial({ color: 0x131620, metalness: 0.72, roughness: 0.28 });
      const panelMat = new THREE.MeshStandardMaterial({ color: 0x1e2230, metalness: 0.55, roughness: 0.36 });
      const neonPinkMat = new THREE.MeshBasicMaterial({ color: 0xf472b6, transparent: true, opacity: 0.92 });
      const neonCyanMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.92 });
      const goldStickMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xeab308, emissiveIntensity: 0.55, roughness: 0.2 });
      const cyanStickMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 0.65, roughness: 0.2 });

      // One reserved futuristic neon game bay on the left of Battle City (right flank hosts the 3D Hologram Shop!)
      [
        { x: -3.4, z: 10.6 },
      ].forEach((slot) => {
        const pad = new THREE.Mesh(
          new THREE.CylinderGeometry(0.95, 1.08, 0.08, 20),
          darkBodyMat
        );
        pad.position.set(slot.x, -0.18, slot.z);
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.96, 1.06, 28),
          new THREE.MeshBasicMaterial({ color: 0xf472b6, side: THREE.DoubleSide, transparent: true, opacity: 0.35 })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(slot.x, -0.135, slot.z);
        zoneGroup.add(pad, ring);
      });

      // Overhead Neon Arch Sign ("🎮 ЗОНА РАЗВЛЕЧЕНИЙ") behind the arcade row
      const archGroup = new THREE.Group();
      archGroup.position.set(0, -0.22, 12.65);
      archGroup.rotation.y = Math.PI;
      const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3.3, 10), darkBodyMat);
      postL.position.set(-2.35, 1.65, 0);
      const postR = postL.clone();
      postR.position.set(2.35, 1.65, 0);
      const postGlowL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 3.1, 0.04), neonPinkMat);
      postGlowL.position.set(-2.27, 1.65, 0.04);
      const postGlowR = new THREE.Mesh(new THREE.BoxGeometry(0.04, 3.1, 0.04), neonCyanMat);
      postGlowR.position.set(2.27, 1.65, 0.04);

      const signCanvas = document.createElement('canvas');
      signCanvas.width = 512;
      signCanvas.height = 96;
      const sctx = signCanvas.getContext('2d');
      sctx.fillStyle = '#0e1019';
      sctx.fillRect(0, 0, 512, 96);
      const grad = sctx.createLinearGradient(0, 0, 512, 0);
      grad.addColorStop(0, '#f472b6');
      grad.addColorStop(0.5, '#facc15');
      grad.addColorStop(1, '#38bdf8');
      sctx.strokeStyle = grad;
      sctx.lineWidth = 5;
      sctx.strokeRect(5, 5, 502, 86);
      sctx.fillStyle = '#ffffff';
      sctx.font = 'bold 32px monospace';
      sctx.textAlign = 'center';
      sctx.textBaseline = 'middle';
      sctx.fillText('ЗОНА РАЗВЛЕЧЕНИЙ', 256, 40);
      sctx.fillStyle = '#7dd3fc';
      sctx.font = 'bold 16px monospace';
      sctx.fillText('ARCADE LOUNGE · 1P / АЭЛИТА / 2P ONLINE', 256, 72);
      const signTex = new THREE.CanvasTexture(signCanvas);
      signTex.minFilter = THREE.LinearFilter;
      const signBoard = new THREE.Mesh(new THREE.BoxGeometry(4.85, 0.82, 0.14), darkBodyMat);
      signBoard.position.set(0, 3.25, 0);
      const signFace = new THREE.Mesh(
        new THREE.PlaneGeometry(4.65, 0.72),
        new THREE.MeshBasicMaterial({ map: signTex })
      );
      signFace.position.set(0, 3.25, 0.08);
      archGroup.add(postL, postR, postGlowL, postGlowR, signBoard, signFace);
      zoneGroup.add(archGroup);
      scene.add(zoneGroup);

      // --- 3D Retro-Futuristic Battle City Arcade Cabinet ---
      const group = new THREE.Group();
      const basePad = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.54, 0.12, 24), darkBodyMat);
      basePad.position.y = 0.06;
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(1.42, 1.56, 32),
        new THREE.MeshBasicMaterial({ color: 0xf472b6, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.03;

      // Main cabinet lower body + upper CRT hood
      const lowerCab = new THREE.Mesh(new THREE.BoxGeometry(1.44, 1.12, 0.92), darkBodyMat);
      lowerCab.position.set(0, 0.68, -0.04);
      const upperCab = new THREE.Mesh(new THREE.BoxGeometry(1.44, 1.02, 0.72), darkBodyMat);
      upperCab.position.set(0, 1.72, -0.14);

      // Neon side trims (left pink, right cyan)
      const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.08, 0.06), neonPinkMat);
      trimL.position.set(-0.73, 1.18, 0.34);
      const trimR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.08, 0.06), neonCyanMat);
      trimR.position.set(0.73, 1.18, 0.34);

      // Coin slots on front door
      const coinDoor = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.42, 0.05), panelMat);
      coinDoor.position.set(0, 0.52, 0.43);
      const coinSlot1 = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.14, 0.03),
        new THREE.MeshBasicMaterial({ color: 0xf97316 })
      );
      coinSlot1.position.set(-0.12, 0.55, 0.46);
      const coinSlot2 = coinSlot1.clone();
      coinSlot2.position.set(0.12, 0.55, 0.46);

      // Angled 2-player control deck with two 3D joysticks (1P Gold + 2P Cyan Aelita/Guest)
      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.14, 0.58), panelMat);
      deck.position.set(0, 1.16, 0.44);
      deck.rotation.x = 0.22;
      const deckTrim = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.04, 0.05), neonPinkMat);
      deckTrim.position.set(0, 1.11, 0.73);

      const stick1Shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.14, 8), panelMat);
      stick1Shaft.position.set(-0.46, 1.26, 0.44);
      const stick1Ball = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 10), goldStickMat);
      stick1Ball.position.set(-0.46, 1.34, 0.44);
      const btn1A = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 10), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
      btn1A.position.set(-0.24, 1.23, 0.47);
      const btn1B = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 10), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
      btn1B.position.set(-0.12, 1.24, 0.42);

      const stick2Shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.14, 8), panelMat);
      stick2Shaft.position.set(0.22, 1.26, 0.44);
      const stick2Ball = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 10), cyanStickMat);
      stick2Ball.position.set(0.22, 1.34, 0.44);
      const btn2A = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 10), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
      btn2A.position.set(0.42, 1.23, 0.47);
      const btn2B = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 10), new THREE.MeshBasicMaterial({ color: 0xf472b6 }));
      btn2B.position.set(0.54, 1.24, 0.42);

      // Glowing Marquee Lightbox ("BATTLE CITY")
      const marqCanvas = document.createElement('canvas');
      marqCanvas.width = 256;
      marqCanvas.height = 64;
      const mctx = marqCanvas.getContext('2d');
      mctx.fillStyle = '#181024';
      mctx.fillRect(0, 0, 256, 64);
      mctx.strokeStyle = '#facc15';
      mctx.lineWidth = 4;
      mctx.strokeRect(3, 3, 250, 58);
      mctx.fillStyle = '#facc15';
      mctx.font = 'bold 28px monospace';
      mctx.textAlign = 'center';
      mctx.textBaseline = 'middle';
      mctx.fillText('BATTLE CITY', 128, 27);
      mctx.fillStyle = '#38bdf8';
      mctx.font = 'bold 12px monospace';
      mctx.fillText('1P · ⚡ АЭЛИТА · 2P CO-OP', 128, 49);
      const marqTex = new THREE.CanvasTexture(marqCanvas);
      marqTex.minFilter = THREE.LinearFilter;
      const marqueeBox = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.34, 0.46), darkBodyMat);
      marqueeBox.position.set(0, 2.36, 0.08);
      const marqueeFace = new THREE.Mesh(
        new THREE.PlaneGeometry(1.36, 0.28),
        new THREE.MeshBasicMaterial({ map: marqTex })
      );
      marqueeFace.position.set(0, 2.36, 0.315);

      // Animated Pixel-Tank Screen (CanvasTexture 256x256, updated smoothly at ~6 FPS)
      const scrCanvas = document.createElement('canvas');
      scrCanvas.width = 256;
      scrCanvas.height = 256;
      const ctx = scrCanvas.getContext('2d');
      const scrTex = new THREE.CanvasTexture(scrCanvas);
      scrTex.minFilter = THREE.LinearFilter;
      const screenFrame = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.96, 0.08), panelMat);
      screenFrame.position.set(0, 1.72, 0.22);
      screenFrame.rotation.x = -0.14;
      const screenFace = new THREE.Mesh(
        new THREE.PlaneGeometry(1.16, 0.86),
        new THREE.MeshBasicMaterial({ map: scrTex })
      );
      screenFace.position.set(0, 1.72, 0.265);
      screenFace.rotation.x = -0.14;

      // 3D световой короб-вывеска над автоматом Battle City
      const sign3d = createArcade3DLightbox({
        arcadeId: 'battle_city',
        icon: '🕹️',
        title: 'BATTLE CITY',
        subtitle: mineOnly ? 'Танки · Защита базы · 1P / 2P' : 'Танки · 1P · Аэлита · 2P Онлайн',
        badge: '1P · 2P CO-OP',
        accentHex: '#f472b6',
        secondaryHex: '#fde047',
        bgTop: '#16091f',
        bgBot: '#290f2e',
        pattern: 'bricks',
        baseY: 2.52,
      });

      let lastDrawAt = -10;
      function drawArcadeDemo(t) {
        ctx.fillStyle = '#07080d';
        ctx.fillRect(0, 0, 256, 256);

        // Header strip
        ctx.fillStyle = '#111827';
        ctx.fillRect(0, 0, 256, 28);
        ctx.fillStyle = '#facc15';
        ctx.font = 'bold 14px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('BATTLE CITY · ARCADE', 128, 18);

        // Classic brick walls
        const bricks = [
          [24, 52], [44, 52], [88, 52], [148, 52], [192, 52], [212, 52],
          [24, 96], [116, 104], [136, 104], [212, 96],
          [104, 198], [124, 198], [144, 198], [104, 214], [144, 214],
        ];
        bricks.forEach(([bx, by]) => {
          ctx.fillStyle = '#b45309';
          ctx.fillRect(bx, by, 18, 14);
          ctx.fillStyle = '#f97316';
          ctx.fillRect(bx + 1, by + 1, 7, 5);
          ctx.fillRect(bx + 10, by + 1, 7, 5);
          ctx.fillRect(bx + 5, by + 8, 8, 5);
        });

        // Eagle base
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(121, 214, 14, 14);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(126, 216, 4, 4);

        // P1 Gold Tank moving on left lane
        const p1x = 58 + Math.sin(t * 1.4) * 18;
        const p1y = 166 + Math.cos(t * 1.1) * 12;
        ctx.fillStyle = '#eab308';
        ctx.fillRect(p1x, p1y, 18, 18);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(p1x + 7, p1y - 7, 4, 11);

        // P2 Cyan Tank (Aelita ⚡) moving on right lane
        const p2x = 176 + Math.cos(t * 1.3) * 16;
        const p2y = 164 + Math.sin(t * 1.2) * 12;
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(p2x, p2y, 18, 18);
        ctx.fillStyle = '#e0f2fe';
        ctx.fillRect(p2x + 7, p2y - 7, 4, 11);

        // Enemy red tank at top
        const ex = 118 + Math.sin(t * 1.9) * 52;
        const ey = 46 + (Math.sin(t * 0.9) * 0.5 + 0.5) * 28;
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(ex, ey, 18, 18);
        ctx.fillStyle = '#fca5a5';
        ctx.fillRect(ex + 7, ey + 14, 4, 10);

        // Flying pixel shells
        const shot1Y = 156 - ((t * 120) % 118);
        const shot2Y = 156 - (((t + 0.45) * 120) % 118);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(p1x + 7, shot1Y, 4, 6);
        ctx.fillStyle = '#7dd3fc';
        ctx.fillRect(p2x + 7, shot2Y, 4, 6);

        // Blinking footer prompt
        if (Math.floor(t * 2.2) % 2 === 0) {
          ctx.fillStyle = '#f472b6';
          ctx.font = 'bold 12px monospace';
          ctx.fillText('▶ НАЖМИ ЧТОБЫ ИГРАТЬ [E]', 128, 246);
        } else {
          ctx.fillStyle = '#8be29a';
          ctx.font = 'bold 12px monospace';
          ctx.fillText('1P · ⚡ АЭЛИТА · 2P ОНЛАЙН', 128, 246);
        }
        scrTex.needsUpdate = true;
      }
      drawArcadeDemo(0);

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(1.9, 2.7, 1.4),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(0, 1.35, 0.15);
      hit.userData = { nodeKind: 'arcade', arcadeId: 'battle_city' };
      clickableMeshes.push(hit);

      group.add(
        basePad, halo, lowerCab, upperCab, trimL, trimR,
        coinDoor, coinSlot1, coinSlot2, deck, deckTrim,
        stick1Shaft, stick1Ball, btn1A, btn1B,
        stick2Shaft, stick2Ball, btn2A, btn2B,
        marqueeBox, marqueeFace, screenFrame, screenFace, sign3d.root, hit
      );
      group.position.set(cabinetPos[0], cabinetPos[1], cabinetPos[2]);
      group.rotation.y = Math.PI; // Facing North toward player spawn & center!
      scene.add(group);

      function update(simT, dtStep, isNear) {
        sign3d.update(simT, isNear, group);
        halo.material.opacity = isNear ? 0.96 : 0.5;
        halo.scale.setScalar(isNear ? (1.14 + 0.06 * Math.sin(simT * 6)) : 1.0);
        halo.material.color.setHex(isNear ? 0x38bdf8 : 0xf472b6);
        // Subtle joystick wiggle in attract mode
        stick1Ball.position.x = -0.46 + Math.sin(simT * 3.1) * 0.022;
        stick2Ball.position.x = 0.22 + Math.cos(simT * 2.7) * 0.022;
        if (simT - lastDrawAt >= 0.18) {
          lastDrawAt = simT;
          drawArcadeDemo(simT);
        }
      }

      return { group, halo, el: null, update };
    }
    const arcadeBattleCity = createEntertainmentZone([0.0, -0.22, 11.0]);

    // --- 🏛️ 3D Mine Hub (Главная площадь с полукруглым постаментом) + Лучи-проспекты ---
    const MARKET_ANGLE = 0.61; // Ось Главного Проспекта Рынка
    const MARKET_SIN = Math.sin(MARKET_ANGLE);
    const MARKET_COS = Math.cos(MARKET_ANGLE);
    const HUB_DIST = 46.0; // Отодвинуто на 46 м от локации Внутреннего мира (Серверной)
    const HUB_R = 18.0; // Просторная круглая Главная Площадь (диаметр 36 м)
    const HUB_CENTER = { x: HUB_DIST * MARKET_SIN, z: HUB_DIST * MARKET_COS };
    const MARKET_ORIGIN = {
      x: (HUB_DIST + HUB_R) * MARKET_SIN,
      z: (HUB_DIST + HUB_R) * MARKET_COS,
    };
    const ARCADE_RAY_ANGLE = MARKET_ANGLE - 1.24; // ~71° направо от Рынка: Луч «Зона Развлечений»
    const ARCADE_ZONE_LEN = 86.0;                 // Просторный игровой квартал на 12 ячеек (6 пар)
    const ARCADE_PLAZA_Z = 160.0;                 // Центр дальней разворотной площадки проспекта
    const ARCADE_PLAZA_R = 10.5;                  // Радиус дальней площадки
    const ARCADE_RAY_LEN = ARCADE_PLAZA_Z + ARCADE_PLAZA_R; // Полная прогулочная длина проспекта (170.5 м)
    const ARCADE_HALF_W = 14.5;                   // Полуширина расширенной игровой зоны (29 м шириной)
    const PLOTS_RAY_ANGLE = MARKET_ANGLE + 1.24;  // ~71° налево от Рынка: Луч «Участки & Фабрики»
    const PLOTS_RAY_LEN = 42.0;
    const SIDE_RAYS = [
      { id: 'community', angle: MARKET_ANGLE - 2.08, len: 13.0, halfW: 4.5, color: 0x38bdf8, hex: '#38bdf8', title: '🌐 СООБЩЕСТВО',        sub: 'СОБЫТИЯ И ВСТРЕЧИ · СКОРО' },
      { id: 'media',     angle: MARKET_ANGLE + 2.08, len: 13.0, halfW: 4.5, color: 0xc084fc, hex: '#c084fc', title: '🎵 МЕДИА & ЭФИРЫ',     sub: 'РАДИО И СЦЕНЫ · СКОРО' },
    ];
    function rayToWorld(rayAngle, rx, rz) {
      const s = Math.sin(rayAngle);
      const c = Math.cos(rayAngle);
      const ox = HUB_CENTER.x + HUB_R * s;
      const oz = HUB_CENTER.z + HUB_R * c;
      return { x: ox + rx * c + rz * s, z: oz - rx * s + rz * c };
    }
    function worldToRay(rayAngle, wx, wz) {
      const s = Math.sin(rayAngle);
      const c = Math.cos(rayAngle);
      const ox = HUB_CENTER.x + HUB_R * s;
      const oz = HUB_CENTER.z + HUB_R * c;
      const dx = wx - ox;
      const dz = wz - oz;
      return { rx: dx * c - dz * s, rz: dx * s + dz * c };
    }
    function arcadeMaxHalfW(rz) {
      const plazaInnerR = ARCADE_PLAZA_R - 0.6;
      if (rz < -1.8 || rz > ARCADE_PLAZA_Z + plazaInnerR) return 0;
      if (rz <= 5.5) return 7.2 + Math.max(0, (rz + 1.0) / 6.5) * 6.8;
      if (rz <= ARCADE_ZONE_LEN - 0.6) return ARCADE_HALF_W - 0.5;
      if (rz <= ARCADE_PLAZA_Z - plazaInnerR) return 4.8;
      const dz = rz - ARCADE_PLAZA_Z;
      const circleW = Math.sqrt(Math.max(0, plazaInnerR * plazaInnerR - dz * dz));
      return rz <= ARCADE_PLAZA_Z ? Math.max(4.8, circleW) : circleW;
    }
    const MARKET_CELL_LEN = 9.0;
    const MARKET_CELL_START_Z = 11.0;
    const MARKET_MAIN_SLOT = 4; // Flagship Store sits at side slot #4 (cell 1, right side)
    const MARKET_FLOOR_H = 6.2; // Vertical spacing between Cube tiers (-10 .. +10)
    const MARKET_MIN_FLOOR = -10;
    const MARKET_MAX_FLOOR = 10;
    // Матрица названий ярусов 3D-сферы (расширяется на любые ±N уровни)
    const MARKET_TIER_META = {
      2:  { icon: '☁️', short: 'Небесная Галерея', title: 'НЕБЕСНАЯ ГАЛЕРЕЯ',  sub: 'СКОРО · ВЫСОКИЙ ЯРУС',      accent: 0x38bdf8, hex: '#38bdf8' },
      1:  { icon: '🎨', short: 'Ярмарка Мастеров', title: 'ЯРМАРКА МАСТЕРОВ',  sub: 'НОВАЯ ЛОКАЦИЯ · РУЧНАЯ РАБОТА', accent: 0xf59e0b, hex: '#f59e0b' },
      0:  { icon: '🛍️', short: 'Главный Рынок',    title: 'ГЛАВНЫЙ РЫНОК',     sub: 'ОСНОВНОЙ ПРОСПЕКТ · ХАБ',   accent: 0x2dd4bf, hex: '#2dd4bf' },
      '-1': { icon: '⛏️', short: 'Подземный Ярус', title: 'ПОДЗЕМНЫЙ ЯРУС',    sub: 'СКОРО · НИЖНИЙ СЕКТОР',     accent: 0xfb923c, hex: '#fb923c' },
    };
    function getTierMeta(fl) {
      const n = Math.round(Number(fl) || 0);
      if (MARKET_TIER_META[n]) return MARKET_TIER_META[n];
      if (n > 0) return { icon: '☁️', short: `Небесный +${n}`, title: `НЕБЕСНЫЙ ЯРУС +${n}`, sub: 'ПРОСТРАНСТВО РОСТА СФЕРЫ', accent: 0x38bdf8, hex: '#38bdf8' };
      return { icon: '⛏️', short: `Подземный ${n}`, title: `ПОДЗЕМНЫЙ ЯРУС ${n}`, sub: 'ГЛУБИННЫЙ СЕКТОР СФЕРЫ', accent: 0xfb923c, hex: '#fb923c' };
    }
    // Параметры новой локации Яруса +1 («🎨 Ярмарка Мастеров» вдоль луча Рынка)
    const CRAFTS_ZONE_LEN = 84.0;
    const CRAFTS_PLAZA_Z = 156.0;
    const CRAFTS_PLAZA_R = 10.0;
    const CRAFTS_HALF_W = 14.0;
    function craftsFairMaxHalfW(rz) {
      const plazaInnerR = CRAFTS_PLAZA_R - 0.6;
      if (rz < -2.0 || rz > CRAFTS_PLAZA_Z + plazaInnerR) return 0;
      if (rz <= 6.0) return 7.0 + Math.max(0, (rz + 1.0) / 7.0) * 6.4;
      if (rz <= CRAFTS_ZONE_LEN - 0.6) return CRAFTS_HALF_W - 0.6;
      if (rz <= CRAFTS_PLAZA_Z - plazaInnerR) return 4.6;
      const dz = rz - CRAFTS_PLAZA_Z;
      const circleW = Math.sqrt(Math.max(0, plazaInnerR * plazaInnerR - dz * dz));
      return rz <= CRAFTS_PLAZA_Z ? Math.max(4.6, circleW) : circleW;
    }
    const CUBE_CENTER_Z = 75.0; // Central Neon Atrium-Cube right beyond Crossroad #1 (lz = 52..98)
    const CUBE_MIN_Z = 52.0;
    const CUBE_MAX_Z = 98.0;

    function computeCubeSlotId(baseCol, floorNum, isAtriumCol) {
      const c = Math.max(1, Number(baseCol) || 1);
      const fl = Math.max(MARKET_MIN_FLOOR, Math.min(MARKET_MAX_FLOOR, Math.round(Number(floorNum) || 0)));
      if (isAtriumCol) {
        if (fl === 0) return 8 + c; // #9..#20 on floor 0 of the Cube Atrium
        if (fl === -1) return 100 + c; // #101..#112
        if (fl === 1) return 200 + c; // #201..#212
        if (fl === -2) return 300 + c; // #301..#312
        if (fl === 2) return 400 + c; // #401..#412
        if (fl <= -3) return 1000 + (-fl) * 100 + c; // 1301..2012
        return 2000 + fl * 100 + c; // 2301..3012
      }
      if (fl === 0) return c;
      if (fl < 0) return 3100 + (-fl) * 20 + c;
      return 3500 + fl * 20 + c;
    }

    function decodeSlotToCube(slotNum) {
      const s = Math.max(1, Number(slotNum) || 1);
      if (s >= 9 && s <= 20) return { inAtrium: true, col: s - 8, floor: 0 };
      if (s >= 101 && s <= 112) return { inAtrium: true, col: s - 100, floor: -1 };
      if (s >= 201 && s <= 212) return { inAtrium: true, col: s - 200, floor: 1 };
      if (s >= 301 && s <= 312) return { inAtrium: true, col: s - 300, floor: -2 };
      if (s >= 401 && s <= 412) return { inAtrium: true, col: s - 400, floor: 2 };
      if (s >= 1301 && s <= 2099) return { inAtrium: true, col: s % 100, floor: -Math.floor((s - 1000) / 100) };
      if (s >= 2301 && s <= 3099) return { inAtrium: true, col: s % 100, floor: Math.floor((s - 2000) / 100) };
      return { inAtrium: false, col: s, floor: 0 };
    }

    function marketToWorld(lx, lz) {
      return {
        x: MARKET_ORIGIN.x + lx * MARKET_COS + lz * MARKET_SIN,
        z: MARKET_ORIGIN.z - lx * MARKET_SIN + lz * MARKET_COS,
      };
    }
    function worldToMarket(wx, wz) {
      const dx = wx - MARKET_ORIGIN.x;
      const dz = wz - MARKET_ORIGIN.z;
      return {
        lx: dx * MARKET_COS - dz * MARKET_SIN,
        lz: dx * MARKET_SIN + dz * MARKET_COS,
      };
    }
    function getSlotLocalCoords(slotNum) {
      const s = Math.max(1, Number(slotNum) || 1);
      const dec = decodeSlotToCube(s);
      if (dec.inAtrium) {
        return { cx: 0, cz: CUBE_CENTER_Z, cellIdx: 7, isRight: false, floor: dec.floor, inAtrium: true, atriumCol: dec.col };
      }
      if (s <= 8) {
        const tradeIdx = Math.floor((s - 1) / 2);
        const isRight = (s % 2) === 0;
        const cz = MARKET_CELL_START_Z + tradeIdx * MARKET_CELL_LEN;
        return { cx: isRight ? 7.8 : -7.8, cz, cellIdx: tradeIdx, isRight, floor: 0 };
      }
      // Beyond the Atrium-Cube (cells 10+)
      const beyondIdx = Math.floor((s - 21) / 2);
      const isRight = (s % 2) === 0;
      const cellIdx = 10 + beyondIdx + Math.floor(beyondIdx / 4);
      const cz = MARKET_CELL_START_Z + cellIdx * MARKET_CELL_LEN;
      return { cx: isRight ? 7.8 : -7.8, cz, cellIdx, isRight, floor: 0 };
    }

    function buildMarketBoulevard() {
      const mGroup = new THREE.Group();
      mGroup.position.set(MARKET_ORIGIN.x, -0.22, MARKET_ORIGIN.z);
      mGroup.rotation.y = MARKET_ANGLE;

      // Shared lightweight materials & geometries (keeps FPS high across infinite 10-cell chunks!)
      const deckMat = new THREE.MeshStandardMaterial({ color: 0x12151e, metalness: 0.35, roughness: 0.85 });
      const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x161a26, metalness: 0.72, roughness: 0.28 });
      const goldTrimMat = new THREE.MeshBasicMaterial({ color: 0xf0c475, transparent: true, opacity: 0.72 });
      const tealTrimMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.72 });
      const dashGoldMat = new THREE.MeshBasicMaterial({ color: 0xf0c475, transparent: true, opacity: 0.65 });
      const avenueMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.085 });
      const crossRoadMat = new THREE.MeshBasicMaterial({ color: 0x67c8e2, transparent: true, opacity: 0.095 });

      // --- Entrance Zone Deck (lz = -0.8 .. 6.6) ---
      const entranceDeck = new THREE.Mesh(new THREE.PlaneGeometry(23.0, 8.2), deckMat);
      entranceDeck.rotation.x = -Math.PI / 2;
      entranceDeck.position.set(0, -0.01, 2.7);
      mGroup.add(entranceDeck);
      const entranceAvenue = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 8.2), avenueMat);
      entranceAvenue.rotation.x = -Math.PI / 2;
      entranceAvenue.position.set(0, 0.004, 2.7);
      mGroup.add(entranceAvenue);
      [-2.35, 2.35].forEach((cx) => {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 7.6), goldTrimMat);
        curb.position.set(cx, 0.01, 2.8);
        mGroup.add(curb);
      });
      [-11.2, 11.2].forEach((ox) => {
        const ob = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.03, 7.6), tealTrimMat);
        ob.position.set(ox, 0.015, 2.8);
        mGroup.add(ob);
      });

      // --- Entrance Archway: "🏛️ РЫНОК 3D · БЕСКОНЕЧНЫЙ ПРОСПЕКТ" (dynamic city/region subtitle!) ---
      const archZ = 2.8;
      const pL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 5.2, 0.32), darkMetalMat);
      pL.position.set(-4.3, 2.6, archZ);
      const pR = pL.clone();
      pR.position.set(4.3, 2.6, archZ);
      const pGlowL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 5.0, 0.36), goldTrimMat);
      pGlowL.position.set(-4.12, 2.6, archZ);
      const pGlowR = new THREE.Mesh(new THREE.BoxGeometry(0.07, 5.0, 0.36), tealTrimMat);
      pGlowR.position.set(4.12, 2.6, archZ);

      const archCanvas = document.createElement('canvas');
      archCanvas.width = 640;
      archCanvas.height = 128;
      const actx = archCanvas.getContext('2d');
      const archTex = new THREE.CanvasTexture(archCanvas);
      archTex.minFilter = THREE.LinearFilter;
      function redrawArch(subText) {
        actx.fillStyle = '#0d111b';
        actx.fillRect(0, 0, 640, 128);
        const ag = actx.createLinearGradient(0, 0, 640, 0);
        ag.addColorStop(0, '#2dd4bf');
        ag.addColorStop(0.5, '#f0c475');
        ag.addColorStop(1, '#2dd4bf');
        actx.strokeStyle = ag;
        actx.lineWidth = 6;
        actx.strokeRect(6, 6, 628, 116);
        actx.fillStyle = '#fef3c7';
        actx.font = 'bold 40px monospace';
        actx.textAlign = 'center';
        actx.textBaseline = 'middle';
        actx.fillText('🏛️ РЫНОК 3D · ПРОСПЕКТ', 320, 46);
        actx.fillStyle = '#5eead4';
        actx.font = 'bold 19px monospace';
        actx.fillText(String(subText || 'ВСЕ ГОРОДА · РФ · ЕВРОПА · КИТАЙ · 10+ КЛЕТОК').slice(0, 48), 320, 94);
        archTex.needsUpdate = true;
      }
      redrawArch('🏛️ 3D MINE · РФ · ЕВРОПА · АЗИЯ');

      const archBeam = new THREE.Mesh(new THREE.BoxGeometry(9.0, 1.28, 0.24), darkMetalMat);
      archBeam.position.set(0, 5.3, archZ);
      const archMat = new THREE.MeshBasicMaterial({ map: archTex, fog: false });
      const archFaceFront = new THREE.Mesh(new THREE.PlaneGeometry(8.7, 1.15), archMat);
      archFaceFront.position.set(0, 5.3, archZ - 0.13);
      archFaceFront.rotation.y = Math.PI;
      const archFaceBack = new THREE.Mesh(new THREE.PlaneGeometry(8.7, 1.15), archMat);
      archFaceBack.position.set(0, 5.3, archZ + 0.13);
      mGroup.add(pL, pR, pGlowL, pGlowR, archBeam, archFaceFront, archFaceBack);

      // --- 🎛️ Market Admin Control Console right at the Entrance (lx = -3.45, lz = 5.4) ---
      const adminGroup = new THREE.Group();
      adminGroup.position.set(-3.45, 0, 5.4);
      adminGroup.rotation.y = 0.52;
      const adminPlinth = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.08, 0.16, 20), darkMetalMat);
      adminPlinth.position.y = 0.08;
      const adminRing = new THREE.Mesh(
        new THREE.RingGeometry(0.98, 1.12, 24),
        new THREE.MeshBasicMaterial({ color: 0xf0c475, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
      );
      adminRing.rotation.x = -Math.PI / 2;
      adminRing.position.y = 0.025;
      const adminPedestal = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.12, 0.56), darkMetalMat);
      adminPedestal.position.y = 0.68;
      const adminDeskTop = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.12, 0.72), darkMetalMat);
      adminDeskTop.position.set(0, 1.26, 0.08);
      adminDeskTop.rotation.x = 0.24;

      const admCanvas = document.createElement('canvas');
      admCanvas.width = 384;
      admCanvas.height = 256;
      const admCtx = admCanvas.getContext('2d');
      const admTex = new THREE.CanvasTexture(admCanvas);
      admTex.minFilter = THREE.LinearFilter;
      function redrawAdminScreen(statsObj, filterLabel) {
        admCtx.fillStyle = '#0b101b';
        admCtx.fillRect(0, 0, 384, 256);
        admCtx.strokeStyle = '#f0c475';
        admCtx.lineWidth = 5;
        admCtx.strokeRect(6, 6, 372, 244);
        admCtx.fillStyle = 'rgba(240, 196, 117, 0.18)';
        admCtx.fillRect(10, 10, 364, 48);
        admCtx.textAlign = 'center';
        admCtx.fillStyle = '#fef3c7';
        admCtx.font = 'bold 24px monospace';
        admCtx.fillText('🎛️ ПУЛЬТ РЫНКА', 192, 42);
        admCtx.fillStyle = '#5eead4';
        admCtx.font = 'bold 17px monospace';
        admCtx.fillText('АДМИНКА ПРОСТРАНСТВА', 192, 86);
        admCtx.fillStyle = '#e2e8f0';
        admCtx.font = '16px sans-serif';
        const claimed = (statsObj && statsObj.claimed_pavilions) || 1;
        const activeLots = (statsObj && statsObj.active) || 0;
        admCtx.fillText(`Магазинов: ${claimed} · Лотов: ${activeLots}`, 192, 122);
        admCtx.fillStyle = '#94a3b8';
        admCtx.font = '15px sans-serif';
        admCtx.fillText('Список · Хозяева · Категории', 192, 152);
        admCtx.fillStyle = '#f0c475';
        admCtx.font = 'bold 15px monospace';
        admCtx.fillText(String(filterLabel || '📍 ВСЕ ГОРОДА').slice(0, 28), 192, 186);
        admCtx.fillStyle = 'rgba(45, 212, 191, 0.22)';
        admCtx.fillRect(36, 202, 312, 36);
        admCtx.fillStyle = '#5eead4';
        admCtx.font = 'bold 16px monospace';
        admCtx.fillText('[ КЛИК / E — УПРАВЛЯТЬ ]', 192, 226);
        admTex.needsUpdate = true;
      }
      redrawAdminScreen({ claimed_pavilions: 1, active: 0 }, '🏛️ 3D MINE');

      const adminScrFrame = new THREE.Mesh(new THREE.BoxGeometry(1.48, 1.02, 0.08), darkMetalMat);
      adminScrFrame.position.set(0, 1.92, -0.14);
      const adminScr = new THREE.Mesh(
        new THREE.PlaneGeometry(1.38, 0.92),
        new THREE.MeshBasicMaterial({ map: admTex, side: THREE.DoubleSide, fog: false })
      );
      adminScr.position.set(0, 1.92, -0.09);

      // 3D-кнопки управления ярусами и функциями на наклонной панели пульта (с объёмным неоном!)
      const btnPalette = [
        { x: -0.44, col: 0x2dd4bf }, // Ярус 0
        { x: -0.22, col: 0xf59e0b }, // Ярус +1 · Ярмарка Мастеров (акцент)
        { x:  0.00, col: 0x38bdf8 }, // Ярус +2
        { x:  0.22, col: 0xf472b6 }, // Лифт
        { x:  0.44, col: 0xfde68a }, // Карта
      ];
      const keyBaseGeo = new THREE.BoxGeometry(0.15, 0.05, 0.14);
      const keyCapGeo = new THREE.BoxGeometry(0.125, 0.024, 0.115);
      btnPalette.forEach((bp, idx) => {
        const keyBase = new THREE.Mesh(keyBaseGeo, darkMetalMat);
        keyBase.position.set(bp.x, 1.335, 0.16);
        keyBase.rotation.x = 0.24;
        const keyCap = new THREE.Mesh(
          keyCapGeo,
          new THREE.MeshBasicMaterial({ color: bp.col })
        );
        keyCap.position.set(bp.x, 1.362, 0.168);
        keyCap.rotation.x = 0.24;
        if (idx === 1) {
          // Кнопка Яруса +1 чуть крупнее и кликабельна прямо для подъёма на Ярмарку Мастеров
          keyCap.scale.set(1.15, 1.25, 1.15);
        }
        adminGroup.add(keyBase, keyCap);
      });
      // Индикаторная полоска статуса на переднем ребре пульта
      const deskLedBar = new THREE.Mesh(
        new THREE.BoxGeometry(1.12, 0.025, 0.03),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b })
      );
      deskLedBar.position.set(0, 1.24, 0.42);
      adminGroup.add(deskLedBar);

      // Полупрозрачный голографический экранчик «КАРТА УРОВНЕЙ» прямо выше основного экрана пульта!
      const holoMapCanvas = document.createElement('canvas');
      holoMapCanvas.width = 512;
      holoMapCanvas.height = 340;
      const hmCtx = holoMapCanvas.getContext('2d');
      const holoMapTex = new THREE.CanvasTexture(holoMapCanvas);
      holoMapTex.minFilter = THREE.LinearFilter;
      function redrawHoloLevelMap(activeFl = 0) {
        const cur = Math.round(Number(activeFl) || 0);
        hmCtx.clearRect(0, 0, 512, 340);
        // Полупрозрачная голографическая подложка с лёгким свечением
        const grad = hmCtx.createLinearGradient(0, 0, 0, 340);
        grad.addColorStop(0, 'rgba(12, 24, 44, 0.72)');
        grad.addColorStop(0.5, 'rgba(18, 30, 52, 0.64)');
        grad.addColorStop(1, 'rgba(10, 18, 34, 0.76)');
        hmCtx.fillStyle = grad;
        hmCtx.fillRect(4, 4, 504, 332);

        // Тонкие сканлайны для ощущения голограммы
        hmCtx.fillStyle = 'rgba(125, 211, 252, 0.045)';
        for (let sy = 8; sy < 332; sy += 6) {
          hmCtx.fillRect(8, sy, 496, 2);
        }

        // Неоновая двойная рамка голо-экрана
        hmCtx.strokeStyle = 'rgba(245, 158, 11, 0.92)';
        hmCtx.lineWidth = 4;
        hmCtx.strokeRect(6, 6, 500, 328);
        hmCtx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        hmCtx.lineWidth = 2;
        hmCtx.strokeRect(13, 13, 486, 314);

        // Заголовок карты уровней
        hmCtx.fillStyle = 'rgba(245, 158, 11, 0.16)';
        hmCtx.fillRect(15, 15, 482, 46);
        hmCtx.textAlign = 'center';
        hmCtx.fillStyle = '#fef3c7';
        hmCtx.font = 'bold 21px monospace';
        hmCtx.fillText('🗺️ КАРТА УРОВНЕЙ · 3D СФЕРА', 256, 45);

        // Вертикальная линия-ось лифта слева
        hmCtx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
        hmCtx.lineWidth = 3;
        hmCtx.beginPath();
        hmCtx.moveTo(56, 82);
        hmCtx.lineTo(56, 266);
        hmCtx.stroke();

        const rows = [
          { fl: 2,  code: '+2', name: '☁️ НЕБЕСНАЯ ГАЛЕРЕЯ',  tag: 'СКОРО',          col: '#38bdf8', hi: false },
          { fl: 1,  code: '+1', name: '🎨 ЯРМАРКА МАСТЕРОВ',  tag: 'СЛЕД. УРОВЕНЬ ↑', col: '#f59e0b', hi: true  },
          { fl: 0,  code: ' 0', name: '🛍️ ГЛАВНЫЙ РЫНОК',     tag: 'ОСНОВНОЙ',       col: '#2dd4bf', hi: false },
          { fl: -1, code: '-1', name: '⛏️ ПОДЗЕМНЫЙ ЯРУС',    tag: 'СКОРО',          col: '#fb923c', hi: false },
        ];
        rows.forEach((r, i) => {
          const yTop = 74 + i * 54;
          const isCur = r.fl === cur;
          if (r.hi) {
            hmCtx.fillStyle = 'rgba(245, 158, 11, 0.24)';
            hmCtx.fillRect(74, yTop, 412, 46);
            hmCtx.strokeStyle = '#f59e0b';
            hmCtx.lineWidth = 2.5;
            hmCtx.strokeRect(74, yTop, 412, 46);
          } else if (isCur) {
            hmCtx.fillStyle = 'rgba(45, 212, 191, 0.16)';
            hmCtx.fillRect(74, yTop, 412, 46);
            hmCtx.strokeStyle = 'rgba(45, 212, 191, 0.72)';
            hmCtx.lineWidth = 1.5;
            hmCtx.strokeRect(74, yTop, 412, 46);
          } else {
            hmCtx.fillStyle = 'rgba(15, 23, 42, 0.52)';
            hmCtx.fillRect(74, yTop, 412, 46);
          }

          // Узел на оси лифта
          hmCtx.beginPath();
          hmCtx.arc(56, yTop + 23, r.hi || isCur ? 11 : 8, 0, Math.PI * 2);
          hmCtx.fillStyle = r.hi ? '#f59e0b' : (isCur ? '#2dd4bf' : '#1e293b');
          hmCtx.fill();
          hmCtx.strokeStyle = r.col;
          hmCtx.lineWidth = 2;
          hmCtx.stroke();

          hmCtx.textAlign = 'center';
          hmCtx.fillStyle = '#ffffff';
          hmCtx.font = 'bold 13px monospace';
          hmCtx.fillText(r.code.trim(), 56, yTop + 28);

          hmCtx.textAlign = 'left';
          hmCtx.fillStyle = r.hi ? '#fef3c7' : (isCur ? '#ccfbf1' : '#cbd5e1');
          hmCtx.font = r.hi ? 'bold 19px monospace' : 'bold 16px monospace';
          hmCtx.fillText(r.name, 88, yTop + 29);

          hmCtx.textAlign = 'right';
          hmCtx.fillStyle = isCur ? '#5eead4' : (r.hi ? '#fde68a' : '#94a3b8');
          hmCtx.font = 'bold 13px monospace';
          hmCtx.fillText(isCur ? '● ВЫ ЗДЕСЬ' : r.tag, 476, yTop + 28);
        });

        // Нижняя кнопка-подсказка: подъём на лифте на Ярус +1
        hmCtx.fillStyle = 'rgba(245, 158, 11, 0.28)';
        hmCtx.fillRect(28, 290, 456, 32);
        hmCtx.textAlign = 'center';
        hmCtx.fillStyle = '#fde68a';
        hmCtx.font = 'bold 15px monospace';
        hmCtx.fillText('▲ НА ЛИФТЕ НА +1 · КЛИКНИ ПО КАРТЕ УРОВНЕЙ', 256, 311);
        holoMapTex.needsUpdate = true;
      }
      redrawHoloLevelMap(0);

      // Световые проекционные стойки-лучи от пульта к парящему голо-экрану карты уровней
      const holoPillarMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.48 });
      [-0.64, 0.64].forEach((hx) => {
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.032, 0.34, 8), holoPillarMat);
        beam.position.set(hx, 2.58, -0.11);
        adminGroup.add(beam);
      });
      const holoMapScreen = new THREE.Mesh(
        new THREE.PlaneGeometry(1.94, 1.28),
        new THREE.MeshBasicMaterial({
          map: holoMapTex,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          depthWrite: false,
          fog: false,
        })
      );
      holoMapScreen.position.set(0, 3.36, -0.10);
      const holoMapFrame = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(1.98, 1.32, 0.04)),
        new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.78 })
      );
      holoMapFrame.position.set(0, 3.36, -0.10);
      const holoMapHit = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 1.42, 0.45),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      holoMapHit.position.set(0, 3.36, -0.05);
      holoMapHit.userData = {
        nodeKind: 'market_elevator',
        targetFloor: 1,
        label: '🎨 Подняться на Ярус +1 · Ярмарка Мастеров',
      };
      clickableMeshes.push(holoMapHit);

      const adminBeacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.18, 0),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: false })
      );
      adminBeacon.position.set(0, 4.28, -0.10);
      const adminHit = new THREE.Mesh(
        new THREE.BoxGeometry(1.8, 2.45, 1.4),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      adminHit.position.set(0, 1.25, 0);
      adminHit.userData = { nodeKind: 'market_admin' };
      clickableMeshes.push(adminHit);
      adminGroup.add(
        adminPlinth, adminRing, adminPedestal, adminDeskTop,
        adminScrFrame, adminScr,
        holoMapScreen, holoMapFrame, holoMapHit,
        adminBeacon, adminHit
      );
      mGroup.add(adminGroup);

      const adminWorldCoords = marketToWorld(-3.45, 5.4);
      const adminWorldPos = new THREE.Vector3(adminWorldCoords.x, -0.22, adminWorldCoords.z);
      const adminLabelEl = document.createElement('div');
      adminLabelEl.className = 'b3d-label';
      adminLabelEl.style.borderColor = 'rgba(240, 196, 117, 0.78)';
      adminLabelEl.innerHTML =
        `<div class="b3d-l-top"><span class="b3d-dot" style="background:#f0c475"></span><span class="b3d-l-title">🎛️ Пульт Рынка · Карта уровней</span></div>` +
        `<div class="b3d-l-sub">Админка · след. ярус +1: Ярмарка Мастеров</div>`;
      adminLabelEl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        haptic('light');
        startAutoWalkToMarketAdmin();
      });
      labelsLayer.appendChild(adminLabelEl);

      // --- Diverse Advertising Pylons Pool (10 unique 3D Mine designs, shared GPU materials!) ---
      const FREE_AD_THEMES = [
        { bg1: '#0d111a', bg2: '#1b2336', border: '#f0c475', acc: '#5eead4', tag: '⛏️ 3D MINE', title: '3D-РЫНОК', line1: 'Живое пространство', line2: 'прогулок и торговли', cta: 'ДОБРО ПОЖАЛОВАТЬ' },
        { bg1: '#0a191c', bg2: '#11333b', border: '#2dd4bf', acc: '#f0c475', tag: '🏪 АРЕНДА', title: 'ТВОЙ МАГАЗИН', line1: 'Свободные ячейки', line2: 'открытие за 1 мин', cta: 'ПОДОЙДИ К ЯЧЕЙКЕ' },
        { bg1: '#160d24', bg2: '#2e164a', border: '#f472b6', acc: '#38bdf8', tag: '🕹️ АРКАДА 2P', title: 'BATTLE CITY', line1: 'Классические танки', line2: 'играй вдвоём онлайн', cta: 'К АВТОМАТУ ➔' },
        { bg1: '#1d120e', bg2: '#3a2016', border: '#d97757', acc: '#fde68a', tag: '🔥 ВИТРИНА', title: 'ТОП-ЛОТЫ', line1: 'Новые предложения', line2: 'каждый день в 3D', cta: 'СМОТРИ РЯД #4' },
        { bg1: '#0c1526', bg2: '#162b4d', border: '#fbbf24', acc: '#60a5fa', tag: '⚡ ПЕРВАЯ ЛИНИЯ', title: 'VIP-СЛОТ', line1: 'Место у входа', line2: 'максимум трафика', cta: 'ОСТАВЬ ЗАЯВКУ' },
        { bg1: '#120f24', bg2: '#251e4a', border: '#c084fc', acc: '#5eead4', tag: '🎵 АТМОСФЕРА', title: 'ЗВУК И ВАЙБ', line1: 'Радио и эфиры', line2: 'прямо во время прогулки', cta: 'ВКЛЮЧИ ПЛЕЕР 🎵' },
        { bg1: '#091b14', bg2: '#133b2b', border: '#34d399', acc: '#f0c475', tag: '💎 БИЗНЕСУ', title: 'ПАРТНЁРАМ', line1: 'Размести бренд', line2: 'и свой Telegram-канал', cta: 'ВХОД ЧЕРЕЗ CRM' },
        { bg1: '#0b1622', bg2: '#153147', border: '#38bdf8', acc: '#f5d07a', tag: '🚀 СТАРТ', title: 'СВОЙ ПРОЕКТ', line1: 'Выбери свободную', line2: 'ячейку на бульваре', cta: 'ЗАЯВКА В 1 КЛИК' },
        { bg1: '#210c14', bg2: '#421626', border: '#fb7185', acc: '#fde047', tag: '🎁 ГОСТЯМ', title: 'ЗОВИ ДРУЗЕЙ', line1: 'Вход для гостей', line2: 'через @KOTEHOKbot', cta: '@KOTEHOKBOT' },
        { bg1: '#0d1a16', bg2: '#1a352c', border: '#86efac', acc: '#38bdf8', tag: '📡 ОНЛАЙН 24/7', title: 'ЖИВОЙ РЫНОК', line1: 'Чат, прогулки', line2: 'и 21 ярус застройки', cta: 'ИССЛЕДУЙ 3D MINE' },
      ];

      function buildFreeAdMaterial(th) {
        const cv = document.createElement('canvas');
        cv.width = 256;
        cv.height = 384;
        const c = cv.getContext('2d');
        const grad = c.createLinearGradient(0, 0, 0, 384);
        grad.addColorStop(0, th.bg1);
        grad.addColorStop(0.6, th.bg2);
        grad.addColorStop(1, '#080b12');
        c.fillStyle = grad;
        c.fillRect(0, 0, 256, 384);

        c.strokeStyle = th.border;
        c.lineWidth = 5;
        c.strokeRect(10, 10, 236, 364);
        c.strokeStyle = th.acc;
        c.lineWidth = 1.5;
        c.strokeRect(18, 18, 220, 348);

        c.fillStyle = 'rgba(255, 255, 255, 0.08)';
        c.fillRect(26, 30, 204, 38);
        c.textAlign = 'center';
        c.fillStyle = th.border;
        c.font = 'bold 18px monospace';
        c.fillText(th.tag, 128, 55);

        c.fillStyle = '#ffffff';
        c.font = 'bold 26px sans-serif';
        c.fillText(th.title, 128, 124);

        c.strokeStyle = th.acc;
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(52, 146);
        c.lineTo(204, 146);
        c.stroke();

        c.fillStyle = '#e2e8f0';
        c.font = '17px sans-serif';
        c.fillText(th.line1, 128, 198);
        c.fillStyle = '#cbd5e1';
        c.font = '16px sans-serif';
        c.fillText(th.line2, 128, 228);

        c.fillStyle = th.border;
        c.fillRect(26, 294, 204, 48);
        c.fillStyle = '#090d16';
        c.font = 'bold 15px monospace';
        c.fillText(th.cta, 128, 324);

        const tex = new THREE.CanvasTexture(cv);
        tex.minFilter = THREE.LinearFilter;
        return new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.94, side: THREE.DoubleSide, fog: true });
      }

      const freeAdMaterials = FREE_AD_THEMES.map(buildFreeAdMaterial);
      const adFaceMat = freeAdMaterials[0];
      let adPylonSeq = 0;
      const adFootGeo = new THREE.BoxGeometry(1.1, 0.14, 0.42);
      const adFrameGeo = new THREE.BoxGeometry(1.42, 2.15, 0.1);
      const adFaceGeo = new THREE.PlaneGeometry(1.32, 2.02);

      // Festive New Year 2027 Banner Generator for active shops!
      const NY2027_THEMES = [
        { bg1: '#071c19', bg2: '#0f3d2e', gold: '#f5d07a', acc: '#2dd4bf', badge: '🎄 С НОВЫМ 2027!', offer: 'ПОДАРКИ И СКИДКИ' },
        { bg1: '#210a10', bg2: '#54121f', gold: '#fbbf24', acc: '#f87171', badge: '✨ НОВЫЙ ГОД 2027', offer: 'ПРАЗДНИЧНЫЕ ЛОТЫ' },
        { bg1: '#0b1429', bg2: '#182f5c', gold: '#fde68a', acc: '#38bdf8', badge: '❄️ ЯРМАРКА 2027', offer: 'НОВОГОДНИЙ ХИТ' },
        { bg1: '#1a1126', bg2: '#3c1e59', gold: '#f0c475', acc: '#c084fc', badge: '🎆 СЕЗОН 2027', offer: 'СЮРПРИЗ К ЗАКАЗУ' },
      ];
      const adPylonsBySlot = new Map();

      function drawNewYear2027Banner(canvas, pv, isLeftSide) {
        const ctx = canvas.getContext('2d');
        const w = canvas.width;
        const h = canvas.height;
        const sl = Number(pv.slot) || 1;
        const th = NY2027_THEMES[sl % NY2027_THEMES.length];

        // Rich festive gradient background
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, th.bg1);
        g.addColorStop(0.55, th.bg2);
        g.addColorStop(1, '#090d16');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);

        // Glowing festive garland along top edge
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(12, 24);
        ctx.quadraticCurveTo(w / 2, 46, w - 12, 24);
        ctx.stroke();
        const bulbCols = ['#fbbf24', '#38bdf8', '#f87171', '#4ade80', '#f472b6', '#fde047'];
        for (let i = 0; i < 9; i++) {
          const t = (i + 0.5) / 9;
          const bx = 16 + t * (w - 32);
          const by = 24 + Math.sin(t * Math.PI) * 14;
          ctx.fillStyle = bulbCols[(i + sl) % bulbCols.length];
          ctx.beginPath();
          ctx.arc(bx, by, 5, 0, Math.PI * 2);
          ctx.fill();
        }

        // Subtle falling snowflakes & gold sparkles
        ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.font = '14px sans-serif';
        ctx.textAlign = 'center';
        const flakes = [[34, 88], [220, 74], [48, 224], [214, 242], [28, 320], [228, 168]];
        flakes.forEach(([fx, fy], idx) => {
          ctx.fillStyle = idx % 2 === 0 ? 'rgba(255,255,255,0.45)' : 'rgba(251,191,36,0.55)';
          ctx.fillText(idx % 2 === 0 ? '❄' : '✦', fx, fy);
        });

        // Double gold festive frame
        ctx.strokeStyle = th.gold;
        ctx.lineWidth = 5;
        ctx.strokeRect(10, 10, w - 20, h - 20);
        ctx.strokeStyle = th.acc;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(17, 17, w - 34, h - 34);

        // Big 2027 Holiday Header
        ctx.textAlign = 'center';
        ctx.fillStyle = th.gold;
        ctx.font = 'bold 20px monospace';
        ctx.fillText(th.badge, w / 2, 66);

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 54px monospace';
        ctx.fillText('2027', w / 2, 126);

        // Stylized festive Christmas tree ornament badge
        ctx.fillStyle = th.acc;
        ctx.font = '32px sans-serif';
        ctx.fillText('🎄🎁✨', w / 2, 168);

        // Active Shop Title Banner
        ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
        ctx.fillRect(20, 186, w - 40, 82);
        ctx.strokeStyle = th.acc;
        ctx.lineWidth = 2;
        ctx.strokeRect(20, 186, w - 40, 82);

        const shopName = String(pv.title || `Магазин #${sl}`).slice(0, 18);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 20px sans-serif';
        ctx.fillText(shopName, w / 2, 218);

        const cityTxt = pv.city ? `📍 ${String(pv.city).slice(0, 16)}` : th.offer;
        ctx.fillStyle = th.gold;
        ctx.font = 'bold 15px monospace';
        ctx.fillText(cityTxt, w / 2, 250);

        // Offer ribbon
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillText(th.offer, w / 2, 294);

        // Bottom CTA pointing directly to the active shop!
        ctx.fillStyle = th.gold;
        ctx.fillRect(24, 314, w - 48, 44);
        ctx.fillStyle = '#0c101a';
        ctx.font = 'bold 17px monospace';
        const arrowTxt = isLeftSide ? `⬅️ ЗАХОДИ В #${sl}` : `ЗАХОДИ В #${sl} ➡️`;
        ctx.fillText(arrowTxt, w / 2, 342);
      }

      function addAdPylon(parent, x, z, rot, nearSlot = 0, floorNum = 0) {
        const yOff = floorNum * MARKET_FLOOR_H;
        const pylonIdx = nearSlot > 0 ? Math.abs(nearSlot + floorNum * 3) : adPylonSeq++;
        const defaultMat = freeAdMaterials[pylonIdx % freeAdMaterials.length] || adFaceMat;
        const pylon = new THREE.Group();
        pylon.position.set(x, yOff, z);
        pylon.rotation.y = Math.PI + rot;
        const foot = new THREE.Mesh(adFootGeo, darkMetalMat);
        foot.position.y = 0.07;
        const frame = new THREE.Mesh(adFrameGeo, darkMetalMat);
        frame.position.y = 1.32;
        const face = new THREE.Mesh(adFaceGeo, defaultMat);
        face.position.set(0, 1.32, 0.06);
        const faceBack = new THREE.Mesh(adFaceGeo, defaultMat);
        faceBack.position.set(0, 1.32, -0.06);
        faceBack.rotation.y = Math.PI;
        pylon.add(foot, frame, face, faceBack);
        parent.add(pylon);

        if (nearSlot > 0) {
          let customCv = null;
          let customTx = null;
          let customMt = null;
          const isLeftSide = x < 0;
          function updateBanner(pv) {
            const activeShop = Boolean(pv && (pv.claimed || Number(pv.slot) === MARKET_MAIN_SLOT));
            if (!activeShop) {
              face.material = defaultMat;
              faceBack.material = defaultMat;
              return;
            }
            if (!customCv) {
              customCv = document.createElement('canvas');
              customCv.width = 256;
              customCv.height = 384;
              customTx = new THREE.CanvasTexture(customCv);
              customTx.minFilter = THREE.LinearFilter;
              customMt = new THREE.MeshBasicMaterial({ map: customTx, transparent: true, opacity: 0.96, side: THREE.DoubleSide, fog: true });
            }
            drawNewYear2027Banner(customCv, pv, isLeftSide);
            customTx.needsUpdate = true;
            face.material = customMt;
            faceBack.material = customMt;
          }
          adPylonsBySlot.set(nearSlot, { updateBanner });
          const cached = latestPavilionData.get(nearSlot);
          if (cached || nearSlot === MARKET_MAIN_SLOT) {
            updateBanner(cached || { slot: MARKET_MAIN_SLOT, claimed: true, title: 'Главный магазин #4', city: '' });
          }
        }
      }

      // --- Shared Geometries & Unified Screen Standard (identical size across ALL shops including #4!) ---
      const cellDeckGeo = new THREE.PlaneGeometry(23.0, MARKET_CELL_LEN + 0.05);
      const cellAvenueGeo = new THREE.PlaneGeometry(4.6, MARKET_CELL_LEN + 0.05);
      const cellCurbGeo = new THREE.BoxGeometry(0.08, 0.02, MARKET_CELL_LEN);
      const cellOuterGeo = new THREE.BoxGeometry(0.12, 0.03, MARKET_CELL_LEN);
      const cellChevGeo = new THREE.BoxGeometry(2.6, 0.012, 0.16);
      const pvPlinthGeo = new THREE.CylinderGeometry(2.35, 2.6, 0.18, 24);
      const pvRingGeo = new THREE.RingGeometry(2.45, 2.66, 28);
      const pArc = 1.22;
      const pvScreenR = 4.6;
      const pvScreenH = 3.25;
      const pvScrGeo = new THREE.CylinderGeometry(pvScreenR, pvScreenR, pvScreenH, 24, 1, true, Math.PI - pArc / 2, pArc);
      const pvRailGeo = new THREE.CylinderGeometry(pvScreenR, pvScreenR, 0.075, 24, 1, true, Math.PI - pArc / 2, pArc);
      const pvTopRailMat = new THREE.MeshBasicMaterial({ color: 0xf0c475, side: THREE.DoubleSide, transparent: true, opacity: 0.9, fog: true });
      const pvBotRailMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf, side: THREE.DoubleSide, transparent: true, opacity: 0.88, fog: true });
      const pvCrownGeo = new THREE.OctahedronGeometry(0.28, 0);
      const pvHitGeo = new THREE.BoxGeometry(5.6, 4.4, 3.0);
      const pvHitMat = new THREE.MeshBasicMaterial({ visible: false });
      const plotEdgeGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(5.8, 7.6));

      // Shared lightweight NPC vendor geometries (6 boxes per active shop, near-zero FPS cost!)
      const npcHeadGeo = new THREE.BoxGeometry(0.36, 0.36, 0.36);
      const npcVisorGeo = new THREE.BoxGeometry(0.38, 0.11, 0.12);
      const npcTorsoGeo = new THREE.BoxGeometry(0.46, 0.56, 0.28);
      const npcArmGeo = new THREE.BoxGeometry(0.16, 0.5, 0.18);
      const npcLegGeo = new THREE.BoxGeometry(0.18, 0.48, 0.2);
      const npcSkinMat = new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.65 });
      const npcPantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
      const npcVisorMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const npcShirtPalette = [0xd97757, 0x2dd4bf, 0xf0c475, 0x818cf8, 0xf472b6, 0x34d399, 0x60a5fa, 0xfb923c, 0xa78bfa, 0x22d3ee];
      const pvPhotoCache = new Map();
      const PV_CAT_META = {
        auto_parts: { icon: '🚗', name: 'Авто / Запчасти', col: '#fb923c' },
        handmade: { icon: '🎨', name: 'Ярмарка мастеров', col: '#f472b6' },
        goods: { icon: '🛍️', name: 'Товары и вещи', col: '#60a5fa' },
        services: { icon: '🛠️', name: 'Услуги', col: '#38bdf8' },
        tools: { icon: '🔧', name: 'Инструменты', col: '#fb923c' },
        food: { icon: '🍯', name: 'Еда и продукты', col: '#fbbf24' },
        apps: { icon: '💻', name: 'Программы / ИИ', col: '#a78bfa' },
        sound_3d: { icon: '🔔', name: 'Звук / Атмосфера', col: '#f0c475' },
        realty: { icon: '🏠', name: 'Недвижимость', col: '#34d399' },
        items_3d: { icon: '✨', name: 'Вещи 3D', col: '#5eead4' },
        services_3d: { icon: '⚡', name: 'Услуги 3D', col: '#38bdf8' },
        games_3d: { icon: '🎮', name: 'Игры / Ивенты', col: '#f472b6' },
        other_3d: { icon: '📦', name: 'Прочее', col: '#94a3b8' },
      };
      const freeDashMat = new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.45 });
      const claimedDashMat = new THREE.LineBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.78 });
      const freePlinthMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.3, roughness: 0.7, transparent: true, opacity: 0.28 });
      const claimedPlinthMat = new THREE.MeshStandardMaterial({ color: 0x171b26, metalness: 0.5, roughness: 0.4, transparent: true, opacity: 0.94 });
      const freeRingMat = new THREE.MeshBasicMaterial({ color: 0x94a3b8, side: THREE.DoubleSide, transparent: true, opacity: 0.36 });
      const claimedRingMat = new THREE.MeshBasicMaterial({ color: 0xf0c475, side: THREE.DoubleSide, transparent: true, opacity: 0.75 });
      const freeCrownMat = new THREE.MeshBasicMaterial({ color: 0x94a3b8, wireframe: true, transparent: true, opacity: 0.46 });
      const claimedCrownMat = new THREE.MeshBasicMaterial({ color: 0xf0c475, wireframe: false, transparent: true, opacity: 0.92 });
      const dimmedScrMatBase = { transparent: true, opacity: 0.28, side: THREE.DoubleSide, fog: true };

      // Shared free-slot phantom canvas texture (used by all unclaimed distant slots — 0 extra GPU textures!)
      const freePhCanvas = document.createElement('canvas');
      freePhCanvas.width = 512;
      freePhCanvas.height = 260;
      const fctx = freePhCanvas.getContext('2d');
      fctx.fillStyle = 'rgba(30, 35, 44, 0.74)';
      fctx.fillRect(0, 0, 512, 260);
      fctx.setLineDash([12, 8]);
      fctx.strokeStyle = 'rgba(180, 192, 210, 0.75)';
      fctx.lineWidth = 4;
      fctx.strokeRect(8, 8, 496, 244);
      fctx.setLineDash([]);
      fctx.textAlign = 'center';
      fctx.fillStyle = '#cbd5e1';
      fctx.font = 'bold 24px monospace';
      fctx.fillText('СВОБОДНЫЙ ПАВИЛЬОН · ФАНТОМ', 256, 62);
      fctx.fillStyle = '#f1f5f9';
      fctx.font = 'bold 34px sans-serif';
      fctx.fillText('ОТКРЫТЬ МАГАЗИН', 256, 128);
      fctx.fillStyle = '#94a3b8';
      fctx.font = '20px sans-serif';
      fctx.fillText('Регистрация по Telegram ID · Доставка', 256, 174);
      fctx.fillStyle = '#e2e8f0';
      fctx.font = 'bold 18px monospace';
      fctx.fillText('[ КЛИК / E — ЗАНЯТЬ СЛОТ ]', 256, 224);
      const sharedFreeTex = new THREE.CanvasTexture(freePhCanvas);
      sharedFreeTex.minFilter = THREE.LinearFilter;
      sharedFreeTex.wrapS = THREE.RepeatWrapping;
      sharedFreeTex.repeat.x = -1;
      const sharedFreeScrMat = new THREE.MeshBasicMaterial({
        map: sharedFreeTex,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        fog: true,
      });

      const pavilionsMap = new Map();
      const capsuleTowers = []; // All vertical capsule towers supporting ▲/▼ per-slot scrolling (-10..+10)!
      const atriumTowers = []; // The 12 perimeter towers inside the Neon Atrium-Cube
      const latestPavilionData = new Map();
      const cellsList = [];
      const crossroadsList = [];
      let maxLoadedCell = -1;
      let activeFilterCity = '';
      let activeFilterRegion = 'all';

      // Shared lightweight 3D ▲/▼ capsule scroll button geometries (positioned cleanly IN FRONT of pvHit!)
      const capPanelGeo = new THREE.BoxGeometry(0.64, 1.48, 0.18);
      const capBtnGeo = new THREE.BoxGeometry(0.48, 0.48, 0.14);
      const capTriGeo = new THREE.ConeGeometry(0.15, 0.24, 3);
      const capHitGeo = new THREE.BoxGeometry(0.95, 0.72, 0.75);
      const capUpMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
      const capDnMat = new THREE.MeshBasicMaterial({ color: 0xfb923c });
      const capPanelMat = new THREE.MeshStandardMaterial({ color: 0x111725, metalness: 0.65, roughness: 0.3 });
      const neonTierEdgeGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(5.5, 2.2));
      const DEPT_META = {
        goods: { icon: '🛍️', name: 'Отдел товаров', col: '#60a5fa' },
        services: { icon: '🛠️', name: 'Отдел услуг', col: '#2dd4bf' },
        office: { icon: '🏢', name: 'Офис компании', col: '#a78bfa' },
        consult: { icon: '💬', name: 'Отдел консультаций', col: '#f0c475' },
        warehouse: { icon: '📦', name: 'Склад / Спецпредложения', col: '#fb923c' },
        vip: { icon: '💎', name: 'VIP-зал / Шоурум', col: '#38bdf8' },
      };

      function rebuildOwnerNeonContours(targetGroup, floorsMap, itemsByFloor, activeFloor) {
        while (targetGroup.children.length > 0) {
          const ch = targetGroup.children.pop();
          if (ch.material && ch.material.dispose) ch.material.dispose();
        }
        const filledSet = new Set();
        if (floorsMap && typeof floorsMap === 'object') {
          Object.keys(floorsMap).forEach((k) => {
            const fl = Number(k);
            if (Number.isFinite(fl) && fl !== 0) filledSet.add(fl);
          });
        }
        if (itemsByFloor && typeof itemsByFloor === 'object') {
          Object.keys(itemsByFloor).forEach((k) => {
            const fl = Number(k);
            if (Number.isFinite(fl) && fl !== 0 && Array.isArray(itemsByFloor[k]) && itemsByFloor[k].length > 0) {
              filledSet.add(fl);
            }
          });
        }
        if (activeFloor !== 0) filledSet.add(activeFloor);
        if (filledSet.size === 0) return;

        const upFloors = [...filledSet].filter((f) => f > 0).sort((a, b) => a - b);
        const dnFloors = [...filledSet].filter((f) => f < 0).sort((a, b) => b - a);

        upFloors.forEach((fl, idx) => {
          const isCur = fl === activeFloor;
          const col = isCur ? 0xf0c475 : 0x38bdf8;
          const mat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: isCur ? 0.96 : 0.58 });
          const ring = new THREE.LineSegments(neonTierEdgeGeo, mat);
          ring.rotation.x = -Math.PI / 2;
          ring.position.set(0, 4.45 + idx * 0.42, -0.35);
          targetGroup.add(ring);
        });
        dnFloors.forEach((fl, idx) => {
          const isCur = fl === activeFloor;
          const col = isCur ? 0xf0c475 : 0xfb923c;
          const mat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: isCur ? 0.96 : 0.62 });
          const ring = new THREE.LineSegments(neonTierEdgeGeo, mat);
          ring.rotation.x = -Math.PI / 2;
          ring.position.set(0, -0.32 - idx * 0.36, -0.35);
          targetGroup.add(ring);
        });
      }

      function addPhantomPavilion(parent, cx, cz, slotNum, faceOrYaw, floorNum = 0, pavOpts = {}) {
        const isAtrium = Boolean(pavOpts.isAtrium);
        const baseCol = Number(pavOpts.baseCol || slotNum);
        const allowScroll = pavOpts.allowScroll !== false;
        const yOff = isAtrium ? 0 : floorNum * MARKET_FLOOR_H;
        const pg = new THREE.Group();
        pg.position.set(cx, 0.015 + yOff, cz);

        // Single LineSegments rectangle border
        const borderLine = new THREE.LineSegments(plotEdgeGeo, freeDashMat);
        borderLine.rotation.x = -Math.PI / 2;
        borderLine.position.y = 0.01;
        pg.add(borderLine);

        const pvRoot = new THREE.Group();
        pvRoot.rotation.y = typeof faceOrYaw === 'number' ? faceOrYaw : (faceOrYaw ? Math.PI / 2 : -Math.PI / 2);

        const pvPlinth = new THREE.Mesh(pvPlinthGeo, freePlinthMat);
        pvPlinth.position.y = 0.09;
        const pvRing = new THREE.Mesh(pvRingGeo, freeRingMat);
        pvRing.rotation.x = -Math.PI / 2;
        pvRing.position.y = 0.03;

        // Vertical sliding capsule group (animates smoothly up/down when scrolling floors ▲/▼!)
        const capsuleGroup = new THREE.Group();

        let customCanvas = null;
        let customTex = null;
        let customScrMat = null;
        const pScr = new THREE.Mesh(pvScrGeo, sharedFreeScrMat);
        pScr.position.set(0, 2.55, pvScreenR - 0.85);

        const topRail = new THREE.Mesh(pvRailGeo, pvTopRailMat);
        topRail.position.set(0, 2.55 + pvScreenH / 2 + 0.04, pvScreenR - 0.85);
        topRail.visible = false;
        const botRail = new THREE.Mesh(pvRailGeo, pvBotRailMat);
        botRail.position.set(0, 2.55 - pvScreenH / 2 - 0.04, pvScreenR - 0.85);
        botRail.visible = false;

        const pvCrown = new THREE.Mesh(pvCrownGeo, freeCrownMat);
        pvCrown.position.set(0, 4.75, -0.55);

        // Live 3D NPC vendor standing beside the showcase when claimed!
        const npcGroup = new THREE.Group();
        const shirtMat = new THREE.MeshStandardMaterial({
          color: npcShirtPalette[slotNum % npcShirtPalette.length],
          roughness: 0.55,
        });
        const nLegL = new THREE.Mesh(npcLegGeo, npcPantsMat);
        nLegL.position.set(-0.12, 0.24, 0);
        const nLegR = new THREE.Mesh(npcLegGeo, npcPantsMat);
        nLegR.position.set(0.12, 0.24, 0);
        const nTorso = new THREE.Mesh(npcTorsoGeo, shirtMat);
        nTorso.position.set(0, 0.76, 0);
        const nArmL = new THREE.Mesh(npcArmGeo, shirtMat);
        nArmL.position.set(-0.32, 0.74, 0);
        const nArmR = new THREE.Mesh(npcArmGeo, shirtMat);
        nArmR.position.set(0.32, 0.74, 0);
        const nHead = new THREE.Mesh(npcHeadGeo, npcSkinMat);
        nHead.position.set(0, 1.24, 0);
        const nVisor = new THREE.Mesh(npcVisorGeo, npcVisorMat);
        nVisor.position.set(0, 1.27, 0.14);
        npcGroup.add(nLegL, nLegR, nTorso, nArmL, nArmR, nHead, nVisor);
        npcGroup.position.set(-1.85, 0.16, 1.05);
        npcGroup.rotation.y = 0.28;
        npcGroup.visible = false;

        capsuleGroup.add(pScr, topRail, botRail, npcGroup);

        const pvHit = new THREE.Mesh(pvHitGeo, pvHitMat);
        pvHit.position.set(0, 2.2, 0);
        pvHit.userData = { nodeKind: 'pavilion', slot: slotNum, floor: floorNum };
        clickableMeshes.push(pvHit);

        // Glowing neon floor contours above/below ONLY for this owner's populated floors!
        const neonFloorsGroup = new THREE.Group();
        pvRoot.add(pvPlinth, pvRing, capsuleGroup, neonFloorsGroup, pvCrown, pvHit);

        let curSlot = slotNum;
        let curFloor = floorNum;
        let capsuleAnimY = 0;

        // Per-slot 3D ▲ / ▼ Vertical Container Scroller cleanly positioned IN FRONT & right of pvHit!
        if (allowScroll) {
          const ctrlGroup = new THREE.Group();
          ctrlGroup.position.set(3.22, 1.88, 1.62);
          ctrlGroup.rotation.y = -0.32;
          const panel = new THREE.Mesh(capPanelGeo, capPanelMat);
          const upB = new THREE.Mesh(capBtnGeo, darkMetalMat);
          upB.position.set(0, 0.38, 0.1);
          const upT = new THREE.Mesh(capTriGeo, capUpMat);
          upT.position.set(0, 0.38, 0.19);
          const dnB = new THREE.Mesh(capBtnGeo, darkMetalMat);
          dnB.position.set(0, -0.38, 0.1);
          const dnT = new THREE.Mesh(capTriGeo, capDnMat);
          dnT.position.set(0, -0.38, 0.19);
          dnT.rotation.z = Math.PI;

          const upHit = new THREE.Mesh(capHitGeo, pvHitMat);
          upHit.position.set(0, 0.4, 0.22);
          const dnHit = new THREE.Mesh(capHitGeo, pvHitMat);
          dnHit.position.set(0, -0.4, 0.22);
          ctrlGroup.add(panel, upB, upT, dnB, dnT, upHit, dnHit);
          pvRoot.add(ctrlGroup);

          const towerIdx = capsuleTowers.length;
          upHit.userData = { nodeKind: 'pavilion_scroll', towerIdx, delta: 1 };
          dnHit.userData = { nodeKind: 'pavilion_scroll', towerIdx, delta: -1 };
          clickableMeshes.push(upHit, dnHit);
        }

        pg.add(pvRoot);
        parent.add(pg);

        const worldCenter = marketToWorld(cx, cz);
        let curData = {
          slot: slotNum,
          floor: floorNum,
          claimed: false,
          owner_id: 0,
          owner_name: '',
          title: '',
          city: '',
          region: 'russia',
          category: 'all',
          delivery_city: true,
          matches_filter: true,
          items_count: 0,
          items: [],
        };

        function ensureCustomTexture() {
          if (customCanvas) return;
          customCanvas = document.createElement('canvas');
          customCanvas.width = 640;
          customCanvas.height = 360;
          customTex = new THREE.CanvasTexture(customCanvas);
          customTex.minFilter = THREE.LinearFilter;
          customTex.wrapS = THREE.RepeatWrapping;
          customTex.repeat.x = -1;
          customScrMat = new THREE.MeshBasicMaterial({
            map: customTex,
            transparent: true,
            opacity: 0.96,
            side: THREE.DoubleSide,
            fog: true,
          });
        }

        function redraw(pv) {
          curData = pv ? Object.assign({}, curData, pv) : curData;
          curData.slot = curSlot;
          curData.floor = curFloor;
          const claimed = Boolean(curData.claimed);
          const matches = curData.matches_filter !== false;

          pvPlinth.material = claimed ? claimedPlinthMat : freePlinthMat;
          pvRing.material = claimed ? claimedRingMat : freeRingMat;
          borderLine.material = claimed ? claimedDashMat : freeDashMat;
          pvCrown.material = claimed ? claimedCrownMat : freeCrownMat;
          topRail.visible = claimed && matches;
          botRail.visible = claimed && matches;
          npcGroup.visible = claimed;
          if (claimed) {
            shirtMat.color.setHex(npcShirtPalette[curSlot % npcShirtPalette.length]);
            rebuildOwnerNeonContours(neonFloorsGroup, curData.floors_map, curData.items_by_floor, curFloor);
          } else {
            rebuildOwnerNeonContours(neonFloorsGroup, null, null, 0);
          }

          if (!claimed && !isAtrium && curSlot > 14 && curFloor === 0) {
            pScr.material = sharedFreeScrMat;
            return;
          }
          ensureCustomTexture();
          pScr.material = customScrMat;
          customScrMat.opacity = claimed ? (matches ? 0.96 : 0.42) : 0.58;
          const pctx = customCanvas.getContext('2d');
          const cw = 640;
          const ch = 360;
          const flTag = curFloor === 0 ? 'ЭТАЖ 0' : (curFloor > 0 ? `ЭТАЖ +${curFloor}` : `ЭТАЖ ${curFloor}`);
          const flCol = curFloor < 0 ? '#fb923c' : (curFloor > 0 ? '#38bdf8' : '#5eead4');
          pctx.clearRect(0, 0, cw, ch);
          if (!claimed) {
            pctx.fillStyle = 'rgba(24, 30, 42, 0.78)';
            pctx.fillRect(0, 0, cw, ch);
            pctx.setLineDash([14, 9]);
            pctx.strokeStyle = flCol;
            pctx.lineWidth = 4;
            pctx.strokeRect(10, 10, cw - 20, ch - 20);
            pctx.setLineDash([]);
            pctx.textAlign = 'center';
            pctx.fillStyle = flCol;
            pctx.font = 'bold 26px monospace';
            pctx.fillText(`🧊 ${flTag} · ПАВИЛЬОН #${curSlot}`, cw / 2, 76);
            pctx.fillStyle = '#f1f5f9';
            pctx.font = 'bold 42px sans-serif';
            pctx.fillText('ОТКРЫТЬ МАГАЗИН', cw / 2, 164);
            pctx.fillStyle = '#94a3b8';
            pctx.font = '21px sans-serif';
            pctx.fillText('Личная ячейка -10..+10 этажей (отделы / офис)', cw / 2, 222);
            pctx.fillStyle = '#e2e8f0';
            pctx.font = 'bold 20px monospace';
            pctx.fillText('[ КЛИК / E — ЗАНЯТЬ СЛОТ ]', cw / 2, 304);
          } else if (curFloor !== 0) {
            // Owner's personal upper/lower department floor (-10..-1 or +1..+10)!
            const fMap = curData.floors_map || {};
            const dept = fMap[String(curFloor)] || null;
            const flItems = (curData.items_by_floor && curData.items_by_floor[String(curFloor)]) || [];
            const dInfo = (dept && DEPT_META[dept.dept_type]) || DEPT_META.office;

            pctx.fillStyle = 'rgba(11, 17, 30, 0.96)';
            pctx.fillRect(0, 0, cw, ch);
            pctx.strokeStyle = dept ? dInfo.col : flCol;
            pctx.lineWidth = 6;
            pctx.strokeRect(6, 6, cw - 12, ch - 12);

            pctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
            pctx.fillRect(10, 10, cw - 20, 52);
            pctx.textAlign = 'left';
            pctx.fillStyle = flCol;
            pctx.font = 'bold 22px monospace';
            pctx.fillText(`🏢 #${curSlot} · ${flTag}`, 22, 43);
            pctx.textAlign = 'right';
            pctx.fillStyle = '#f0c475';
            pctx.fillText(String(curData.title || curData.owner_name).slice(0, 22), cw - 22, 43);

            if (dept || flItems.length > 0) {
              pctx.textAlign = 'center';
              pctx.fillStyle = dInfo.col;
              pctx.font = 'bold 20px monospace';
              pctx.fillText(`${dInfo.icon} ${dInfo.name.toUpperCase()}`, cw / 2, 102);
              pctx.fillStyle = '#ffffff';
              pctx.font = 'bold 31px sans-serif';
              pctx.fillText(String((dept && dept.title) || (flItems[0] && flItems[0].title) || flTag).slice(0, 28), cw / 2, 148);
              pctx.fillStyle = '#cbd5e1';
              pctx.font = '18px sans-serif';
              const dDesc = String((dept && dept.description) || (flItems[0] && flItems[0].description) || '').slice(0, 62);
              pctx.fillText(dDesc || `Владелец: ${curData.owner_name}`, cw / 2, 192);
              if (flItems.length > 0) {
                const fi = flItems[0];
                pctx.fillStyle = 'rgba(255,255,255,0.08)';
                pctx.fillRect(36, 214, cw - 72, 54);
                pctx.textAlign = 'left';
                pctx.fillStyle = '#f8fafc';
                pctx.font = 'bold 19px sans-serif';
                pctx.fillText(String(fi.title || '').slice(0, 28), 52, 248);
                pctx.textAlign = 'right';
                pctx.fillStyle = '#f0c475';
                pctx.font = 'bold 22px monospace';
                pctx.fillText(fi.price ? `${fi.price} ${fi.currency || '₽'}` : 'дог.', cw - 52, 248);
              } else if (dept && dept.contact) {
                pctx.fillStyle = '#5eead4';
                pctx.font = 'bold 20px monospace';
                pctx.fillText(`📩 Контакт отдела: ${dept.contact}`, cw / 2, 246);
              }
            } else {
              pctx.textAlign = 'center';
              pctx.fillStyle = '#94a3b8';
              pctx.font = 'bold 26px sans-serif';
              pctx.fillText(`Свободный этаж ячейки (${flTag})`, cw / 2, 146);
              pctx.fillStyle = '#cbd5e1';
              pctx.font = '19px sans-serif';
              pctx.fillText(`Владелец ${curData.owner_name} может разместить здесь`, cw / 2, 192);
              pctx.fillText('товары, услуги, офис или отдел консультаций', cw / 2, 224);
            }
            pctx.fillStyle = 'rgba(45, 212, 191, 0.16)';
            pctx.fillRect(22, 294, cw - 44, 42);
            pctx.textAlign = 'center';
            pctx.fillStyle = '#5eead4';
            pctx.font = 'bold 17px monospace';
            pctx.fillText('▶ КЛИК / [E] — ОТКРЫТЬ / НАСТРОИТЬ ЭТАЖ · ▲▼ ЛИСТАТЬ', cw / 2, 322);
          } else {
            const firstItem = Array.isArray(curData.items) && curData.items[0];
            const catKey = (firstItem && firstItem.category) || curData.category || 'items_3d';
            const catInfo = PV_CAT_META[catKey] || PV_CAT_META.items_3d;

            pctx.fillStyle = matches ? 'rgba(11, 17, 29, 0.96)' : 'rgba(18, 22, 30, 0.68)';
            pctx.fillRect(0, 0, cw, ch);
            pctx.strokeStyle = matches ? '#f0c475' : '#64748b';
            pctx.lineWidth = 6;
            pctx.strokeRect(6, 6, cw - 12, ch - 12);

            // Top bar with Cube Floor Badge!
            pctx.fillStyle = matches ? 'rgba(45, 212, 191, 0.16)' : 'rgba(100, 116, 139, 0.16)';
            pctx.fillRect(10, 10, cw - 20, 52);
            pctx.textAlign = 'left';
            pctx.fillStyle = flCol;
            pctx.font = 'bold 21px monospace';
            pctx.fillText(`🏪 #${curSlot} · ${flTag}`, 22, 43);
            pctx.textAlign = 'right';
            pctx.fillStyle = '#f0c475';
            const cityTag = curData.city ? `📍 ${curData.city}` : `🌍 Все города · ${curData.items_count || 0} лот.`;
            pctx.fillText(cityTag.slice(0, 24), cw - 22, 43);

            const fx = 22, fy = 78, fw = 196, fh = 196;
            pctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
            pctx.fillRect(fx, fy, fw, fh);
            pctx.strokeStyle = matches ? catInfo.col : '#475569';
            pctx.lineWidth = 3;
            pctx.strokeRect(fx, fy, fw, fh);

            const photoUrl = firstItem && firstItem.photo_url ? String(firstItem.photo_url) : '';
            let drewPhoto = false;
            if (photoUrl) {
              let entry = pvPhotoCache.get(photoUrl);
              if (!entry) {
                const im = new Image();
                im.crossOrigin = 'anonymous';
                entry = { img: im, loaded: false, failed: false };
                im.onload = () => { entry.loaded = true; redraw(curData); };
                im.onerror = () => { entry.failed = true; };
                im.src = photoUrl;
                pvPhotoCache.set(photoUrl, entry);
              }
              if (entry.loaded && entry.img.naturalWidth > 0) {
                const iw = entry.img.naturalWidth;
                const ih = entry.img.naturalHeight;
                const sc = Math.max(fw / iw, fh / ih);
                const dw = iw * sc;
                const dh = ih * sc;
                pctx.save();
                pctx.beginPath();
                pctx.rect(fx + 2, fy + 2, fw - 4, fh - 4);
                pctx.clip();
                pctx.drawImage(entry.img, fx + (fw - dw) / 2, fy + (fh - dh) / 2, dw, dh);
                pctx.restore();
                drewPhoto = true;
              }
            }
            if (!drewPhoto) {
              const g = pctx.createLinearGradient(fx, fy, fx + fw, fy + fh);
              g.addColorStop(0, 'rgba(45, 212, 191, 0.24)');
              g.addColorStop(1, 'rgba(240, 196, 117, 0.16)');
              pctx.fillStyle = g;
              pctx.fillRect(fx + 2, fy + 2, fw - 4, fh - 4);
              pctx.textAlign = 'center';
              const isGarage = firstItem && /гараж/i.test(String(firstItem.title || '') + String(curData.title || ''));
              pctx.font = '74px sans-serif';
              pctx.fillText(isGarage ? '🚗' : catInfo.icon, fx + fw / 2, fy + 114);
              pctx.fillStyle = '#e2e8f0';
              pctx.font = 'bold 16px monospace';
              pctx.fillText(isGarage ? '3D ГАРАЖ' : 'АКТИВНЫЙ ЛОТ', fx + fw / 2, fy + 168);
            }

            const rx = 236;
            pctx.textAlign = 'left';
            pctx.fillStyle = catInfo.col;
            pctx.font = 'bold 17px monospace';
            pctx.fillText(`${catInfo.icon} ${catInfo.name.toUpperCase()}`.slice(0, 24), rx, 102);

            pctx.fillStyle = '#ffffff';
            pctx.font = 'bold 28px sans-serif';
            pctx.fillText(String(curData.title || `Магазин ${curData.owner_name}`).slice(0, 20), rx, 140);

            pctx.fillStyle = '#cbd5e1';
            pctx.font = '18px monospace';
            const delivTxt = curData.delivery_city ? ' · 🚚 Доставка' : '';
            pctx.fillText(`👤 ${String(curData.owner_name || 'Участник').slice(0, 15)}${delivTxt}`, rx, 174);

            if (firstItem) {
              pctx.fillStyle = 'rgba(255,255,255,0.07)';
              pctx.fillRect(rx, 192, cw - rx - 22, 82);
              pctx.fillStyle = '#f8fafc';
              pctx.font = 'bold 20px sans-serif';
              pctx.fillText(String(firstItem.title || '').slice(0, 26), rx + 12, 224);
              pctx.fillStyle = '#f0c475';
              pctx.font = 'bold 24px monospace';
              const pLbl = firstItem.price ? `${firstItem.price} ${firstItem.currency || '₽'}` : 'Договорная';
              pctx.fillText(pLbl, rx + 12, 260);
            } else {
              pctx.fillStyle = '#94a3b8';
              pctx.font = '19px sans-serif';
              pctx.fillText('Пока нет товаров — добавь первый!', rx, 232);
            }

            pctx.fillStyle = 'rgba(45, 212, 191, 0.14)';
            pctx.fillRect(22, 294, cw - 44, 42);
            pctx.textAlign = 'center';
            pctx.fillStyle = '#5eead4';
            pctx.font = 'bold 17px monospace';
            pctx.fillText('▶ КЛИК / [E] — ВОЙТИ · ▲▼ ЛИСТАТЬ ЯРУСЫ', cw / 2, 322);
          }
          customTex.needsUpdate = true;
        }

        function setCapsuleFloor(nextFloor, animateDir = 0, forcePersonal = true) {
          const clamped = Math.max(MARKET_MIN_FLOOR, Math.min(MARKET_MAX_FLOOR, Math.round(Number(nextFloor) || 0)));
          curFloor = clamped;
          pvObj.capsuleFloor = clamped;
          pvHit.userData.floor = clamped;
          if (animateDir !== 0) {
            capsuleAnimY = animateDir > 0 ? -2.6 : 2.6;
            capsuleGroup.position.y = capsuleAnimY;
          }
          // If this slot is owned, scrolling stays strictly inside THIS owner's personal vertical cell (-10..+10)!
          if (curData.claimed || forcePersonal) {
            curData.floor = clamped;
            redraw(curData);
            return;
          }
          const newSlot = computeCubeSlotId(baseCol, clamped, isAtrium);
          if (pavilionsMap.get(curSlot) === pvObj) pavilionsMap.delete(curSlot);
          curSlot = newSlot;
          pvObj.slot = newSlot;
          pvHit.userData.slot = newSlot;
          pavilionsMap.set(newSlot, pvObj);
          const cached = latestPavilionData.get(newSlot);
          curData = cached ? Object.assign({}, cached) : {
            slot: newSlot, floor: clamped, claimed: false, owner_id: 0, owner_name: '', title: '',
            city: '', region: 'russia', category: 'all', delivery_city: true, matches_filter: true, items_count: 0, items: [],
          };
          redraw(curData);
        }

        const pvObj = {
          slot: slotNum,
          floor: isAtrium ? 0 : floorNum,
          capsuleFloor: floorNum,
          isAtrium,
          baseCol,
          lx: cx,
          lz: cz,
          worldPos: new THREE.Vector3(worldCenter.x, -0.22 + yOff, worldCenter.z),
          crown: pvCrown,
          npc: npcGroup,
          npcArmR: nArmR,
          capsuleGroup,
          tickCapsule: (dtStep) => {
            if (Math.abs(capsuleAnimY) > 0.005) {
              capsuleAnimY += (0 - capsuleAnimY) * Math.min(1, dtStep * 12);
              capsuleGroup.position.y = capsuleAnimY;
            } else if (capsuleAnimY !== 0) {
              capsuleAnimY = 0;
              capsuleGroup.position.y = 0;
            }
          },
          redraw,
          setCapsuleFloor,
          scrollCapsule: (delta) => setCapsuleFloor(curFloor + delta, delta),
          getData: () => curData,
        };

        if (isAtrium || slotNum <= 14) redraw(curData);
        pavilionsMap.set(slotNum, pvObj);
        if (allowScroll) capsuleTowers.push(pvObj);
        if (isAtrium) atriumTowers.push(pvObj);
        return pvObj;
      }

      // --- Crossroad Builder (long horizon side avenues + 3-Floor Elevator Portals: -1 Auto / 0 Fair / +1 Digital) ---
      const crossWingDeckGeo = new THREE.PlaneGeometry(88.0, 9.2);
      const crossWingLaneGeo = new THREE.PlaneGeometry(88.0, 4.4);
      const crossWingCurbGeo = new THREE.BoxGeometry(88.0, 0.02, 0.08);
      const crossPillarGeo = new THREE.BoxGeometry(0.28, 4.8, 0.28);
      const crossBeamGeo = new THREE.BoxGeometry(10.6, 1.32, 0.24);
      const crossSignPlaneGeo = new THREE.PlaneGeometry(10.2, 1.18);
      const autoDeckMat = new THREE.MeshStandardMaterial({ color: 0x191512, metalness: 0.35, roughness: 0.85 });
      const autoLaneMat = new THREE.MeshBasicMaterial({ color: 0xfb923c, transparent: true, opacity: 0.11 });
      const autoTrimMat = new THREE.MeshBasicMaterial({ color: 0xfb923c, transparent: true, opacity: 0.78 });
      const digiDeckMat = new THREE.MeshStandardMaterial({ color: 0x131324, metalness: 0.35, roughness: 0.82 });
      const digiLaneMat = new THREE.MeshBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.11 });
      const digiTrimMat = new THREE.MeshBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.78 });
      const optDeckMat = new THREE.MeshStandardMaterial({ color: 0x1c1113, metalness: 0.35, roughness: 0.86 });
      const optLaneMat = new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.11 });
      const optTrimMat = new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.78 });
      const vipDeckMat = new THREE.MeshStandardMaterial({ color: 0x0e1824, metalness: 0.4, roughness: 0.78 });
      const vipLaneMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.12 });
      const vipTrimMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.82 });
      const galleryColGeo = new THREE.BoxGeometry(0.28, MARKET_FLOOR_H * 2, 0.28);
      const galleryTallColGeo = new THREE.BoxGeometry(0.3, MARKET_FLOOR_H * 4, 0.3);
      const elevKioskBodyGeo = new THREE.BoxGeometry(0.96, 2.35, 0.22);
      const elevBtnBoxGeo = new THREE.BoxGeometry(0.62, 0.46, 0.14);
      const elevArrowGeo = new THREE.ConeGeometry(0.16, 0.24, 3);
      const elevBtnHitGeo = new THREE.BoxGeometry(0.95, 0.64, 0.55);
      const elevRingGeo = new THREE.RingGeometry(0.95, 1.12, 24);
      const elevUpMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
      const elevDownMat = new THREE.MeshBasicMaterial({ color: 0xfb923c });
      const elevBtnBgMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.6, roughness: 0.3 });
      const elevDisabledMat = new THREE.MeshBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.45 });
      const elevHeaderTexCache = new Map();
      const elevatorsList = [];

      function addFloorBannerArch(parent, cz, floorNum, titleTxt, subTxt, accentHex) {
        const yOff = floorNum * MARKET_FLOOR_H;
        const g = new THREE.Group();
        g.position.set(0, yOff, cz - 4.1);
        const c1 = new THREE.Mesh(crossPillarGeo, darkMetalMat);
        c1.position.set(-5.1, 2.4, 0);
        const c2 = new THREE.Mesh(crossPillarGeo, darkMetalMat);
        c2.position.set(5.1, 2.4, 0);
        const b = new THREE.Mesh(crossBeamGeo, darkMetalMat);
        b.position.set(0, 4.95, 0);
        const cv = document.createElement('canvas');
        cv.width = 768;
        cv.height = 128;
        const cx = cv.getContext('2d');
        cx.fillStyle = '#0c101a';
        cx.fillRect(0, 0, 768, 128);
        cx.strokeStyle = accentHex;
        cx.lineWidth = 6;
        cx.strokeRect(6, 6, 756, 116);
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.fillStyle = '#ffffff';
        cx.font = 'bold 31px monospace';
        cx.fillText(titleTxt, 384, 46);
        cx.fillStyle = accentHex;
        cx.font = 'bold 20px monospace';
        cx.fillText(subTxt, 384, 94);
        const tx = new THREE.CanvasTexture(cv);
        tx.minFilter = THREE.LinearFilter;
        const mt = new THREE.MeshBasicMaterial({ map: tx, fog: true });
        const f1 = new THREE.Mesh(crossSignPlaneGeo, mt);
        f1.position.set(0, 4.95, -0.13);
        f1.rotation.y = Math.PI;
        const f2 = new THREE.Mesh(crossSignPlaneGeo, mt);
        f2.position.set(0, 4.95, 0.13);
        g.add(c1, c2, b, f1, f2);
        parent.add(g);
      }

      function getElevHeaderMat(floorNum) {
        if (elevHeaderTexCache.has(floorNum)) return elevHeaderTexCache.get(floorNum);
        const f = Number(floorNum) || 0;
        const t1 = f === 0 ? 'ЯРУС 0' : (f > 0 ? `ЯРУС +${f}` : `ЯРУС ${f}`);
        const t2 = f === 0 ? 'ГЛАВНЫЙ' : (f < 0 ? 'ПОДЗЕМНЫЙ' : 'НЕБЕСНЫЙ');
        const col = f === 0 ? '#2dd4bf' : (f < 0 ? (f <= -2 ? '#ef4444' : '#fb923c') : (f >= 2 ? '#38bdf8' : '#a78bfa'));
        const cv = document.createElement('canvas');
        cv.width = 256;
        cv.height = 128;
        const cx = cv.getContext('2d');
        cx.fillStyle = '#0c111d';
        cx.fillRect(0, 0, 256, 128);
        cx.strokeStyle = col;
        cx.lineWidth = 6;
        cx.strokeRect(5, 5, 246, 118);
        cx.textAlign = 'center';
        cx.fillStyle = '#ffffff';
        cx.font = 'bold 38px monospace';
        cx.fillText(t1, 128, 52);
        cx.fillStyle = col;
        cx.font = 'bold 22px monospace';
        cx.fillText(t2, 128, 96);
        const tx = new THREE.CanvasTexture(cv);
        tx.minFilter = THREE.LinearFilter;
        const mt = new THREE.MeshBasicMaterial({ map: tx, fog: true });
        elevHeaderTexCache.set(floorNum, mt);
        return mt;
      }

      function addElevatorKiosk(parent, lx, cz, atFloor, minFloor, maxFloor, dynamicDelta = false) {
        const yOff = dynamicDelta ? 0 : atFloor * MARKET_FLOOR_H;
        const eg = new THREE.Group();
        eg.position.set(lx, yOff, cz);
        eg.rotation.y = lx < 0 ? 0.55 : -0.55;

        const canUp = dynamicDelta ? true : (atFloor < maxFloor);
        const canDown = dynamicDelta ? true : (atFloor > minFloor);

        const padRing = new THREE.Mesh(
          elevRingGeo,
          new THREE.MeshBasicMaterial({ color: 0x2dd4bf, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
        );
        padRing.rotation.x = -Math.PI / 2;
        padRing.position.set(0, 0.03, 0.72);

        const body = new THREE.Mesh(elevKioskBodyGeo, darkMetalMat);
        body.position.y = 1.18;

        const headPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.42), getElevHeaderMat(atFloor));
        headPlane.position.set(0, 2.02, 0.12);
        const headPlaneBack = headPlane.clone();
        headPlaneBack.position.set(0, 2.02, -0.12);
        headPlaneBack.rotation.y = Math.PI;

        const upBox = new THREE.Mesh(elevBtnBoxGeo, elevBtnBgMat);
        upBox.position.set(0, 1.42, 0.12);
        const upTri = new THREE.Mesh(elevArrowGeo, canUp ? elevUpMat : elevDisabledMat);
        upTri.position.set(0, 1.42, 0.21);

        const dnBox = new THREE.Mesh(elevBtnBoxGeo, elevBtnBgMat);
        dnBox.position.set(0, 0.84, 0.12);
        const dnTri = new THREE.Mesh(elevArrowGeo, canDown ? elevDownMat : elevDisabledMat);
        dnTri.position.set(0, 0.84, 0.21);
        dnTri.rotation.z = Math.PI;

        eg.add(padRing, body, headPlane, headPlaneBack, upBox, upTri, dnBox, dnTri);

        // Полный хитбокс всего столба лифта — клик с ЛЮБОЙ стороны открывает Лифт Ярусов!
        const fullElevHit = new THREE.Mesh(
          new THREE.BoxGeometry(1.1, 2.55, 0.85),
          pvHitMat
        );
        fullElevHit.position.set(0, 1.28, 0);
        fullElevHit.userData = { nodeKind: 'market_elevator', openPicker: true, label: '🧊 Лифт Ярусов (-10..+10)' };
        clickableMeshes.push(fullElevHit);
        eg.add(fullElevHit);

        if (canUp) {
          const upHit = new THREE.Mesh(elevBtnHitGeo, pvHitMat);
          upHit.position.set(0, 1.45, 0.24);
          upHit.userData = dynamicDelta
            ? { nodeKind: 'market_elevator', deltaFloor: 1, label: '▲ Лифт Куба: ярус выше' }
            : { nodeKind: 'market_elevator', targetFloor: atFloor + 1, label: `▲ Вверх на ярус ${atFloor + 1 > 0 ? '+' : ''}${atFloor + 1}` };
          clickableMeshes.push(upHit);
          eg.add(upHit);
        }
        if (canDown) {
          const dnHit = new THREE.Mesh(elevBtnHitGeo, pvHitMat);
          dnHit.position.set(0, 0.82, 0.24);
          dnHit.userData = dynamicDelta
            ? { nodeKind: 'market_elevator', deltaFloor: -1, label: '▼ Лифт Куба: ярус ниже' }
            : { nodeKind: 'market_elevator', targetFloor: atFloor - 1, label: `▼ Вниз на ярус ${atFloor - 1}` };
          clickableMeshes.push(dnHit);
          eg.add(dnHit);
        }

        parent.add(eg);
        const wp = marketToWorld(lx, cz);
        elevatorsList.push({
          lx,
          lz: cz,
          floor: atFloor,
          dynamicDelta,
          headPlane,
          headPlaneBack,
          canUp,
          canDown,
          targetFloor: canUp ? atFloor + 1 : (canDown ? atFloor - 1 : 0),
          label: dynamicDelta ? '🧊 Лифт Куба (-10..+10): ▲ Вверх / ▼ Вниз' : `Лифт (Яр. ${atFloor}): ▲ Вверх / ▼ Вниз`,
          hex: '#2dd4bf',
          worldPos: new THREE.Vector3(wp.x, -0.22 + yOff, wp.z),
        });
      }

      function buildCrossroadCell(cellGroup, cz, crossIdx) {
        const isFirstPair = (crossIdx % 2) === 0;
        const leftDistrict = isFirstPair
          ? { region: 'europe', icon: '🇪🇺', label: 'ЕВРОПА', color: '#67c8e2' }
          : { region: 'americas', icon: '🌎', label: 'АМЕРИКА', color: '#a78bfa' };
        const rightDistrict = isFirstPair
          ? { region: 'china', icon: '🇨🇳', label: 'КИТАЙ', color: '#f87171' }
          : { region: 'asia', icon: '🌏', label: 'АЗИЯ', color: '#fbbf24' };

        // Central plaza + long left & right district avenues stretching far into horizon fog (no road cutoff!)
        const plaza = new THREE.Mesh(cellDeckGeo, deckMat);
        plaza.rotation.x = -Math.PI / 2;
        plaza.position.set(0, -0.01, cz);
        cellGroup.add(plaza);

        const laneZ = new THREE.Mesh(cellAvenueGeo, avenueMat);
        laneZ.rotation.x = -Math.PI / 2;
        laneZ.position.set(0, 0.004, cz);
        cellGroup.add(laneZ);

        [-55.5, 55.5].forEach((wx) => {
          const wDeck = new THREE.Mesh(crossWingDeckGeo, deckMat);
          wDeck.rotation.x = -Math.PI / 2;
          wDeck.position.set(wx, -0.012, cz);
          const wLane = new THREE.Mesh(crossWingLaneGeo, crossRoadMat);
          wLane.rotation.x = -Math.PI / 2;
          wLane.position.set(wx, 0.003, cz);
          const c1 = new THREE.Mesh(crossWingCurbGeo, tealTrimMat);
          c1.position.set(wx, 0.01, cz - 2.25);
          const c2 = new THREE.Mesh(crossWingCurbGeo, tealTrimMat);
          c2.position.set(wx, 0.01, cz + 2.25);
          cellGroup.add(wDeck, wLane, c1, c2);
        });

        // Glowing crossroad overhead gantry sign
        const cpL = new THREE.Mesh(crossPillarGeo, darkMetalMat);
        cpL.position.set(-5.1, 2.4, cz);
        const cpR = new THREE.Mesh(crossPillarGeo, darkMetalMat);
        cpR.position.set(5.1, 2.4, cz);
        const beam = new THREE.Mesh(crossBeamGeo, darkMetalMat);
        beam.position.set(0, 4.95, cz);

        const sc = document.createElement('canvas');
        sc.width = 768;
        sc.height = 128;
        const sctx = sc.getContext('2d');
        sctx.fillStyle = '#0c111d';
        sctx.fillRect(0, 0, 768, 128);
        sctx.strokeStyle = '#2dd4bf';
        sctx.lineWidth = 5;
        sctx.strokeRect(6, 6, 756, 116);
        sctx.textBaseline = 'middle';
        sctx.textAlign = 'left';
        sctx.fillStyle = leftDistrict.color;
        sctx.font = 'bold 26px monospace';
        sctx.fillText(`⬅️ ${leftDistrict.icon} ${leftDistrict.label}`, 24, 42);
        sctx.textAlign = 'center';
        sctx.fillStyle = '#fef3c7';
        sctx.font = 'bold 25px monospace';
        sctx.fillText(crossIdx === 0 ? '⬆️ 🧊 ГИПЕРКУБ-РЫНОК · -10 .. +10' : `⬆️ ПЕРЕКРЁСТОК #${crossIdx + 1}`, 384, 42);
        sctx.textAlign = 'right';
        sctx.fillStyle = rightDistrict.color;
        sctx.font = 'bold 26px monospace';
        sctx.fillText(`${rightDistrict.label} ${rightDistrict.icon} ➡️`, 744, 42);
        sctx.textAlign = 'center';
        sctx.fillStyle = '#38bdf8';
        sctx.font = 'bold 16px monospace';
        sctx.fillText(
          crossIdx === 0
            ? '🧊 21 ЯРУС (-10..+10) · СВОБОДНАЯ ЗАСТРОЙКА · ▲▼ ПРОЛИСТЫВАНИЕ СЛОТОВ'
            : '🚚 ДОСТАВКА ПО ГОРОДУ · БЕСКОНЕЧНЫЙ ПРОСПЕКТ ЗА КУБОМ',
          384,
          96
        );
        const sTex = new THREE.CanvasTexture(sc);
        sTex.minFilter = THREE.LinearFilter;
        const sMat = new THREE.MeshBasicMaterial({ map: sTex, fog: true });
        const sf1 = new THREE.Mesh(crossSignPlaneGeo, sMat);
        sf1.position.set(0, 4.95, cz - 0.13);
        sf1.rotation.y = Math.PI;
        const sf2 = new THREE.Mesh(crossSignPlaneGeo, sMat);
        sf2.position.set(0, 4.95, cz + 0.13);
        cellGroup.add(cpL, cpR, beam, sf1, sf2);

        // Two clickable district switch pylons on the far corners
        [
          { lx: -7.4, dist: leftDistrict },
          { lx: 7.4, dist: rightDistrict },
        ].forEach(({ lx, dist }) => {
          const hit = new THREE.Mesh(new THREE.BoxGeometry(2.2, 3.0, 2.2), pvHitMat);
          hit.position.set(lx, 1.5, cz - 2.6);
          hit.userData = { nodeKind: 'market_district', region: dist.region, label: `${dist.icon} Район: ${dist.label}` };
          clickableMeshes.push(hit);
          const beacon = new THREE.Mesh(
            new THREE.CylinderGeometry(0.16, 0.22, 2.0, 10),
            new THREE.MeshBasicMaterial({ color: dist.color, transparent: true, opacity: 0.72 })
          );
          beacon.position.set(lx, 1.0, cz - 2.6);
          cellGroup.add(beacon, hit);
          const wp = marketToWorld(lx, cz - 2.6);
          crossroadsList.push({
            lx,
            lz: cz - 2.6,
            region: dist.region,
            icon: dist.icon,
            label: `Район: ${dist.label}`,
            hex: dist.color,
            worldPos: new THREE.Vector3(wp.x, -0.22, wp.z),
          });
        });

        // On Crossroad #1 add entrance elevator kiosk into the Cube (-10..+10)
        if (crossIdx === 0) {
          addElevatorKiosk(cellGroup, -5.0, cz + 2.4, 0, MARKET_MIN_FLOOR, MARKET_MAX_FLOOR, true);
          addElevatorKiosk(cellGroup, 5.0, cz + 2.4, 0, MARKET_MIN_FLOOR, MARKET_MAX_FLOOR, true);
        }
      }

      // --- 🧊 CENTRAL NEON ATRIUM-CUBE (21 Vertical Tiers: -10 .. +10, 12 Capsule Towers on 4 Walls!) ---
      const cubeShellGroup = new THREE.Group();
      const atriumFloorGroup = new THREE.Group();
      const cubeTierRings = new Map();
      const cubeHubCanvas = document.createElement('canvas');
      cubeHubCanvas.width = 512;
      cubeHubCanvas.height = 160;
      const cubeHubTex = new THREE.CanvasTexture(cubeHubCanvas);
      cubeHubTex.minFilter = THREE.LinearFilter;
      const cubeHubMat = new THREE.MeshBasicMaterial({ map: cubeHubTex, side: THREE.DoubleSide, fog: true });
      const atriumShaftWorld = marketToWorld(0, CUBE_CENTER_Z);
      const atriumShaftPos = new THREE.Vector3(atriumShaftWorld.x, -0.22, atriumShaftWorld.z);

      function redrawCubeHubSign(curFl) {
        const ctx = cubeHubCanvas.getContext('2d');
        const flStr = curFl === 0 ? 'ЯРУС 0' : (curFl > 0 ? `ЯРУС +${curFl}` : `ЯРУС ${curFl}`);
        const col = curFl === 0 ? '#2dd4bf' : (curFl < 0 ? '#fb923c' : '#38bdf8');
        ctx.fillStyle = '#090e1a';
        ctx.fillRect(0, 0, 512, 160);
        ctx.strokeStyle = col;
        ctx.lineWidth = 6;
        ctx.strokeRect(6, 6, 500, 148);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fef3c7';
        ctx.font = 'bold 26px monospace';
        ctx.fillText('🧊 НЕОНОВЫЙ ГИПЕРКУБ', 256, 46);
        ctx.fillStyle = col;
        ctx.font = 'bold 46px monospace';
        ctx.fillText(flStr, 256, 102);
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 18px monospace';
        ctx.fillText('21 ЯРУС (-10 .. +10) · СВОБОДНАЯ ЗАСТРОЙКА', 256, 138);
        cubeHubTex.needsUpdate = true;
      }

      function buildCubeAtrium() {
        const halfW = 21.5;
        const halfD = 23.0;
        const totalCubeH = (MARKET_MAX_FLOOR - MARKET_MIN_FLOOR + 2) * MARKET_FLOOR_H;

        // 1. Clean Ground-Level (Floor 0) Neon Atrium-Cube Hall (only 0-level floor visible; filled owner floors glow individually!)
        const cornerColGeo = new THREE.BoxGeometry(0.38, 8.5, 0.38);
        [
          [-halfW, CUBE_CENTER_Z - halfD],
          [halfW, CUBE_CENTER_Z - halfD],
          [-halfW, CUBE_CENTER_Z + halfD],
          [halfW, CUBE_CENTER_Z + halfD],
        ].forEach(([cx, cz]) => {
          const col = new THREE.Mesh(cornerColGeo, darkMetalMat);
          col.position.set(cx, 4.2, cz);
          cubeShellGroup.add(col);
        });

        const tierEdgeGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(halfW * 2, halfD * 2));
        const mat0 = new THREE.LineBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.78 });
        const frame0 = new THREE.LineSegments(tierEdgeGeo, mat0);
        frame0.rotation.x = -Math.PI / 2;
        frame0.position.set(0, 0.04, CUBE_CENTER_Z);
        cubeShellGroup.add(frame0);
        cubeTierRings.set(0, { frame: frame0, mat: mat0, baseCol: 0x2dd4bf });

        // 2. Active Moving Atrium Floor Deck (smoothly rides Y with the player across -10 .. +10!)
        const floorDeck = new THREE.Mesh(new THREE.PlaneGeometry(halfW * 2, halfD * 2), deckMat);
        floorDeck.rotation.x = -Math.PI / 2;
        floorDeck.position.set(0, -0.01, CUBE_CENTER_Z);
        const crossWalkX = new THREE.Mesh(new THREE.PlaneGeometry(halfW * 2 - 4, 4.6), avenueMat);
        crossWalkX.rotation.x = -Math.PI / 2;
        crossWalkX.position.set(0, 0.005, CUBE_CENTER_Z);
        const crossWalkZ = new THREE.Mesh(new THREE.PlaneGeometry(4.6, halfD * 2), avenueMat);
        crossWalkZ.rotation.x = -Math.PI / 2;
        crossWalkZ.position.set(0, 0.005, CUBE_CENTER_Z);
        const shaftRing = new THREE.Mesh(
          new THREE.RingGeometry(2.1, 2.45, 32),
          new THREE.MeshBasicMaterial({ color: 0xf0c475, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
        );
        shaftRing.rotation.x = -Math.PI / 2;
        shaftRing.position.set(0, 0.02, CUBE_CENTER_Z);
        atriumFloorGroup.add(floorDeck, crossWalkX, crossWalkZ, shaftRing);

        // Central 4-sided Cube Tier Header above the elevator shaft
        redrawCubeHubSign(0);
        const signGeo = new THREE.PlaneGeometry(4.2, 1.32);
        [
          [0, CUBE_CENTER_Z - 2.15, Math.PI],
          [0, CUBE_CENTER_Z + 2.15, 0],
          [-2.15, CUBE_CENTER_Z, -Math.PI / 2],
          [2.15, CUBE_CENTER_Z, Math.PI / 2],
        ].forEach(([sx, sz, ry]) => {
          const sp = new THREE.Mesh(signGeo, cubeHubMat);
          sp.position.set(sx, 4.5, sz);
          sp.rotation.y = ry;
          atriumFloorGroup.add(sp);
        });

        // Two 3D ▲/▼ Elevator Kiosks right beside the central shaft (works across ALL 21 floors -10..+10!)
        addElevatorKiosk(atriumFloorGroup, -2.9, CUBE_CENTER_Z - 2.6, 0, MARKET_MIN_FLOOR, MARKET_MAX_FLOOR, true);
        addElevatorKiosk(atriumFloorGroup, 2.9, CUBE_CENTER_Z + 2.6, 0, MARKET_MIN_FLOOR, MARKET_MAX_FLOOR, true);

        // 3. Twelve Symmetric Vertical Capsule Towers along all 4 walls of the Atrium-Cube!
        const towerSpecs = [
          // West wall (facing +X) -> cols 1..4 (hosts -1 Auto NPCs, +1 Digital NPCs, -2 Opt, +2 VIP!)
          { col: 1, x: -17.5, z: 61.5, yaw: Math.PI / 2 },
          { col: 2, x: -17.5, z: 70.5, yaw: Math.PI / 2 },
          { col: 3, x: -17.5, z: 79.5, yaw: Math.PI / 2 },
          { col: 4, x: -17.5, z: 88.5, yaw: Math.PI / 2 },
          // East wall (facing -X) -> cols 5..8
          { col: 5, x: 17.5, z: 61.5, yaw: -Math.PI / 2 },
          { col: 6, x: 17.5, z: 70.5, yaw: -Math.PI / 2 },
          { col: 7, x: 17.5, z: 79.5, yaw: -Math.PI / 2 },
          { col: 8, x: 17.5, z: 88.5, yaw: -Math.PI / 2 },
          // South wall flanking entrance (facing +Z into atrium) -> cols 9..10
          { col: 9, x: -10.5, z: 56.5, yaw: 0 },
          { col: 10, x: 10.5, z: 56.5, yaw: 0 },
          // North wall flanking far exit (facing -Z into atrium) -> cols 11..12
          { col: 11, x: -10.5, z: 93.5, yaw: Math.PI },
          { col: 12, x: 10.5, z: 93.5, yaw: Math.PI },
        ];
        towerSpecs.forEach((sp) => {
          const sl0 = computeCubeSlotId(sp.col, 0, true);
          addPhantomPavilion(atriumFloorGroup, sp.x, sp.z, sl0, sp.yaw, 0, {
            isAtrium: true,
            baseCol: sp.col,
            allowScroll: true,
          });
        });

        mGroup.add(cubeShellGroup, atriumFloorGroup);
      }
      buildCubeAtrium();

      function syncAtriumToFloor(targetFloor, animateDir = 0) {
        const fl = Math.max(MARKET_MIN_FLOOR, Math.min(MARKET_MAX_FLOOR, Math.round(Number(targetFloor) || 0)));
        redrawCubeHubSign(fl);
        const hMat = getElevHeaderMat(fl);
        for (let i = 0; i < elevatorsList.length; i++) {
          const elv = elevatorsList[i];
          if (elv.dynamicDelta) {
            elv.floor = fl;
            if (elv.headPlane) elv.headPlane.material = hMat;
            if (elv.headPlaneBack) elv.headPlaneBack.material = hMat;
          }
        }
        cubeTierRings.forEach((entry, tierFl) => {
          const isCur = tierFl === fl;
          entry.mat.color.setHex(isCur ? 0xf0c475 : entry.baseCol);
          entry.mat.opacity = isCur ? 0.96 : (Math.abs(tierFl - fl) <= 1 ? 0.52 : 0.24);
        });
        for (let i = 0; i < atriumTowers.length; i++) {
          atriumTowers[i].setCapsuleFloor(fl, animateDir);
        }
      }

      // --- Build Single Avenue Cell: 0..3 Entry Alley | 4 Crossroad #1 | 5..9 Atrium-Cube | 10+ Infinite Avenue ---
      function buildCell(cellIdx) {
        const cz = MARKET_CELL_START_Z + cellIdx * MARKET_CELL_LEN;
        const cg = new THREE.Group();

        // Cells 5..9 are occupied by the Neon Atrium-Cube (built once above for rock-solid FPS!)
        if (cellIdx >= 5 && cellIdx <= 9) {
          cellsList.push({ cellIdx, centerZ: cz, isCrossroad: false, isAtriumSpan: true, group: cg });
          return;
        }

        const isCrossroad = (cellIdx % 5) === 4;
        if (isCrossroad) {
          buildCrossroadCell(cg, cz, Math.floor(cellIdx / 5));
        } else {
          const deck = new THREE.Mesh(cellDeckGeo, deckMat);
          deck.rotation.x = -Math.PI / 2;
          deck.position.set(0, -0.01, cz);
          const av = new THREE.Mesh(cellAvenueGeo, avenueMat);
          av.rotation.x = -Math.PI / 2;
          av.position.set(0, 0.004, cz);
          const cL = new THREE.Mesh(cellCurbGeo, goldTrimMat);
          cL.position.set(-2.35, 0.01, cz);
          const cR = new THREE.Mesh(cellCurbGeo, goldTrimMat);
          cR.position.set(2.35, 0.01, cz);
          const oL = new THREE.Mesh(cellOuterGeo, tealTrimMat);
          oL.position.set(-11.2, 0.015, cz);
          const oR = new THREE.Mesh(cellOuterGeo, tealTrimMat);
          oR.position.set(11.2, 0.015, cz);
          const chev = new THREE.Mesh(cellChevGeo, dashGoldMat);
          chev.position.set(0, 0.008, cz);
          cg.add(deck, av, cL, cR, oL, oR, chev);

          let leftSlot, rightSlot;
          if (cellIdx <= 3) {
            leftSlot = cellIdx * 2 + 1;
            rightSlot = cellIdx * 2 + 2;
          } else {
            const beyondIdx = (cellIdx - 10) - Math.floor((cellIdx - 10) / 5);
            leftSlot = 21 + beyondIdx * 2;
            rightSlot = 22 + beyondIdx * 2;
          }

          // Прореженные рекламные пилоны: по 1 щиту раз в 3 клетки в шахматном порядке, чтобы не загромождать витрины
          if (cellIdx === 1) {
            addAdPylon(cg, -3.85, cz - 3.6, 0.32, leftSlot, 0);
          } else if (cellIdx >= 3 && (cellIdx % 3) === 0) {
            const onRight = ((cellIdx / 3) % 2) === 1;
            if (onRight) {
              addAdPylon(cg, 3.85, cz - 3.6, -0.32, rightSlot, 0);
            } else {
              addAdPylon(cg, -3.85, cz - 3.6, 0.32, leftSlot, 0);
            }
          }

          addPhantomPavilion(cg, -7.8, cz, leftSlot, true, 0, { baseCol: leftSlot, allowScroll: cellIdx <= 3 });
          if (rightSlot === MARKET_MAIN_SLOT) {
            const fBorder = new THREE.LineSegments(plotEdgeGeo, claimedDashMat);
            fBorder.rotation.x = -Math.PI / 2;
            fBorder.position.set(7.8, 0.025, cz);
            cg.add(fBorder);
          } else {
            addPhantomPavilion(cg, 7.8, cz, rightSlot, false, 0, { baseCol: rightSlot, allowScroll: cellIdx <= 3 });
          }

          [leftSlot, rightSlot].forEach((sl) => {
            const cached = latestPavilionData.get(sl);
            const node = pavilionsMap.get(sl);
            if (cached && node) node.redraw(cached);
          });
        }

        mGroup.add(cg);
        cellsList.push({ cellIdx, centerZ: cz, isCrossroad, group: cg });
      }

      function ensureCellsUpTo(targetCell) {
        const capped = Math.min(249, Math.max(11, Math.floor(targetCell)));
        while (maxLoadedCell < capped) {
          maxLoadedCell += 1;
          buildCell(maxLoadedCell);
        }
      }

      // Start immediately with 12 cells (~115m forward = +10+ cells visible to horizon!)
      ensureCellsUpTo(11);

      function getLoadedMaxZ() {
        return MARKET_CELL_START_Z + maxLoadedCell * MARKET_CELL_LEN + MARKET_CELL_LEN * 0.5;
      }

      function updateStreaming(playerLz) {
        if (playerLz > 0 && playerLz + 78 > getLoadedMaxZ()) {
          // Stream the next batch of +10 cells seamlessly ahead!
          ensureCellsUpTo(maxLoadedCell + 10);
        }
        // Frustum/distance visibility culling by cell to keep FPS silky smooth
        for (let i = 0; i < cellsList.length; i++) {
          const c = cellsList[i];
          const refZ = Math.max(0, playerLz);
          c.group.visible = Math.abs(c.centerZ - refZ) <= 135;
        }
      }

      function isNearCrossroad(lz) {
        for (let i = 0; i < cellsList.length; i++) {
          const c = cellsList[i];
          if (c.isCrossroad && Math.abs(c.centerZ - lz) <= 4.8) return true;
        }
        return false;
      }

      function applyPavilionsData(pavilions, stats, filterMeta) {
        if (Array.isArray(pavilions)) {
          pavilions.forEach((pv) => {
            const sl = Number(pv.slot);
            if (sl > 0) {
              latestPavilionData.set(sl, pv);
              const node = pavilionsMap.get(sl);
              if (node && node.redraw) node.redraw(pv);
              const adNode = adPylonsBySlot.get(sl);
              if (adNode && adNode.updateBanner) adNode.updateBanner(pv);
            }
          });
        }
        if (filterMeta) {
          activeFilterCity = filterMeta.city || '';
          activeFilterRegion = filterMeta.region || 'all';
        }
        const regNames = { all: '🌍 ВЕСЬ МИР', russia: '🇷🇺 РОССИЯ', europe: '🇪🇺 ЕВРОПА', china: '🇨🇳 КИТАЙ', asia: '🌏 АЗИЯ', americas: '🌎 АМЕРИКА' };
        const regLabel = regNames[activeFilterRegion] || '🌍 МИР';
        const cityLabel = activeFilterCity ? `📍 ${activeFilterCity.toUpperCase()}` : 'ВСЕ ГОРОДА';
        const filterTxt = `${cityLabel} · ${regLabel}`;
        redrawArch(`${filterTxt} · 10+ КЛЕТОК`);
        redrawAdminScreen(stats, filterTxt);
      }

      scene.add(mGroup);
      return {
        mGroup,
        pavilionsMap,
        capsuleTowers,
        atriumTowers,
        atriumFloorGroup,
        atriumShaftPos,
        syncAtriumToFloor,
        rebuildOwnerNeonContours,
        DEPT_META,
        crossroadsList,
        elevatorsList,
        adminWorldPos,
        redrawHoloLevelMap,
        adminBeacon,
        adminLabelEl,
        ensureCellsUpTo,
        getLoadedMaxZ,
        updateStreaming,
        isNearCrossroad,
        applyPavilionsData,
        getSlotLocalCoords,
      };
    }
    const marketDist = buildMarketBoulevard();
    const pavilionsMap = marketDist.pavilionsMap;

    // ── 🕹️ ЗОНА РАЗВЛЕЧЕНИЙ (Неоновая арка + площадка под 6 игровых автоматов справа от входа на Рынок) ──
    function createSeaBattleCabinet(posVec, rotY) {
      const group = new THREE.Group();
      const basePad = new THREE.Mesh(
        new THREE.CylinderGeometry(1.18, 1.32, 0.14, 24),
        new THREE.MeshStandardMaterial({ color: 0x0a1c24, metalness: 0.55, roughness: 0.4 })
      );
      basePad.position.y = 0.07;
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(1.22, 1.38, 28),
        new THREE.MeshBasicMaterial({ color: 0x2dd4bf, side: THREE.DoubleSide, transparent: true, opacity: 0.6 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.02;

      const steelMat = new THREE.MeshStandardMaterial({ color: 0x102833, metalness: 0.62, roughness: 0.35 });
      const darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x07131a, metalness: 0.7, roughness: 0.3 });
      const neonTealMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
      const goldMat = new THREE.MeshBasicMaterial({ color: 0xf0c475 });
      const redMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

      const body = new THREE.Mesh(new THREE.BoxGeometry(1.18, 2.08, 0.86), steelMat);
      body.position.set(0, 1.18, -0.04);

      const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.08, 0.06), neonTealMat);
      trimL.position.set(-0.59, 1.18, 0.39);
      const trimR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.08, 0.06), neonTealMat);
      trimR.position.set(0.59, 1.18, 0.39);

      // Control shelf + red torpedo launch button
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.14, 0.38), darkTrimMat);
      shelf.position.set(0, 1.04, 0.48);
      const launchBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.07, 16), redMat);
      launchBtn.position.set(0, 1.13, 0.54);

      // Iconic 1980s submarine periscope eyepiece + twin turning handles!
      const scopeHood = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.36, 18), darkTrimMat);
      scopeHood.rotation.x = Math.PI / 2;
      scopeHood.position.set(0, 1.54, 0.50);
      const scopeRing = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.03, 12, 20), neonTealMat);
      scopeRing.position.set(0, 1.54, 0.67);
      const handleL = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.28, 10), goldMat);
      handleL.position.set(-0.28, 1.44, 0.55);
      handleL.rotation.z = 0.22;
      const handleR = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.28, 10), goldMat);
      handleR.position.set(0.28, 1.44, 0.55);
      handleR.rotation.z = -0.22;

      // Top marquee ("⚓ МОРСКОЙ БОЙ · 15 КОП.")
      const mqCv = document.createElement('canvas');
      mqCv.width = 256; mqCv.height = 64;
      const mqCtx = mqCv.getContext('2d');
      mqCtx.fillStyle = '#071b24';
      mqCtx.fillRect(0, 0, 256, 64);
      mqCtx.strokeStyle = '#2dd4bf';
      mqCtx.lineWidth = 4;
      mqCtx.strokeRect(3, 3, 250, 58);
      mqCtx.textAlign = 'center';
      mqCtx.fillStyle = '#fef3c7';
      mqCtx.font = 'bold 21px monospace';
      mqCtx.fillText('⚓ МОРСКОЙ БОЙ', 128, 30);
      mqCtx.fillStyle = '#5eead4';
      mqCtx.font = 'bold 13px monospace';
      mqCtx.fillText('ПЕРИСКОП 1980 · 15 КОП.', 128, 51);
      const mqTex = new THREE.CanvasTexture(mqCv);
      const mqFace = new THREE.Mesh(
        new THREE.PlaneGeometry(1.12, 0.28),
        new THREE.MeshBasicMaterial({ map: mqTex })
      );
      mqFace.position.set(0, 2.04, 0.40);

      // Animated sonar / horizon mini display above eyepiece
      const scrCv = document.createElement('canvas');
      scrCv.width = 160; scrCv.height = 96;
      const scrCtx = scrCv.getContext('2d');
      const scrTex = new THREE.CanvasTexture(scrCv);
      function drawScopePreview(t) {
        scrCtx.fillStyle = '#06202b';
        scrCtx.fillRect(0, 0, 160, 96);
        scrCtx.fillStyle = '#0b3847';
        scrCtx.fillRect(0, 0, 160, 44);
        scrCtx.strokeStyle = '#2dd4bf';
        scrCtx.lineWidth = 1.5;
        scrCtx.beginPath();
        scrCtx.moveTo(0, 44); scrCtx.lineTo(160, 44);
        scrCtx.moveTo(80, 6); scrCtx.lineTo(80, 90);
        scrCtx.stroke();
        const shipX = ((t * 28) % 180) - 10;
        scrCtx.fillStyle = '#0f172a';
        scrCtx.fillRect(shipX - 18, 35, 36, 9);
        scrCtx.fillRect(shipX - 7, 27, 14, 8);
        const torpY = 90 - ((t * 42) % 48);
        scrCtx.fillStyle = '#fde047';
        scrCtx.beginPath();
        scrCtx.arc(80, torpY, 3, 0, Math.PI * 2);
        scrCtx.fill();
        scrTex.needsUpdate = true;
      }
      drawScopePreview(0);
      const scrFace = new THREE.Mesh(
        new THREE.PlaneGeometry(0.84, 0.46),
        new THREE.MeshBasicMaterial({ map: scrTex })
      );
      scrFace.position.set(0, 1.72, 0.40);

      const sign3d = createArcade3DLightbox({
        arcadeId: 'sea_battle',
        icon: '⚓',
        title: 'МОРСКОЙ БОЙ (1980)',
        subtitle: 'Перископ · 10 торпед · Приз',
        badge: 'СССР · 15 КОП.',
        accentHex: '#2dd4bf',
        secondaryHex: '#fef08a',
        bgTop: '#061a24',
        bgBot: '#0b2d3b',
        pattern: 'sonar',
        baseY: 2.22,
      });

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 2.7, 1.5),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(0, 1.35, 0.15);
      hit.userData = { nodeKind: 'arcade', arcadeId: 'sea_battle' };
      clickableMeshes.push(hit);

      group.add(basePad, halo, body, trimL, trimR, shelf, launchBtn, scopeHood, scopeRing, handleL, handleR, mqFace, scrFace, sign3d.root, hit);
      group.position.copy(posVec);
      group.rotation.y = rotY;
      scene.add(group);

      let lastDraw = 0;
      function update(simT, dtStep, isNear) {
        sign3d.update(simT, isNear, group);
        halo.material.opacity = isNear ? 0.96 : 0.48;
        halo.scale.setScalar(isNear ? (1.14 + 0.06 * Math.sin(simT * 6)) : 1.0);
        if (simT - lastDraw >= 0.16) {
          lastDraw = simT;
          drawScopePreview(simT);
        }
      }
      return { group, halo, el: null, update };
    }

    function createPacManCabinet(posVec, rotY) {
      const group = new THREE.Group();
      const basePad = new THREE.Mesh(
        new THREE.CylinderGeometry(1.18, 1.32, 0.14, 24),
        new THREE.MeshStandardMaterial({ color: 0x1b1606, metalness: 0.5, roughness: 0.45 })
      );
      basePad.position.y = 0.07;
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(1.22, 1.38, 28),
        new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.02;

      const yellowMat = new THREE.MeshStandardMaterial({ color: 0xeab308, metalness: 0.35, roughness: 0.42 });
      const darkBlueMat = new THREE.MeshStandardMaterial({ color: 0x0a1433, metalness: 0.6, roughness: 0.35 });
      const neonYellowMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
      const redBallMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

      const lower = new THREE.Mesh(new THREE.BoxGeometry(1.14, 1.12, 0.86), yellowMat);
      lower.position.set(0, 0.70, -0.04);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(1.14, 1.04, 0.78), yellowMat);
      upper.position.set(0, 1.72, -0.08);
      const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.08, 0.06), neonYellowMat);
      trimL.position.set(-0.57, 1.18, 0.38);
      const trimR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.08, 0.06), neonYellowMat);
      trimR.position.set(0.57, 1.18, 0.38);

      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.14, 0.42), darkBlueMat);
      deck.position.set(0, 1.14, 0.44);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.18, 8), neonYellowMat);
      stick.position.set(-0.18, 1.28, 0.48);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 12), redBallMat);
      ball.position.set(-0.18, 1.38, 0.48);

      // Top marquee: "🟡 PAC-MAN · 1980"
      const mqCv = document.createElement('canvas');
      mqCv.width = 256; mqCv.height = 64;
      const mqCtx = mqCv.getContext('2d');
      mqCtx.fillStyle = '#091230';
      mqCtx.fillRect(0, 0, 256, 64);
      mqCtx.strokeStyle = '#facc15';
      mqCtx.lineWidth = 5;
      mqCtx.strokeRect(3, 3, 250, 58);
      mqCtx.textAlign = 'center';
      mqCtx.fillStyle = '#facc15';
      mqCtx.font = 'bold 26px monospace';
      mqCtx.fillText('🟡 PAC-MAN', 128, 32);
      mqCtx.fillStyle = '#60a5fa';
      mqCtx.font = 'bold 13px monospace';
      mqCtx.fillText('КЛАССИКА 1980 · ARCADE', 128, 52);
      const mqTex = new THREE.CanvasTexture(mqCv);
      const mqFace = new THREE.Mesh(
        new THREE.PlaneGeometry(1.08, 0.27),
        new THREE.MeshBasicMaterial({ map: mqTex })
      );
      mqFace.position.set(0, 2.07, 0.32);

      // Animated live Pac-Man attract screen!
      const scrCv = document.createElement('canvas');
      scrCv.width = 160; scrCv.height = 120;
      const scrCtx = scrCv.getContext('2d');
      const scrTex = new THREE.CanvasTexture(scrCv);
      function drawPacDemo(t) {
        scrCtx.fillStyle = '#02040a';
        scrCtx.fillRect(0, 0, 160, 120);
        scrCtx.strokeStyle = '#3b82f6';
        scrCtx.lineWidth = 3;
        scrCtx.strokeRect(8, 10, 144, 100);
        scrCtx.strokeRect(26, 26, 42, 22);
        scrCtx.strokeRect(92, 26, 42, 22);
        scrCtx.strokeRect(26, 74, 108, 18);
        // Dots along corridor
        const px = ((t * 42) % 140) + 12;
        scrCtx.fillStyle = '#fde68a';
        for (let dx = 18; dx <= 142; dx += 14) {
          if (dx > px + 6) {
            scrCtx.beginPath(); scrCtx.arc(dx, 61, 2.5, 0, Math.PI * 2); scrCtx.fill();
          }
        }
        // Pac-Man
        const m = 0.1 + Math.abs(Math.sin(t * 11)) * 0.6;
        scrCtx.fillStyle = '#facc15';
        scrCtx.beginPath();
        scrCtx.moveTo(px, 61);
        scrCtx.arc(px, 61, 9, m, Math.PI * 2 - m);
        scrCtx.closePath();
        scrCtx.fill();
        // Blinky & Inky chasing
        const gx1 = ((px - 28 + 140) % 140) + 12;
        const gx2 = ((px - 48 + 140) % 140) + 12;
        [ [gx1, '#ef4444'], [gx2, '#38bdf8'] ].forEach(([gx, col]) => {
          scrCtx.fillStyle = col;
          scrCtx.beginPath(); scrCtx.arc(gx, 61, 8, Math.PI, 0);
          scrCtx.lineTo(gx + 8, 69); scrCtx.lineTo(gx - 8, 69); scrCtx.closePath(); scrCtx.fill();
        });
        scrTex.needsUpdate = true;
      }
      drawPacDemo(0);
      const scrFace = new THREE.Mesh(
        new THREE.PlaneGeometry(0.88, 0.64),
        new THREE.MeshBasicMaterial({ map: scrTex })
      );
      scrFace.position.set(0, 1.57, 0.32);

      const sign3d = createArcade3DLightbox({
        arcadeId: 'pacman',
        icon: '🟡',
        title: 'PAC-MAN (1980)',
        subtitle: 'Классический лабиринт · 4 призрака',
        badge: 'ARCADE 1980',
        accentHex: '#facc15',
        secondaryHex: '#93c5fd',
        bgTop: '#08122b',
        bgBot: '#152046',
        pattern: 'maze',
        baseY: 2.24,
      });

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 2.7, 1.5),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(0, 1.35, 0.15);
      hit.userData = { nodeKind: 'arcade', arcadeId: 'pacman' };
      clickableMeshes.push(hit);

      group.add(basePad, halo, lower, upper, trimL, trimR, deck, stick, ball, mqFace, scrFace, sign3d.root, hit);
      group.position.copy(posVec);
      group.rotation.y = rotY;
      scene.add(group);

      let lastDraw = 0;
      function update(simT, dtStep, isNear) {
        sign3d.update(simT, isNear, group);
        halo.material.opacity = isNear ? 0.96 : 0.5;
        halo.scale.setScalar(isNear ? (1.14 + 0.06 * Math.sin(simT * 6)) : 1.0);
        ball.position.x = -0.18 + Math.sin(simT * 3.8) * 0.025;
        if (simT - lastDraw >= 0.14) {
          lastDraw = simT;
          drawPacDemo(simT);
        }
      }
      return { group, halo, el: null, update };
    }

    // Автомат #4: 📝 Морской бой 10×10 (Тетрадь в клетку · ИИ / 2P)
    function createBattleship10Cabinet(posVec, rotY) {
      const group = new THREE.Group();
      const basePad = new THREE.Mesh(
        new THREE.CylinderGeometry(1.18, 1.32, 0.14, 24),
        new THREE.MeshStandardMaterial({ color: 0x0b1629, metalness: 0.55, roughness: 0.42 })
      );
      basePad.position.y = 0.07;
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(1.22, 1.38, 28),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.02;

      const navyMat = new THREE.MeshStandardMaterial({ color: 0x172554, metalness: 0.45, roughness: 0.38 });
      const deskMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.6, roughness: 0.32 });
      const neonBlueMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const redAccentMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });

      const lower = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.08, 0.88), navyMat);
      lower.position.set(0, 0.68, -0.04);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.06, 0.78), navyMat);
      upper.position.set(0, 1.70, -0.08);
      const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.08, 0.06), neonBlueMat);
      trimL.position.set(-0.59, 1.18, 0.38);
      const trimR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.08, 0.06), neonBlueMat);
      trimR.position.set(0.59, 1.18, 0.38);

      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.14, 0.44), deskMat);
      deck.position.set(0, 1.12, 0.44);
      const btnFire = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.06, 16), redAccentMat);
      btnFire.position.set(0.24, 1.21, 0.48);
      const penStick = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.28, 8), neonBlueMat);
      penStick.rotation.z = 0.42;
      penStick.position.set(-0.22, 1.24, 0.48);

      // Animated notebook 10x10 screen
      const scrCv = document.createElement('canvas');
      scrCv.width = 192; scrCv.height = 128;
      const sc = scrCv.getContext('2d');
      const scrTex = new THREE.CanvasTexture(scrCv);
      function drawGridDemo(t) {
        sc.fillStyle = '#f8fafc';
        sc.fillRect(0, 0, 192, 128);
        sc.strokeStyle = '#93c5fd';
        sc.lineWidth = 1;
        for (let x = 8; x < 192; x += 12) { sc.beginPath(); sc.moveTo(x, 0); sc.lineTo(x, 128); sc.stroke(); }
        for (let y = 8; y < 128; y += 12) { sc.beginPath(); sc.moveTo(0, y); sc.lineTo(192, y); sc.stroke(); }
        sc.strokeStyle = '#ef4444';
        sc.lineWidth = 2;
        sc.beginPath(); sc.moveTo(96, 0); sc.lineTo(96, 128); sc.stroke();
        // Left board ships
        sc.fillStyle = '#1d4ed8';
        sc.fillRect(20, 20, 36, 12);
        sc.fillRect(32, 56, 12, 36);
        sc.fillRect(68, 80, 12, 24);
        // Right board animated shots
        const step = Math.floor(t * 2) % 6;
        const hits = [[116, 32], [128, 32], [140, 32], [152, 80], [128, 92], [164, 56]];
        for (let i = 0; i <= step; i++) {
          const [hx, hy] = hits[i];
          if (i < 3) {
            sc.strokeStyle = '#dc2626';
            sc.lineWidth = 2.5;
            sc.beginPath();
            sc.moveTo(hx - 4, hy - 4); sc.lineTo(hx + 4, hy + 4);
            sc.moveTo(hx + 4, hy - 4); sc.lineTo(hx - 4, hy + 4);
            sc.stroke();
          } else {
            sc.fillStyle = '#334155';
            sc.beginPath(); sc.arc(hx, hy, 3, 0, Math.PI * 2); sc.fill();
          }
        }
        scrTex.needsUpdate = true;
      }
      drawGridDemo(0);
      const scrFace = new THREE.Mesh(
        new THREE.PlaneGeometry(0.96, 0.66),
        new THREE.MeshBasicMaterial({ map: scrTex })
      );
      scrFace.position.set(0, 1.62, 0.33);

      const sign3d = createArcade3DLightbox({
        arcadeId: 'battleship10',
        icon: '📝',
        title: 'МОРСКОЙ БОЙ 10×10',
        subtitle: 'Тетрадь в клетку · 2 поля · ИИ / Друг',
        badge: '10×10 · 1P/2P',
        accentHex: '#38bdf8',
        secondaryHex: '#f8fafc',
        bgTop: '#0c1c3d',
        bgBot: '#142c5c',
        pattern: 'notebook',
        baseY: 2.24,
      });

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 2.7, 1.5),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(0, 1.35, 0.15);
      hit.userData = { nodeKind: 'arcade', arcadeId: 'battleship10' };
      clickableMeshes.push(hit);

      group.add(basePad, halo, lower, upper, trimL, trimR, deck, btnFire, penStick, scrFace, sign3d.root, hit);
      group.position.copy(posVec);
      group.rotation.y = rotY;
      scene.add(group);

      let lastDraw = 0;
      function update(simT, dtStep, isNear) {
        sign3d.update(simT, isNear, group);
        halo.material.opacity = isNear ? 0.96 : 0.52;
        halo.scale.setScalar(isNear ? (1.14 + 0.06 * Math.sin(simT * 6)) : 1.0);
        if (simT - lastDraw >= 0.25) {
          lastDraw = simT;
          drawGridDemo(simT);
        }
      }
      return { group, halo, el: null, update };
    }

    // Автомат #5: 🎰 СЛОТЫ 777 («Однорукий бандит» на игровую валюту 🪙)
    function createSlotsCabinet(posVec, rotY) {
      const group = new THREE.Group();
      const basePad = new THREE.Mesh(
        new THREE.CylinderGeometry(1.18, 1.32, 0.14, 24),
        new THREE.MeshStandardMaterial({ color: 0x240914, metalness: 0.58, roughness: 0.4 })
      );
      basePad.position.y = 0.07;
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(1.22, 1.38, 28),
        new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.02;

      const rubyMat = new THREE.MeshStandardMaterial({ color: 0x6d112b, metalness: 0.48, roughness: 0.32 });
      const goldMetalMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.75, roughness: 0.22 });
      const darkDeckMat = new THREE.MeshStandardMaterial({ color: 0x170914, metalness: 0.62, roughness: 0.3 });
      const neonGoldMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
      const redBallMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
      const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.18 });

      const lower = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.08, 0.88), rubyMat);
      lower.position.set(0, 0.68, -0.04);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.06, 0.78), rubyMat);
      upper.position.set(0, 1.72, -0.08);
      const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.08, 0.07), neonGoldMat);
      trimL.position.set(-0.59, 1.18, 0.38);
      const trimR = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.08, 0.07), neonGoldMat);
      trimR.position.set(0.59, 1.18, 0.38);

      // Coin tray at bottom + Spin buttons deck
      const coinTray = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.18, 0.28), goldMetalMat);
      coinTray.position.set(0, 0.36, 0.48);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.14, 0.44), darkDeckMat);
      deck.position.set(0, 1.12, 0.44);
      const btnSpin = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.06, 16), neonGoldMat);
      btnSpin.position.set(0, 1.21, 0.48);

      // Iconic 3D One-Armed Bandit Lever on the right side!
      const leverPivot = new THREE.Group();
      leverPivot.position.set(0.64, 1.26, 0.05);
      const leverHub = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 0.12, 14), goldMetalMat);
      leverHub.rotation.z = Math.PI / 2;
      const leverArm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.68, 10), chromeMat);
      leverArm.position.set(0.11, 0.32, 0);
      const leverKnob = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 14), redBallMat);
      leverKnob.position.set(0.11, 0.68, 0);
      leverPivot.add(leverHub, leverArm, leverKnob);

      // Live spinning 777 reels preview screen
      const scrCv = document.createElement('canvas');
      scrCv.width = 192; scrCv.height = 128;
      const sc = scrCv.getContext('2d');
      const scrTex = new THREE.CanvasTexture(scrCv);
      const demoSyms = ['7', '💎', '🍒', '🔔', '🍀', '⭐'];
      function drawSlotsDemo(t) {
        sc.fillStyle = '#14061c';
        sc.fillRect(0, 0, 192, 128);
        sc.strokeStyle = '#facc15';
        sc.lineWidth = 4;
        sc.strokeRect(4, 4, 184, 120);
        const colW = 58;
        for (let c = 0; c < 3; c++) {
          const rx = 9 + c * colW;
          sc.fillStyle = '#240f36';
          sc.fillRect(rx, 14, 52, 100);
          sc.strokeStyle = '#eab308';
          sc.lineWidth = 2;
          sc.strokeRect(rx, 14, 52, 100);
          const idx = Math.floor(t * (3.2 + c * 0.9) + c * 2) % demoSyms.length;
          const sym = (Math.floor(t * 0.6) % 3 === 0) ? '7' : demoSyms[idx];
          sc.textAlign = 'center';
          sc.textBaseline = 'middle';
          if (sym === '7') {
            sc.fillStyle = '#ef4444';
            sc.font = '900 44px sans-serif';
            sc.fillText('7', rx + 26, 66);
            sc.strokeStyle = '#fde047';
            sc.lineWidth = 2;
            sc.strokeText('7', rx + 26, 66);
          } else {
            sc.font = '32px sans-serif';
            sc.fillText(sym, rx + 26, 66);
          }
        }
        // Center payline
        sc.strokeStyle = 'rgba(250, 204, 21, 0.72)';
        sc.lineWidth = 2;
        sc.beginPath(); sc.moveTo(8, 64); sc.lineTo(184, 64); sc.stroke();
        scrTex.needsUpdate = true;
      }
      drawSlotsDemo(0);
      const scrFace = new THREE.Mesh(
        new THREE.PlaneGeometry(0.96, 0.66),
        new THREE.MeshBasicMaterial({ map: scrTex })
      );
      scrFace.position.set(0, 1.66, 0.33);

      const sign3d = createArcade3DLightbox({
        arcadeId: 'slots',
        icon: '🎰',
        title: 'СЛОТЫ 777',
        subtitle: '5 линий · Фриспины ×2 · Джекпот ×50',
        badge: 'CASINO · 🪙',
        accentHex: '#facc15',
        secondaryHex: '#fb7185',
        bgTop: '#240819',
        bgBot: '#421029',
        pattern: 'slots',
        baseY: 2.26,
      });

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(1.75, 2.7, 1.5),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(0, 1.35, 0.15);
      hit.userData = { nodeKind: 'arcade', arcadeId: 'slots' };
      clickableMeshes.push(hit);

      group.add(basePad, halo, lower, upper, trimL, trimR, coinTray, deck, btnSpin, leverPivot, scrFace, sign3d.root, hit);
      group.position.copy(posVec);
      group.rotation.y = rotY;
      scene.add(group);

      let lastDraw = 0;
      function update(simT, dtStep, isNear) {
        sign3d.update(simT, isNear, group);
        // Periodic pull animation on the 3D lever
        const pullWave = Math.max(0, Math.sin(simT * 1.45) - 0.55) / 0.45;
        leverPivot.rotation.x = pullWave * 1.05;
        halo.material.opacity = isNear ? 0.98 : 0.56;
        halo.scale.setScalar(isNear ? (1.14 + 0.06 * Math.sin(simT * 6)) : 1.0);
        if (simT - lastDraw >= 0.16) {
          lastDraw = simT;
          drawSlotsDemo(simT);
        }
      }
      return { group, halo, el: null, update };
    }

    // Автомат #6: 🎡 РУЛЕТКА VIP (European Roulette на игровую валюту 🪙)
    function createRouletteCabinet(posVec, rotY) {
      const group = new THREE.Group();
      const basePad = new THREE.Mesh(
        new THREE.CylinderGeometry(1.24, 1.38, 0.14, 24),
        new THREE.MeshStandardMaterial({ color: 0x062118, metalness: 0.52, roughness: 0.42 })
      );
      basePad.position.y = 0.07;
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(1.28, 1.44, 28),
        new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.02;

      const emeraldMat = new THREE.MeshStandardMaterial({ color: 0x064e3b, metalness: 0.35, roughness: 0.48 });
      const mahoganyMat = new THREE.MeshStandardMaterial({ color: 0x451a03, metalness: 0.42, roughness: 0.38 });
      const goldTrimMat3 = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
      const emeraldGlowMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });

      const lower = new THREE.Mesh(new THREE.BoxGeometry(1.28, 1.02, 0.94), mahoganyMat);
      lower.position.set(0, 0.65, -0.02);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(1.24, 1.04, 0.72), emeraldMat);
      upper.position.set(0, 1.66, -0.14);
      const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.055, 2.04, 0.06), goldTrimMat3);
      trimL.position.set(-0.62, 1.16, 0.38);
      const trimR = new THREE.Mesh(new THREE.BoxGeometry(0.055, 2.04, 0.06), goldTrimMat3);
      trimR.position.set(0.62, 1.16, 0.38);

      // Slanted Casino Console with REAL Spinning 3D Roulette Wheel + Ivory Ball!
      const tableDeck = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.14, 0.68), emeraldMat);
      tableDeck.position.set(0, 1.14, 0.38);
      const tableRim = new THREE.Mesh(new THREE.BoxGeometry(1.30, 0.04, 0.72), goldTrimMat3);
      tableRim.position.set(0, 1.21, 0.38);

      const wheelCv = document.createElement('canvas');
      wheelCv.width = 256; wheelCv.height = 256;
      const wc = wheelCv.getContext('2d');
      wc.fillStyle = '#451a03';
      wc.beginPath(); wc.arc(128, 128, 126, 0, Math.PI * 2); wc.fill();
      for (let i = 0; i < 37; i++) {
        const a0 = (i / 37) * Math.PI * 2;
        const a1 = ((i + 1) / 37) * Math.PI * 2;
        wc.beginPath(); wc.moveTo(128, 128); wc.arc(128, 128, 114, a0, a1); wc.closePath();
        wc.fillStyle = i === 0 ? '#16a34a' : (i % 2 === 0 ? '#dc2626' : '#111827');
        wc.fill();
        wc.strokeStyle = '#facc15';
        wc.lineWidth = 1.5;
        wc.stroke();
      }
      wc.fillStyle = '#064e3b';
      wc.beginPath(); wc.arc(128, 128, 56, 0, Math.PI * 2); wc.fill();
      wc.strokeStyle = '#fde047';
      wc.lineWidth = 4;
      wc.beginPath(); wc.moveTo(96, 128); wc.lineTo(160, 128); wc.moveTo(128, 96); wc.lineTo(128, 160); wc.stroke();
      const wheelTex = new THREE.CanvasTexture(wheelCv);

      const wheelPivot = new THREE.Group();
      wheelPivot.position.set(0, 1.25, 0.42);
      const wheelDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.34, 0.06, 28),
        [mahoganyMat, new THREE.MeshBasicMaterial({ map: wheelTex }), mahoganyMat]
      );
      const turret = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.14, 12), goldTrimMat3);
      turret.position.y = 0.08;
      wheelPivot.add(wheelDisc, turret);

      const ballOrbit = new THREE.Group();
      ballOrbit.position.set(0, 1.29, 0.42);
      const ballMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.035, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      ballMesh.position.set(0.25, 0, 0);
      ballOrbit.add(ballMesh);

      // Live digital history board screen above wheel
      const scrCv = document.createElement('canvas');
      scrCv.width = 192; scrCv.height = 112;
      const sc = scrCv.getContext('2d');
      const scrTex = new THREE.CanvasTexture(scrCv);
      const sampleHist = [0, 32, 15, 19, 4, 21, 7, 28, 17, 36];
      function drawRouletteBoard(t) {
        sc.fillStyle = '#051f16';
        sc.fillRect(0, 0, 192, 112);
        sc.strokeStyle = '#facc15';
        sc.lineWidth = 3;
        sc.strokeRect(3, 3, 186, 106);
        sc.textAlign = 'center';
        sc.fillStyle = '#fde047';
        sc.font = 'bold 14px monospace';
        sc.fillText('EUROPEAN ROULETTE', 96, 22);
        const shift = Math.floor(t * 0.8) % sampleHist.length;
        for (let i = 0; i < 5; i++) {
          const n = sampleHist[(shift + i) % sampleHist.length];
          const bx = 22 + i * 36;
          sc.fillStyle = n === 0 ? '#16a34a' : (n % 2 === 1 ? '#dc2626' : '#18181b');
          sc.fillRect(bx - 13, 38, 26, 26);
          sc.strokeStyle = i === 0 ? '#fde047' : '#64748b';
          sc.lineWidth = 2;
          sc.strokeRect(bx - 13, 38, 26, 26);
          sc.fillStyle = '#ffffff';
          sc.font = 'bold 14px monospace';
          sc.fillText(String(n), bx, 56);
        }
        sc.fillStyle = '#86efac';
        sc.font = 'bold 12px monospace';
        sc.fillText('×2 ЦВЕТ · ×3 ДЮЖИНА · ×36', 96, 92);
        scrTex.needsUpdate = true;
      }
      drawRouletteBoard(0);
      const scrFace = new THREE.Mesh(
        new THREE.PlaneGeometry(0.96, 0.56),
        new THREE.MeshBasicMaterial({ map: scrTex })
      );
      scrFace.position.set(0, 1.72, 0.23);

      const sign3d = createArcade3DLightbox({
        arcadeId: 'roulette',
        icon: '🎡',
        title: 'РУЛЕТКА VIP',
        subtitle: 'Красное · Чёрное · Дюжины · Зеро ×36',
        badge: 'VIP · 🪙',
        accentHex: '#10b981',
        secondaryHex: '#fde047',
        bgTop: '#052419',
        bgBot: '#0b422e',
        pattern: 'roulette',
        baseY: 2.24,
      });

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(1.75, 2.7, 1.6),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(0, 1.35, 0.15);
      hit.userData = { nodeKind: 'arcade', arcadeId: 'roulette' };
      clickableMeshes.push(hit);

      group.add(basePad, halo, lower, upper, trimL, trimR, tableDeck, tableRim, wheelPivot, ballOrbit, scrFace, sign3d.root, hit);
      group.position.copy(posVec);
      group.rotation.y = rotY;
      scene.add(group);

      let lastDraw = 0;
      function update(simT, dtStep, isNear) {
        sign3d.update(simT, isNear, group);
        wheelPivot.rotation.y += dtStep * 1.35;
        ballOrbit.rotation.y -= dtStep * 3.4;
        halo.material.opacity = isNear ? 0.98 : 0.56;
        halo.scale.setScalar(isNear ? (1.14 + 0.06 * Math.sin(simT * 6)) : 1.0);
        if (simT - lastDraw >= 0.4) {
          lastDraw = simT;
          drawRouletteBoard(simT);
        }
      }
      return { group, halo, el: null, update };
    }

    const landPlotsList = [];
    const upperTierPlatforms = new Map();
    let elevPlatformGroup = null;
    let hubOuterRingMat = null;
    let hubElevLabelEl = null;
    let hubElevPos = null;
    let hubElevRing = null;

    function buildMineHubAndRays() {
      const hubGroup = new THREE.Group();
      const darkFloorMat = new THREE.MeshStandardMaterial({ color: 0x0e1320, metalness: 0.42, roughness: 0.62 });
      const avenueRoadMat = new THREE.MeshStandardMaterial({ color: 0x131926, metalness: 0.35, roughness: 0.7 });
      const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x161c2c, metalness: 0.68, roughness: 0.34 });
      const goldTrimMat = new THREE.MeshBasicMaterial({ color: 0xf0c475 });
      const tealTrimMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
      const pinkTrimMat = new THREE.MeshBasicMaterial({ color: 0xf472b6 });
      const greenTrimMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });

      // 1. Главная круглая площадь 3D MINE HUB (R = 18 м)
      const plazaDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(HUB_R, HUB_R + 0.5, 0.14, 56),
        darkFloorMat
      );
      plazaDisc.position.set(HUB_CENTER.x, -0.29, HUB_CENTER.z);
      hubGroup.add(plazaDisc);

      // Неоновый внешний контур площади (меняет оттенок при переходе на ярусы!)
      hubOuterRingMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf, side: THREE.DoubleSide, transparent: true, opacity: 0.68 });
      const outerRing = new THREE.Mesh(
        new THREE.RingGeometry(HUB_R - 0.24, HUB_R + 0.06, 64),
        hubOuterRingMat
      );
      outerRing.rotation.x = -Math.PI / 2;
      outerRing.position.set(HUB_CENTER.x, -0.21, HUB_CENTER.z);
      hubGroup.add(outerRing);

      // Вертикальная неоновая шахта-лифт в центре Главной Площади (уходит вверх и вниз сквозь все ярусы!)
      const shaftRailsMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.42 });
      const shaftHeight = (MARKET_MAX_FLOOR - MARKET_MIN_FLOOR + 2) * MARKET_FLOOR_H;
      const shaftRailGeo = new THREE.CylinderGeometry(0.035, 0.035, shaftHeight, 8);
      for (let ri = 0; ri < 4; ri++) {
        const a = (ri * Math.PI) / 2 + Math.PI / 4;
        const rail = new THREE.Mesh(shaftRailGeo, shaftRailsMat);
        rail.position.set(HUB_CENTER.x + Math.cos(a) * 3.15, 0, HUB_CENTER.z + Math.sin(a) * 3.15);
        hubGroup.add(rail);
      }

      // Движущаяся 3D-платформа лифта (едет реально вверх/вниз вместе с игроком!)
      elevPlatformGroup = new THREE.Group();
      elevPlatformGroup.position.set(HUB_CENTER.x, 0, HUB_CENTER.z);
      const centerRing = new THREE.Mesh(
        new THREE.RingGeometry(2.6, 3.05, 48),
        new THREE.MeshBasicMaterial({ color: 0xf0c475, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      centerRing.rotation.x = -Math.PI / 2;
      centerRing.position.set(0, -0.20, 0);
      hubElevRing = centerRing;
      const centerPad = new THREE.Mesh(
        new THREE.CylinderGeometry(2.55, 2.75, 0.12, 40),
        new THREE.MeshStandardMaterial({ color: 0x13263a, metalness: 0.6, roughness: 0.35 })
      );
      centerPad.position.set(0, -0.24, 0);
      const centerElevHit = new THREE.Mesh(
        new THREE.CylinderGeometry(2.8, 2.8, 1.4, 24),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      centerElevHit.position.set(0, 0.5, 0);
      centerElevHit.userData = { nodeKind: 'market_elevator', openPicker: true, label: '🧊 Центральный Лифт Ярусов' };
      clickableMeshes.push(centerElevHit);
      elevPlatformGroup.add(centerPad, centerRing, centerElevHit);
      scene.add(elevPlatformGroup);

      // Функция ленивой постройки отдельной парящей 3D-платформы-яруса на реальной высоте fl * MARKET_FLOOR_H!
      function ensureUpperTierPlatform(fl) {
        if (fl === 0 || upperTierPlatforms.has(fl)) return;
        const tierY = fl * MARKET_FLOOR_H;
        const isUp = fl > 0;
        const tMeta = getTierMeta(fl);
        const accentHex = tMeta.accent;
        const accentCss = tMeta.hex;
        const tg = new THREE.Group();
        tg.position.set(HUB_CENTER.x, tierY, HUB_CENTER.z);

        // Полупрозрачный стеклянно-неоновый кольцевой пол (сквозь него видно Ярус 0 и отдаляющиеся дороги внизу!)
        const glassColor = fl === 1 ? 0x1c1914 : (isUp ? 0x0f1f38 : 0x26160f);
        const glassFloor = new THREE.Mesh(
          new THREE.RingGeometry(3.25, HUB_R - 0.6, 56),
          new THREE.MeshStandardMaterial({
            color: glassColor,
            metalness: 0.4,
            roughness: 0.3,
            transparent: true,
            opacity: fl === 1 ? 0.64 : 0.56,
            side: THREE.DoubleSide,
          })
        );
        glassFloor.rotation.x = -Math.PI / 2;
        glassFloor.position.y = -0.24;
        const outerRim = new THREE.Mesh(
          new THREE.RingGeometry(HUB_R - 0.85, HUB_R - 0.55, 56),
          new THREE.MeshBasicMaterial({ color: accentHex, side: THREE.DoubleSide, transparent: true, opacity: 0.86 })
        );
        outerRim.rotation.x = -Math.PI / 2;
        outerRim.position.y = -0.21;
        const innerRim = new THREE.Mesh(
          new THREE.RingGeometry(3.15, 3.38, 44),
          new THREE.MeshBasicMaterial({ color: 0xf0c475, side: THREE.DoubleSide, transparent: true, opacity: 0.82 })
        );
        innerRim.rotation.x = -Math.PI / 2;
        innerRim.position.y = -0.21;
        tg.add(glassFloor, outerRim, innerRim);

        // Парящие балконы-лучи на этом ярусе (на Ярусе +1 луч Рынка превращается в полноценную локацию «🎨 Ярмарка Мастеров»!)
        const balconyAngles = fl === 1
          ? [ARCADE_RAY_ANGLE, PLOTS_RAY_ANGLE, MARKET_ANGLE + Math.PI]
          : [MARKET_ANGLE, ARCADE_RAY_ANGLE, PLOTS_RAY_ANGLE, MARKET_ANGLE + Math.PI];
        balconyAngles.forEach((ang) => {
          const arm = new THREE.Group();
          arm.rotation.y = ang;
          const deck = new THREE.Mesh(
            new THREE.PlaneGeometry(5.6, 13.0),
            new THREE.MeshStandardMaterial({
              color: glassColor,
              transparent: true,
              opacity: 0.58,
              side: THREE.DoubleSide,
            })
          );
          deck.rotation.x = -Math.PI / 2;
          deck.position.set(0, -0.23, HUB_R + 5.8);
          const edge = new THREE.LineSegments(
            new THREE.EdgesGeometry(new THREE.BoxGeometry(5.65, 0.08, 13.0)),
            new THREE.LineBasicMaterial({ color: accentHex, transparent: true, opacity: 0.65 })
          );
          edge.position.set(0, -0.22, HUB_R + 5.8);
          arm.add(deck, edge);
          tg.add(arm);
        });

        // 🎨 ЯРУС +1 · НОВАЯ ЛОКАЦИЯ «ЯРМАРКА МАСТЕРОВ» (дорога, входная арка с вывеской, 10 расширяемых мастерских-ячеек + проспект вдаль)
        if (fl === 1) {
          const fairPivot = new THREE.Group();
          fairPivot.rotation.y = MARKET_ANGLE;
          const fairG = new THREE.Group();
          fairG.position.set(0, -0.22, HUB_R);
          fairPivot.add(fairG);

          const amberTrimMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
          const warmGoldMat = new THREE.MeshBasicMaterial({ color: 0xfde68a });
          const fairGlassDeckMat = new THREE.MeshStandardMaterial({
            color: 0x161412,
            metalness: 0.38,
            roughness: 0.42,
            transparent: true,
            opacity: 0.82,
            side: THREE.DoubleSide,
          });
          const fairRoadMat = new THREE.MeshStandardMaterial({
            color: 0x1f1b16,
            metalness: 0.35,
            roughness: 0.55,
            transparent: true,
            opacity: 0.92,
            side: THREE.DoubleSide,
          });

          const addFairTrim = (x1, z1, x2, z2, mat, w = 0.12, h = 0.035, y = 0.018) => {
            const dx = x2 - x1;
            const dz = z2 - z1;
            const segLen = Math.hypot(dx, dz);
            if (segLen < 0.01) return;
            const seg = new THREE.Mesh(new THREE.BoxGeometry(w, h, segLen), mat);
            seg.position.set((x1 + x2) * 0.5, y, (z1 + z2) * 0.5);
            seg.rotation.y = Math.atan2(dx, dz);
            fairG.add(seg);
          };

          // 1. Просторное полупрозрачное полотно квартала Ярмарки Мастеров (раструб 14.4 м -> 28 м, длина 84 м)
          const fairShape = new THREE.Shape();
          fairShape.moveTo(-7.2, 1.0);
          fairShape.lineTo(-CRAFTS_HALF_W, -6.0);
          fairShape.lineTo(-CRAFTS_HALF_W, -CRAFTS_ZONE_LEN);
          fairShape.lineTo(CRAFTS_HALF_W, -CRAFTS_ZONE_LEN);
          fairShape.lineTo(CRAFTS_HALF_W, -6.0);
          fairShape.lineTo(7.2, 1.0);
          fairShape.closePath();
          const fairDeck = new THREE.Mesh(new THREE.ShapeGeometry(fairShape), fairGlassDeckMat);
          fairDeck.rotation.x = -Math.PI / 2;
          fairDeck.position.set(0, 0.002, 0);
          fairG.add(fairDeck);

          // Тёплый янтарный внешний бордюр квартала
          [-1, 1].forEach((side) => {
            addFairTrim(side * 7.2, -0.8, side * (CRAFTS_HALF_W - 0.06), 6.0, amberTrimMat);
            addFairTrim(side * (CRAFTS_HALF_W - 0.06), 6.0, side * (CRAFTS_HALF_W - 0.06), CRAFTS_ZONE_LEN, amberTrimMat);
            addFairTrim(side * (CRAFTS_HALF_W - 0.06), CRAFTS_ZONE_LEN, side * 5.04, CRAFTS_ZONE_LEN, amberTrimMat);
          });

          // 2. Продолжение дороги вдаль за кварталом мастеров (обочины 10.2 м до обзорной площадки 148 м)
          const fExtStart = CRAFTS_ZONE_LEN;
          const fExtEnd = CRAFTS_PLAZA_Z - CRAFTS_PLAZA_R + 2.5;
          const fExtLen = fExtEnd - fExtStart;
          const fExtDeck = new THREE.Mesh(new THREE.PlaneGeometry(10.2, fExtLen), fairGlassDeckMat);
          fExtDeck.rotation.x = -Math.PI / 2;
          fExtDeck.position.set(0, 0.002, fExtStart + fExtLen * 0.5);
          fairG.add(fExtDeck);
          [-5.04, 5.04].forEach((ox) => {
            addFairTrim(ox, fExtStart, ox, CRAFTS_PLAZA_Z - CRAFTS_PLAZA_R + 1.4, amberTrimMat);
          });

          // 3. Широкая центральная дорога (6.8 м) с золотыми бордюрами и пунктирной разметкой
          const fRoadEnd = CRAFTS_PLAZA_Z - CRAFTS_PLAZA_R + 3.0;
          const fRoadLen = fRoadEnd + 1.0;
          const fRoad = new THREE.Mesh(new THREE.PlaneGeometry(6.8, fRoadLen), fairRoadMat);
          fRoad.rotation.x = -Math.PI / 2;
          fRoad.position.set(0, 0.007, -1.0 + fRoadLen * 0.5);
          fairG.add(fRoad);
          [-3.45, 3.45].forEach((cx) => {
            addFairTrim(cx, -0.5, cx, CRAFTS_PLAZA_Z - CRAFTS_PLAZA_R + 1.2, warmGoldMat, 0.09, 0.025, 0.014);
          });
          const fDashGeo = new THREE.PlaneGeometry(0.14, 2.8);
          const fDashMat = new THREE.MeshBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.52 });
          for (let dz = 6.5; dz <= CRAFTS_PLAZA_Z - CRAFTS_PLAZA_R - 2.0; dz += 6.5) {
            const dash = new THREE.Mesh(fDashGeo, fDashMat);
            dash.rotation.x = -Math.PI / 2;
            dash.position.set(0, 0.012, dz);
            fairG.add(dash);
          }

          // 4. Парящая обзорная ротонда-площадка в конце дороги (rz = 156 м, R = 10 м) + дорога в небо-горизонт
          const fPlaza = new THREE.Mesh(
            new THREE.CylinderGeometry(CRAFTS_PLAZA_R, CRAFTS_PLAZA_R + 0.4, 0.08, 44),
            fairGlassDeckMat
          );
          fPlaza.position.set(0, -0.035, CRAFTS_PLAZA_Z);
          const fPlazaInner = new THREE.Mesh(new THREE.CircleGeometry(CRAFTS_PLAZA_R - 1.1, 44), fairRoadMat);
          fPlazaInner.rotation.x = -Math.PI / 2;
          fPlazaInner.position.set(0, 0.008, CRAFTS_PLAZA_Z);
          const fPlazaRing1 = new THREE.Mesh(
            new THREE.RingGeometry(CRAFTS_PLAZA_R - 0.28, CRAFTS_PLAZA_R, 48),
            new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
          );
          fPlazaRing1.rotation.x = -Math.PI / 2;
          fPlazaRing1.position.set(0, 0.016, CRAFTS_PLAZA_Z);
          const fPlazaRing2 = new THREE.Mesh(
            new THREE.RingGeometry(3.0, 3.22, 40),
            new THREE.MeshBasicMaterial({ color: 0x2dd4bf, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
          );
          fPlazaRing2.rotation.x = -Math.PI / 2;
          fPlazaRing2.position.set(0, 0.016, CRAFTS_PLAZA_Z);
          fairG.add(fPlaza, fPlazaInner, fPlazaRing1, fPlazaRing2);

          // Визуальное продолжение небесной дороги дальше в горизонт (бесконечная 3D-матрица!)
          const fHorStart = CRAFTS_PLAZA_Z + CRAFTS_PLAZA_R - 1.2;
          const fHorLen = 68.0;
          const fHorDeck = new THREE.Mesh(new THREE.PlaneGeometry(10.2, fHorLen), fairGlassDeckMat);
          fHorDeck.rotation.x = -Math.PI / 2;
          fHorDeck.position.set(0, 0.002, fHorStart + fHorLen * 0.5);
          const fHorRoad = new THREE.Mesh(new THREE.PlaneGeometry(6.8, fHorLen), fairRoadMat);
          fHorRoad.rotation.x = -Math.PI / 2;
          fHorRoad.position.set(0, 0.007, fHorStart + fHorLen * 0.5);
          fairG.add(fHorDeck, fHorRoad);
          [-3.45, 3.45].forEach((cx) => {
            addFairTrim(cx, fHorStart + 0.8, cx, fHorStart + fHorLen, warmGoldMat, 0.09, 0.025, 0.014);
          });
          [-5.04, 5.04].forEach((ox) => {
            addFairTrim(ox, fHorStart + 0.8, ox, fHorStart + fHorLen, amberTrimMat);
          });
          for (let dz = fHorStart + 4.5; dz < fHorStart + fHorLen - 3.0; dz += 6.5) {
            const dash = new THREE.Mesh(fDashGeo, fDashMat);
            dash.rotation.x = -Math.PI / 2;
            dash.position.set(0, 0.012, dz);
            fairG.add(dash);
          }

          // Придорожные неоновые пилоны-фонари вдоль дальней аллеи
          const fPylonGeo = new THREE.BoxGeometry(0.22, 3.3, 0.22);
          const fStripGeo = new THREE.BoxGeometry(0.06, 2.8, 0.26);
          [96, 112, 128, 144, 178, 198].forEach((pz, idx) => {
            const sMat = idx % 2 === 0 ? amberTrimMat : tealTrimMat;
            [-4.6, 4.6].forEach((px) => {
              const post = new THREE.Mesh(fPylonGeo, darkMetalMat);
              post.position.set(px, 1.65, pz);
              const strip = new THREE.Mesh(fStripGeo, sMat);
              strip.position.set(px + (px < 0 ? 0.11 : -0.11), 1.7, pz);
              fairG.add(post, strip);
            });
          });

          // 5. Входная арка с вывеской «🎨 ЯРМАРКА МАСТЕРОВ · НОВАЯ ЛОКАЦИЯ» + дальняя арка роста матрицы
          const fairArch = createRayArch('🎨 ЯРМАРКА МАСТЕРОВ', 'ЯРУС +1 · НОВАЯ ЛОКАЦИЯ · РУЧНАЯ РАБОТА · АВТОРСКИЕ ИЗДЕЛИЯ', '#f59e0b', 12.2);
          fairArch.position.set(0, 0, 2.8);
          fairG.add(fairArch);

          const fairFarArch = createRayArch('✨ АЛЛЕЯ МАСТЕРОВ · ЗОНА РОСТА', 'НОВЫЕ ЯЧЕЙКИ ДОБАВЛЯЮТСЯ ПРИ СОЗДАНИИ ЛОКАЦИЙ', '#fde68a', 10.0);
          fairFarArch.position.set(0, 0, CRAFTS_ZONE_LEN - 0.6);
          fairG.add(fairFarArch);

          // 6. Ремесленные ячейки-мастерские (динамический генератор: стартуем с 10, можно достраивать новые ячейки при создании локаций!)
          const fairCellFrameGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(8.0, 0.07, 9.0));
          const fairCellEdgeMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.78 });
          const fairPadGeo = new THREE.CylinderGeometry(1.35, 1.52, 0.12, 24);
          const fairPadMat = new THREE.MeshStandardMaterial({ color: 0x241d15, metalness: 0.48, roughness: 0.45 });
          const fairRingGeo = new THREE.RingGeometry(1.42, 1.6, 26);
          const fairRingMat = new THREE.MeshBasicMaterial({ color: 0xfde68a, side: THREE.DoubleSide, transparent: true, opacity: 0.62 });
          const fairCornerPostGeo = new THREE.CylinderGeometry(0.055, 0.07, 0.72, 8);
          const fairCornerCapGeo = new THREE.SphereGeometry(0.11, 10, 10);
          const fairPoleGeo = new THREE.CylinderGeometry(0.05, 0.06, 0.98, 8);
          const fairBoardGeo = new THREE.PlaneGeometry(2.15, 1.12);
          const fairCellsGroup = new THREE.Group();
          fairG.add(fairCellsGroup);
          const renderedFairCells = new Set();

          function ensureCraftsFairCells(targetCount = 10, customNamesMap = null) {
            const total = Math.max(10, Math.round(Number(targetCount) || 10));
            for (let idx = 1; idx <= total; idx++) {
              if (renderedFairCells.has(idx)) continue;
              renderedFairCells.add(idx);
              const pairIdx = Math.floor((idx - 1) / 2);
              const isLeft = idx % 2 === 1;
              const rx = isLeft ? -8.8 : 8.8;
              const rz = 14.0 + pairIdx * 13.0;

              const frame = new THREE.LineSegments(fairCellFrameGeo, fairCellEdgeMat);
              frame.position.set(rx, 0.045, rz);
              fairCellsGroup.add(frame);

              // 4 угловых тёплых фонарика-вешки мастерской
              [[-3.85, -4.35], [3.85, -4.35], [-3.85, 4.35], [3.85, 4.35]].forEach(([bx, bz]) => {
                const post = new THREE.Mesh(fairCornerPostGeo, darkMetalMat);
                post.position.set(rx + bx, 0.36, rz + bz);
                const cap = new THREE.Mesh(fairCornerCapGeo, amberTrimMat);
                cap.position.set(rx + bx, 0.76, rz + bz);
                fairCellsGroup.add(post, cap);
              });

              const pad = new THREE.Mesh(fairPadGeo, fairPadMat);
              pad.position.set(rx, 0.06, rz);
              const ring = new THREE.Mesh(fairRingGeo, fairRingMat);
              ring.rotation.x = -Math.PI / 2;
              ring.position.set(rx, 0.025, rz);
              fairCellsGroup.add(pad, ring);

              const customTitle = customNamesMap && customNamesMap[idx] ? String(customNamesMap[idx]) : `МАСТЕРСКАЯ #${idx}`;
              const cv = document.createElement('canvas');
              cv.width = 280; cv.height = 144;
              const c = cv.getContext('2d');
              c.fillStyle = 'rgba(26, 18, 10, 0.92)';
              c.fillRect(0, 0, 280, 144);
              c.strokeStyle = '#f59e0b';
              c.lineWidth = 4;
              c.strokeRect(5, 5, 270, 134);
              c.textAlign = 'center';
              c.fillStyle = '#fef3c7';
              c.font = 'bold 21px monospace';
              c.fillText(`🎨 ${customTitle.slice(0, 18)}`, 140, 42);
              c.fillStyle = '#f59e0b';
              c.font = 'bold 14px monospace';
              c.fillText('ЯРМАРКА МАСТЕРОВ · ЯРУС +1', 140, 74);
              c.fillStyle = '#cbd5e1';
              c.font = '14px sans-serif';
              c.fillText('Свободная ячейка под локацию', 140, 106);
              const tx = new THREE.CanvasTexture(cv);
              const board = new THREE.Mesh(
                fairBoardGeo,
                new THREE.MeshBasicMaterial({ map: tx, side: THREE.DoubleSide })
              );
              const edgeX = isLeft ? rx + 3.4 : rx - 3.4;
              board.position.set(edgeX, 1.4, rz);
              board.rotation.y = isLeft ? Math.PI / 2 : -Math.PI / 2;
              const pole = new THREE.Mesh(fairPoleGeo, darkMetalMat);
              pole.position.set(edgeX, 0.49, rz);
              fairCellsGroup.add(pole, board);
            }
          }
          ensureCraftsFairCells(10);
          hubGroup.userData.ensureCraftsFairCells = ensureCraftsFairCells;
          tg.add(fairPivot);
        }

        // Табличка номера и названия яруса у края шахты лифта
        const cv = document.createElement('canvas');
        cv.width = 360; cv.height = 104;
        const c = cv.getContext('2d');
        c.fillStyle = 'rgba(12, 16, 26, 0.92)';
        c.fillRect(0, 0, 360, 104);
        c.strokeStyle = accentCss;
        c.lineWidth = 4;
        c.strokeRect(4, 4, 352, 96);
        c.textAlign = 'center';
        c.fillStyle = '#fef3c7';
        c.font = 'bold 24px monospace';
        c.fillText(`${tMeta.icon} ЯРУС ${fl > 0 ? `+${fl}` : fl} · ${tMeta.title}`.slice(0, 26), 180, 44);
        c.fillStyle = accentCss;
        c.font = 'bold 14px monospace';
        c.fillText(tMeta.sub.slice(0, 34), 180, 78);
        const tx = new THREE.CanvasTexture(cv);
        const sign = new THREE.Mesh(
          new THREE.PlaneGeometry(3.0, 0.86),
          new THREE.MeshBasicMaterial({ map: tx, side: THREE.DoubleSide })
        );
        sign.position.set(Math.sin(MARKET_ANGLE) * 4.4, 1.58, Math.cos(MARKET_ANGLE) * 4.4);
        sign.rotation.y = MARKET_ANGLE + Math.PI;
        tg.add(sign);

        scene.add(tg);
        upperTierPlatforms.set(fl, tg);
      }
      // Заранее строим ближайшие ярусы (-1, +1, +2), чтобы в небе и под землёй сразу была видна вертикальная архитектура!
      ensureUpperTierPlatform(-1);
      ensureUpperTierPlatform(1);
      ensureUpperTierPlatform(2);

      hubElevPos = new THREE.Vector3(HUB_CENTER.x, -0.22, HUB_CENTER.z);
      hubElevLabelEl = document.createElement('div');
      hubElevLabelEl.className = 'b3d-label';
      hubElevLabelEl.style.borderColor = 'rgba(240, 196, 117, 0.82)';
      hubElevLabelEl.innerHTML =
        `<div class="b3d-l-top"><span class="b3d-dot" style="background:#f0c475"></span><span class="b3d-l-title">🧊 Лифт · Ярус 0</span></div>` +
        `<div class="b3d-l-sub">Встань в круг — переход вверх/вниз</div>`;
      hubElevLabelEl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        haptic('medium');
        onElevatorOpen(walkState.marketFloor || 0);
      });
      labelsLayer.appendChild(hubElevLabelEl);
      hubGroup.userData.ensureUpperTierPlatform = ensureUpperTierPlatform;

      // 2. Огромный полукруглый постамент / площадка под будущий Главный Общий Экран (задняя дуга напротив Рынка)
      const screenBackAngle = MARKET_ANGLE + Math.PI;
      const stageArcSpan = Math.PI * 0.62; // ~112° огромная полукруглая дуга
      const stageGroup = new THREE.Group();
      stageGroup.position.set(HUB_CENTER.x, -0.22, HUB_CENTER.z);
      stageGroup.rotation.y = screenBackAngle;

      // Ступенчатый полукруглый постамент (2 яруса)
      const step1 = new THREE.Mesh(
        new THREE.RingGeometry(11.6, 17.2, 40, 1, -stageArcSpan / 2 + Math.PI / 2, stageArcSpan),
        new THREE.MeshStandardMaterial({ color: 0x141d2e, metalness: 0.5, roughness: 0.45, side: THREE.DoubleSide })
      );
      step1.rotation.x = -Math.PI / 2;
      step1.position.y = 0.04;
      const step2 = new THREE.Mesh(
        new THREE.RingGeometry(13.2, 16.8, 40, 1, -stageArcSpan / 2 + Math.PI / 2, stageArcSpan),
        new THREE.MeshStandardMaterial({ color: 0x1a263b, metalness: 0.55, roughness: 0.4, side: THREE.DoubleSide })
      );
      step2.rotation.x = -Math.PI / 2;
      step2.position.y = 0.12;
      // Неоновая полукруглая дуга-контур под будущий огромный общий экран
      const arcGlowInner = new THREE.Mesh(
        new THREE.RingGeometry(11.55, 11.75, 44, 1, -stageArcSpan / 2 + Math.PI / 2, stageArcSpan),
        new THREE.MeshBasicMaterial({ color: 0xf0c475, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      arcGlowInner.rotation.x = -Math.PI / 2;
      arcGlowInner.position.y = 0.06;
      const arcGlowOuter = new THREE.Mesh(
        new THREE.RingGeometry(16.75, 17.0, 44, 1, -stageArcSpan / 2 + Math.PI / 2, stageArcSpan),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      arcGlowOuter.rotation.x = -Math.PI / 2;
      arcGlowOuter.position.y = 0.14;

      // Невысокий изогнутый борт-основание под будущий огромный полукруглый экран (чистый, пустой сверху!)
      const rimArcGeo = new THREE.CylinderGeometry(16.85, 16.95, 0.42, 40, 1, true, -stageArcSpan / 2, stageArcSpan);
      const rimArc = new THREE.Mesh(
        rimArcGeo,
        new THREE.MeshStandardMaterial({ color: 0x162235, metalness: 0.7, roughness: 0.3, side: THREE.DoubleSide })
      );
      rimArc.position.y = 0.32;
      stageGroup.add(step1, step2, arcGlowInner, arcGlowOuter, rimArc);
      hubGroup.add(stageGroup);

      // Хелпер для создания красивой неоновой арки на входе любого луча
      function createRayArch(titleTxt, subTxt, accentHex, width = 8.4) {
        const g = new THREE.Group();
        const half = width * 0.5;
        const pL = new THREE.Mesh(new THREE.BoxGeometry(0.34, 4.9, 0.34), darkMetalMat);
        pL.position.set(-half, 2.45, 0);
        const pR = pL.clone();
        pR.position.set(half, 2.45, 0);
        const stripMat = new THREE.MeshBasicMaterial({ color: accentHex });
        const sL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 4.7, 0.38), stripMat);
        sL.position.set(-half + 0.18, 2.45, 0);
        const sR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 4.7, 0.38), stripMat);
        sR.position.set(half - 0.18, 2.45, 0);
        const beam = new THREE.Mesh(new THREE.BoxGeometry(width + 0.6, 1.12, 0.28), darkMetalMat);
        beam.position.set(0, 5.05, 0);

        const cv = document.createElement('canvas');
        cv.width = 640; cv.height = 120;
        const c = cv.getContext('2d');
        c.fillStyle = '#0c111d';
        c.fillRect(0, 0, 640, 120);
        c.strokeStyle = accentHex;
        c.lineWidth = 6;
        c.strokeRect(5, 5, 630, 110);
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = '#fef3c7';
        c.font = 'bold 36px monospace';
        c.fillText(titleTxt, 320, 44);
        c.fillStyle = accentHex;
        c.font = 'bold 18px monospace';
        c.fillText(subTxt, 320, 88);
        const tx = new THREE.CanvasTexture(cv);
        tx.minFilter = THREE.LinearFilter;
        const fMat = new THREE.MeshBasicMaterial({ map: tx, fog: false });
        const f1 = new THREE.Mesh(new THREE.PlaneGeometry(width + 0.25, 1.0), fMat);
        f1.position.set(0, 5.05, -0.15);
        f1.rotation.y = Math.PI;
        const f2 = new THREE.Mesh(new THREE.PlaneGeometry(width + 0.25, 1.0), fMat);
        f2.position.set(0, 5.05, 0.15);
        g.add(pL, pR, sL, sR, beam, f1, f2);
        return g;
      }

      // 3. ЛУЧ 2: 🕹️ ЗОНА РАЗВЛЕЧЕНИЙ · ПРОСТОРНЫЙ ПРОСПЕКТ (29 м ширина, дорога 7 м, 12 ячеек + продолжение дороги вдаль)
      {
        const rayG = new THREE.Group();
        const origin = rayToWorld(ARCADE_RAY_ANGLE, 0, 0);
        rayG.position.set(origin.x, -0.22, origin.z);
        rayG.rotation.y = ARCADE_RAY_ANGLE;

        // Вспомогательный отрезок неонового бордюра на плоскости пола
        const addTrimSeg = (x1, z1, x2, z2, mat, w = 0.12, h = 0.03, y = 0.015) => {
          const dx = x2 - x1;
          const dz = z2 - z1;
          const segLen = Math.hypot(dx, dz);
          if (segLen < 0.01) return;
          const seg = new THREE.Mesh(new THREE.BoxGeometry(w, h, segLen), mat);
          seg.position.set((x1 + x2) * 0.5, y, (z1 + z2) * 0.5);
          seg.rotation.y = Math.atan2(dx, dz);
          rayG.add(seg);
        };

        // 3.1 Расширенное полотно игровой зоны с плавным раструбом у Главной Площади (15.2 м -> 29 м, длина 86 м)
        const arcadeDeckShape = new THREE.Shape();
        arcadeDeckShape.moveTo(-7.6, 1.0);
        arcadeDeckShape.lineTo(-ARCADE_HALF_W, -5.5);
        arcadeDeckShape.lineTo(-ARCADE_HALF_W, -ARCADE_ZONE_LEN);
        arcadeDeckShape.lineTo(ARCADE_HALF_W, -ARCADE_ZONE_LEN);
        arcadeDeckShape.lineTo(ARCADE_HALF_W, -5.5);
        arcadeDeckShape.lineTo(7.6, 1.0);
        arcadeDeckShape.closePath();
        const deck = new THREE.Mesh(new THREE.ShapeGeometry(arcadeDeckShape), darkFloorMat);
        deck.rotation.x = -Math.PI / 2;
        deck.position.set(0, 0.002, 0);
        rayG.add(deck);

        // Внешние неоновые бордюры расширенной игровой зоны (повторяют раструб + бока + задние плечи к дороге)
        [-1, 1].forEach((side) => {
          addTrimSeg(side * 7.6, -0.8, side * (ARCADE_HALF_W - 0.06), 5.5, pinkTrimMat);
          addTrimSeg(side * (ARCADE_HALF_W - 0.06), 5.5, side * (ARCADE_HALF_W - 0.06), ARCADE_ZONE_LEN, pinkTrimMat);
          addTrimSeg(side * (ARCADE_HALF_W - 0.06), ARCADE_ZONE_LEN, side * 5.24, ARCADE_ZONE_LEN, pinkTrimMat);
        });

        // 3.2 Продолжение проспекта за игровой зоной: обочины (10.6 м) от 86 м до разворотной площадки (152 м)
        const extRoadStart = ARCADE_ZONE_LEN;
        const extRoadEnd = ARCADE_PLAZA_Z - ARCADE_PLAZA_R + 2.5; // 152.0 м — плавный стык с круглой площадкой
        const extRoadLen = extRoadEnd - extRoadStart;
        const extShoulder = new THREE.Mesh(new THREE.PlaneGeometry(10.6, extRoadLen), darkFloorMat);
        extShoulder.rotation.x = -Math.PI / 2;
        extShoulder.position.set(0, 0.002, extRoadStart + extRoadLen * 0.5);
        rayG.add(extShoulder);

        // Внешняя розовая неоновая кромка вдоль продолжения дороги
        [-5.24, 5.24].forEach((ox) => {
          addTrimSeg(ox, extRoadStart, ox, ARCADE_PLAZA_Z - ARCADE_PLAZA_R + 1.4, pinkTrimMat);
        });

        // 3.3 Широкая центральная дорога (7.0 м) сквозь всю игровую зону и дальше к разворотной площадке
        const mainRoadEnd = ARCADE_PLAZA_Z - ARCADE_PLAZA_R + 3.0;
        const mainRoadLen = mainRoadEnd + 1.0;
        const road = new THREE.Mesh(new THREE.PlaneGeometry(7.0, mainRoadLen), avenueRoadMat);
        road.rotation.x = -Math.PI / 2;
        road.position.set(0, 0.006, -1.0 + mainRoadLen * 0.5);
        rayG.add(road);

        // Золотые дорожные бордюры (ширина проезжей части 7.0 м -> ±3.55 м)
        [-3.55, 3.55].forEach((cx) => {
          addTrimSeg(cx, -0.5, cx, ARCADE_PLAZA_Z - ARCADE_PLAZA_R + 1.2, goldTrimMat, 0.09, 0.024, 0.012);
        });

        // Осевая пунктирная неоновая разметка по центру широкой дороги (создаёт масштаб и перспективу)
        const dashGeo = new THREE.PlaneGeometry(0.14, 2.8);
        const dashMat = new THREE.MeshBasicMaterial({ color: 0xf0c475, transparent: true, opacity: 0.48 });
        for (let dz = 6.5; dz <= ARCADE_PLAZA_Z - ARCADE_PLAZA_R - 2.0; dz += 6.5) {
          const dash = new THREE.Mesh(dashGeo, dashMat);
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(0, 0.01, dz);
          rayG.add(dash);
        }

        // Разметка дороги по меткам каждые 10 клеток (небольшая поперечная чёрточка + тихий номер с краю)
        const tickLineGeo = new THREE.PlaneGeometry(2.2, 0.11);
        const tickEdgeGeo = new THREE.PlaneGeometry(0.55, 0.11);
        const tickMat = new THREE.MeshBasicMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.72 });
        const tickNumGeo = new THREE.PlaneGeometry(0.95, 0.52);
        for (let mz = 10; mz <= ARCADE_PLAZA_Z - ARCADE_PLAZA_R - 2.0; mz += 10) {
          const centerTick = new THREE.Mesh(tickLineGeo, tickMat);
          centerTick.rotation.x = -Math.PI / 2;
          centerTick.position.set(0, 0.012, mz);
          const leftTick = new THREE.Mesh(tickEdgeGeo, tickMat);
          leftTick.rotation.x = -Math.PI / 2;
          leftTick.position.set(-3.12, 0.012, mz);
          const rightTick = new THREE.Mesh(tickEdgeGeo, tickMat);
          rightTick.rotation.x = -Math.PI / 2;
          rightTick.position.set(3.12, 0.012, mz);
          rayG.add(centerTick, leftTick, rightTick);

          const mCv = document.createElement('canvas');
          mCv.width = 128; mCv.height = 64;
          const mc = mCv.getContext('2d');
          mc.textAlign = 'center';
          mc.textBaseline = 'middle';
          mc.fillStyle = '#bae6fd';
          mc.font = 'bold 42px monospace';
          mc.fillText(String(mz), 64, 34);
          const mTex = new THREE.CanvasTexture(mCv);
          mTex.minFilter = THREE.LinearFilter;
          const mPlate = new THREE.Mesh(
            tickNumGeo,
            new THREE.MeshBasicMaterial({ map: mTex, transparent: true, opacity: 0.78 })
          );
          mPlate.rotation.x = -Math.PI / 2;
          mPlate.rotation.z = Math.PI;
          mPlate.position.set(2.35, 0.013, mz - 0.42);
          rayG.add(mPlate);
        }

        // 3.4 Дальняя неоновая разворотная площадь на конце прогулочной дороги (rz = 160 м, R = 10.5 м)
        const plazaFloor = new THREE.Mesh(
          new THREE.CylinderGeometry(ARCADE_PLAZA_R, ARCADE_PLAZA_R + 0.45, 0.08, 44),
          darkFloorMat
        );
        plazaFloor.position.set(0, -0.036, ARCADE_PLAZA_Z);
        const plazaRoadCenter = new THREE.Mesh(
          new THREE.CircleGeometry(ARCADE_PLAZA_R - 1.1, 44),
          avenueRoadMat
        );
        plazaRoadCenter.rotation.x = -Math.PI / 2;
        plazaRoadCenter.position.set(0, 0.006, ARCADE_PLAZA_Z);
        const plazaOuterRing = new THREE.Mesh(
          new THREE.RingGeometry(ARCADE_PLAZA_R - 0.28, ARCADE_PLAZA_R, 48),
          new THREE.MeshBasicMaterial({ color: 0x2dd4bf, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
        );
        plazaOuterRing.rotation.x = -Math.PI / 2;
        plazaOuterRing.position.set(0, 0.014, ARCADE_PLAZA_Z);
        const plazaMidRing = new THREE.Mesh(
          new THREE.RingGeometry(3.2, 3.42, 40),
          new THREE.MeshBasicMaterial({ color: 0xf472b6, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
        );
        plazaMidRing.rotation.x = -Math.PI / 2;
        plazaMidRing.position.set(0, 0.014, ARCADE_PLAZA_Z);
        rayG.add(plazaFloor, plazaRoadCenter, plazaOuterRing, plazaMidRing);

        // 3.5 Визуальное продолжение дороги за разворотной площадкой в горизонт-туман (без обрыва в пустоту!)
        const horizonStart = ARCADE_PLAZA_Z + ARCADE_PLAZA_R - 1.2;
        const horizonLen = 70.0;
        const horizonShoulder = new THREE.Mesh(new THREE.PlaneGeometry(10.6, horizonLen), darkFloorMat);
        horizonShoulder.rotation.x = -Math.PI / 2;
        horizonShoulder.position.set(0, 0.002, horizonStart + horizonLen * 0.5);
        const horizonRoad = new THREE.Mesh(new THREE.PlaneGeometry(7.0, horizonLen), avenueRoadMat);
        horizonRoad.rotation.x = -Math.PI / 2;
        horizonRoad.position.set(0, 0.006, horizonStart + horizonLen * 0.5);
        rayG.add(horizonShoulder, horizonRoad);
        [-3.55, 3.55].forEach((cx) => {
          addTrimSeg(cx, horizonStart + 0.8, cx, horizonStart + horizonLen, goldTrimMat, 0.09, 0.024, 0.012);
        });
        [-5.24, 5.24].forEach((ox) => {
          addTrimSeg(ox, horizonStart + 0.8, ox, horizonStart + horizonLen, pinkTrimMat);
        });
        for (let dz = horizonStart + 4.5; dz < horizonStart + horizonLen - 3.0; dz += 6.5) {
          const dash = new THREE.Mesh(dashGeo, dashMat);
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(0, 0.01, dz);
          rayG.add(dash);
        }

        // Неоновые столбики-ограничители у дальнего края разворотной площади (мягко показывают границу сектора)
        const bollardGeo = new THREE.CylinderGeometry(0.1, 0.13, 0.85, 10);
        const bollardCapGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.14, 10);
        [-2.4, 0, 2.4].forEach((bx) => {
          const bPost = new THREE.Mesh(bollardGeo, darkMetalMat);
          bPost.position.set(bx, 0.425, ARCADE_PLAZA_Z + ARCADE_PLAZA_R - 0.45);
          const bCap = new THREE.Mesh(bollardCapGeo, tealTrimMat);
          bCap.position.set(bx, 0.86, ARCADE_PLAZA_Z + ARCADE_PLAZA_R - 0.45);
          rayG.add(bPost, bCap);
        });

        // 3.6 Неоновые придорожные пилоны вдоль продолжения дороги (задают ритм и глубину перспективы)
        const pylonPostGeo = new THREE.BoxGeometry(0.22, 3.4, 0.22);
        const pylonStripGeo = new THREE.BoxGeometry(0.06, 2.9, 0.26);
        const pylonCyanMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
        [98, 114, 130, 146, 182, 202].forEach((pz, idx) => {
          const stripMat = idx % 2 === 0 ? pinkTrimMat : pylonCyanMat;
          [-4.75, 4.75].forEach((px) => {
            const pMesh = new THREE.Mesh(pylonPostGeo, darkMetalMat);
            pMesh.position.set(px, 1.7, pz);
            const sMesh = new THREE.Mesh(pylonStripGeo, stripMat);
            sMesh.position.set(px + (px < 0 ? 0.11 : -0.11), 1.75, pz);
            rayG.add(pMesh, sMesh);
          });
        });

        // 3.7 Широкая входная арка Зоны Развлечений (12.6 м вместо 8.6 м) + выходная арка-переход на проспект
        const arch = createRayArch('🕹️ ЗОНА РАЗВЛЕЧЕНИЙ', 'BATTLE CITY · МОРСКОЙ БОЙ · PAC-MAN · СЛОТЫ 777 · РУЛЕТКА VIP', '#f472b6', 12.6);
        arch.position.set(0, 0, 2.4);
        rayG.add(arch);

        const farArch = createRayArch('⚡ ПРОСПЕКТ РАЗВЛЕЧЕНИЙ', 'НОВЫЕ СЕКТОРЫ · ПЛОЩАДКА ДАЛЬШЕ ПО ДОРОГЕ', '#38bdf8', 10.2);
        farArch.position.set(0, 0, ARCADE_ZONE_LEN - 0.6);
        rayG.add(farArch);

        // 3.8 12 просторных игровых ячеек слева и справа (6 пар, шаг 12 м, размер 8.4×9.2 м, свободный тротуар у дороги)
        const slotFrameGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(8.4, 0.06, 9.2));
        const slotEdgeMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.58 });
        const slotActiveEdgeMat = new THREE.LineBasicMaterial({ color: 0xf472b6, transparent: true, opacity: 0.85 });

        const freePadGeo = new THREE.CylinderGeometry(1.25, 1.42, 0.1, 22);
        const freePadMat = new THREE.MeshStandardMaterial({ color: 0x13192b, metalness: 0.5, roughness: 0.5 });
        const freeRingGeo = new THREE.RingGeometry(1.3, 1.46, 24);
        const freeRingMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.5 });
        const freeBoardGeo = new THREE.PlaneGeometry(1.9, 0.95);
        const freePoleGeo = new THREE.CylinderGeometry(0.05, 0.06, 0.95, 8);

        const arcadeSlots = [
          { num: 1,  rx: -9.2, rz: 12.5, active: true },  // Battle City
          { num: 2,  rx:  9.2, rz: 12.5, active: true },  // Морской бой (1980)
          { num: 3,  rx: -9.2, rz: 24.5, active: true },  // Pac-Man (1980)
          { num: 4,  rx:  9.2, rz: 24.5, active: true },  // Морской бой 10×10 (Тетрадь)
          { num: 5,  rx: -9.2, rz: 36.5, active: true },  // Слоты 777 (Однорукий бандит)
          { num: 6,  rx:  9.2, rz: 36.5, active: true },  // Рулетка VIP (European Roulette)
          { num: 7,  rx: -9.2, rz: 48.5, active: false },
          { num: 8,  rx:  9.2, rz: 48.5, active: false },
          { num: 9,  rx: -9.2, rz: 60.5, active: false },
          { num: 10, rx:  9.2, rz: 60.5, active: false },
          { num: 11, rx: -9.2, rz: 72.5, active: false },
          { num: 12, rx:  9.2, rz: 72.5, active: false },
        ];
        arcadeSlots.forEach((sl) => {
          const border = new THREE.LineSegments(slotFrameGeo, sl.active ? slotActiveEdgeMat : slotEdgeMat);
          border.position.set(sl.rx, 0.04, sl.rz);
          rayG.add(border);

          if (!sl.active) {
            const pad = new THREE.Mesh(freePadGeo, freePadMat);
            pad.position.set(sl.rx, 0.05, sl.rz);
            const ring = new THREE.Mesh(freeRingGeo, freeRingMat);
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(sl.rx, 0.02, sl.rz);

            const cv = document.createElement('canvas');
            cv.width = 256; cv.height = 128;
            const c = cv.getContext('2d');
            c.fillStyle = 'rgba(10, 18, 32, 0.9)';
            c.fillRect(0, 0, 256, 128);
            c.setLineDash([8, 6]);
            c.strokeStyle = '#38bdf8';
            c.lineWidth = 4;
            c.strokeRect(6, 6, 244, 116);
            c.setLineDash([]);
            c.textAlign = 'center';
            c.fillStyle = '#bae6fd';
            c.font = 'bold 21px monospace';
            c.fillText(`🎮 ЯЧЕЙКА #${sl.num}`, 128, 52);
            c.fillStyle = '#94a3b8';
            c.font = '15px sans-serif';
            c.fillText('Свободно под новый автомат', 128, 86);
            const tx = new THREE.CanvasTexture(cv);
            const board = new THREE.Mesh(
              freeBoardGeo,
              new THREE.MeshBasicMaterial({ map: tx, transparent: true, opacity: 0.92, side: THREE.DoubleSide })
            );
            board.position.set(sl.rx, 1.38, sl.rz);
            board.rotation.y = sl.rx < 0 ? Math.PI / 2 : -Math.PI / 2;
            const pole = new THREE.Mesh(freePoleGeo, darkMetalMat);
            pole.position.set(sl.rx, 0.48, sl.rz);
            rayG.add(pad, ring, pole, board);
          }
        });

        hubGroup.add(rayG);
      }

      // 3B. ЛУЧ 3 (налево +71°): 🏗️ УЧАСТКИ & ФАБРИКИ · ПРОСПЕКТ (земля под застройку, баннеры и фабрики ИИ-агентов!)
      {
        const plotsG = new THREE.Group();
        const origin = rayToWorld(PLOTS_RAY_ANGLE, 0, 0);
        plotsG.position.set(origin.x, -0.22, origin.z);
        plotsG.rotation.y = PLOTS_RAY_ANGLE;

        const deck = new THREE.Mesh(new THREE.PlaneGeometry(24.0, PLOTS_RAY_LEN + 2.0), darkFloorMat);
        deck.rotation.x = -Math.PI / 2;
        deck.position.set(0, 0.002, PLOTS_RAY_LEN * 0.5);
        const road = new THREE.Mesh(new THREE.PlaneGeometry(4.6, PLOTS_RAY_LEN + 2.0), avenueRoadMat);
        road.rotation.x = -Math.PI / 2;
        road.position.set(0, 0.006, PLOTS_RAY_LEN * 0.5);
        plotsG.add(deck, road);

        [-2.35, 2.35].forEach((cx) => {
          const cb = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, PLOTS_RAY_LEN + 1.5), greenTrimMat);
          cb.position.set(cx, 0.012, PLOTS_RAY_LEN * 0.5);
          plotsG.add(cb);
        });
        [-11.8, 11.8].forEach((ox) => {
          const ob = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.03, PLOTS_RAY_LEN + 1.5), tealTrimMat);
          ob.position.set(ox, 0.015, PLOTS_RAY_LEN * 0.5);
          plotsG.add(ob);
        });

        const arch = createRayArch('🏗️ УЧАСТКИ & ФАБРИКИ', 'ЗЕМЛЯ · БАННЕРЫ · ПОСТРОЙКИ · ИИ-АГЕНТЫ', '#34d399', 9.0);
        arch.position.set(0, 0, 2.4);
        plotsG.add(arch);

        const plotFrameGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(8.2, 0.08, 8.6));
        const plotFrameMat = new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.72 });
        const beaconGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.72, 8);
        const beaconTopGeo = new THREE.SphereGeometry(0.11, 10, 10);
        const plotSlots = [
          { id: 501, label: 'Участок #1', rx: -7.2, rz: 11.5 },
          { id: 502, label: 'Участок #2', rx:  7.2, rz: 11.5 },
          { id: 503, label: 'Участок #3', rx: -7.2, rz: 22.5 },
          { id: 504, label: 'Участок #4', rx:  7.2, rz: 22.5 },
          { id: 505, label: 'Участок #5', rx: -7.2, rz: 33.5 },
          { id: 506, label: 'Участок #6', rx:  7.2, rz: 33.5 },
        ];
        plotSlots.forEach((ps) => {
          const frame = new THREE.LineSegments(plotFrameGeo, plotFrameMat);
          frame.position.set(ps.rx, 0.05, ps.rz);
          plotsG.add(frame);

          // 4 угловых неоновых столбика-вешки участка
          [[-3.9, -4.1], [3.9, -4.1], [-3.9, 4.1], [3.9, 4.1]].forEach(([bx, bz]) => {
            const post = new THREE.Mesh(beaconGeo, darkMetalMat);
            post.position.set(ps.rx + bx, 0.36, ps.rz + bz);
            const cap = new THREE.Mesh(beaconTopGeo, greenTrimMat);
            cap.position.set(ps.rx + bx, 0.76, ps.rz + bz);
            plotsG.add(post, cap);
          });

          // Паспорт участка у дороги
          const cv = document.createElement('canvas');
          cv.width = 256; cv.height = 144;
          const c = cv.getContext('2d');
          c.fillStyle = 'rgba(8, 22, 18, 0.92)';
          c.fillRect(0, 0, 256, 144);
          c.strokeStyle = '#34d399';
          c.lineWidth = 4;
          c.strokeRect(5, 5, 246, 134);
          c.textAlign = 'center';
          c.fillStyle = '#a7f3d0';
          c.font = 'bold 22px monospace';
          c.fillText(`🏗️ ${ps.label.toUpperCase()}`, 128, 38);
          c.fillStyle = '#fde68a';
          c.font = 'bold 15px monospace';
          c.fillText('СВОБОДНАЯ ЗЕМЛЯ · 8×8м', 128, 68);
          c.fillStyle = '#cbd5e1';
          c.font = '14px sans-serif';
          c.fillText('Баннер · Здание · Фабрика ИИ', 128, 98);
          c.fillStyle = '#34d399';
          c.font = 'bold 14px monospace';
          c.fillText('ПОДОЙДИ — ЗАБРОНИРОВАТЬ', 128, 124);
          const tx = new THREE.CanvasTexture(cv);
          const sign = new THREE.Mesh(
            new THREE.PlaneGeometry(2.1, 1.18),
            new THREE.MeshBasicMaterial({ map: tx, side: THREE.DoubleSide })
          );
          const edgeX = ps.rx < 0 ? ps.rx + 3.6 : ps.rx - 3.6;
          sign.position.set(edgeX, 1.38, ps.rz);
          sign.rotation.y = ps.rx < 0 ? Math.PI / 2 : -Math.PI / 2;
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.95, 8), darkMetalMat);
          pole.position.set(edgeX, 0.48, ps.rz);
          plotsG.add(pole, sign);

          const wc = rayToWorld(PLOTS_RAY_ANGLE, ps.rx, ps.rz);
          landPlotsList.push({
            slot: ps.id,
            label: ps.label,
            x: wc.x,
            z: wc.z,
          });
        });

        hubGroup.add(plotsG);
      }

      // 4. Примыкающие лучи других будущих разделов (Сообщество, Медиа)
      SIDE_RAYS.forEach((sr) => {
        const sg = new THREE.Group();
        const origin = rayToWorld(sr.angle, 0, 0);
        sg.position.set(origin.x, -0.22, origin.z);
        sg.rotation.y = sr.angle;

        const deck = new THREE.Mesh(new THREE.PlaneGeometry(sr.halfW * 2, sr.len + 1.5), darkFloorMat);
        deck.rotation.x = -Math.PI / 2;
        deck.position.set(0, 0.002, sr.len * 0.5);
        const road = new THREE.Mesh(new THREE.PlaneGeometry(4.2, sr.len + 1.5), avenueRoadMat);
        road.rotation.x = -Math.PI / 2;
        road.position.set(0, 0.006, sr.len * 0.5);
        const trimMat = new THREE.MeshBasicMaterial({ color: sr.color });
        [-2.15, 2.15].forEach((cx) => {
          const cb = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.02, sr.len + 1.0), trimMat);
          cb.position.set(cx, 0.012, sr.len * 0.5);
          sg.add(cb);
        });
        const arch = createRayArch(sr.title, sr.sub, sr.hex, 7.6);
        arch.position.set(0, 0, 2.4);
        sg.add(deck, road, arch);
        hubGroup.add(sg);
      });

      // 5. Только в приватном режиме (!mineOnly) — аккуратный мост-переход от Серверной (0,0) к Главной Площади
      if (!mineOnly) {
        const bridgeLen = HUB_DIST - HUB_R - 12.6;
        if (bridgeLen > 1) {
          const midDist = 12.6 + bridgeLen * 0.5;
          const bRoad = new THREE.Mesh(new THREE.PlaneGeometry(4.6, bridgeLen + 2.0), avenueRoadMat);
          bRoad.rotation.x = -Math.PI / 2;
          bRoad.rotation.z = -MARKET_ANGLE;
          bRoad.position.set(midDist * MARKET_SIN, -0.215, midDist * MARKET_COS);
          hubGroup.add(bRoad);
        }
      }

      scene.add(hubGroup);
      return hubGroup;
    }

    const mineHubGroup = buildMineHubAndRays();

    // Автомат #1: Battle City в Ячейке #1 (слева на луче Зоны Развлечений, лицом к дороге)
    {
      const bcCoords = rayToWorld(ARCADE_RAY_ANGLE, -9.2, 12.5);
      arcadeBattleCity.group.position.set(bcCoords.x, -0.22, bcCoords.z);
      arcadeBattleCity.group.rotation.y = ARCADE_RAY_ANGLE + Math.PI / 2;
    }

    // Автомат #2: ⚓ Морской бой (Перископ 1980) в Ячейке #2 (справа на луче Зоны Развлечений, лицом к дороге)
    const sbCoords = rayToWorld(ARCADE_RAY_ANGLE, 9.2, 12.5);
    const arcadeSeaBattle = createSeaBattleCabinet(
      new THREE.Vector3(sbCoords.x, -0.22, sbCoords.z),
      ARCADE_RAY_ANGLE - Math.PI / 2
    );

    // Автомат #3: 🟡 Pac-Man (Классика 1980) в Ячейке #3 (слева за Battle City, лицом к дороге)
    const pmCoords = rayToWorld(ARCADE_RAY_ANGLE, -9.2, 24.5);
    const arcadePacMan = createPacManCabinet(
      new THREE.Vector3(pmCoords.x, -0.22, pmCoords.z),
      ARCADE_RAY_ANGLE + Math.PI / 2
    );

    // Автомат #4: 📝 Морской бой 10×10 (Тетрадь в клетку) в Ячейке #4 (справа напротив Pac-Man)
    const bs10Coords = rayToWorld(ARCADE_RAY_ANGLE, 9.2, 24.5);
    const arcadeBattleship10 = createBattleship10Cabinet(
      new THREE.Vector3(bs10Coords.x, -0.22, bs10Coords.z),
      ARCADE_RAY_ANGLE - Math.PI / 2
    );

    // Автомат #5: 🎰 Слоты 777 (Однорукий бандит) в Ячейке #5 (слева за Pac-Man)
    const slotsCoords = rayToWorld(ARCADE_RAY_ANGLE, -9.2, 36.5);
    const arcadeSlots777 = createSlotsCabinet(
      new THREE.Vector3(slotsCoords.x, -0.22, slotsCoords.z),
      ARCADE_RAY_ANGLE + Math.PI / 2
    );

    // Автомат #6: 🎡 Рулетка VIP (European Roulette) в Ячейке #6 (справа напротив Слотов)
    const rouletteCoords = rayToWorld(ARCADE_RAY_ANGLE, 9.2, 36.5);
    const arcadeRoulette = createRouletteCabinet(
      new THREE.Vector3(rouletteCoords.x, -0.22, rouletteCoords.z),
      ARCADE_RAY_ANGLE - Math.PI / 2
    );

    // --- 🛍️ Panoramic 3D Hologram Shop & Classifieds Showcase (Unified Size Flagship #4 on Market Avenue!) ---
    function createShopHologram(posArr, facingYaw) {
      const group = new THREE.Group();
      const baseMat = new THREE.MeshStandardMaterial({ color: 0x151822, metalness: 0.78, roughness: 0.26 });
      const goldMat = new THREE.MeshStandardMaterial({ color: 0xf0c475, emissive: 0xd99b38, emissiveIntensity: 0.55, roughness: 0.2 });
      const tealMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.85 });

      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.6, 0.18, 24), baseMat);
      plinth.position.y = 0.09;
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(2.45, 2.66, 28),
        new THREE.MeshBasicMaterial({ color: 0xf0c475, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.03;

      const innerRing = new THREE.Mesh(
        new THREE.RingGeometry(1.72, 1.88, 28),
        new THREE.MeshBasicMaterial({ color: 0x2dd4bf, side: THREE.DoubleSide, transparent: true, opacity: 0.48 })
      );
      innerRing.rotation.x = -Math.PI / 2;
      innerRing.position.y = 0.19;

      // Curved Panoramic Hologram Screen (Unified physical dimensions matching every pavilion on the Avenue!)
      const holoCanvas = document.createElement('canvas');
      holoCanvas.width = 1536;
      holoCanvas.height = 720;
      const hctx = holoCanvas.getContext('2d');
      const holoTex = new THREE.CanvasTexture(holoCanvas);
      holoTex.minFilter = THREE.LinearFilter;
      holoTex.wrapS = THREE.RepeatWrapping;
      holoTex.repeat.x = -1; // Flip horizontally for concave inside face facing the player

      // Pivot centered on the unified screen surface (identical height & arc to side pavilions!)
      const holoPivot = new THREE.Group();
      holoPivot.position.set(0, 2.55, -0.85);

      const HOLO_R = 4.6;
      const HOLO_H = 3.25;
      const arcLen = 1.22;
      const holoGeo = new THREE.CylinderGeometry(HOLO_R, HOLO_R, HOLO_H, 28, 1, true, Math.PI - arcLen / 2, arcLen);
      const holoMesh = new THREE.Mesh(
        holoGeo,
        new THREE.MeshBasicMaterial({
          map: holoTex,
          transparent: true,
          opacity: 0.96,
          side: THREE.DoubleSide,
          fog: true,
        })
      );
      holoMesh.position.set(0, 0, HOLO_R);

      // Top & bottom curved neon trim rails matching the unified cylinder arc
      const railGeo = new THREE.CylinderGeometry(HOLO_R, HOLO_R, 0.075, 28, 1, true, Math.PI - arcLen / 2, arcLen);
      const topRail = new THREE.Mesh(
        railGeo,
        new THREE.MeshBasicMaterial({ color: 0xf0c475, side: THREE.DoubleSide, transparent: true, opacity: 0.92, fog: true })
      );
      topRail.position.set(0, HOLO_H / 2 + 0.04, HOLO_R);
      const botRail = new THREE.Mesh(
        railGeo,
        new THREE.MeshBasicMaterial({ color: 0x2dd4bf, side: THREE.DoubleSide, transparent: true, opacity: 0.9, fog: true })
      );
      botRail.position.set(0, -HOLO_H / 2 - 0.04, HOLO_R);

      holoPivot.add(holoMesh, topRail, botRail);

      // Floating holographic diamond emblem above the unified showcase
      const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), goldMat);
      crown.position.set(0, 4.75, -0.55);

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(5.6, 4.4, 3.0),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(0, 2.2, -0.2);
      hit.userData = { nodeKind: 'shop', shopId: 'main_shop' };
      clickableMeshes.push(hit);

      // Personal 3D ▲ / ▼ Vertical Container Scroller right beside Flagship #4 (scrolls personal floors -10..+10!)
      const shopCtrl = new THREE.Group();
      shopCtrl.position.set(3.22, 1.88, 1.62);
      shopCtrl.rotation.y = -0.32;
      const scPanel = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.54, 0.18), new THREE.MeshStandardMaterial({ color: 0x111725, metalness: 0.65, roughness: 0.3 }));
      const scUpB = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.14), baseMat);
      scUpB.position.set(0, 0.4, 0.1);
      const scUpT = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.25, 3), new THREE.MeshBasicMaterial({ color: 0x2dd4bf }));
      scUpT.position.set(0, 0.4, 0.2);
      const scDnB = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.14), baseMat);
      scDnB.position.set(0, -0.4, 0.1);
      const scDnT = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.25, 3), new THREE.MeshBasicMaterial({ color: 0xfb923c }));
      scDnT.position.set(0, -0.4, 0.2);
      scDnT.rotation.z = Math.PI;
      const scUpHit = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.74, 0.78), new THREE.MeshBasicMaterial({ visible: false }));
      scUpHit.position.set(0, 0.42, 0.22);
      scUpHit.userData = { nodeKind: 'shop_floor_scroll', delta: 1 };
      const scDnHit = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.74, 0.78), new THREE.MeshBasicMaterial({ visible: false }));
      scDnHit.position.set(0, -0.42, 0.22);
      scDnHit.userData = { nodeKind: 'shop_floor_scroll', delta: -1 };
      clickableMeshes.push(scUpHit, scDnHit);
      shopCtrl.add(scPanel, scUpB, scUpT, scDnB, scDnT, scUpHit, scDnHit);

      // Neon contours above/below Flagship #4 showing populated owner floors (-1, +1, +5, ...)
      const shopNeonFloors = new THREE.Group();

      group.add(plinth, halo, innerRing, holoPivot, shopNeonFloors, shopCtrl, crown, hit);
      group.position.set(posArr[0], posArr[1], posArr[2]);
      group.rotation.y = facingYaw;
      scene.add(group);

      const CAT_LABELS = {
        auto_parts: '🚗 АВТО / ЗАПЧАСТИ',
        handmade: '🎨 ЯРМАРКА МАСТЕРОВ',
        goods: '🛍️ ТОВАРЫ И ВЕЩИ',
        services: '🛠️ УСЛУГИ',
        tools: '🔧 ИНСТРУМЕНТЫ',
        food: '🍯 ЕДА И ПРОДУКТЫ',
        apps: '💻 ПРОГРАММЫ / ИИ',
        sound_3d: '🔔 ЗВУК / АТМОСФЕРА',
        realty: '🏠 НЕДВИЖИМОСТЬ',
        items_3d: '✨ ВЕЩИ 3D',
        services_3d: '⚡ УСЛУГИ 3D',
        games_3d: '🎮 ИГРЫ / ИВЕНТЫ',
        other_3d: '📦 ПРОЧЕЕ',
      };
      const CAT_ICONS = {
        auto_parts: '🚗',
        handmade: '🎨',
        goods: '🛍️',
        services: '🛠️',
        tools: '🔧',
        food: '🍯',
        apps: '💻',
        sound_3d: '🔔',
        realty: '🏠',
        items_3d: '✨',
        services_3d: '⚡',
        games_3d: '🎮',
        other_3d: '📦',
      };

      let showcaseItems = [];
      let showcaseStats = { total: 0, active: 0 };
      let shopDeptFloor = 0;
      let shopPavilionData = null;
      let holoAnimOffsetY = 0;
      let slideIdx = 0;
      let lastSlideAt = 0;
      let pauseAutoUntil = 0;
      let isExpanded = false;
      let curScale = 1.0;
      let curPivotY = 3.95;
      const imgCache = new Map();

      function wrapCanvasLines(ctx, text, maxW, maxLines) {
        const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ');
        const lines = [];
        let cur = '';
        for (let i = 0; i < words.length; i++) {
          const w = words[i];
          if (!w) continue;
          const test = cur ? cur + ' ' + w : w;
          if (ctx.measureText(test).width <= maxW) {
            cur = test;
          } else {
            if (cur) lines.push(cur);
            if (lines.length >= maxLines) break;
            cur = w;
          }
        }
        if (cur && lines.length < maxLines) lines.push(cur);
        if (lines.length === maxLines && words.length > 1) {
          let last = lines[maxLines - 1];
          while (last.length > 6 && ctx.measureText(last + '…').width > maxW) {
            last = last.slice(0, -1);
          }
          if (String(text || '').replace(/\s+/g, ' ').trim().length > lines.join(' ').length + 2) {
            lines[maxLines - 1] = last.replace(/[.,;:\s]+$/, '') + '…';
          }
        }
        return lines;
      }

      function ensurePhotoLoaded(url) {
        if (!url) return null;
        const cached = imgCache.get(url);
        if (cached) return cached.loaded ? cached.img : null;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const rec = { img, loaded: false, failed: false };
        imgCache.set(url, rec);
        img.onload = () => {
          rec.loaded = true;
          drawShowcase();
        };
        img.onerror = () => {
          rec.failed = true;
        };
        img.src = url;
        return null;
      }

      function drawPhotoFrame(img, x, y, w, h, catIcon, mode = 'cover') {
        hctx.save();
        hctx.fillStyle = '#090c14';
        hctx.fillRect(x, y, w, h);
        if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
          const iw = img.naturalWidth;
          const ih = img.naturalHeight;
          hctx.beginPath();
          hctx.rect(x + 2, y + 2, w - 4, h - 4);
          hctx.clip();
          if (mode === 'contain') {
            const sc = Math.min((w - 14) / iw, (h - 14) / ih);
            const dw = iw * sc;
            const dh = ih * sc;
            hctx.drawImage(img, x + (w - dw) * 0.5, y + (h - dh) * 0.5, dw, dh);
          } else {
            const sc = Math.max(w / iw, h / ih);
            const dw = iw * sc;
            const dh = ih * sc;
            hctx.drawImage(img, x + (w - dw) * 0.5, y + (h - dh) * 0.5, dw, dh);
          }
        } else {
          hctx.fillStyle = 'rgba(240, 196, 117, 0.08)';
          hctx.fillRect(x, y, w, h);
          hctx.textAlign = 'center';
          hctx.textBaseline = 'middle';
          hctx.font = `${Math.round(Math.min(w, h) * 0.34)}px sans-serif`;
          hctx.fillStyle = 'rgba(240, 196, 117, 0.55)';
          hctx.fillText(catIcon || '🛍️', x + w * 0.5, y + h * 0.48);
          hctx.font = 'bold 20px monospace';
          hctx.fillStyle = '#64748b';
          hctx.fillText('НЕТ ФОТО', x + w * 0.5, y + h * 0.78);
        }
        hctx.restore();
        hctx.strokeStyle = isExpanded ? 'rgba(240, 196, 117, 0.85)' : 'rgba(45, 212, 191, 0.68)';
        hctx.lineWidth = isExpanded ? 4 : 3;
        hctx.strokeRect(x, y, w, h);
      }

      function emitSlideMeta() {
        const cur = showcaseItems.length ? showcaseItems[slideIdx % showcaseItems.length] : null;
        onShopSlideChange({
          index: showcaseItems.length ? (slideIdx % showcaseItems.length) : 0,
          total: showcaseItems.length,
          item: cur,
          expanded: isExpanded,
        });
      }

      function drawShowcase() {
        const w = 1536;
        const h = 720;
        hctx.clearRect(0, 0, w, h);

        const bg = hctx.createLinearGradient(0, 0, w, h);
        bg.addColorStop(0, isExpanded ? 'rgba(9, 13, 22, 0.97)' : 'rgba(11, 16, 28, 0.93)');
        bg.addColorStop(0.5, isExpanded ? 'rgba(13, 19, 30, 0.96)' : 'rgba(16, 22, 34, 0.89)');
        bg.addColorStop(1, isExpanded ? 'rgba(10, 20, 26, 0.97)' : 'rgba(12, 24, 30, 0.93)');
        hctx.fillStyle = bg;
        hctx.fillRect(0, 0, w, h);

        hctx.fillStyle = isExpanded ? 'rgba(45, 212, 191, 0.022)' : 'rgba(45, 212, 191, 0.04)';
        for (let y = 0; y < h; y += 12) {
          hctx.fillRect(0, y, w, 2);
        }

        const borderGrad = hctx.createLinearGradient(0, 0, w, 0);
        borderGrad.addColorStop(0, '#2dd4bf');
        borderGrad.addColorStop(0.5, '#f0c475');
        borderGrad.addColorStop(1, '#2dd4bf');
        hctx.strokeStyle = borderGrad;
        hctx.lineWidth = 8;
        hctx.strokeRect(8, 8, w - 16, h - 16);

        // Header bar
        hctx.fillStyle = 'rgba(240, 196, 117, 0.14)';
        hctx.fillRect(14, 14, w - 28, 76);
        hctx.textBaseline = 'alphabetic';
        hctx.fillStyle = '#f0c475';
        hctx.font = 'bold 38px monospace';
        hctx.textAlign = 'left';
        const flHead = shopDeptFloor === 0 ? '' : (shopDeptFloor > 0 ? ` · ЭТАЖ +${shopDeptFloor}` : ` · ЭТАЖ ${shopDeptFloor}`);
        hctx.fillText(
          isExpanded
            ? `🛍️ ПАВИЛЬОН #4${flHead} · ПРОСМОТР`
            : `🏛️ РЫНОК 3D · ГЛАВНЫЙ МАГАЗИН #4${flHead}`,
          36,
          65
        );

        hctx.fillStyle = '#2dd4bf';
        hctx.font = 'bold 28px monospace';
        hctx.textAlign = 'right';
        const slideTag = showcaseItems.length ? `${(slideIdx % showcaseItems.length) + 1} / ${showcaseItems.length}` : '0';
        hctx.fillText(
          shopDeptFloor !== 0
            ? `▲▼ ЯЧЕЙКА ВЛАДЕЛЬЦА (-10..+10)`
            : (isExpanded ? `ЛОТ ${slideTag} · СКРОЛЛ: ЗУМ` : `ЛОТОВ: ${showcaseStats.active || showcaseItems.length} · ⚡ GROQ AI`),
          w - 36,
          64
        );

        if (shopDeptFloor !== 0) {
          const fMap = (shopPavilionData && shopPavilionData.floors_map) || {};
          const dept = fMap[String(shopDeptFloor)] || null;
          const flItems = (shopPavilionData && shopPavilionData.items_by_floor && shopPavilionData.items_by_floor[String(shopDeptFloor)]) || [];
          const dInfo = (dept && marketDist.DEPT_META[dept.dept_type]) || marketDist.DEPT_META.office;
          const flCol = shopDeptFloor < 0 ? '#fb923c' : '#38bdf8';

          hctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
          hctx.fillRect(42, 118, w - 84, 510);
          hctx.strokeStyle = dept ? dInfo.col : flCol;
          hctx.lineWidth = 4;
          hctx.strokeRect(42, 118, w - 84, 510);

          hctx.textAlign = 'center';
          if (dept || flItems.length > 0) {
            hctx.fillStyle = dInfo.col;
            hctx.font = 'bold 34px monospace';
            hctx.fillText(`${dInfo.icon} ЭТАЖ ${shopDeptFloor > 0 ? '+' : ''}${shopDeptFloor} · ${dInfo.name.toUpperCase()}`, w / 2, 194);
            hctx.fillStyle = '#ffffff';
            hctx.font = 'bold 54px sans-serif';
            hctx.fillText(String((dept && dept.title) || (flItems[0] && flItems[0].title) || `Отдел этажа ${shopDeptFloor}`).slice(0, 34), w / 2, 286);
            hctx.fillStyle = '#cbd5e1';
            hctx.font = '30px sans-serif';
            const descTxt = String((dept && dept.description) || (flItems[0] && flItems[0].description) || '').slice(0, 96);
            if (descTxt) hctx.fillText(descTxt, w / 2, 360);
            if (dept && dept.contact) {
              hctx.fillStyle = '#5eead4';
              hctx.font = 'bold 32px monospace';
              hctx.fillText(`📩 Связь с отделом: ${dept.contact}`, w / 2, 434);
            }
            if (flItems.length > 0) {
              const fi = flItems[0];
              hctx.fillStyle = '#f0c475';
              hctx.font = 'bold 36px monospace';
              hctx.fillText(`🛍️ ${String(fi.title || '').slice(0, 34)} · ${fi.price ? `${fi.price} ${fi.currency || '₽'}` : 'Договорная'}`, w / 2, 510);
            }
          } else {
            hctx.fillStyle = flCol;
            hctx.font = 'bold 42px monospace';
            hctx.fillText(`🏢 СВОБОДНЫЙ ЭТАЖ ЯЧЕЙКИ (${shopDeptFloor > 0 ? '+' : ''}${shopDeptFloor})`, w / 2, 240);
            hctx.fillStyle = '#e2e8f0';
            hctx.font = '32px sans-serif';
            hctx.fillText('Размести здесь отдельный отдел товаров, услуг, офис или консультацию', w / 2, 330);
            hctx.fillStyle = '#5eead4';
            hctx.font = 'bold 30px monospace';
            hctx.fillText('▶ НАЖМИ НА ВИТРИНУ ИЛИ [E], ЧТОБЫ ОФОРМИТЬ ЭТОТ ЭТАЖ', w / 2, 446);
          }
          hctx.fillStyle = 'rgba(240, 196, 117, 0.15)';
          hctx.fillRect(42, 646, w - 84, 52);
          hctx.fillStyle = '#f0c475';
          hctx.font = 'bold 24px monospace';
          hctx.fillText('▲ / ▼ СПРАВА — ЛИСТАТЬ ЭТАЖИ ВЛАДЕЛЬЦА (-10 .. +10) · [E] — ОТКРЫТЬ', w / 2, 680);
          holoTex.needsUpdate = true;
          return;
        }

        if (showcaseItems.length === 0) {
          hctx.textAlign = 'center';
          hctx.fillStyle = '#f8fafc';
          hctx.font = 'bold 48px sans-serif';
          hctx.fillText('Рынок открыт — размести первый лот!', w / 2, 300);
          hctx.fillStyle = '#94a3b8';
          hctx.font = '30px sans-serif';
          hctx.fillText('Загрузи фото и пару слов — Groq AI сам соберёт карточку', w / 2, 370);
          hctx.fillStyle = '#2dd4bf';
          hctx.font = 'bold 32px monospace';
          hctx.fillText('▶ НАЖМИ НА ВИТРИНУ ИЛИ КНОПКУ 🛍️', w / 2, 480);
        } else {
          const item = showcaseItems[slideIdx % showcaseItems.length];
          const catTxt = CAT_LABELS[item.category] || '📦 ПРОЧЕЕ 3D';
          const catIcon = CAT_ICONS[item.category] || '🛍️';
          const priceTxt = item.price ? `${item.price} ${item.currency || '€'}` : 'Договорная';
          const stTxt = item.status === 'reserved' ? '🟡 БРОНЬ' : (item.status === 'sold' ? '⚪ ПРОДАН' : '🟢 В НАЛИЧИИ');
          const loadedImg = ensurePhotoLoaded(item.photo_url);

          if (isExpanded) {
            drawPhotoFrame(loadedImg, 34, 112, 620, 514, catIcon, 'contain');

            const rx = 686;
            const rw = 812;
            hctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
            hctx.fillRect(rx - 18, 112, rw + 30, 514);
            hctx.strokeStyle = 'rgba(240, 196, 117, 0.38)';
            hctx.lineWidth = 2.5;
            hctx.strokeRect(rx - 18, 112, rw + 30, 514);

            hctx.textAlign = 'left';
            hctx.fillStyle = '#2dd4bf';
            hctx.font = 'bold 26px monospace';
            hctx.fillText(`${catTxt}  ·  ${stTxt}${item.ai_generated ? '  ·  ⚡ GROQ AI' : ''}`, rx, 156);

            hctx.fillStyle = '#ffffff';
            hctx.font = 'bold 44px sans-serif';
            const tLines = wrapCanvasLines(hctx, item.title || '', rw, 2);
            let curY = 214;
            tLines.forEach((ln) => {
              hctx.fillText(ln, rx, curY);
              curY += 52;
            });

            curY += 12;
            hctx.fillStyle = '#e2e8f0';
            hctx.font = '27px sans-serif';
            const dLines = wrapCanvasLines(hctx, item.description || '', rw, 6);
            dLines.forEach((ln) => {
              hctx.fillText(ln, rx, curY);
              curY += 37;
            });

            if (Array.isArray(item.tags) && item.tags.length > 0) {
              const tagsLine = item.tags.map((t) => '#' + t).join('   ');
              hctx.fillStyle = '#5eead4';
              hctx.font = 'bold 23px monospace';
              hctx.fillText(tagsLine.slice(0, 58), rx, Math.min(538, curY + 18));
            }

            hctx.fillStyle = '#f0c475';
            hctx.font = 'bold 52px monospace';
            hctx.fillText(priceTxt, rx, 602);

            hctx.textAlign = 'right';
            hctx.fillStyle = '#cbd5e1';
            hctx.font = 'bold 27px sans-serif';
            const sellerLoc = `👤 ${item.seller_name || 'Гость'}${item.city ? ' · 📍 ' + item.city : ''}`;
            hctx.fillText(sellerLoc.slice(0, 34), rx + rw, 600);
          } else {
            drawPhotoFrame(loadedImg, 34, 114, 360, 504, catIcon, 'cover');

            const cx = 420;
            const cw = 656;
            hctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
            hctx.fillRect(cx - 12, 114, cw + 20, 504);
            hctx.strokeStyle = 'rgba(240, 196, 117, 0.45)';
            hctx.lineWidth = 2.5;
            hctx.strokeRect(cx - 12, 114, cw + 20, 504);

            hctx.textAlign = 'left';
            hctx.fillStyle = '#2dd4bf';
            hctx.font = 'bold 25px monospace';
            hctx.fillText(`${catTxt} · ${stTxt}`, cx + 10, 160);

            hctx.fillStyle = '#ffffff';
            hctx.font = 'bold 40px sans-serif';
            const tLines = wrapCanvasLines(hctx, item.title || '', cw - 24, 2);
            let cy = 216;
            tLines.forEach((ln) => {
              hctx.fillText(ln, cx + 10, cy);
              cy += 49;
            });

            cy += 12;
            hctx.fillStyle = '#cbd5e1';
            hctx.font = '27px sans-serif';
            const dLines = wrapCanvasLines(hctx, item.description || '', cw - 24, 4);
            dLines.forEach((ln) => {
              hctx.fillText(ln, cx + 10, cy);
              cy += 38;
            });

            hctx.fillStyle = '#f0c475';
            hctx.font = 'bold 50px monospace';
            hctx.fillText(priceTxt, cx + 10, 592);

            hctx.fillStyle = '#94a3b8';
            hctx.font = '26px sans-serif';
            hctx.textAlign = 'right';
            hctx.fillText(`👤 ${String(item.seller_name || 'Гость').slice(0, 18)}`, cx + cw - 12, 590);

            hctx.textAlign = 'left';
            hctx.fillStyle = '#94a3b8';
            hctx.font = 'bold 23px monospace';
            hctx.fillText(`ВИТРИНА (${slideTag}):`, 1104, 148);
            const startWindow = Math.max(0, Math.min(showcaseItems.length - 5, slideIdx - 2));
            showcaseItems.slice(startWindow, startWindow + 5).forEach((it, idx) => {
              const realIdx = startWindow + idx;
              const ry = 172 + idx * 86;
              const isCur = realIdx === (slideIdx % showcaseItems.length);
              hctx.fillStyle = isCur ? 'rgba(45, 212, 191, 0.24)' : 'rgba(255, 255, 255, 0.04)';
              hctx.fillRect(1100, ry, 402, 74);
              if (isCur) {
                hctx.strokeStyle = 'rgba(240, 196, 117, 0.85)';
                hctx.lineWidth = 2.5;
                hctx.strokeRect(1100, ry, 402, 74);
              }
              hctx.fillStyle = isCur ? '#ffffff' : '#cbd5e1';
              hctx.font = isCur ? 'bold 24px sans-serif' : '22px sans-serif';
              hctx.fillText(String(it.title || '').slice(0, 19), 1116, ry + 34);
              hctx.fillStyle = '#f0c475';
              hctx.font = 'bold 22px monospace';
              hctx.fillText(it.price ? `${it.price} ${it.currency || '€'}` : 'дог.', 1116, ry + 62);
            });
          }
        }

        hctx.fillStyle = 'rgba(45, 212, 191, 0.14)';
        hctx.fillRect(14, h - 66, w - 28, 52);
        hctx.fillStyle = '#e0f2fe';
        hctx.font = 'bold 24px monospace';
        hctx.textAlign = 'center';
        hctx.fillText(
          isExpanded
            ? '◀ ПРЕД / СЛЕД ▶ — ЛИСТАТЬ  ·  СКРОЛЛ — ПРИБЛИЗИТЬ / УМЕНЬШИТЬ  ·  ПКМ / ESC — СВЕРНУТЬ'
            : '🏛️ РЫНОК 3D · ПОДОЙДИ ДЛЯ ПУЛЬТА ЛИСТАНИЯ И КРУПНОГО 3D-ПРОСМОТРА',
          w / 2,
          h - 31
        );

        holoTex.needsUpdate = true;
      }
      drawShowcase();

      const el = document.createElement('div');
      el.className = 'b3d-label';
      el.style.borderColor = 'rgba(240, 196, 117, 0.78)';
      el.innerHTML =
        `<div class="b3d-l-top"><span class="b3d-dot" style="background:#f0c475"></span><span class="b3d-l-title">🛍️ Магазин 3D (Рынок)</span></div>` +
        `<div class="b3d-l-sub">витрина 3× · Groq AI</div>`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        haptic('light');
        startAutoWalkToShop();
      });
      labelsLayer.appendChild(el);

      function setItems(items, stats, mainPavilion) {
        showcaseItems = Array.isArray(items) ? items : [];
        showcaseStats = stats || { total: showcaseItems.length, active: showcaseItems.length };
        if (mainPavilion) shopPavilionData = mainPavilion;
        marketDist.rebuildOwnerNeonContours(
          shopNeonFloors,
          shopPavilionData && shopPavilionData.floors_map,
          shopPavilionData && shopPavilionData.items_by_floor,
          shopDeptFloor
        );
        if (slideIdx >= showcaseItems.length) slideIdx = 0;
        showcaseItems.slice(0, 3).forEach((it) => { if (it && it.photo_url) ensurePhotoLoaded(it.photo_url); });
        drawShowcase();
        emitSlideMeta();
        const subEl = el.querySelector('.b3d-l-sub');
        if (subEl) {
          subEl.textContent = showcaseStats.active > 0
            ? `${showcaseStats.active} лот. · ▲▼ этажи`
            : 'витрина #4 · ▲▼ этажи';
        }
      }

      function stepShopFloor(delta) {
        const d = Number(delta) || 1;
        const nextFl = Math.max(MARKET_MIN_FLOOR, Math.min(MARKET_MAX_FLOOR, shopDeptFloor + d));
        if (nextFl === shopDeptFloor) return shopDeptFloor;
        shopDeptFloor = nextFl;
        holoAnimOffsetY = d > 0 ? -2.4 : 2.4;
        marketDist.rebuildOwnerNeonContours(
          shopNeonFloors,
          shopPavilionData && shopPavilionData.floors_map,
          shopPavilionData && shopPavilionData.items_by_floor,
          shopDeptFloor
        );
        drawShowcase();
        emitSlideMeta();
        return shopDeptFloor;
      }

      function getShopFloor() {
        return shopDeptFloor;
      }

      function stepSlide(delta) {
        if (!showcaseItems.length) return;
        slideIdx = (slideIdx + delta + showcaseItems.length) % showcaseItems.length;
        pauseAutoUntil = simTime + 18.0;
        lastSlideAt = simTime;
        drawShowcase();
        emitSlideMeta();
      }

      function setExpanded(on) {
        const next = Boolean(on);
        if (isExpanded === next) return;
        isExpanded = next;
        if (isExpanded) pauseAutoUntil = simTime + 24.0;
        drawShowcase();
        emitSlideMeta();
      }

      function getCurrentItem() {
        return showcaseItems.length ? showcaseItems[slideIdx % showcaseItems.length] : null;
      }

      function getSlideMeta() {
        return {
          index: showcaseItems.length ? (slideIdx % showcaseItems.length) : 0,
          total: showcaseItems.length,
          item: getCurrentItem(),
          expanded: isExpanded,
        };
      }

      function getFocusTarget() {
        const yaw = group.rotation.y;
        const sinY = Math.sin(yaw);
        const cosY = Math.cos(yaw);
        const localZ = -0.85;
        return new THREE.Vector3(
          group.position.x + localZ * sinY,
          group.position.y + 2.75,
          group.position.z + localZ * cosY
        );
      }

      function update(simT, dtStep, isNear) {
        crown.rotation.y += dtStep * 1.1;
        crown.position.y = (isExpanded ? 5.05 : 4.75) + Math.sin(simT * 2.1) * 0.08;
        innerRing.rotation.z += dtStep * 0.42;
        halo.material.opacity = (isNear || isExpanded) ? 0.96 : 0.52;
        halo.scale.setScalar((isNear || isExpanded) ? (1.06 + 0.03 * Math.sin(simT * 6)) : 1.0);
        halo.material.color.setHex((isNear || isExpanded) ? 0x2dd4bf : 0xf0c475);

        const goalSc = isExpanded ? 1.18 : 1.0;
        const goalY = isExpanded ? 2.75 : 2.55;
        const kS = Math.min(1, dtStep * 7.5);
        curScale += (goalSc - curScale) * kS;
        curPivotY += (goalY - curPivotY) * kS;
        if (Math.abs(holoAnimOffsetY) > 0.005) {
          holoAnimOffsetY += (0 - holoAnimOffsetY) * Math.min(1, dtStep * 11.5);
        } else {
          holoAnimOffsetY = 0;
        }
        holoPivot.scale.set(curScale, curScale, curScale);
        holoPivot.position.y = curPivotY + holoAnimOffsetY;

        if (shopDeptFloor === 0 && showcaseItems.length > 1 && simT >= pauseAutoUntil && simT - lastSlideAt >= 5.2) {
          lastSlideAt = simT;
          slideIdx = (slideIdx + 1) % showcaseItems.length;
          drawShowcase();
          emitSlideMeta();
        }
      }

      return { group, halo, el, setItems, stepSlide, stepShopFloor, getShopFloor, setExpanded, getCurrentItem, getSlideMeta, getFocusTarget, update };
    }
    // Place Flagship Hologram Store on side slot #4 aligned identically with every shop!
    const shopWorldPos = marketToWorld(7.8, 20.0);
    const shopHologram = createShopHologram([shopWorldPos.x, -0.22, shopWorldPos.z], MARKET_ANGLE - Math.PI / 2);

    // --- Build the 7 Permanent 3D Stations ---
    const stationMap = {};

    function buildStationMesh(spec) {
      const group = new THREE.Group();
      const baseColor = spec.color;
      const matSolid = new THREE.MeshStandardMaterial({
        color: baseColor,
        emissive: baseColor,
        emissiveIntensity: 0.36,
        metalness: 0.45,
        roughness: 0.22,
      });
      const matGlass = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: baseColor,
        emissiveIntensity: 0.55,
        metalness: 0.15,
        roughness: 0.1,
        transparent: true,
        opacity: 0.32,
      });
      const matDark = new THREE.MeshStandardMaterial({
        color: 0x1d2028,
        metalness: 0.72,
        roughness: 0.32,
      });
      const matWire = new THREE.MeshBasicMaterial({ color: baseColor, wireframe: true, transparent: true, opacity: 0.56 });

      // Sculpted two-tier metallic pedestal + glowing double halo
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.16, 0.22, 6), matDark);
      pad.position.y = -0.55;
      const padRim = new THREE.Mesh(
        new THREE.TorusGeometry(1.04, 0.032, 8, 24),
        new THREE.MeshBasicMaterial({ color: baseColor, transparent: true, opacity: 0.7 })
      );
      padRim.rotation.x = Math.PI / 2;
      padRim.position.y = -0.44;
      group.add(pad, padRim);
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(1.14, 1.32, 32),
        new THREE.MeshBasicMaterial({ color: baseColor, side: THREE.DoubleSide, transparent: true, opacity: 0.52 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = -0.43;
      group.add(halo);

      let hero = null;
      let spinner = null;

      if (spec.id === 'core') {
        hero = new THREE.Group();
        // Low translucent sanctuary crystal on the dais (Aelita herself is the living 3D heart!)
        const sanctuaryCore = new THREE.Mesh(
          new THREE.CylinderGeometry(0.76, 0.94, 0.14, 18),
          new THREE.MeshStandardMaterial({
            color: 0xd97757, emissive: 0xd97757, emissiveIntensity: 0.45, transparent: true, opacity: 0.55, metalness: 0.3, roughness: 0.25
          })
        );
        sanctuaryCore.position.y = -0.96;
        hero.add(sanctuaryCore);
        // Subtle glowing neural synapse sparks orbiting gently around the central dais
        const synapses = [];
        const synGeo = new THREE.SphereGeometry(0.055, 8, 8);
        for (let sn = 0; sn < 8; sn++) {
          const sMat = new THREE.MeshBasicMaterial({
            color: sn % 2 === 0 ? 0x67e8f9 : 0xffcaa8,
            transparent: true,
            opacity: 0.72,
          });
          const sMesh = new THREE.Mesh(synGeo, sMat);
          const phi = Math.acos(1 - 2 * ((sn + 0.5) / 8));
          const th = Math.PI * (1 + Math.sqrt(5)) * sn;
          sMesh.position.set(
            Math.sin(phi) * Math.cos(th) * 1.15,
            Math.cos(phi) * 0.72,
            Math.sin(phi) * Math.sin(th) * 1.15
          );
          hero.add(sMesh);
          synapses.push({ mesh: sMesh, mat: sMat, phase: sn * 0.85 });
        }
        hero.userData.synapses = synapses;
        hero.position.y = 0.58;
        spinner = new THREE.Group();
        const r1 = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.024, 10, 40), matWire);
        const r2 = new THREE.Mesh(new THREE.TorusGeometry(1.62, 0.018, 10, 40), matWire);
        r2.rotation.x = Math.PI / 2.6;
        spinner.add(r1, r2);
        spinner.position.y = 0.58;

        // 3D Semi-Transparent Floating Hologram (follows Aelita wherever she walks!)
        const holoCanvas = document.createElement('canvas');
        holoCanvas.width = 512;
        holoCanvas.height = 176;
        const hCtx = holoCanvas.getContext('2d');
        const holoTex = new THREE.CanvasTexture(holoCanvas);
        holoTex.minFilter = THREE.LinearFilter;
        const holoMat = new THREE.MeshBasicMaterial({
          map: holoTex,
          transparent: true,
          opacity: 0.94,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const holoMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.45, 1.18), holoMat);
        holoMesh.position.set(0, 2.25, 0.4);
        if (mineOnly) holoMesh.visible = false;
        scene.add(holoMesh);
        hero.userData.coreHolo = holoMesh;
        hero.userData.drawCoreHolo = function (phaseTxt, detailTxt, modelTxt, busy) {
          hCtx.clearRect(0, 0, 512, 176);

          // Soft translucent radial holographic aura (no dark opaque box!)
          const grad = hCtx.createRadialGradient(256, 88, 18, 256, 88, 240);
          grad.addColorStop(0, busy ? 'rgba(103, 232, 249, 0.16)' : 'rgba(217, 119, 87, 0.13)');
          grad.addColorStop(0.7, 'rgba(14, 22, 32, 0.06)');
          grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
          hCtx.fillStyle = grad;
          hCtx.fillRect(0, 0, 512, 176);

          // Delicate translucent hologram corner brackets + faint scanlines
          hCtx.strokeStyle = busy ? 'rgba(103, 232, 249, 0.52)' : 'rgba(240, 196, 117, 0.42)';
          hCtx.lineWidth = 2;
          hCtx.beginPath();
          hCtx.moveTo(22, 36); hCtx.lineTo(22, 18); hCtx.lineTo(48, 18);
          hCtx.moveTo(464, 18); hCtx.lineTo(490, 18); hCtx.lineTo(490, 36);
          hCtx.moveTo(22, 140); hCtx.lineTo(22, 158); hCtx.lineTo(48, 158);
          hCtx.moveTo(464, 158); hCtx.lineTo(490, 158); hCtx.lineTo(490, 140);
          hCtx.stroke();

          hCtx.fillStyle = 'rgba(103, 232, 249, 0.045)';
          for (let sy = 24; sy < 156; sy += 8) {
            hCtx.fillRect(28, sy, 456, 1.5);
          }

          // Text with crisp holographic glow
          hCtx.textAlign = 'center';
          hCtx.shadowColor = busy ? 'rgba(103, 232, 249, 0.72)' : 'rgba(217, 119, 87, 0.62)';
          hCtx.shadowBlur = 10;

          hCtx.fillStyle = busy ? 'rgba(139, 233, 242, 0.88)' : 'rgba(245, 195, 160, 0.82)';
          hCtx.font = 'bold 17px monospace';
          hCtx.fillText(`⚡ АЭЛИТА · ${String(modelTxt || 'Aelita Core').slice(0, 24)}`, 256, 48);

          hCtx.fillStyle = busy ? 'rgba(235, 252, 255, 0.95)' : 'rgba(255, 244, 234, 0.88)';
          hCtx.font = 'bold 26px sans-serif';
          const cleanPh = String(phaseTxt || 'На связи').replace(/^[^\wА-Яа-яЁё]+/, '').trim().slice(0, 30);
          hCtx.fillText(cleanPh || 'На связи', 256, 94);

          hCtx.shadowBlur = 5;
          hCtx.fillStyle = 'rgba(176, 226, 242, 0.80)';
          hCtx.font = '16px monospace';
          const cleanDet = String(detailTxt || 'Живу на базе · на связи').replace(/\s+/g, ' ').trim().slice(0, 44);
          hCtx.fillText(cleanDet, 256, 134);

          hCtx.shadowBlur = 0;
          holoTex.needsUpdate = true;
        };
        hero.userData.drawCoreHolo('На связи', 'Живу на базе · готова к задачам', 'Aelita Core', false);

        // Glowing Activity Circle on the floor around Core (active stations glide INTO this ring!)
        const actRing = new THREE.Mesh(
          new THREE.RingGeometry(3.05, 3.22, 48),
          new THREE.MeshBasicMaterial({ color: 0xd97757, side: THREE.DoubleSide, transparent: true, opacity: 0.34 })
        );
        actRing.rotation.x = -Math.PI / 2;
        actRing.position.y = -0.46;
        group.add(hero, spinner, actRing);
      } else if (spec.id === 'memory') {
        hero = new THREE.Group();
        // 3D Server NAS / RAID Drive Array (4 hot-swap HDD/SSD bays with live activity LEDs)
        const cageMat = new THREE.MeshStandardMaterial({ color: 0x1a1d24, metalness: 0.78, roughness: 0.3 });
        const trayMat = new THREE.MeshStandardMaterial({ color: 0x2c313c, metalness: 0.65, roughness: 0.35 });
        const cage = new THREE.Mesh(new THREE.BoxGeometry(1.24, 1.48, 0.96), cageMat);
        cage.position.y = 0.32;
        hero.add(cage);

        const driveLeds = [];
        const baySpecs = [
          { title: 'READ / FILES', sub: 'последний файл', color: '#67e8f9' },
          { title: 'INNER_WORLD',  sub: 'душа и заметки', color: '#e6845e' },
          { title: 'STATUS',    sub: 'долгая память',  color: '#f0c475' },
          { title: 'SYSTEM',    sub: 'правила · ON',   color: '#8be29a' },
        ];
        const bayPlates = [];
        for (let b = 0; b < 4; b++) {
          const by = -0.18 + b * 0.32;
          // Hot-swap drive tray
          const tray = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.22, 0.98), trayMat);
          tray.position.set(0, by, 0.02);
          // Gold accent handle bar on left
          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.06), matSolid);
          handle.position.set(-0.44, by, 0.52);

          // Live OLED nameplate right between gold handle and green LEDs
          const bc = document.createElement('canvas');
          bc.width = 256;
          bc.height = 68;
          const bCtx = bc.getContext('2d');
          const bTex = new THREE.CanvasTexture(bc);
          bTex.minFilter = THREE.LinearFilter;
          const plate = new THREE.Mesh(
            new THREE.PlaneGeometry(0.62, 0.17),
            new THREE.MeshBasicMaterial({ map: bTex })
          );
          plate.position.set(-0.045, by, 0.518);

          const specBay = baySpecs[b];
          const drawBay = (titleTxt, subTxt, accentHex) => {
            bCtx.fillStyle = '#0e1118';
            bCtx.fillRect(0, 0, 256, 68);
            bCtx.strokeStyle = 'rgba(240, 196, 117, 0.28)';
            bCtx.lineWidth = 2;
            bCtx.strokeRect(2, 2, 252, 64);
            bCtx.fillStyle = accentHex || specBay.color;
            bCtx.font = 'bold 24px monospace';
            bCtx.fillText(String(titleTxt || specBay.title).slice(0, 16), 10, 31);
            bCtx.fillStyle = '#cbd5e1';
            bCtx.font = '16px monospace';
            bCtx.fillText(String(subTxt || specBay.sub).slice(0, 22), 10, 56);
            bTex.needsUpdate = true;
          };
          drawBay(specBay.title, specBay.sub, specBay.color);
          bayPlates.push({ drawBay });

          // Power LED (green) + Read/Write activity LED (amber/cyan)
          const pwrMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
          const pwrLed = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.05), pwrMat);
          pwrLed.position.set(0.32, by, 0.52);

          const rwMat = new THREE.MeshBasicMaterial({ color: 0xf0c475 });
          const rwLed = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.05), rwMat);
          rwLed.position.set(0.44, by, 0.52);
          hero.add(tray, handle, plate, pwrLed, rwLed);
          driveLeds.push({ rwMat, pwrMat, phase: b * 1.3 });
        }
        hero.userData.driveLeds = driveLeds;
        hero.userData.bayPlates = bayPlates;
        hero.position.y = 0.12;

        spinner = new THREE.Mesh(new THREE.TorusGeometry(1.06, 0.028, 10, 36), matWire);
        spinner.rotation.x = Math.PI / 2;
        spinner.position.y = 1.12;
        group.add(hero, spinner);
      } else if (spec.id === 'forge') {
        hero = new THREE.Group();
        // Satisfactory-style Assembly Workbench with 2 articulated welding arms + glowing code block + sparks
        const benchMat = new THREE.MeshStandardMaterial({ color: 0x1c2028, metalness: 0.78, roughness: 0.32 });
        const armMat = new THREE.MeshStandardMaterial({ color: 0x323846, metalness: 0.72, roughness: 0.28 });
        const accentMat = new THREE.MeshStandardMaterial({
          color: 0xe6845e, emissive: 0xe6845e, emissiveIntensity: 0.55, metalness: 0.45, roughness: 0.3
        });

        // Workbench table & glowing assembly pad
        const table = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.22, 1.04), benchMat);
        table.position.y = -0.18;
        const trimFront = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.05, 0.04), accentMat);
        trimFront.position.set(0, -0.18, 0.53);
        const trimBack = trimFront.clone();
        trimBack.position.z = -0.53;
        const workPad = new THREE.Mesh(
          new THREE.BoxGeometry(0.76, 0.04, 0.64),
          new THREE.MeshStandardMaterial({ color: 0x261a16, emissive: 0xe6845e, emissiveIntensity: 0.35, roughness: 0.4 })
        );
        workPad.position.y = -0.05;
        hero.add(table, trimFront, trimBack, workPad);

        // Central glowing Code Block being welded/assembled
        const codeBlockGroup = new THREE.Group();
        codeBlockGroup.position.set(0, 0.42, 0);
        const codeCoreMat = new THREE.MeshStandardMaterial({
          color: 0xffa87a, emissive: 0xe6845e, emissiveIntensity: 0.75, metalness: 0.25, roughness: 0.2, transparent: true, opacity: 0.9
        });
        const codeCore = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), codeCoreMat);
        const codeCage = new THREE.Mesh(
          new THREE.BoxGeometry(0.52, 0.52, 0.52),
          new THREE.MeshBasicMaterial({ color: 0xffd2b3, wireframe: true, transparent: true, opacity: 0.65 })
        );
        codeBlockGroup.add(codeCore, codeCage);
        hero.add(codeBlockGroup);

        // Two articulated mini-manipulator arms (left & right)
        const buildArm = (side) => {
          const mount = new THREE.Group();
          mount.position.set(side * 0.62, -0.06, 0);
          const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.14, 10), armMat);
          base.position.y = 0.06;
          mount.add(base);

          const shoulder = new THREE.Group();
          shoulder.position.y = 0.12;
          const lower = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.56, 0.11), armMat);
          lower.position.y = 0.28;
          const joint = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 10), accentMat);
          joint.position.y = 0.56;
          shoulder.add(lower, joint);

          const elbow = new THREE.Group();
          elbow.position.y = 0.56;
          const upper = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.48, 0.085), armMat);
          upper.position.y = 0.24;
          const nozzle = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.16, 8), accentMat);
          nozzle.position.y = 0.54;
          const flashMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.0 });
          const flash = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 8), flashMat);
          flash.position.y = 0.64;
          elbow.add(upper, nozzle, flash);

          shoulder.add(elbow);
          mount.add(shoulder);
          // Default inward lean toward center code block
          shoulder.rotation.z = side * 0.42;
          elbow.rotation.z = side * 1.18;
          hero.add(mount);
          return { side, shoulder, elbow, flash, flashMat };
        };

        const armL = buildArm(-1);
        const armR = buildArm(1);

        // Welding sparks pool
        const sparks = [];
        for (let s = 0; s < 6; s++) {
          const spMat = new THREE.MeshBasicMaterial({ color: s % 2 === 0 ? 0xffe082 : 0xff7043, transparent: true, opacity: 0 });
          const spMesh = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.045), spMat);
          spMesh.position.set(0, 0.42, 0);
          hero.add(spMesh);
          sparks.push({
            mesh: spMesh,
            mat: spMat,
            phase: s * 0.47,
            vx: (Math.sin(s * 2.3) * 0.45),
            vz: (Math.cos(s * 1.9) * 0.45),
          });
        }

        hero.userData.forgeRig = { codeBlockGroup, codeCoreMat, armL, armR, sparks };
        hero.position.y = 0.24;

        spinner = new THREE.Mesh(new THREE.TorusGeometry(1.04, 0.036, 10, 28), matWire);
        spinner.rotation.x = Math.PI / 2;
        spinner.position.y = 0.48;
        group.add(hero, spinner);
      } else if (spec.id === 'terminal') {
        hero = new THREE.Group();
        const frame = new THREE.Mesh(new THREE.BoxGeometry(1.66, 1.12, 0.14), matDark);
        const termCanvas = document.createElement('canvas');
        termCanvas.width = 384;
        termCanvas.height = 240;
        const tCtx = termCanvas.getContext('2d');
        const termTex = new THREE.CanvasTexture(termCanvas);
        termTex.minFilter = THREE.LinearFilter;
        const termMat = new THREE.MeshBasicMaterial({ map: termTex });
        const screenFront = new THREE.Mesh(new THREE.PlaneGeometry(1.52, 0.98), termMat);
        screenFront.position.z = 0.075;
        const screenBack = new THREE.Mesh(new THREE.PlaneGeometry(1.52, 0.98), termMat);
        screenBack.position.z = -0.075;
        screenBack.rotation.y = Math.PI;
        hero.add(frame, screenFront, screenBack);
        hero.position.y = 0.62;
        hero.userData.termLogs = [
          { kind: 'cmd', text: '$ 3d-mine status --live' },
          { kind: 'ok',  text: '[vps] system online · ready' },
        ];
        hero.userData.pcOnline = false;
        hero.userData.drawTerm = function (logsInput, blinkOn, pcOnline) {
          if (Array.isArray(logsInput) && logsInput.length > 0) {
            hero.userData.termLogs = logsInput.slice(-7);
          } else if (typeof logsInput === 'string' && logsInput.trim()) {
            hero.userData.termLogs.push({ kind: 'cmd', text: '$ ' + logsInput.trim() });
            if (hero.userData.termLogs.length > 7) hero.userData.termLogs = hero.userData.termLogs.slice(-7);
          }
          if (typeof pcOnline === 'boolean') hero.userData.pcOnline = pcOnline;

          const lines = hero.userData.termLogs || [];
          tCtx.fillStyle = '#070b10';
          tCtx.fillRect(0, 0, 384, 240);

          // Window top bar
          tCtx.fillStyle = '#141a24';
          tCtx.fillRect(0, 0, 384, 28);
          ['#ef4444', '#f59e0b', '#22c55e'].forEach((c, idx) => {
            tCtx.fillStyle = c;
            tCtx.beginPath();
            tCtx.arc(16 + idx * 16, 14, 4.5, 0, Math.PI * 2);
            tCtx.fill();
          });
          tCtx.fillStyle = '#94a3b8';
          tCtx.font = 'bold 13px monospace';
          tCtx.fillText('console — 3d-mine', 68, 18);

          // Live status badge on top-right
          tCtx.fillStyle = hero.userData.pcOnline ? '#22c55e' : '#64748b';
          tCtx.font = 'bold 12px monospace';
          tCtx.fillText(hero.userData.pcOnline ? '● ONLINE' : '○ STANDBY', 302, 18);

          // Live scrolling log lines (last 7 lines)
          tCtx.font = '13px monospace';
          let y = 50;
          lines.slice(-7).forEach((ln) => {
            const k = ln.kind || 'log';
            const txt = String(ln.text || '').replace(/\s+/g, ' ').slice(0, 44);
            if (k === 'cmd') tCtx.fillStyle = '#4ade80';
            else if (k === 'err') tCtx.fillStyle = '#f87171';
            else if (k === 'ok') tCtx.fillStyle = '#38bdf8';
            else tCtx.fillStyle = '#cbd5e1';
            tCtx.fillText(txt, 10, y);
            y += 22;
          });

          // Live prompt at bottom
          tCtx.fillStyle = '#22c55e';
          tCtx.font = 'bold 14px monospace';
          tCtx.fillText('3d-mine:~$ ' + (blinkOn ? '█' : ' '), 10, 224);
          tCtx.fillStyle = '#67c8e2';
          tCtx.font = '11px monospace';
          tCtx.fillText('[клик: открыть CMD]', 244, 224);

          termTex.needsUpdate = true;
        };
        hero.userData.drawTerm(null, true, false);

        const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 0.54, 12), matDark);
        stand.position.y = -0.14;
        const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.07, 0.44), matDark);
        basePlate.position.y = -0.4;
        group.add(hero, stand, basePlate);
      } else if (spec.id === 'agents') {
        hero = new THREE.Group();
        const baseHex = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.98, 0.34, 6), matSolid);
        const dome = new THREE.Mesh(new THREE.SphereGeometry(0.56, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), matGlass);
        dome.position.y = 0.16;
        hero.add(baseHex, dome);
        hero.position.y = -0.14;
        spinner = new THREE.Mesh(new THREE.TorusGeometry(0.98, 0.036, 10, 32), matWire);
        spinner.rotation.x = Math.PI / 2;
        spinner.position.y = 0.36;
        group.add(hero, spinner);
      } else if (spec.id === 'portal') {
        hero = new THREE.Group();
        // Recognizable 3D Telegram medallion (#2AABEE) + sculpted white 3D paper plane
        const tgDiscMat = new THREE.MeshStandardMaterial({
          color: 0x2aabee, emissive: 0x1d8ac8, emissiveIntensity: 0.45, metalness: 0.35, roughness: 0.2
        });
        const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.84, 0.16, 32), tgDiscMat);
        disc.rotation.x = Math.PI / 2;
        const rim = new THREE.Mesh(
          new THREE.TorusGeometry(0.86, 0.055, 12, 36),
          new THREE.MeshStandardMaterial({ color: 0x7dd3fc, emissive: 0x2aabee, emissiveIntensity: 0.65, metalness: 0.4, roughness: 0.2 })
        );
        // Sculpted Telegram paper plane (left/right wings + fold)
        const planeShape = new THREE.Shape();
        planeShape.moveTo(0.46, 0.28);
        planeShape.lineTo(-0.46, -0.02);
        planeShape.lineTo(-0.08, -0.14);
        planeShape.lineTo(0.14, -0.38);
        planeShape.lineTo(0.24, -0.12);
        planeShape.closePath();
        const planeGeo = new THREE.ExtrudeGeometry(planeShape, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2 });
        planeGeo.center();
        const planeMat = new THREE.MeshStandardMaterial({
          color: 0xffffff, emissive: 0xdbeafe, emissiveIntensity: 0.35, metalness: 0.15, roughness: 0.2
        });
        const planeFront = new THREE.Mesh(planeGeo, planeMat);
        planeFront.position.z = 0.11;
        const planeBack = planeFront.clone();
        planeBack.position.z = -0.11;
        hero.add(disc, rim, planeFront, planeBack);
        hero.position.y = 0.62;

        // Subtle orbiting signal ring around the Telegram badge
        spinner = new THREE.Mesh(
          new THREE.TorusGeometry(1.12, 0.024, 8, 36),
          new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.62 })
        );
        spinner.rotation.x = Math.PI / 2.2;
        spinner.position.y = 0.62;
        group.add(hero, spinner);
      } else if (spec.id === 'pc_bridge') {
        hero = new THREE.Group();
        const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.68, 0.78), matDark);
        const coreBar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.22, 0.82), matSolid);
        hero.add(chassis, coreBar);
        hero.position.y = 0.22;
        spinner = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.62, 6), matWire);
        spinner.position.y = 1.05;
        group.add(hero, spinner);
      }

      // Invisible hit sphere for comfortable finger tap
      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(1.35, 10, 10),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.y = 0.35;
      hit.userData = { nodeKind: 'station', stationId: spec.id };
      group.add(hit);
      clickableMeshes.push(hit);

      scene.add(group);

      // Crisp HTML 3D label floating above the station
      const labelEl = document.createElement('div');
      labelEl.className = 'b3d-label';
      labelEl.dataset.station = spec.id;
      labelEl.innerHTML =
        `<div class="b3d-l-top"><span class="b3d-dot" style="background:${spec.hex}"></span><span class="b3d-l-title">${spec.icon} ${spec.name}</span></div>` +
        `<div class="b3d-l-sub">ожидание…</div>`;
      labelEl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        haptic('light');
        startAutoWalkTo(spec.id);
      });
      labelsLayer.appendChild(labelEl);

      return {
        spec,
        group,
        hero,
        baseY: hero ? hero.position.y : 0,
        spinner,
        halo,
        matSolid,
        labelEl,
        targetPos: new THREE.Vector3(...WORLD_LAYOUT.pos[spec.id]),
        activeEnergy: 0,
        holdUntil: 0,
        lastSeenTs: 0,
        stats: { count: 0, active: false, last_label: '', last_sec: 0 },
      };
    }

    STATIONS.forEach((sp) => {
      const node = buildStationMesh(sp);
      node.group.position.copy(node.targetPos);
      stationMap[sp.id] = node;
    });

    // --- 3D Glowing Dashed Directional Energy Conduits (thin fiber-optic lines) ---
    const tubeUnitGeo = new THREE.CylinderGeometry(0.015, 0.015, 1, 6, 1, true);
    const upAxis = new THREE.Vector3(0, 1, 0);
    const linkDir = new THREE.Vector3();
    const linkMid = new THREE.Vector3();

    function makeFlowTexture() {
      const c = document.createElement('canvas');
      c.width = 32;
      c.height = 128;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, 32, 128);
      // Glowing directional dash with bright leading head + soft tail (shows flow direction!)
      const g = ctx.createLinearGradient(0, 10, 0, 96);
      g.addColorStop(0.0, 'rgba(255,255,255,0.0)');
      g.addColorStop(0.55, 'rgba(255,255,255,0.72)');
      g.addColorStop(0.88, 'rgba(255,255,255,1.0)');
      g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 10, 32, 86);
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(1, 5);
      return tex;
    }

    const linkObjs = LINKS.map(([aId, bId, colorHex]) => {
      const tex = makeFlowTexture();
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        map: tex,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(tubeUnitGeo, mat);
      scene.add(mesh);
      return { aId, bId, mesh, mat, tex, baseColor: colorHex, flowDir: 1, flowBoost: 0 };
    });

    // --- Dynamic Traveling Data Packets ---
    const packets = [];
    const packetGeo = new THREE.SphereGeometry(0.085, 10, 10);
    function activateStation(sid, holdSec = 6.5) {
      const node = stationMap[sid];
      if (!node) return;
      node.activeEnergy = 1.0;
      node.holdUntil = Math.max(node.holdUntil || 0, simTime + holdSec);
      if (sid !== 'core' && typeof assignAelitaTask === 'function') {
        assignAelitaTask(sid, holdSec + 1.0);
      }
    }
    function spawnPacket(fromId, toId, colorHex, speed = 0.65, scale = 1.0, delayT = 0) {
      if (!stationMap[fromId] || !stationMap[toId]) return;
      // Set dashed conduit flow direction & boost along the active link!
      const lk = linkObjs.find((l) => (l.aId === fromId && l.bId === toId) || (l.aId === toId && l.bId === fromId));
      if (lk) {
        lk.flowDir = (lk.aId === fromId) ? 1 : -1;
        lk.flowBoost = 1.0;
      }
      if (packets.length > 52) {
        const old = packets.shift();
        scene.remove(old.mesh);
      }
      const mat = new THREE.MeshBasicMaterial({ color: colorHex });
      const mesh = new THREE.Mesh(packetGeo, mat);
      mesh.scale.setScalar(scale);
      mesh.visible = (delayT >= 0);
      scene.add(mesh);
      packets.push({ fromId, toId, mesh, t: delayT, speed, arcH: 0.75 + Math.random() * 0.85 });
    }
    function spawnPacketTrain(fromId, toId, colorHex, count = 3, speed = 0.60, scale = 1.28) {
      for (let i = 0; i < count; i++) {
        spawnPacket(fromId, toId, colorHex, speed, scale, -i * 0.22);
      }
    }

    // --- Dynamic Subagent 3D Drones ---
    const droneMap = new Map(); // id -> { group, beam, el, data, angle }
    const DEFAULT_CREW = [
      { id: 'crew_research', role: 'Поиск и анализ', type: 'research', status: 'standby', duration_sec: 0, detail: 'Дежурный субагент: разведка кода и файлов' },
      { id: 'crew_coder', role: 'Код и сборка', type: 'coder', status: 'standby', duration_sec: 0, detail: 'Дежурный субагент: правки, скрипты и тесты' },
      { id: 'crew_media', role: 'Медиа и UI', type: 'media', status: 'standby', duration_sec: 0, detail: 'Дежурный субагент: видео, сцены и Mini App' },
    ];

    function makeZzzTexture() {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 96;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, 128, 96);
      ctx.font = 'bold 28px sans-serif';
      ctx.fillStyle = 'rgba(155, 232, 242, 0.92)';
      ctx.fillText('z', 22, 74);
      ctx.font = 'bold 34px sans-serif';
      ctx.fillStyle = 'rgba(186, 240, 255, 0.95)';
      ctx.fillText('Z', 48, 52);
      ctx.font = 'bold 40px sans-serif';
      ctx.fillStyle = 'rgba(220, 248, 255, 1.0)';
      ctx.fillText('Z', 78, 34);
      const tex = new THREE.CanvasTexture(c);
      tex.minFilter = THREE.LinearFilter;
      return tex;
    }
    const zzzSharedTex = makeZzzTexture();

    function makeLaptopCodeTexture() {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 80;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#07131c';
      ctx.fillRect(0, 0, 128, 80);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.strokeRect(2, 2, 124, 76);
      const colors = ['#4ade80', '#38bdf8', '#f0c475', '#e2e8f0', '#67e8f9'];
      for (let r = 0; r < 6; r++) {
        ctx.fillStyle = colors[r % colors.length];
        ctx.fillRect(10 + (r % 2) * 10, 12 + r * 10, 42 + ((r * 23) % 52), 5);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.minFilter = THREE.LinearFilter;
      return tex;
    }
    const laptopCodeTex = makeLaptopCodeTexture();

    function buildAgentFigure(col) {
      const g = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({
        color: col, emissive: col, emissiveIntensity: 0.32, metalness: 0.35, roughness: 0.28
      });
      const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c2029, metalness: 0.72, roughness: 0.3 });
      const deskSurfaceMat = new THREE.MeshStandardMaterial({ color: 0x242a36, metalness: 0.65, roughness: 0.35 });
      const visorMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9 });
      const trimMat = new THREE.MeshBasicMaterial({ color: col });

      // --- Permanent Personal Workstation: Chair + Desk + Articulated Laptop ---
      const deskGroup = new THREE.Group();
      // Office chair
      const chairBase = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.05, 10), darkMat);
      chairBase.position.set(0, 0.03, -0.04);
      const chairStem = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.28, 8), darkMat);
      chairStem.position.set(0, 0.18, -0.04);
      const chairSeat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.38), deskSurfaceMat);
      chairSeat.position.set(0, 0.33, -0.02);
      const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.44, 0.06), deskSurfaceMat);
      chairBack.position.set(0, 0.56, -0.20);
      deskGroup.add(chairBase, chairStem, chairSeat, chairBack);

      // Desk with legs + front glowing LED trim
      const deskTop = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.055, 0.54), deskSurfaceMat);
      deskTop.position.set(0, 0.56, 0.44);
      const legDeskL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 0.48), darkMat);
      legDeskL.position.set(-0.44, 0.275, 0.44);
      const legDeskR = legDeskL.clone();
      legDeskR.position.x = 0.44;
      const deskTrim = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.025, 0.03), trimMat);
      deskTrim.position.set(0, 0.56, 0.715);
      deskGroup.add(deskTop, legDeskL, legDeskR, deskTrim);

      // 3D Laptop sitting on desk (base keyboard + hinged lid that opens when working & shuts when sleeping!)
      const lapBase = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.024, 0.28), darkMat);
      lapBase.position.set(0, 0.60, 0.42);
      const lapKeys = new THREE.Mesh(
        new THREE.PlaneGeometry(0.36, 0.18),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.35 })
      );
      lapKeys.rotation.x = -Math.PI / 2;
      lapKeys.position.set(0, 0.614, 0.40);

      const laptopLid = new THREE.Group();
      laptopLid.position.set(0, 0.61, 0.55); // hinge at back edge of laptop
      const lidShell = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.27, 0.02), darkMat);
      lidShell.position.set(0, 0.135, 0);
      const laptopScreenMat = new THREE.MeshBasicMaterial({ map: laptopCodeTex, transparent: true, opacity: 0.92 });
      const lidScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.23), laptopScreenMat);
      lidScreen.position.set(0, 0.135, -0.012);
      lidScreen.rotation.y = Math.PI; // faces toward the seated agent (-Z -> +Z)
      laptopLid.add(lidShell, lidScreen);
      deskGroup.add(lapBase, lapKeys, laptopLid);

      // --- Seated Subagent Humanoid (legs seated + waist-pivoted upperBody for sleeping/typing!) ---
      // Seated thighs & calves
      const thighL = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.24, 8), darkMat);
      thighL.rotation.x = Math.PI / 2;
      thighL.position.set(-0.095, 0.39, 0.11);
      const thighR = thighL.clone();
      thighR.position.x = 0.095;
      const calfL = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.05, 0.32, 8), darkMat);
      calfL.position.set(-0.095, 0.22, 0.22);
      const calfR = calfL.clone();
      calfR.position.x = 0.095;

      const upperBody = new THREE.Group();
      upperBody.position.set(0, 0.40, -0.02); // waist pivot on the chair seat

      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.42, 10), bodyMat);
      torso.position.y = 0.22;

      const headGroup = new THREE.Group();
      headGroup.position.set(0, 0.54, 0);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 14, 12), bodyMat);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.08, 0.12), visorMat);
      visor.position.set(0, 0.01, 0.12);
      headGroup.add(head, visor);

      // Articulated arms pivoted at shoulders
      function makeArm(xOff) {
        const p = new THREE.Group();
        p.position.set(xOff, 0.38, 0.02);
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 0.34, 8), bodyMat);
        arm.position.y = -0.17;
        p.add(arm);
        return p;
      }
      const armL = makeArm(-0.22);
      const armR = makeArm(0.22);

      upperBody.add(torso, headGroup, armL, armR);

      // Floating animated "Zzz" sleep sprite above head (visible when sleeping!)
      const zzzMat = new THREE.MeshBasicMaterial({
        map: zzzSharedTex, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false
      });
      const zzzMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.40), zzzMat);
      zzzMesh.position.set(0.20, 1.15, 0.18);

      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(1.15, 1.35, 1.15),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(0, 0.65, 0.22);

      g.add(deskGroup, thighL, thighR, calfL, calfR, upperBody, zzzMesh, hit);
      return {
        g, bodyMat, visorMat, trimMat, hit,
        upperBody, headGroup, armL, armR,
        deskGroup, laptopLid, laptopScreenMat, lapKeys, zzzMesh, zzzMat,
      };
    }

    function emitSubagentSelect(dr) {
      if (!dr || !dr.data) return;
      const isAwake = dr.data.status === 'running' || simTime < (dr.localWakeUntil || 0);
      const stTxt = isAwake
        ? '⌨️ Работает за ноутбуком'
        : (dr.data.status === 'error' ? '✗ Завершён с ошибкой' : '😴 Спит — нажми, чтобы разбудить и дать задачу');
      onSelectNode({
        kind: 'subagent',
        agentId: dr.data.id,
        role: dr.data.role || dr.data.type || 'Субагент',
        type: dr.data.type || 'agent',
        title: `🧑‍💻 ${dr.data.role}`,
        subtitle: `${stTxt} · #${dr.data.id}`,
        status: isAwake ? 'running' : dr.data.status,
        duration: dr.data.duration_sec,
        detail: dr.data.detail || 'Субагент системы Аэлиты',
      });
    }

    function syncSubagentDrones(subagents) {
      const realList = Array.isArray(subagents) && subagents.length > 0 ? subagents.slice(0, 6) : DEFAULT_CREW;
      const keep = new Set(realList.map((s) => s.id));

      for (const [id, dr] of droneMap.entries()) {
        if (!keep.has(id)) {
          scene.remove(dr.group);
          scene.remove(dr.beam);
          const ci = clickableMeshes.indexOf(dr.hit);
          if (ci !== -1) clickableMeshes.splice(ci, 1);
          dr.el.remove();
          droneMap.delete(id);
        }
      }

      realList.forEach((sa, idx) => {
        let dr = droneMap.get(sa.id);
        if (!dr) {
          const fig = buildAgentFigure(0x8be29a);
          fig.hit.userData = { nodeKind: 'subagent', agentId: sa.id };
          clickableMeshes.push(fig.hit);
          scene.add(fig.g);

          const beamGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
          const beamMat = new THREE.LineBasicMaterial({ color: 0x8be29a, transparent: true, opacity: 0.32 });
          const beam = new THREE.Line(beamGeo, beamMat);
          scene.add(beam);

          const el = document.createElement('div');
          el.className = 'b3d-label drone';
          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            haptic('light');
            emitSubagentSelect(dr);
          });
          labelsLayer.appendChild(el);

          dr = {
            group: fig.g,
            hit: fig.hit,
            bodyMat: fig.bodyMat,
            visorMat: fig.visorMat,
            trimMat: fig.trimMat,
            upperBody: fig.upperBody,
            headGroup: fig.headGroup,
            armL: fig.armL,
            armR: fig.armR,
            deskGroup: fig.deskGroup,
            laptopLid: fig.laptopLid,
            laptopScreenMat: fig.laptopScreenMat,
            lapKeys: fig.lapKeys,
            zzzMesh: fig.zzzMesh,
            zzzMat: fig.zzzMat,
            beam,
            beamMat,
            el,
            data: sa,
            idx,
            localWakeUntil: 0,
            prevVisualRun: null,
          };
          droneMap.set(sa.id, dr);
        }
        dr.data = sa;
        dr.idx = idx;
        dr.hit.userData.agentId = sa.id;
        dr.deskGroup.visible = true;
      });
    }

    // --- Dynamic VPS Linux Process Satellites with live connection beams ---
    const procSats = [];
    const satGeo = new THREE.OctahedronGeometry(0.22, 1);
    const satRingGeo = new THREE.TorusGeometry(0.34, 0.022, 6, 20);
    function getProcessAnchorId(name) {
      const low = String(name || '').toLowerCase();
      if (low.includes('tg_bot') || low.includes('miniapp') || low.includes('cloudflared')) return 'portal';
      if (low.includes('agy') || low.includes('agent')) return 'core';
      if (low.includes('ssh') || low.includes('ffmpeg') || low.includes('mediamtx')) return 'terminal';
      return 'memory';
    }
    function syncProcessSatellites(processes) {
      const grouped = new Map();
      const raw = Array.isArray(processes) ? processes : [];
      raw.forEach((p) => {
        const name = String(p.name || '').trim();
        if (!name) return;
        const key = name.toLowerCase();
        if (!grouped.has(key)) {
          grouped.set(key, {
            name,
            cpu: Number(p.cpu || 0),
            ram_mb: Number(p.ram_mb || 0),
            pids: [p.pid],
            count: 1,
            key: Boolean(p.key),
          });
        } else {
          const g = grouped.get(key);
          g.cpu = +(g.cpu + Number(p.cpu || 0)).toFixed(1);
          g.ram_mb = Math.round(g.ram_mb + Number(p.ram_mb || 0));
          g.pids.push(p.pid);
          g.count += 1;
          g.key = g.key || Boolean(p.key);
        }
      });
      const list = Array.from(grouped.values()).slice(0, 10);
      while (procSats.length > list.length) {
        const old = procSats.pop();
        scene.remove(old.mesh);
        scene.remove(old.beam);
        old.el.remove();
      }
      list.forEach((p, idx) => {
        let sat = procSats[idx];
        const anchorId = getProcessAnchorId(p.name);
        const anchorColor = (stationMap[anchorId] && stationMap[anchorId].spec.color) || 0x8be9f2;
        if (!sat) {
          const group = new THREE.Group();
          const mat = new THREE.MeshStandardMaterial({
            color: anchorColor,
            emissive: anchorColor,
            emissiveIntensity: 0.55,
            metalness: 0.35,
            roughness: 0.2,
          });
          const core = new THREE.Mesh(satGeo, mat);
          const ringMat = new THREE.MeshBasicMaterial({ color: anchorColor, transparent: true, opacity: 0.65 });
          const ring = new THREE.Mesh(satRingGeo, ringMat);
          ring.rotation.x = Math.PI / 2;
          group.add(core, ring);
          scene.add(group);

          const beamGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
          const beamMat = new THREE.LineBasicMaterial({ color: anchorColor, transparent: true, opacity: 0.58 });
          const beam = new THREE.Line(beamGeo, beamMat);
          scene.add(beam);

          const el = document.createElement('div');
          el.className = 'b3d-label proc';
          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            haptic('light');
            const pr = sat.data;
            const pidStr = Array.isArray(pr.pids) ? pr.pids.join(', ') : String(pr.pid || '');
            onSelectNode({
              kind: 'process',
              title: `⚙️ ${pr.name}` + (pr.count > 1 ? ` ×${pr.count}` : ''),
              subtitle: `PID #${pidStr} · Реальный процесс VPS Linux`,
              status: 'running',
              duration: 0,
              detail: `CPU: ${pr.cpu}% · RAM: ${pr.ram_mb} MB` + (pr.key ? ' · Ключевой сервис' : ' · Фоновый процесс'),
            });
          });
          labelsLayer.appendChild(el);
          sat = {
            mesh: group,
            mat,
            ringMat,
            beam,
            beamMat,
            el,
            data: p,
            anchorId,
            phase: idx * ((Math.PI * 2) / Math.max(1, list.length)),
          };
          procSats.push(sat);
        }
        sat.data = p;
        sat.anchorId = anchorId;
        const ramScale = 0.76 + Math.min(0.85, (p.ram_mb || 20) / 420);
        sat.mesh.scale.setScalar(ramScale);
        const col = p.cpu > 5 ? 0xd97757 : (p.key ? anchorColor : 0x8b95a8);
        sat.mat.color.setHex(col);
        sat.mat.emissive.setHex(col);
        sat.ringMat.color.setHex(col);
        sat.beamMat.color.setHex(col);
        sat.beamMat.opacity = p.key ? 0.62 : 0.25;
        const dot = p.key ? '<span style="color:#8be29a">●</span> ' : '';
        const cnt = p.count > 1 ? `×${p.count} ` : '';
        sat.el.innerHTML = `${dot}<span>${String(p.name || '').slice(0, 15)}</span> ${cnt}<b>${Number(p.cpu || 0).toFixed(1)}%</b>`;
      });
    }

    // --- Playable 3D Roblox-Style Operator Character ('walk' mode) ---
    const WALK_GROUND_Y = -0.22;
    function buildPlayerCharacter() {
      const root = new THREE.Group();

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x67e8f9,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.62,
      });
      const footRing = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.48, 28), ringMat);
      footRing.rotation.x = -Math.PI / 2;
      footRing.position.y = 0.02;
      root.add(footRing);

      const bodyGroup = new THREE.Group();
      root.add(bodyGroup);

      const jacketMat = new THREE.MeshStandardMaterial({
        color: 0xd97757,
        emissive: 0xd97757,
        emissiveIntensity: 0.25,
        metalness: 0.22,
        roughness: 0.42,
      });
      const pantsMat = new THREE.MeshStandardMaterial({
        color: 0x212634,
        metalness: 0.25,
        roughness: 0.6,
      });
      const shoeMat = new THREE.MeshStandardMaterial({
        color: 0x67e8f9,
        emissive: 0x67e8f9,
        emissiveIntensity: 0.35,
        metalness: 0.3,
        roughness: 0.35,
      });
      const skinMat = new THREE.MeshStandardMaterial({
        color: 0xf1c7a6,
        metalness: 0.08,
        roughness: 0.65,
      });
      const hairMat = new THREE.MeshStandardMaterial({
        color: 0x221d1a,
        metalness: 0.15,
        roughness: 0.7,
      });
      const visorMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9 });

      // Legs pivoted at hip (y = 0.48)
      function makeLeg(xOff) {
        const pivot = new THREE.Group();
        pivot.position.set(xOff, 0.48, 0);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.40, 0.21), pantsMat);
        leg.position.y = -0.20;
        const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.10, 0.27), shoeMat);
        shoe.position.set(0, -0.43, 0.03);
        pivot.add(leg, shoe);
        return pivot;
      }
      const legL = makeLeg(-0.12);
      const legR = makeLeg(0.12);

      // Torso + chest emblem + mini tech-pack on back
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.54, 0.26), jacketMat);
      torso.position.y = 0.76;
      const chestCore = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.04), visorMat);
      chestCore.position.set(0, 0.80, 0.135);
      const pack = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.36, 0.12), pantsMat);
      pack.position.set(0, 0.78, -0.18);
      const packLight = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.03), visorMat);
      packLight.position.set(0, 0.84, -0.245);

      // Arms pivoted at shoulder (y = 0.99)
      function makeArm(xOff) {
        const pivot = new THREE.Group();
        pivot.position.set(xOff, 0.99, 0);
        const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.36, 0.18), jacketMat);
        sleeve.position.y = -0.18;
        const hand = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.15), skinMat);
        hand.position.y = -0.40;
        pivot.add(sleeve, hand);
        return pivot;
      }
      const armL = makeArm(-0.32);
      const armR = makeArm(0.32);

      // Blocky Roblox-styled head + hair + glowing visor facing +Z
      const headGroup = new THREE.Group();
      headGroup.position.set(0, 1.22, 0);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), skinMat);
      const hair = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.36), hairMat);
      hair.position.y = 0.14;
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.05), visorMat);
      visor.position.set(0, 0.03, 0.17);
      headGroup.add(head, hair, visor);

      bodyGroup.add(legL, legR, torso, chestCore, pack, packLight, armL, armR, headGroup);
      root.position.set(0, WALK_GROUND_Y, 7.6);
      root.rotation.y = Math.PI;
      root.visible = false;
      scene.add(root);

      return { root, bodyGroup, legL, legR, armL, armR, headGroup, footRing };
    }
    const playerRig = buildPlayerCharacter();

    // --- Real-Time Multiplayer Remote 3D Avatars & Overhead Speech Bubbles ---
    const remotePlayers = new Map();
    const selfBubbleState = { text: '', until: 0 };
    const selfBubbleEl = document.createElement('div');
    selfBubbleEl.className = 'b3d-chat-bubble self is-hidden';
    labelsLayer.appendChild(selfBubbleEl);

    function buildRemoteAvatar(colorCss) {
      const hexNum = parseInt(String(colorCss || '#38bdf8').replace('#', ''), 16) || 0x38bdf8;
      const root = new THREE.Group();
      const footRing = new THREE.Mesh(
        new THREE.RingGeometry(0.38, 0.50, 24),
        new THREE.MeshBasicMaterial({ color: hexNum, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
      );
      footRing.rotation.x = -Math.PI / 2;
      footRing.position.y = 0.02;
      root.add(footRing);

      const bodyGroup = new THREE.Group();
      root.add(bodyGroup);
      const skinMat = new THREE.MeshStandardMaterial({ color: 0xf1c7a5, metalness: 0.08, roughness: 0.6 });
      const shirtMat = new THREE.MeshStandardMaterial({
        color: hexNum, emissive: hexNum, emissiveIntensity: 0.26, metalness: 0.2, roughness: 0.45
      });
      const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.15, roughness: 0.7 });
      const hairMat = new THREE.MeshStandardMaterial({ color: 0x261d19, metalness: 0.15, roughness: 0.7 });
      const shoeMat = new THREE.MeshStandardMaterial({ color: hexNum, emissive: hexNum, emissiveIntensity: 0.45 });
      const visorMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });

      function makeLimb(w, h, d, mat, py, xOff, yOff) {
        const p = new THREE.Group();
        p.position.set(xOff, yOff, 0);
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.y = py;
        p.add(m);
        return p;
      }
      const legL = makeLimb(0.17, 0.46, 0.19, pantsMat, -0.23, -0.105, 0.48);
      const legR = makeLimb(0.17, 0.46, 0.19, pantsMat, -0.23, 0.105, 0.48);
      const shoeL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.24), shoeMat);
      shoeL.position.set(0, -0.44, 0.025);
      legL.add(shoeL);
      const shoeR = shoeL.clone();
      legR.add(shoeR);

      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 0.25), shirtMat);
      torso.position.y = 0.76;
      const armL = makeLimb(0.14, 0.44, 0.15, shirtMat, -0.20, -0.31, 0.98);
      const armR = makeLimb(0.14, 0.44, 0.15, shirtMat, -0.20, 0.31, 0.98);
      const handL = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.11, 0.13), skinMat);
      handL.position.y = -0.44;
      armL.add(handL);
      const handR = handL.clone();
      armR.add(handR);

      const headGroup = new THREE.Group();
      headGroup.position.set(0, 1.22, 0);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), skinMat);
      const hair = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.36), hairMat);
      hair.position.y = 0.14;
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.05), visorMat);
      visor.position.set(0, 0.03, 0.17);
      headGroup.add(head, hair, visor);

      bodyGroup.add(legL, legR, torso, armL, armR, headGroup);

      // Vertical skyward beacon beam + floating diamond so guests are easy to spot across the infinite avenue!
      const beamMat = new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      });
      const skyBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.24, 18.0, 10, 1, true), beamMat);
      skyBeam.position.set(0, 9.2, 0);
      const beaconGemMat = new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.88, fog: false });
      const beaconGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), beaconGemMat);
      beaconGem.position.set(0, 2.75, 0);
      root.add(skyBeam, beaconGem);

      scene.add(root);
      return { root, bodyGroup, legL, legR, armL, armR, footRing, skyBeam, beamMat, beaconGem };
    }

    function teleportToGuest(pid) {
      const rp = remotePlayers.get(pid);
      if (!rp) return false;
      if (skyFocus) setSkyFocus(false);
      if (shopFocus) setShopFocus(false);
      const mkG = worldToMarket(rp.x, rp.z);
      if (mkG.lz > 0) {
        const gCell = Math.max(0, Math.floor((mkG.lz - MARKET_CELL_START_Z) / MARKET_CELL_LEN));
        marketDist.ensureCellsUpTo(gCell + 10);
        marketDist.updateStreaming(mkG.lz);
      }
      // Land 2.3m in front of the guest facing them
      const landX = rp.x + Math.sin(rp.yaw) * 2.3;
      const landZ = rp.z + Math.cos(rp.yaw) * 2.3;
      walkState.x = landX;
      walkState.z = landZ;
      walkState.y = WALK_GROUND_Y;
      walkState.vy = 0;
      walkState.grounded = true;
      walkState.yaw = Math.atan2(rp.x - landX, rp.z - landZ);
      walkState.autoTargetId = null;
      camState.goalTarget.set(walkState.x, walkState.y + 1.05, walkState.z);
      const wantTheta = walkState.yaw + Math.PI;
      let diff = wantTheta - camState.theta;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      camState.goalTheta = camState.theta + diff;
      camState.goalPhi = 1.18;
      camState.goalRadius = 6.8;
      return true;
    }

    function describeGuestZone(wx, wz) {
      const mk = worldToMarket(wx, wz);
      if (mk.lz >= 1.5 && Math.abs(mk.lx) <= 34.0) {
        const cell = Math.max(1, Math.floor((mk.lz - MARKET_CELL_START_Z + MARKET_CELL_LEN * 0.5) / MARKET_CELL_LEN) + 1);
        return `🏛️ Рынок · Кл. ${cell}`;
      }
      return '⚡ Амфитеатр';
    }

    function upsertRemotePlayer(p) {
      if (!p || !p.pid) return;
      let rp = remotePlayers.get(p.pid);
      if (!rp) {
        const rig = buildRemoteAvatar(p.color || '#38bdf8');
        rig.root.position.set(Number(p.x) || 0, Number(p.y ?? WALK_GROUND_Y), Number(p.z) || 7.2);
        rig.root.rotation.y = Number(p.yaw) || Math.PI;
        const nameEl = document.createElement('div');
        nameEl.className = 'b3d-label remote-player';
        const badge = p.role === 'owner' ? '👑 ' : '🧑‍🚀 ';
        nameEl.innerHTML = `<span class="b3d-dot" style="background:${p.color || '#38bdf8'}"></span><span class="b3d-l-title">${badge}${String(p.name || 'Гость').slice(0, 20)}</span><span class="b3d-l-sub"></span>`;
        nameEl.title = 'Клик — телепорт к гостю';
        nameEl.addEventListener('click', (ev) => {
          ev.stopPropagation();
          haptic('medium');
          teleportToGuest(p.pid);
        });
        labelsLayer.appendChild(nameEl);

        const beaconEl = document.createElement('div');
        beaconEl.className = 'b3d-guest-beacon is-hidden';
        beaconEl.style.borderColor = p.color || '#38bdf8';
        beaconEl.innerHTML =
          `<span class="bgb-arrow" style="color:${p.color || '#38bdf8'}">➤</span>` +
          `<span class="bgb-name">${badge}${String(p.name || 'Гость').slice(0, 14)}</span>` +
          `<span class="bgb-dist">0м</span>`;
        beaconEl.title = 'Нажми, чтобы телепортироваться к гостю';
        beaconEl.addEventListener('click', (ev) => {
          ev.stopPropagation();
          haptic('medium');
          teleportToGuest(p.pid);
        });
        labelsLayer.appendChild(beaconEl);

        const bubbleEl = document.createElement('div');
        bubbleEl.className = 'b3d-chat-bubble is-hidden';
        labelsLayer.appendChild(bubbleEl);

        rp = {
          pid: p.pid,
          role: p.role || 'guest',
          name: p.name || 'Гость',
          color: p.color || '#38bdf8',
          rig,
          nameEl,
          nameDistEl: nameEl.querySelector('.b3d-l-sub'),
          beaconEl,
          beaconArrowEl: beaconEl.querySelector('.bgb-arrow'),
          beaconDistEl: beaconEl.querySelector('.bgb-dist'),
          bubbleEl,
          x: Number(p.x) || 0,
          y: Number(p.y ?? WALK_GROUND_Y),
          z: Number(p.z) || 7.2,
          yaw: Number(p.yaw) || Math.PI,
          goalX: Number(p.x) || 0,
          goalY: Number(p.y ?? WALK_GROUND_Y),
          goalZ: Number(p.z) || 7.2,
          goalYaw: Number(p.yaw) || Math.PI,
          moving: Boolean(p.moving),
          grounded: p.grounded !== false,
          runCycle: 0,
          bubbleUntil: 0,
        };
        remotePlayers.set(p.pid, rp);
      } else {
        rp.goalX = Number(p.x ?? rp.goalX);
        rp.goalY = Number(p.y ?? rp.goalY);
        rp.goalZ = Number(p.z ?? rp.goalZ);
        rp.goalYaw = Number(p.yaw ?? rp.goalYaw);
        rp.moving = Boolean(p.moving);
        rp.grounded = p.grounded !== false;
      }
      if (p.bubble && p.bubble_ts && (Date.now() / 1000 - Number(p.bubble_ts)) < 10) {
        rp.bubbleEl.textContent = String(p.bubble);
        rp.bubbleUntil = simTime + 8.5;
      }
    }

    function removeRemotePlayer(pid) {
      const rp = remotePlayers.get(pid);
      if (!rp) return;
      scene.remove(rp.rig.root);
      if (rp.nameEl && rp.nameEl.parentNode) rp.nameEl.parentNode.removeChild(rp.nameEl);
      if (rp.beaconEl && rp.beaconEl.parentNode) rp.beaconEl.parentNode.removeChild(rp.beaconEl);
      if (rp.bubbleEl && rp.bubbleEl.parentNode) rp.bubbleEl.parentNode.removeChild(rp.bubbleEl);
      remotePlayers.delete(pid);
    }

    function showPlayerBubble(pid, text, isSelf = false) {
      const clean = String(text || '').trim().slice(0, 140);
      if (!clean) return;
      if (isSelf) {
        selfBubbleState.text = clean;
        selfBubbleState.until = simTime + 9.0;
        selfBubbleEl.textContent = clean;
        return;
      }
      const rp = remotePlayers.get(pid);
      if (rp) {
        rp.bubbleEl.textContent = clean;
        rp.bubbleUntil = simTime + 9.0;
      }
    }

    // --- Living 3D Aelita Avatar (Brunette in white sundress — walks & interacts with stations!) ---
    function buildAelitaAvatar() {
      const root = new THREE.Group();

      const auraRing = new THREE.Mesh(
        new THREE.RingGeometry(0.42, 0.56, 32),
        new THREE.MeshBasicMaterial({ color: 0xd97757, side: THREE.DoubleSide, transparent: true, opacity: 0.62 })
      );
      auraRing.rotation.x = -Math.PI / 2;
      auraRing.position.y = 0.02;
      root.add(auraRing);

      const bodyGroup = new THREE.Group();
      root.add(bodyGroup);

      const skinMat = new THREE.MeshStandardMaterial({ color: 0xd99c72, metalness: 0.06, roughness: 0.58 });
      const dressMat = new THREE.MeshStandardMaterial({
        color: 0xfbf9f4, emissive: 0xffe6d6, emissiveIntensity: 0.14, metalness: 0.05, roughness: 0.45
      });
      const hairMat = new THREE.MeshStandardMaterial({ color: 0x1e1310, metalness: 0.18, roughness: 0.62 });
      const coralMat = new THREE.MeshStandardMaterial({
        color: 0xd97757, emissive: 0xd97757, emissiveIntensity: 0.35, metalness: 0.2, roughness: 0.35
      });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x140e0c });
      const eyeSparkMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const lipMat = new THREE.MeshBasicMaterial({ color: 0xd66b63 });
      const sparkMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9 });

      // Slender legs pivoted at hip (y = 0.50)
      function makeLeg(xOff) {
        const pivot = new THREE.Group();
        pivot.position.set(xOff, 0.50, 0);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.056, 0.44, 10), skinMat);
        leg.position.y = -0.22;
        const sandal = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.06, 0.21), coralMat);
        sandal.position.set(0, -0.46, 0.03);
        pivot.add(leg, sandal);
        return pivot;
      }
      const legL = makeLeg(-0.10);
      const legR = makeLeg(0.10);

      // White summer sundress: flared skirt + fitted bodice + coral waist sash + glowing emblem
      const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.34, 0.50, 14), dressMat);
      skirt.position.y = 0.57;
      const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.182, 0.065, 14), coralMat);
      sash.position.y = 0.81;
      const bodice = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.34, 0.21), dressMat);
      bodice.position.y = 0.96;
      const strapL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.10, 0.22), dressMat);
      strapL.position.set(-0.12, 1.13, 0);
      const strapR = strapL.clone();
      strapR.position.x = 0.12;
      const pendant = new THREE.Mesh(new THREE.OctahedronGeometry(0.048, 0), sparkMat);
      pendant.position.set(0, 1.01, 0.125);

      // Graceful arms pivoted at shoulder (y = 1.08)
      function makeArm(xOff) {
        const pivot = new THREE.Group();
        pivot.position.set(xOff, 1.08, 0);
        const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.42, 10), skinMat);
        upper.position.y = -0.21;
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), skinMat);
        hand.position.y = -0.43;
        pivot.add(upper, hand);
        return pivot;
      }
      const armL = makeArm(-0.24);
      const armR = makeArm(0.24);

      // Head + expressive face + long dark wavy brunette hair
      const headGroup = new THREE.Group();
      headGroup.position.set(0, 1.31, 0);
      const face = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.31, 0.29), skinMat);
      const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.05, 0.02), eyeMat);
      eyeL.position.set(-0.07, 0.02, 0.148);
      const eyeR = eyeL.clone();
      eyeR.position.x = 0.07;
      const spkL = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.022), eyeSparkMat);
      spkL.position.set(-0.06, 0.032, 0.152);
      const spkR = spkL.clone();
      spkR.position.x = 0.08;
      const lips = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.024, 0.02), lipMat);
      lips.position.set(0, -0.075, 0.148);

      // Hair crown, bangs, side locks & swaying back cascade
      const hairTop = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.33), hairMat);
      hairTop.position.set(0, 0.13, -0.01);
      const lockL = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.44, 0.12), hairMat);
      lockL.position.set(-0.165, -0.08, 0.04);
      const lockR = lockL.clone();
      lockR.position.x = 0.165;

      const backHair = new THREE.Group();
      backHair.position.set(0, 0.10, -0.14);
      const hairBackUpper = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.13), hairMat);
      hairBackUpper.position.set(0, -0.22, -0.03);
      const hairBackLower = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.28, 0.11), hairMat);
      hairBackLower.position.set(0, -0.52, -0.05);
      backHair.add(hairBackUpper, hairBackLower);

      headGroup.add(face, eyeL, eyeR, spkL, spkR, lips, hairTop, lockL, lockR, backHair);

      // Glowing holographic interaction tablet/waves in front of her hands when working
      const workHolo = new THREE.Group();
      const holoPlane = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 0.025, 0.34),
        new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.72 })
      );
      holoPlane.rotation.x = 0.38;
      const holoRing = new THREE.Mesh(
        new THREE.RingGeometry(0.22, 0.26, 20),
        new THREE.MeshBasicMaterial({ color: 0xd97757, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      holoRing.rotation.x = -Math.PI / 2;
      holoRing.position.y = 0.08;
      workHolo.add(holoPlane, holoRing);
      workHolo.position.set(0, 0.96, 0.46);
      workHolo.visible = false;

      // Invisible click hit-box
      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(0.95, 1.9, 0.95),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.y = 0.95;
      hit.userData = { nodeKind: 'aelita' };
      clickableMeshes.push(hit);

      bodyGroup.add(legL, legR, skirt, sash, bodice, strapL, strapR, pendant, armL, armR, headGroup, workHolo);
      root.add(hit);
      root.position.set(0, WALK_GROUND_Y, 0.0);
      scene.add(root);

      return { root, bodyGroup, legL, legR, armL, armR, headGroup, backHair, auraRing, workHolo, holoRing };
    }
    const aelitaRig = buildAelitaAvatar();

    // --- 👁️ Aelita First-Person Eye Panorama Camera (FOV 95°, 768x384, zero-flicker offscreen render) ---
    const EYE_W = 768;
    const EYE_H = 384;
    const aelitaEyeCam = new THREE.PerspectiveCamera(95, EYE_W / EYE_H, 0.22, 115);
    const aelitaEyeRT = new THREE.WebGLRenderTarget(EYE_W, EYE_H, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    const aelitaEyePixels = new Uint8Array(EYE_W * EYE_H * 4);
    const aelitaEyeCanvas = document.createElement('canvas');
    aelitaEyeCanvas.width = EYE_W;
    aelitaEyeCanvas.height = EYE_H;
    const aelitaEyeCtx = aelitaEyeCanvas.getContext('2d');
    const aelitaEyeImgData = aelitaEyeCtx.createImageData(EYE_W, EYE_H);

    const aelitaBubbleEl = document.createElement('div');
    aelitaBubbleEl.className = 'b3d-chat-bubble aelita-bub';
    aelitaBubbleEl.style.borderColor = 'rgba(240, 196, 117, 0.85)';
    aelitaBubbleEl.style.background = 'rgba(22, 15, 28, 0.92)';
    aelitaBubbleEl.style.color = '#fef3c7';
    labelsLayer.appendChild(aelitaBubbleEl);
    const aelitaBubbleState = { text: '', until: 0 };

    function showAelitaBubble(text, durSec = 8.5) {
      const clean = String(text || '').trim();
      if (!clean) return;
      aelitaBubbleState.text = clean;
      aelitaBubbleState.until = simTime + Math.max(3.5, Math.min(14, Number(durSec) || 8.5));
      aelitaBubbleEl.textContent = `⚡ ${clean}`;
    }

    function collectSpatialPlayers(localName = 'Админ', localRole = 'owner') {
      const list = [{
        name: localName,
        role: localRole,
        x: Number(walkState.x.toFixed(2)),
        z: Number(walkState.z.toFixed(2)),
        bubble: simTime < selfBubbleState.until ? selfBubbleState.text : '',
      }];
      remotePlayers.forEach((rp) => {
        list.push({
          name: rp.name || 'Гость',
          role: rp.role || 'guest',
          x: Number(rp.x.toFixed(2)),
          z: Number(rp.z.toFixed(2)),
          bubble: simTime < rp.bubbleUntil ? (rp.bubbleEl ? rp.bubbleEl.textContent : '') : '',
        });
      });
      return list;
    }

    function captureAelitaEyePanorama(lookTargetVec = null) {
      try {
        const eyeY = aelitaAI.y + 1.48;
        aelitaEyeCam.position.set(aelitaAI.x, eyeY, aelitaAI.z);
        if (lookTargetVec) {
          aelitaEyeCam.lookAt(lookTargetVec.x, lookTargetVec.y, lookTargetVec.z);
        } else {
          const lx = aelitaAI.x + Math.sin(aelitaAI.yaw) * 6.0;
          const lz = aelitaAI.z + Math.cos(aelitaAI.yaw) * 6.0;
          aelitaEyeCam.lookAt(lx, eyeY - 0.12, lz);
        }
        // Hide Aelita's own mesh & her head hologram during first-person eye render so they never block her view
        const prevAelitaVis = aelitaRig.root.visible;
        const coreUd0 = stationMap.core && stationMap.core.hero && stationMap.core.hero.userData;
        const holo0 = coreUd0 && coreUd0.coreHolo;
        const prevHoloVis = holo0 ? holo0.visible : false;
        aelitaRig.root.visible = false;
        if (holo0) holo0.visible = false;

        const prevRT = renderer.getRenderTarget();
        renderer.setRenderTarget(aelitaEyeRT);
        renderer.clear();
        renderer.render(scene, aelitaEyeCam);
        renderer.readRenderTargetPixels(aelitaEyeRT, 0, 0, EYE_W, EYE_H, aelitaEyePixels);
        renderer.setRenderTarget(prevRT);

        aelitaRig.root.visible = prevAelitaVis;
        if (holo0) holo0.visible = prevHoloVis;

        // Flip Y from WebGL bottom-up pixels into top-down 2D canvas
        const dst = aelitaEyeImgData.data;
        const rowBytes = EYE_W * 4;
        for (let y = 0; y < EYE_H; y++) {
          const srcOff = (EYE_H - 1 - y) * rowBytes;
          const dstOff = y * rowBytes;
          dst.set(aelitaEyePixels.subarray(srcOff, srcOff + rowBytes), dstOff);
        }
        aelitaEyeCtx.putImageData(aelitaEyeImgData, 0, 0);
        return aelitaEyeCanvas.toDataURL('image/jpeg', 0.78);
      } catch (_) {
        return '';
      }
    }

    let aelitaLastGreetSnapAt = -20;
    let aelitaPendingGreetSnapAt = 0;
    let aelitaWasInGreetRadius = false;
    let aelitaForcedGreetUntil = 0;
    let aelitaForcedLookX = 0;
    let aelitaForcedLookZ = 5.0;

    const ROAM_SPOTS = [
      { kind: 'station', id: 'core', label: 'У центрального ядра' },
      { kind: 'station', id: 'memory', label: 'Читаю память и файлы' },
      { kind: 'station', id: 'terminal', label: 'Проверяю Терминал VPS' },
      { kind: 'station', id: 'forge', label: 'Заглянула в Кузницу Кода' },
      { kind: 'station', id: 'portal', label: 'Проверяю Портал ТГ' },
      { kind: 'station', id: 'agents', label: 'Навещаю субагентов' },
      { kind: 'library', id: 'plan_board', label: 'Сверяюсь с Доской Плана' },
      { kind: 'library', id: 'web_radar', label: 'Проверяю Радар Веба' },
      { kind: 'library', id: 'forge_log', label: 'Листаю Журнал Кузницы' },
      { kind: 'library', id: 'media_player', label: 'У Медиа-Плеера' },
      { kind: 'library', id: 'tg_bots', label: 'Проверяю стойку Ботов ТГ' },
      { kind: 'library', id: 'gemini', label: 'Перечитываю SYSTEM' },
      { kind: 'library', id: 'soul', label: 'В библиотеке Soul & Память' },
      { kind: 'library', id: 'skills', label: 'Смотрю каталог Skills' },
      { kind: 'chat_desk', id: 'chat_desk', label: 'Жду тебя у пульта чата' },
      { kind: 'arcade', id: 'battle_city', label: 'Заглянула в Зону Развлечений' },
      { kind: 'shop', id: 'main_shop', label: 'Смотрю витрину 3D-Магазина' },
    ];

    const aelitaAI = {
      x: 0,
      y: WALK_GROUND_Y,
      z: 0.0,
      yaw: 0,
      runCycle: 0,
      state: 'idle',
      targetSpot: ROAM_SPOTS[0],
      goalX: 0,
      goalZ: 0.0,
      lookX: 0,
      lookZ: 3.6,
      taskUntil: 0,
      orchestrateUntil: 0,
      nextRoamAt: 4.5,
      roamActionLabel: '',
      queue: [],
      activeAction: null,
    };

    function queueAelitaAction(spot, holdSec = 3.8, detail = '', onArrive = null) {
      if (!spot) return;
      const key = `${spot.kind}:${spot.id}`;
      // Skip duplicate back-to-back action to the same target
      const lastQueued = aelitaAI.queue.length ? aelitaAI.queue[aelitaAI.queue.length - 1] : aelitaAI.activeAction;
      if (lastQueued && `${lastQueued.spot.kind}:${lastQueued.spot.id}` === key) {
        if (detail) lastQueued.detail = detail;
        if (onArrive && !lastQueued.arrivedAt) lastQueued.onArrive = onArrive;
        return;
      }
      if (aelitaAI.queue.length >= 6) {
        aelitaAI.queue.shift();
      }
      aelitaAI.queue.push({
        spot,
        holdSec: Math.max(2.8, Math.min(7.0, holdSec || 3.8)),
        detail: detail || '',
        onArrive: typeof onArrive === 'function' ? onArrive : null,
        arrivedAt: 0,
      });
    }

    // Holographic multi-drones launched simultaneously from Aelita on parallel tool batches!
    const multiDrones = [];
    const multiDroneGeo = new THREE.OctahedronGeometry(0.14, 0);
    let lastParallelBatchTs = 0;
    let lastPlanTs = 0;
    let lastWebSearchTs = 0;
    const prevSubStatusMap = new Map();

    function getTargetWorldPos(targetKey) {
      if (stationMap[targetKey]) {
        const p = stationMap[targetKey].group.position;
        return new THREE.Vector3(p.x, p.y + 0.65, p.z);
      }
      if (libStandMap[targetKey]) {
        const p = libStandMap[targetKey].group.position;
        return new THREE.Vector3(p.x, p.y + 1.55, p.z);
      }
      return new THREE.Vector3(0, 1.2, 0.4);
    }

    function spawnAelitaOrchestration(targetKeys) {
      const keys = Array.isArray(targetKeys) ? targetKeys.filter(Boolean).slice(0, 5) : [];
      if (keys.length === 0) return;
      aelitaAI.orchestrateUntil = Math.max(aelitaAI.orchestrateUntil, simTime + 6.2);
      aelitaAI.taskUntil = Math.max(aelitaAI.taskUntil, simTime + 6.4);
      const colorByKey = {
        core: 0xd97757, memory: 0xf0c475, forge: 0xe6845e, terminal: 0x67c8e2,
        agents: 0x8be29a, portal: 0x7aa4f0, pc_bridge: 0x87c97e,
        plan_board: 0xf59e0b, web_radar: 0x38bdf8,
      };
      keys.forEach((tk, idx) => {
        const col = colorByKey[tk] || 0x67e8f9;
        const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95 });
        const mesh = new THREE.Mesh(multiDroneGeo, mat);
        const beamGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(aelitaAI.x, aelitaAI.y + 1.15, aelitaAI.z),
          new THREE.Vector3(aelitaAI.x, aelitaAI.y + 1.15, aelitaAI.z),
        ]);
        const beamMat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.55 });
        const beam = new THREE.Line(beamGeo, beamMat);
        scene.add(mesh, beam);
        multiDrones.push({
          targetKey: tk,
          mesh,
          mat,
          beam,
          beamMat,
          t: -idx * 0.14,
          speed: 0.155 + Math.random() * 0.025,
          orbitPhase: idx * 1.7,
        });
      });
    }

    function getSpotCoords(spot) {
      if (!spot) return { x: 0, z: 0.4, standDist: 0.0 };
      if (spot.kind === 'station' && stationMap[spot.id]) {
        const p = stationMap[spot.id].group.position;
        return { x: p.x, z: p.z, standDist: spot.id === 'core' ? 0.0 : 1.95 };
      }
      if (spot.kind === 'library' && libStandMap[spot.id]) {
        const p = libStandMap[spot.id].group.position;
        return { x: p.x, z: p.z, standDist: 1.75 };
      }
      if (spot.kind === 'subagent') {
        const dr = droneMap.get(spot.id);
        if (dr) {
          const p = dr.group.position;
          return { x: p.x, z: p.z, standDist: 1.45 };
        }
      }
      if (spot.kind === 'chat_desk') {
        const p = chatDesk.group.position;
        return { x: p.x, z: p.z, standDist: 1.45, forceBehind: true };
      }
      if (spot.kind === 'arcade') {
        const p = arcadeBattleCity.group.position;
        return { x: p.x + 0.92, z: p.z - 1.35, standDist: 0.05 };
      }
      if (spot.kind === 'shop') {
        const p = shopHologram.group.position;
        return { x: p.x, z: p.z, standDist: 2.15 };
      }
      return { x: 0, z: 0.4, standDist: 0.0 };
    }

    function setAelitaDestination(spot, isRealTask = false) {
      const c = getSpotCoords(spot);
      aelitaAI.targetSpot = spot;
      aelitaAI.lookX = c.x;
      aelitaAI.lookZ = c.z;
      if (c.forceBehind) {
        // Stand neatly behind the chat console facing the player!
        aelitaAI.goalX = c.x;
        aelitaAI.goalZ = c.z - 1.25;
        aelitaAI.lookZ = c.z + 2.0;
      } else if (c.standDist > 0.1) {
        const dx = aelitaAI.x - c.x;
        const dz = aelitaAI.z - c.z;
        const d = Math.hypot(dx, dz) || 1;
        aelitaAI.goalX = c.x + (dx / d) * c.standDist;
        aelitaAI.goalZ = c.z + (dz / d) * c.standDist;
      } else {
        aelitaAI.goalX = c.x;
        aelitaAI.goalZ = c.z;
      }
      aelitaAI.state = 'walk_to';
      aelitaAI.roamActionLabel = isRealTask ? '' : (spot.label || '');
    }

    function assignAelitaTask(stationId, holdSec = 4.2) {
      if (!stationMap[stationId]) return;
      const sp = STATIONS.find((s) => s.id === stationId);
      const st = stationMap[stationId].stats || {};
      queueAelitaAction(
        { kind: 'station', id: stationId, label: sp ? `Работаю: ${sp.name}` : 'Работаю со станцией' },
        Math.min(4.6, Math.max(3.2, holdSec * 0.6)),
        st.last_label ? String(st.last_label) : (sp ? sp.desc.slice(0, 48) : '')
      );
    }

    const walkState = {
      x: 0,
      y: WALK_GROUND_Y,
      z: 7.6,
      vy: 0,
      yaw: Math.PI,
      grounded: true,
      marketFloor: 0,
      curGroundY: WALK_GROUND_Y,
      runCycle: 0,
      joyX: 0,
      joyY: 0,
      sprint: false,
      keys: Object.create(null),
      autoTargetId: null,
      nearby: null,
      inChatZone: false,
    };

    function triggerJump() {
      if (!active) return;
      if (walkState.grounded) {
        walkState.vy = 7.4;
        walkState.grounded = false;
        haptic('light');
      }
    }

    function startAutoWalkTo(sid) {
      if (!stationMap[sid]) return;
      walkState.autoTargetId = { kind: 'station', id: sid };
      selectedStationId = sid;
    }
    function startAutoWalkToTank(tankId) {
      walkState.autoTargetId = { kind: 'tank', id: tankId };
      selectedStationId = null;
    }
    function startAutoWalkToLib(libKey) {
      walkState.autoTargetId = { kind: 'library', id: libKey };
      selectedStationId = null;
    }
    function startAutoWalkToChatDesk() {
      walkState.autoTargetId = { kind: 'chat_desk', id: 'chat_desk' };
      selectedStationId = null;
    }
    function startAutoWalkToArcade(arcadeId) {
      walkState.autoTargetId = { kind: 'arcade', id: arcadeId || 'battle_city' };
      selectedStationId = null;
    }
    function startAutoWalkToShop() {
      walkState.autoTargetId = { kind: 'shop', id: 'main_shop' };
      selectedStationId = null;
    }
    function startAutoWalkToPavilion(slotNum) {
      walkState.autoTargetId = { kind: 'pavilion', id: Number(slotNum) || 2 };
      selectedStationId = null;
    }
    // Реальный вертикальный 3D-лифт: платформа, игрок и камера едут вверх/вниз на высоту fl * MARKET_FLOOR_H,
    // а Ярус 0 и все его дороги остаются внизу и визуально отдаляются под ногами!
    const elevAnim = {
      active: false,
      t: 0,
      dur: 0.95,
      dir: 1,
      fromY: WALK_GROUND_Y,
      toY: WALK_GROUND_Y,
      targetFloor: 0,
      switched: false,
      curFloorY: WALK_GROUND_Y,
    };
    const elevBeamMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const elevBeamMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(2.6, 2.6, 14.0, 32, 1, true),
      elevBeamMat
    );
    elevBeamMesh.visible = false;
    scene.add(elevBeamMesh);

    const elevWaveMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const elevWaveRing = new THREE.Mesh(new THREE.RingGeometry(2.4, 3.1, 36), elevWaveMat);
    elevWaveRing.rotation.x = -Math.PI / 2;
    elevWaveRing.visible = false;
    scene.add(elevWaveRing);

    function applyMarketFloorVisuals(fl, dir) {
      walkState.marketFloor = fl;
      if (mineHubGroup && mineHubGroup.userData && mineHubGroup.userData.ensureUpperTierPlatform) {
        mineHubGroup.userData.ensureUpperTierPlatform(fl);
        mineHubGroup.userData.ensureUpperTierPlatform(fl + 1);
        mineHubGroup.userData.ensureUpperTierPlatform(fl - 1);
      }
      marketDist.syncAtriumToFloor(fl, dir);

      const tMeta = getTierMeta(fl);
      const bgHex = fl === 0 ? 0x111214 : (fl === 1 ? 0x16130f : (fl > 0 ? 0x0b1428 : 0x1a100b));
      const ringHex = tMeta.accent;
      if (scene.background && scene.background.setHex) scene.background.setHex(bgHex);
      if (scene.fog && scene.fog.color && scene.fog.color.setHex) scene.fog.color.setHex(bgHex);
      if (hubOuterRingMat && hubOuterRingMat.color) hubOuterRingMat.color.setHex(ringHex);
      if (hubElevRing && hubElevRing.material && hubElevRing.material.color) {
        hubElevRing.material.color.setHex(fl === 0 ? 0xf0c475 : ringHex);
      }
      if (marketDist && marketDist.redrawHoloLevelMap) {
        marketDist.redrawHoloLevelMap(fl);
      }
      if (hubElevLabelEl) {
        const flLabel = fl === 0 ? 'Ярус 0 · Основной' : `${tMeta.icon} Ярус ${fl > 0 ? `+${fl}` : fl} · ${tMeta.short}`;
        const dotHex = fl === 0 ? '#f0c475' : tMeta.hex;
        hubElevLabelEl.innerHTML =
          `<div class="b3d-l-top"><span class="b3d-dot" style="background:${dotHex}"></span><span class="b3d-l-title">🧊 Лифт · ${flLabel}</span></div>` +
          `<div class="b3d-l-sub">Встань в круг — переход вверх/вниз</div>`;
      }
      onMarketFloorChange(fl);
      if (walkState.inElevatorCircle) {
        onElevatorZoneChange(true, fl);
      }
    }

    function setMarketFloor(targetFloor, animateTransition = true) {
      const prevFl = walkState.marketFloor || 0;
      const fl = Math.max(MARKET_MIN_FLOOR, Math.min(MARKET_MAX_FLOOR, Math.round(Number(targetFloor) || 0)));
      const dir = fl > prevFl ? 1 : (fl < prevFl ? -1 : 0);
      const targetY = WALK_GROUND_Y + fl * MARKET_FLOOR_H;

      // Если игрок вызвал лифт в Кубе (не на Главной Площади) — синхронизируем Куб на уровне 0
      const distHub = Math.hypot(walkState.x - HUB_CENTER.x, walkState.z - HUB_CENTER.z);
      const onHubElevator = distHub <= HUB_R + 14.0;

      if (!animateTransition || dir === 0 || !onHubElevator) {
        if (onHubElevator) {
          elevAnim.curFloorY = targetY;
          walkState.curGroundY = targetY;
          walkState.y = targetY;
          if (elevPlatformGroup) elevPlatformGroup.position.y = fl * MARKET_FLOOR_H;
          if (hubElevPos) hubElevPos.y = -0.22 + fl * MARKET_FLOOR_H;
        }
        applyMarketFloorVisuals(fl, dir);
        return;
      }

      if (mineHubGroup && mineHubGroup.userData && mineHubGroup.userData.ensureUpperTierPlatform) {
        mineHubGroup.userData.ensureUpperTierPlatform(fl);
      }
      elevAnim.active = true;
      elevAnim.t = 0;
      elevAnim.dir = dir;
      elevAnim.fromY = elevAnim.curFloorY;
      elevAnim.toY = targetY;
      elevAnim.targetFloor = fl;
      elevAnim.switched = false;
      elevBeamMat.color.setHex(dir > 0 ? 0x38bdf8 : 0xfb923c);
      elevWaveMat.color.setHex(dir > 0 ? 0xfef08a : 0xf0c475);
      elevBeamMesh.visible = true;
      elevWaveRing.visible = true;
    }

    function startAutoWalkToMarketAdmin() {
      walkState.autoTargetId = { kind: 'market_admin', id: 'market_admin' };
      selectedStationId = null;
    }

    function inspectTargetNode(target) {
      if (!target) return;
      if (target.kind === 'market_admin') {
        onSelectNode({
          kind: 'market_admin',
          title: '🎛️ Пульт Рынка · Админка',
          subtitle: 'Список магазинов · Хозяева · Категории',
        });
        return;
      }
      if (target.kind === 'market_elevator') {
        haptic('medium');
        if (target.openPicker) {
          onElevatorOpen(walkState.marketFloor || 0);
          return;
        }
        const nextFl = target.deltaFloor ? (walkState.marketFloor + Number(target.deltaFloor)) : (Number(target.targetFloor) || 0);
        setMarketFloor(nextFl, true);
        return;
      }
      if (target.kind === 'market_district') {
        onSelectNode({
          kind: 'market_district',
          region: target.region || 'all',
          title: target.label || 'Район Рынка',
        });
        return;
      }
      if (target.kind === 'pavilion') {
        const pv = pavilionsMap.get(Number(target.id));
        const pData = pv ? pv.getData() : { slot: Number(target.id) || 2, claimed: false };
        onSelectNode({
          kind: 'pavilion',
          slot: pData.slot,
          pavilion: pData,
          title: pData.claimed ? `🏪 ${pData.title || pData.owner_name}` : `👻 Павильон #${pData.slot} · Открыть`,
        });
        return;
      }
      if (target.kind === 'shop') {
        const sFl = shopHologram && shopHologram.getShopFloor ? shopHologram.getShopFloor() : 0;
        if (sFl !== 0) {
          onSelectNode({
            kind: 'pavilion',
            slot: MARKET_MAIN_SLOT,
            pavilion: { slot: MARKET_MAIN_SLOT, floor: sFl, claimed: true },
            title: `🏢 Магазин #4 · Этаж ${sFl > 0 ? '+' : ''}${sFl}`,
          });
          return;
        }
        onSelectNode({
          kind: 'shop',
          shopId: 'main_shop',
          title: '🛍️ Магазин 3D',
          subtitle: 'Панорамная витрина · Groq AI карточки',
          detail: 'Открываю доску объявлений и витрину…',
        });
        return;
      }
      if (target.kind === 'arcade') {
        const aid = target.id || 'battle_city';
        const arcadeMeta = {
          battle_city: {
            title: '🕹️ Battle City',
            subtitle: mineOnly ? 'Зона Развлечений · 1P / 2P Онлайн' : 'Зона Развлечений · 1P / ⚡ Аэлита / 2P Онлайн',
            detail: 'Запускаю аркадный автомат Battle City…',
          },
          sea_battle: {
            title: '⚓ Морской бой (1980)',
            subtitle: 'Зона Развлечений · Перископ · 10 торпед · Приз',
            detail: 'Запускаю перископный автомат «Морской бой»…',
          },
          pacman: {
            title: '🟡 Pac-Man (1980)',
            subtitle: 'Зона Развлечений · Классический лабиринт · 4 призрака',
            detail: 'Запускаю классический автомат Pac-Man…',
          },
          battleship10: {
            title: '📝 Морской бой 10×10',
            subtitle: 'Зона Развлечений · Тетрадь в клетку · ИИ / Друг (2P)',
            detail: 'Открываю тетрадный «Морской бой 10×10»…',
          },
          slots: {
            title: '🎰 Слоты 777',
            subtitle: 'Зона Развлечений · 5 линий · Фриспины ×2 · Джекпот ×50',
            detail: 'Запускаю слот-машину 777 на игровые монеты 🪙…',
          },
          roulette: {
            title: '🎡 Рулетка VIP',
            subtitle: 'Зона Развлечений · European Roulette · Красное / Чёрное / Зеро',
            detail: 'Открываю стол европейской рулетки на игровые монеты 🪙…',
          },
        }[aid] || {
          title: '🕹️ Battle City',
          subtitle: 'Зона Развлечений',
          detail: 'Запускаю игровой автомат…',
        };
        onSelectNode({
          kind: 'arcade',
          arcadeId: aid,
          title: arcadeMeta.title,
          subtitle: arcadeMeta.subtitle,
          detail: arcadeMeta.detail,
        });
        return;
      }
      if (target.kind === 'chat_desk' || target.kind === 'aelita') {
        onSelectNode({ kind: target.kind, title: '⚡ Аэлита' });
        return;
      }
      if (target.kind === 'subagent') {
        const dr = droneMap.get(target.id);
        if (dr) emitSubagentSelect(dr);
        return;
      }
      if (target.kind === 'library') {
        const st = libStandMap[target.id];
        if (target.id === 'plan_board') {
          const steps = (lastTelemetry && Array.isArray(lastTelemetry.plan_steps)) ? lastTelemetry.plan_steps : [];
          const doneCnt = steps.filter((s) => s.status === 'done').length;
          const lines = steps.length
            ? steps.map((s) => {
                const ic = s.status === 'done' ? '✓' : (s.status === 'in_progress' ? '▶' : (s.status === 'failed' ? '✗' : '○'));
                return `${ic} ${s.title}`;
              }).join('\n')
            : 'Активный чек-лист сейчас пуст — появится автоматически, когда я разобью сложную задачу на шаги.';
          onSelectNode({
            kind: 'library',
            libKey: 'plan_board',
            title: '📋 Доска Плана Аэлиты',
            subtitle: steps.length ? `Выполнено ${doneCnt} из ${steps.length} шагов` : 'Ожидание плана (update_steps)',
            detail: lines,
          });
          return;
        }
        if (target.id === 'web_radar') {
          const ws = (lastTelemetry && lastTelemetry.web_search) || {};
          onSelectNode({
            kind: 'library',
            libKey: 'web_radar',
            title: '🌐 Радар Веб-поиска',
            subtitle: ws.active ? '🟢 Идёт поиск в сети…' : `Запросов в сессии: ${ws.count || 0}`,
            detail: ws.last_query
              ? `Последний запрос: «${ws.last_query}»`
              : 'Радар загорается и сканирует небо, когда я ищу свежую информацию через search_web.',
          });
          return;
        }
        if (target.id === 'forge_log') {
          onSelectNode({
            kind: 'library',
            libKey: 'forge_log',
            title: '🛠️ Журнал Кузницы Кода',
            subtitle: 'История всех правок и записей файлов',
            detail: 'Открываю журнал операций Кузницы…',
          });
          return;
        }
        onSelectNode({
          kind: 'library',
          libKey: target.id,
          title: st ? `${st.icon} ${st.title}` : '📚 Библиотека Памяти',
          subtitle: 'Живые файлы души, правил и скиллов Аэлиты',
          detail: 'Открываю библиотеку памяти…',
        });
        return;
      }
      if (target.kind === 'tank') {
        const sys = (lastTelemetry && lastTelemetry.sys) || {};
        const procs = Array.isArray(lastTelemetry && lastTelemetry.processes) ? lastTelemetry.processes : [];
        if (target.id === 'ram') {
          const used = sys.ram_used_mb || 0;
          const total = sys.ram_total_mb || 0;
          const free = Math.max(0, total - used);
          const pct = total ? Math.round((used / total) * 100) : Math.round((ramTank.pct || 0) * 100);
          const topRam = [...procs].sort((a, b) => (b.ram_mb || 0) - (a.ram_mb || 0)).slice(0, 3)
            .map((p) => `${p.name} (${p.ram_mb}M)`).join(', ');
          onSelectNode({
            kind: 'tank',
            tankId: 'ram',
            title: '🎛️ ОЗУ сервера VPS (RAM)',
            subtitle: `Занято ${pct}% · ${used}/${total} MB (свободно ${free} MB)`,
            detail: `Load: ${sys.load1 != null ? sys.load1 : '—'}` + (topRam ? ` · Топ по RAM: ${topRam}` : ' · Живая оперативная память VPS'),
          });
        } else {
          onSelectNode({
            kind: 'tank',
            tankId: 'disk',
            title: '💾 Диск сервера VPS (NVMe)',
            subtitle: `Занято ${sys.disk_pct != null ? sys.disk_pct : '--'}% · аптайм ${sys.uptime_h || 0} ч`,
            detail: `Физическое хранилище сервера VPS: проекты, базы, логи и медиа (к памяти ИИ относится только как диск)`,
          });
        }
        return;
      }
      if (stationMap[target.id]) {
        selectedStationId = target.id;
        emitStationInspect(target.id);
      }
    }

    function interactNearby() {
      if (!walkState.nearby) return false;
      haptic('medium');
      inspectTargetNode(walkState.nearby);
      return true;
    }

    function onWalkKeyDown(e) {
      if (!active) return;
      if (document.body.classList.contains('term-open')) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
      const code = e.code;
      if (code === 'Escape' && skyFocus) {
        e.preventDefault();
        setSkyFocus(false);
        return;
      }
      if (code === 'Escape' && shopFocus) {
        e.preventDefault();
        setShopFocus(false);
        return;
      }
      if (shopFocus && (code === 'ArrowLeft' || code === 'KeyA')) {
        e.preventDefault();
        shopHologram.stepSlide(-1);
        return;
      }
      if (shopFocus && (code === 'ArrowRight' || code === 'KeyD')) {
        e.preventDefault();
        shopHologram.stepSlide(1);
        return;
      }
      if (
        code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' ||
        code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' ||
        code === 'ShiftLeft' || code === 'ShiftRight'
      ) {
        if (skyFocus) setSkyFocus(false);
        if (shopFocus) setShopFocus(false);
        walkState.keys[code] = true;
        walkState.autoTargetId = null;
        if (code.startsWith('Arrow')) e.preventDefault();
      } else if (code === 'Space') {
        e.preventDefault();
        triggerJump();
      } else if (code === 'KeyE' || code === 'Enter') {
        if (interactNearby()) e.preventDefault();
      }
    }
    function onWalkKeyUp(e) {
      delete walkState.keys[e.code];
    }
    window.addEventListener('keydown', onWalkKeyDown);
    window.addEventListener('keyup', onWalkKeyUp);

    // --- Smooth Spherical Orbit Camera Controller (Touch Drag + Pinch Zoom) ---
    const camState = {
      theta: WORLD_LAYOUT.cam.theta,
      phi: WORLD_LAYOUT.cam.phi,
      radius: WORLD_LAYOUT.cam.radius,
      target: new THREE.Vector3(...WORLD_LAYOUT.cam.target),
      goalTheta: WORLD_LAYOUT.cam.theta,
      goalPhi: WORLD_LAYOUT.cam.phi,
      goalRadius: WORLD_LAYOUT.cam.radius,
      goalTarget: new THREE.Vector3(...WORLD_LAYOUT.cam.target),
    };

    const raycaster = new THREE.Raycaster();
    const ptrMap = new Map();
    let dragStart = null;
    let pinchDist0 = 0;
    let pinchRad0 = 18;

    function onPtrDown(e) {
      if (!active) return;
      if (e.button === 2 && skyFocus) {
        e.preventDefault();
        haptic('light');
        setSkyFocus(false);
        return;
      }
      if (e.button === 2 && shopFocus) {
        e.preventDefault();
        haptic('light');
        setShopFocus(false);
        return;
      }
      ptrMap.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrMap.size === 1) {
        dragStart = { x: e.clientX, y: e.clientY, moved: false };
      } else if (ptrMap.size === 2) {
        const pts = [...ptrMap.values()];
        pinchDist0 = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        pinchRad0 = camState.goalRadius;
      }
    }
    function onPtrMove(e) {
      if (!active || !ptrMap.has(e.pointerId)) return;
      const prev = ptrMap.get(e.pointerId);
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      ptrMap.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (ptrMap.size === 1) {
        if (dragStart && Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y) > 6) {
          dragStart.moved = true;
        }
        if (skyFocus) {
          camState.goalTheta = Math.max(-0.28, Math.min(0.28, camState.goalTheta - dx * 0.0045));
          camState.goalPhi = Math.max(Math.PI / 2 - 0.22, Math.min(Math.PI / 2 + 0.14, camState.goalPhi - dy * 0.004));
        } else if (shopFocus) {
          const baseYaw = shopHologram.group.rotation.y;
          camState.goalTheta = Math.max(baseYaw - 0.44, Math.min(baseYaw + 0.44, camState.goalTheta - dx * 0.0045));
          camState.goalPhi = Math.max(Math.PI / 2 - 0.24, Math.min(Math.PI / 2 + 0.16, camState.goalPhi - dy * 0.004));
        } else {
          camState.goalTheta -= dx * 0.0085;
          camState.goalPhi = Math.max(0.42, Math.min(1.48, camState.goalPhi - dy * 0.0075));
        }
      } else if (ptrMap.size === 2 && pinchDist0 > 10) {
        const pts = [...ptrMap.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (skyFocus && dist < pinchDist0 * 0.82) {
          setSkyFocus(false);
        } else if (shopFocus) {
          camState.goalRadius = Math.max(4.6, Math.min(18.5, pinchRad0 * (pinchDist0 / Math.max(10, dist))));
        } else {
          camState.goalRadius = Math.max(4.4, Math.min(16.5, pinchRad0 * (pinchDist0 / Math.max(10, dist))));
        }
      }
    }
    function onPtrUp(e) {
      if (!active) return;
      if (ptrMap.size === 1 && dragStart && !dragStart.moved && e.button !== 2) {
        // Check 3D raycast tap on sky screen / station
        const rect = renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
          -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
        );
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(clickableMeshes, false);
        const priorityBtnHit = hits.find((h) => {
          const nk = h && h.object && h.object.userData && h.object.userData.nodeKind;
          return nk === 'pavilion_scroll' || nk === 'shop_floor_scroll' || nk === 'market_elevator';
        });
        if (hits.length > 0 && hits[0].object.userData.nodeKind === 'sky_screen') {
          if (!skyFocus) {
            haptic('medium');
            setSkyFocus(true);
          }
        } else if (skyFocus || shopFocus) {
          // Stay focused until user exits focus mode
        } else if (priorityBtnHit) {
          const ud = priorityBtnHit.object.userData;
          if (ud.nodeKind === 'pavilion_scroll') {
            haptic('light');
            const tw = marketDist.capsuleTowers[ud.towerIdx];
            if (tw && tw.scrollCapsule) tw.scrollCapsule(Number(ud.delta) || 1);
          } else if (ud.nodeKind === 'shop_floor_scroll') {
            haptic('light');
            if (shopHologram && shopHologram.stepShopFloor) shopHologram.stepShopFloor(Number(ud.delta) || 1);
          } else if (ud.nodeKind === 'market_elevator') {
            haptic('medium');
            if (ud.openPicker) {
              onElevatorOpen(walkState.marketFloor || 0);
            } else {
              const nextFl = ud.deltaFloor ? (walkState.marketFloor + Number(ud.deltaFloor)) : (Number(ud.targetFloor) || 0);
              setMarketFloor(nextFl, true);
            }
          }
        } else if (hits.length > 0 && hits[0].object.userData.stationId) {
          haptic('light');
          startAutoWalkTo(hits[0].object.userData.stationId);
        } else if (hits.length > 0 && hits[0].object.userData.tankId) {
          haptic('light');
          startAutoWalkToTank(hits[0].object.userData.tankId);
        } else if (hits.length > 0 && hits[0].object.userData.libKey) {
          haptic('light');
          startAutoWalkToLib(hits[0].object.userData.libKey);
        } else if (hits.length > 0 && hits[0].object.userData.nodeKind === 'chat_desk') {
          haptic('light');
          startAutoWalkToChatDesk();
        } else if (hits.length > 0 && hits[0].object.userData.nodeKind === 'arcade') {
          haptic('light');
          startAutoWalkToArcade(hits[0].object.userData.arcadeId);
        } else if (hits.length > 0 && hits[0].object.userData.nodeKind === 'market_admin') {
          haptic('light');
          startAutoWalkToMarketAdmin();
        } else if (hits.length > 0 && hits[0].object.userData.nodeKind === 'pavilion_scroll') {
          haptic('light');
          const tw = marketDist.capsuleTowers[hits[0].object.userData.towerIdx];
          if (tw && tw.scrollCapsule) tw.scrollCapsule(Number(hits[0].object.userData.delta) || 1);
        } else if (hits.length > 0 && hits[0].object.userData.nodeKind === 'market_elevator') {
          haptic('medium');
          const ud = hits[0].object.userData;
          if (ud.openPicker) {
            onElevatorOpen(walkState.marketFloor || 0);
          } else {
            const nextFl = ud.deltaFloor ? (walkState.marketFloor + Number(ud.deltaFloor)) : (Number(ud.targetFloor) || 0);
            setMarketFloor(nextFl, true);
          }
        } else if (hits.length > 0 && hits[0].object.userData.nodeKind === 'market_district') {
          haptic('medium');
          inspectTargetNode({
            kind: 'market_district',
            region: hits[0].object.userData.region,
            label: hits[0].object.userData.label,
          });
        } else if (hits.length > 0 && hits[0].object.userData.nodeKind === 'shop') {
          haptic('light');
          startAutoWalkToShop();
        } else if (hits.length > 0 && hits[0].object.userData.nodeKind === 'pavilion') {
          haptic('light');
          startAutoWalkToPavilion(hits[0].object.userData.slot);
        } else if (hits.length > 0 && hits[0].object.userData.nodeKind === 'aelita') {
          haptic('light');
          onSelectNode({ kind: 'aelita', title: '⚡ Аэлита' });
        } else if (hits.length > 0 && hits[0].object.userData.nodeKind === 'subagent') {
          const aid = hits[0].object.userData.agentId;
          const dr = droneMap.get(aid);
          if (dr) {
            haptic('light');
            emitSubagentSelect(dr);
          }
        } else {
          selectedStationId = null;
        }
      }
      ptrMap.delete(e.pointerId);
      if (ptrMap.size === 0) dragStart = null;
    }
    function onWheel(e) {
      if (!active) return;
      e.preventDefault();
      if (skyFocus) {
        if (Math.abs(e.deltaY) > 4) {
          haptic('light');
          setSkyFocus(false);
        }
        return;
      }
      if (shopFocus) {
        // Scroll smoothly zooms in / out on the 3× expanded 3D Shop Hologram!
        camState.goalRadius = Math.max(4.6, Math.min(18.5, camState.goalRadius + e.deltaY * 0.014));
        return;
      }
      camState.goalRadius = Math.max(4.4, Math.min(16.5, camState.goalRadius + e.deltaY * 0.014));
    }

    renderer.domElement.addEventListener('pointerdown', onPtrDown);
    renderer.domElement.addEventListener('contextmenu', (e) => {
      if (skyFocus) {
        e.preventDefault();
        haptic('light');
        setSkyFocus(false);
      } else if (shopFocus) {
        e.preventDefault();
        haptic('light');
        setShopFocus(false);
      }
    });
    window.addEventListener('pointermove', onPtrMove);
    window.addEventListener('pointerup', onPtrUp);
    window.addEventListener('pointercancel', onPtrUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    function emitStationInspect(sid) {
      const node = stationMap[sid];
      if (!node) return;
      const st = node.stats || {};
      let detail = node.spec.desc;
      if (sid === 'core' && lastTelemetry) {
        const tk = lastTelemetry.tokens || {};
        detail = `${lastTelemetry.current_phase || ''} · ${lastTelemetry.current_detail || ''}` +
          (tk.input || tk.cache ? ` (токены: in ${tk.input}, cache ${tk.cache}, out ${tk.output})` : '');
      } else if (sid === 'pc_bridge') {
        const online = lastTelemetry ? lastTelemetry.pc_bridge_online : getLiveState().pc_bridge_online;
        detail = online ? '🟢 Шлюз 3D Mine активен' : '⚪ Шлюз в режиме ожидания';
      } else if (st.last_label) {
        detail = `Последнее: ${st.last_label}` + (st.last_sec ? ` · ${st.last_sec}с` : '') + ` · вызовов: ${st.count || 0}`;
      }
      onSelectNode({
        kind: 'station',
        stationId: sid,
        title: `${node.spec.icon} ${node.spec.name}`,
        subtitle: st.active ? '🟢 Выполняется сейчас' : `Вызовов в сессии: ${st.count || 0}`,
        status: st.active ? 'running' : 'done',
        duration: st.last_sec || 0,
        detail,
      });
    }

    function initWorldLayout() {
      STATIONS.forEach((sp) => {
        const p = WORLD_LAYOUT.pos[sp.id];
        if (p && stationMap[sp.id]) {
          stationMap[sp.id].targetPos.set(p[0], p[1], p[2]);
          stationMap[sp.id].group.position.set(p[0], p[1], p[2]);
        }
      });
      ramTank.targetPos.set(...WORLD_LAYOUT.tanks.ram);
      ramTank.group.position.set(...WORLD_LAYOUT.tanks.ram);
      diskTank.targetPos.set(...WORLD_LAYOUT.tanks.disk);
      diskTank.group.position.set(...WORLD_LAYOUT.tanks.disk);

      camState.goalTheta = WORLD_LAYOUT.cam.theta;
      camState.goalPhi = WORLD_LAYOUT.cam.phi;
      camState.goalRadius = WORLD_LAYOUT.cam.radius;
      camState.theta = camState.goalTheta;
      camState.phi = camState.goalPhi;
      camState.radius = camState.goalRadius;

      walkBackdrop.visible = !mineOnly;
      playerRig.root.visible = true;
      libStands.forEach((ls) => { ls.group.visible = !mineOnly; });
      chatDesk.group.visible = !mineOnly;
      walkState.autoTargetId = null;

      if (mineOnly) {
        if (skyScreen && skyScreen.group) skyScreen.group.visible = false;
        if (tgTwinBaseGroup) tgTwinBaseGroup.visible = false;
        ramTank.group.visible = false;
        diskTank.group.visible = false;
        if (ramTank.el) ramTank.el.style.display = 'none';
        if (diskTank.el) diskTank.el.style.display = 'none';
        libStands.forEach((ls) => { if (ls.el) ls.el.style.display = 'none'; });
        if (chatDesk.el) chatDesk.el.style.display = 'none';
        Object.values(stationMap).forEach((st) => {
          if (st.group) st.group.visible = false;
          if (st.labelEl) st.labelEl.style.display = 'none';
        });
        if (aelitaRig && aelitaRig.root) aelitaRig.root.visible = false;
        if (typeof aelitaBubbleEl !== 'undefined' && aelitaBubbleEl) aelitaBubbleEl.style.display = 'none';

        // Спавн прямо на Главной Площади 3D Mine (вид на Рынок, луч Развлечений и примыкающие разделы)
        walkState.x = HUB_CENTER.x;
        walkState.z = HUB_CENTER.z;
        walkState.y = WALK_GROUND_Y;
        walkState.yaw = MARKET_ANGLE;
        walkState.locationKind = 'public';
        marketDist.updateStreaming(0);
        camState.goalTheta = MARKET_ANGLE + Math.PI;
        camState.goalPhi = 1.24;
        camState.goalRadius = 9.2;
        camState.theta = camState.goalTheta;
        camState.phi = camState.goalPhi;
        camState.radius = camState.goalRadius;
      }

      camState.goalTarget.set(walkState.x, walkState.y + 1.05, walkState.z);
      camState.target.copy(camState.goalTarget);
    }
    initWorldLayout();

    let selectedStationId = null;

    function focusStation(sid) {
      const node = stationMap[sid];
      if (!node) return;
      selectedStationId = sid;
      startAutoWalkTo(sid);
    }

    function computeSkyFocusRadius() {
      const fovRad = (camera.fov * Math.PI) / 180;
      const tanHalf = Math.tan(fovRad * 0.5);
      const asp = Math.max(0.55, camera.aspect || 1.6);
      const distByW = (19.6 * 0.5) / (tanHalf * asp);
      const distByH = (8.2 * 0.5) / tanHalf;
      return Math.max(10.6, Math.min(24.0, Math.max(distByW, distByH) * 1.05));
    }

    function setSkyFocus(on) {
      const next = Boolean(on);
      if (skyFocus === next) return;
      skyFocus = next;
      if (skyFocus) {
        skyFocusSavedCam = {
          theta: camState.goalTheta,
          phi: camState.goalPhi,
          radius: camState.goalRadius,
        };
        walkState.autoTargetId = null;
        walkState.keys = Object.create(null);
        walkState.joyX = 0;
        walkState.joyY = 0;
        camState.goalTarget.set(0, 7.0, -16.1);
        camState.goalTheta = 0.0;
        camState.goalPhi = Math.PI / 2;
        camState.goalRadius = computeSkyFocusRadius();
      } else if (skyFocusSavedCam) {
        camState.goalTheta = skyFocusSavedCam.theta;
        camState.goalPhi = skyFocusSavedCam.phi;
        camState.goalRadius = skyFocusSavedCam.radius;
        camState.goalTarget.set(walkState.x, walkState.y + 1.05, walkState.z);
        skyFocusSavedCam = null;
      }
      onSkyFocusChange(skyFocus);
    }

    function computeShopFocusRadius() {
      const fovRad = (camera.fov * Math.PI) / 180;
      const tanHalf = Math.tan(fovRad * 0.5);
      const asp = Math.max(0.5, camera.aspect || 1.5);
      // 3× Giant hologram width ~11.4m, height ~6.6m
      const distByW = (11.6 * 0.5) / (tanHalf * asp);
      const distByH = (4.2 * 0.5) / tanHalf;
      return Math.max(4.8, Math.min(11.5, Math.max(distByW * 0.65, distByH) * 1.05));
    }

    function setShopFocus(on) {
      const next = Boolean(on);
      if (shopFocus === next) return;
      if (next && skyFocus) setSkyFocus(false);
      shopFocus = next;
      shopHologram.setExpanded(shopFocus);
      if (shopFocus) {
        shopFocusSavedCam = {
          theta: camState.goalTheta,
          phi: camState.goalPhi,
          radius: camState.goalRadius,
        };
        walkState.autoTargetId = null;
        walkState.keys = Object.create(null);
        walkState.joyX = 0;
        walkState.joyY = 0;
        camState.goalTarget.copy(shopHologram.getFocusTarget());
        // Shortest angular path to face the curved hologram squarely
        const targetYaw = shopHologram.group.rotation.y;
        let diff = targetYaw - camState.theta;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        camState.goalTheta = camState.theta + diff;
        camState.goalPhi = Math.PI / 2 - 0.03;
        camState.goalRadius = computeShopFocusRadius();
      } else if (shopFocusSavedCam) {
        camState.goalTheta = shopFocusSavedCam.theta;
        camState.goalPhi = shopFocusSavedCam.phi;
        camState.goalRadius = shopFocusSavedCam.radius;
        camState.goalTarget.set(walkState.x, walkState.y + 1.05, walkState.z);
        shopFocusSavedCam = null;
      }
      onShopFocusChange(shopFocus);
    }

    function resetCamera() {
      if (skyFocus) setSkyFocus(false);
      if (shopFocus) setShopFocus(false);
      selectedStationId = null;
      camState.goalTheta = WORLD_LAYOUT.cam.theta;
      camState.goalPhi = WORLD_LAYOUT.cam.phi;
      camState.goalRadius = WORLD_LAYOUT.cam.radius;
      walkState.x = 0;
      walkState.y = WALK_GROUND_Y;
      walkState.z = 7.6;
      walkState.vy = 0;
      walkState.grounded = true;
      walkState.yaw = Math.PI;
      walkState.autoTargetId = null;
      camState.goalTarget.set(walkState.x, walkState.y + 1.05, walkState.z);
    }

    function triggerChatPulse(phase) {
      if (!active) return;
      if (phase === 'send') {
        spawnPacketTrain('portal', 'core', 0x7aa4f0, 3, 0.56, 1.35);
        spawnPacketTrain('core', 'memory', 0xf0c475, 2, 0.54, 1.18);
        activateStation('core', 7.0);
        activateStation('portal', 7.0);
        activateStation('memory', 5.2);
      } else if (phase === 'reply') {
        spawnPacketTrain('core', 'portal', 0x8be29a, 3, 0.58, 1.35);
        activateStation('core', 6.5);
        activateStation('portal', 6.5);
      }
    }

    // --- Live Polling from /api/inner-world/brain-live (+ live_state fallback) ---
    function applyTelemetry(data) {
      const firstPass = seenTimelineIds.size === 0;
      lastTelemetry = data;
      const stats = data.station_stats || {};
      STATIONS.forEach((sp) => {
        const node = stationMap[sp.id];
        const st = stats[sp.id] || {};
        node.stats = st;
        if (st.active) activateStation(sp.id, 6.5);
        const tsVal = Number(st.last_ts || 0);
        if (tsVal > 0 && node.lastSeenTs > 0 && tsVal > node.lastSeenTs) {
          activateStation(sp.id, 6.8);
          if (sp.id !== 'core') {
            activateStation('core', 6.8);
            const fromId = sp.id === 'portal' ? 'portal' : 'core';
            const toId = sp.id === 'portal' ? 'core' : sp.id;
            spawnPacketTrain(fromId, toId, sp.color, 3, 0.58, 1.28);
          }
        }
        if (tsVal > 0) node.lastSeenTs = tsVal;

        const subEl = node.labelEl.querySelector('.b3d-l-sub');
        if (!subEl) return;
        if (sp.id === 'core') {
          const shortPh = String(data.current_phase || 'На связи').replace(/^[^\s]+\s/, '');
          subEl.textContent = `${shortPh} · ${data.model || 'Core'}`;
        } else if (sp.id === 'pc_bridge') {
          subEl.textContent = data.pc_bridge_online ? '🟢 Win11 онлайн' : '⚪ ожидание';
        } else if (st.active) {
          subEl.textContent = `⏳ ${st.last_label || 'в работе…'}`;
        } else if (st.last_label) {
          const secTxt = st.last_sec ? ` · ${st.last_sec}с` : '';
          subEl.textContent = `${String(st.last_label).replace(/^[^\s]+\s/, '').slice(0, 20)}${secTxt}`;
        } else {
          subEl.textContent = st.count ? `вызовов: ${st.count}` : 'готов';
        }
        node.labelEl.classList.toggle('active', Boolean(st.active) || simTime < (node.holdUntil || 0));
      });

      // Update 3D Chat Console OLED screen (Aelita's floating 3D hologram updates live in animate())
      {
        const activeTools = Array.isArray(data.active_tools) ? data.active_tools : [];
        const busyCore = (data.core_state && data.core_state !== 'idle') || activeTools.length > 0;
        const lsNow = getLiveState() || {};
        chatDesk.drawScreen(
          busyCore ? 'мыслю' : '',
          lsNow.reply_snippet || data.current_detail || 'Подойди — откроется чат',
          busyCore
        );
      }

      // Live scrolling logs on the 3D Terminal VPS monitor
      if (stationMap.terminal && stationMap.terminal.hero && stationMap.terminal.hero.userData.drawTerm) {
        const tLogs = Array.isArray(data.terminal_logs) && data.terminal_logs.length > 0
          ? data.terminal_logs
          : (stats.terminal && stats.terminal.last_label ? [{ kind: 'cmd', text: '$ ' + stats.terminal.last_label }] : null);
        stationMap.terminal.hero.userData.drawTerm(tLogs, true, Boolean(data.pc_bridge_online));
      }

      // Live bay labels on Memory station's 4 hot-swap drive bays
      if (stationMap.memory && stationMap.memory.hero && stationMap.memory.hero.userData.bayPlates) {
        const plates = stationMap.memory.hero.userData.bayPlates;
        const mSt = stats.memory || {};
        const lastRead = mSt.last_label ? String(mSt.last_label).replace(/^[^\w./~-]+/, '').trim() : 'ожидание чтения';
        plates[0].drawBay('READ / FILES', lastRead, mSt.active ? '#67e8f9' : '#8be9f2');
        const libData = data.memory_library || null;
        if (libData) {
          if (libData.gemini) {
            plates[3].drawBay('SYSTEM', `${libData.gemini.main_lines || 0} стр · ON`, '#8be29a');
          }
          if (libData.soul && Array.isArray(libData.soul.items)) {
            const memIt = libData.soul.items.find((x) => x.id === 'soul:memory');
            const innIt = libData.soul.items.find((x) => x.id === 'soul:inner');
            if (memIt) plates[2].drawBay('STATUS', `${memIt.size_kb} KB · ${memIt.lines} стр`, '#f0c475');
            if (innIt) plates[1].drawBay('INNER_WORLD', `${innIt.size_kb} KB · душа`, '#e6845e');
          }
        }
      }

      // PC Bridge link appearance
      const pcLink = linkObjs.find((l) => l.bId === 'pc_bridge');
      if (pcLink) {
        pcLink.mat.color.setHex(data.pc_bridge_online ? 0x8be29a : 0x555860);
        pcLink.mat.opacity = data.pc_bridge_online ? 0.65 : 0.16;
      }
      stationMap.pc_bridge.matSolid.emissiveIntensity = data.pc_bridge_online ? 0.45 : 0.06;

      // Physical RAM / DISK server racks with live OLED screen readout
      const sys = data.sys || {};
      const ramPct = (sys.ram_total_mb > 0) ? Math.min(1, Math.max(0.05, sys.ram_used_mb / sys.ram_total_mb)) : 0.35;
      const diskPct = (sys.disk_pct != null) ? Math.min(1, Math.max(0.05, sys.disk_pct / 100)) : 0.5;
      ramTank.pct = ramPct;
      diskTank.pct = diskPct;
      const ramStr = sys.ram_total_mb ? `${sys.ram_used_mb}/${sys.ram_total_mb}M` : 'VPS RAM';
      const loadStr = sys.load1 != null ? `LOAD ${sys.load1}` : 'ONLINE';
      ramTank.drawScreen(ramPct, ramStr, loadStr);
      diskTank.drawScreen(diskPct, `USED ${sys.disk_pct != null ? sys.disk_pct : '--'}%`, `UP ${sys.uptime_h || 0}H`);
      ramTank.el.querySelector('.b3d-l-sub').textContent = sys.ram_total_mb ? `${Math.round(ramPct * 100)}% (${sys.ram_used_mb}M)` : '--%';
      diskTank.el.querySelector('.b3d-l-sub').textContent = sys.disk_pct != null ? `${sys.disk_pct}%` : '--%';

      // Update live Memory & Soul Library 3D OLED screens
      const lib = data.memory_library || null;
      if (lib) {
        if (lib.gemini && libStandMap.gemini) {
          const g = lib.gemini;
          libStandMap.gemini.drawScreen(
            'SYSTEM',
            `${g.main_lines || 0} стр`,
            `${g.total_kb || 0} KB · правил: ${g.count || 0}`,
            'Личность & Инварианты',
            '● ВСЕГДА В КОНТЕКСТЕ'
          );
          libStandMap.gemini.el.querySelector('.b3d-l-sub').textContent = `${g.total_kb || 0} KB · on`;
        }
        if (lib.soul && libStandMap.soul) {
          const s = lib.soul;
          libStandMap.soul.drawScreen(
            'AELITA SOUL',
            `${s.count || 0} файл.`,
            `${s.total_kb || 0} KB`, 
            'MEMORY · INNER · Логи',
            '● ДОЛГАЯ ПАМЯТЬ'
          );
          libStandMap.soul.el.querySelector('.b3d-l-sub').textContent = `${s.count || 0} файлов · ${s.total_kb || 0}K`;
        }
        if (lib.skills && libStandMap.skills) {
          const sk = lib.skills;
          const firstNames = (sk.items || []).slice(0, 2).map((x) => x.title.replace(/^★\s*/, '')).join(', ');
          libStandMap.skills.drawScreen(
            'SKILLS AGY',
            `${sk.count || 0} скилл.`,
            `своих: ${sk.custom_count || 0} · встр: ${sk.builtin_count || 0}`,
            firstNames || 'ru-humanizer',
            '● КАТАЛОГ ГОТОВ'
          );
          libStandMap.skills.el.querySelector('.b3d-l-sub').textContent = `${sk.count || 0} шт (${sk.custom_count || 0} сво.)`;
        }
      }

      // Spawn real pulses for new timeline events & active tools (with visible 6.5s interaction hold!)
      const tl = Array.isArray(data.timeline) ? data.timeline : [];
      tl.forEach((ev) => {
        if (!seenTimelineIds.has(ev.id)) {
          seenTimelineIds.add(ev.id);
          if (!firstPass && ev.station && stationMap[ev.station]) {
            const c = stationMap[ev.station].spec.color;
            if (ev.station !== 'core') {
              const fromId = ev.station === 'portal' ? 'portal' : 'core';
              const toId = ev.station === 'portal' ? 'core' : ev.station;
              spawnPacketTrain(fromId, toId, c, 3, 0.58, 1.28);
              activateStation(ev.station, 6.8);
            }
            activateStation('core', 6.8);
          }
        }
      });
      if (seenTimelineIds.size > 200) {
        seenTimelineIds = new Set(tl.map((e) => e.id));
      }

      (data.active_tools || []).forEach((at) => {
        if (at.station && at.station !== 'core' && stationMap[at.station]) {
          spawnPacket('core', at.station, stationMap[at.station].spec.color, 0.68, 1.22);
          activateStation(at.station, 6.5);
          activateStation('core', 6.5);
        }
      });

      syncSubagentDrones(data.subagents || []);
      syncProcessSatellites(data.processes || []);

      // Live Plan Board (update_steps + live timeline fallback)
      const pSteps = Array.isArray(data.plan_steps) ? data.plan_steps : [];
      drawPlanBoardSteps(pSteps, data);
      drawForgeLogStand(data);
      const pTs = Number(data.plan_ts || 0);
      if (pTs > 0 && lastPlanTs > 0 && pTs > lastPlanTs) {
        const curStep = pSteps.find((s) => s.status === 'in_progress') || pSteps[pSteps.length - 1];
        queueAelitaAction(
          { kind: 'library', id: 'plan_board', label: '📋 Обновляю Доску Плана' },
          3.6,
          curStep ? `▶ ${curStep.title}` : 'Синхронизация шагов'
        );
      }
      if (pTs > 0) lastPlanTs = pTs;

      // Live Web Search Radar (search_web)
      const ws = data.web_search || {};
      if (libStandMap.web_radar) {
        const wsActive = Boolean(ws.active) || (radarRig && simTime < radarRig.activeUntil);
        libStandMap.web_radar.drawScreen(
          wsActive ? '🌐 СКАНИРУЮ' : 'WEB RADAR',
          ws.count ? `${ws.count} ЗАПР.` : 'STANDBY',
          ws.last_query ? ws.last_query.slice(0, 22) : 'Поиск в сети',
          ws.last_query && ws.last_query.length > 22 ? ws.last_query.slice(22, 44) : 'живой сканер',
          wsActive ? '● АКТИВНЫЙ ПОИСК' : '● search_web'
        );
        const subEl = libStandMap.web_radar.el && libStandMap.web_radar.el.querySelector('.b3d-l-sub');
        if (subEl) subEl.textContent = wsActive ? 'сканирую…' : (ws.count ? `${ws.count} запр.` : 'standby');
      }
      const wsTs = Number(ws.last_ts || 0);
      if (ws.active && radarRig) radarRig.activeUntil = Math.max(radarRig.activeUntil, simTime + 7.5);
      if (wsTs > 0 && lastWebSearchTs > 0 && wsTs > lastWebSearchTs) {
        queueAelitaAction(
          { kind: 'library', id: 'web_radar', label: '🌐 Сканирую веб-поиск' },
          4.2,
          ws.last_query ? `«${ws.last_query.slice(0, 42)}»` : 'Запрос в сеть',
          () => {
            if (radarRig) radarRig.activeUntil = Math.max(radarRig.activeUntil, simTime + 7.5);
          }
        );
      }
      if (wsTs > 0) lastWebSearchTs = wsTs;

      // Live Parallel Batch Orchestration -> Aelita walks to Core & launches slow multi-drones!
      const pb = data.parallel_batch || {};
      const pbTs = Number(pb.ts || 0);
      if (pbTs > 0 && lastParallelBatchTs > 0 && pbTs > lastParallelBatchTs && Number(pb.count || 0) >= 2) {
        const targetsCopy = Array.isArray(pb.stations) ? pb.stations.slice() : [];
        queueAelitaAction(
          { kind: 'station', id: 'core', label: `⚡ Параллельные задачи (${pb.count})` },
          6.2,
          Array.isArray(pb.labels) && pb.labels.length ? pb.labels.slice(0, 2).join(' + ') : 'Распределяю потоки по станциям',
          () => {
            spawnAelitaOrchestration(targetsCopy);
          }
        );
      }
      if (pbTs > 0) lastParallelBatchTs = pbTs;

      // Subagent Handoff Choreography: Aelita walks smoothly to wake/brief running subagent & collects finished result!
      (data.subagents || []).forEach((sa) => {
        const prevSt = prevSubStatusMap.get(sa.id);
        if (sa.status === 'running' && prevSt !== 'running' && !firstPass) {
          queueAelitaAction(
            { kind: 'subagent', id: sa.id, label: `🤖 Передаю задачу: ${sa.role || 'Агент'}` },
            4.5,
            sa.detail || 'Запуск субагента на подзадачу',
            () => {
              spawnPacketTrain('core', 'agents', 0x67e8f9, 3, 0.42, 1.25);
            }
          );
        } else if (prevSt === 'running' && sa.status !== 'running') {
          queueAelitaAction(
            { kind: 'subagent', id: sa.id, label: `✓ Забираю результат: ${sa.role || 'Агент'}` },
            3.4,
            'Возврат данных в Ядро',
            () => {
              spawnPacketTrain('agents', 'core', 0x8be29a, 3, 0.42, 1.25);
            }
          );
        }
        prevSubStatusMap.set(sa.id, sa.status);
      });

      if (skyScreen) skyScreen.drawSkyScreen(data);
      onTelemetryUpdate(data);
    }

    async function pollBrainLive() {
      if (!active || mineOnly) return;
      const initData = getInitData();
      const guestTok = getGuestToken();
      if (initData || guestTok) {
        try {
          const hdrs = {};
          if (initData) hdrs['X-Tg-Init-Data'] = initData;
          if (guestTok) hdrs['X-Guest-Token'] = guestTok;
          const res = await fetch('/api/inner-world/brain-live?t=' + Date.now(), {
            headers: hdrs,
            cache: 'no-store',
          });
          if (res.ok) {
            const data = await res.json();
            applyTelemetry(data);
            return;
          }
        } catch (_) {}
      }
      // Graceful fallback to live_state.json when opened outside Telegram WebApp
      const ls = getLiveState() || {};
      applyTelemetry({
        ts: Date.now() / 1000,
        session_id: 'live',
        model: ls.engine || 'AGY',
        core_state: ls.status === 'thinking' ? 'analyzing' : 'idle',
        current_phase: ls.status === 'thinking' ? '🧠 Думаю над ответом' : '☀️ На связи',
        current_detail: ls.status_detail || 'Открой в Telegram-боте для полной ленты инструментов',
        tokens: { input: 0, cache: 0, output: 0 },
        active_tools: [],
        subagents: [],
        timeline: [],
        station_stats: {
          core: { count: 1, active: ls.status === 'thinking', last_label: ls.engine || 'AGY', last_sec: ls.elapsed_sec || 0 },
          portal: { count: 1, active: false, last_label: '@KOTEHOKbot', last_sec: 0 },
        },
        sys: ls.sys || {},
        processes: ls.processes || [],
        pc_bridge_online: Boolean(ls.pc_bridge_online),
        engine: ls.engine || 'AGY',
        fallback: true,
      });
    }

    // --- 3D -> 2D Screen Projection + 2D Collision Avoidance for HTML labels (zero layout thrashing!) ---
    const tmpVec = new THREE.Vector3();
    const frameLabels = [];
    let viewW = 360;
    let viewH = 640;
    let labelFrameCounter = 0;

    function setElHidden(el, hide) {
      if (el._isHidden === hide) return;
      el._isHidden = hide;
      if (hide) el.classList.add('is-hidden');
      else el.classList.remove('is-hidden');
    }

    function positionLabel(el, worldPos, yOffset, visible, priority = 10) {
      if (!visible || !showLabels || skyFocus || shopFocus) {
        setElHidden(el, true);
        return;
      }
      tmpVec.copy(worldPos);
      tmpVec.y += yOffset;
      tmpVec.project(camera);
      if (tmpVec.z > 1.0 || tmpVec.z < -1.0) {
        setElHidden(el, true);
        return;
      }
      const sx = (tmpVec.x * 0.5 + 0.5) * viewW;
      const sy = (-tmpVec.y * 0.5 + 0.5) * viewH;
      if (sx < -60 || sx > viewW + 60 || sy < -30 || sy > viewH + 30) {
        setElHidden(el, true);
        return;
      }
      setElHidden(el, false);
      frameLabels.push({ el, sx, sy, priority });
    }

    function flushFrameLabels() {
      if (frameLabels.length === 0) return;
      const cw = viewW || 360;
      const ch = viewH || 640;
      const topSafe = 56;
      const botSafe = Math.max(topSafe + 80, ch - 118);
      const padX = 6;
      const padY = 5;
      labelFrameCounter++;
      const measureNow = (labelFrameCounter % 30) === 1;

      // Batch DOM size reads BEFORE any style writes to prevent forced synchronous reflow!
      for (let i = 0; i < frameLabels.length; i++) {
        const el = frameLabels[i].el;
        if (measureNow || !el._cachedW) {
          el._cachedW = el.offsetWidth || 110;
          el._cachedH = el.offsetHeight || 26;
        }
      }

      // Higher priority labels keep their anchor; lower priority step out of the way
      frameLabels.sort((a, b) => b.priority - a.priority);
      const placed = [];

      for (let i = 0; i < frameLabels.length; i++) {
        const item = frameLabels[i];
        const lw = item.el._cachedW || 110;
        const lh = item.el._cachedH || 26;
        let cx = Math.max(lw * 0.5 + 6, Math.min(cw - lw * 0.5 - 6, item.sx));
        let by = Math.max(topSafe + lh, Math.min(botSafe, item.sy));

        // Up to 5 lightweight vertical nudges to prevent overlapping rectangles
        for (let iter = 0; iter < 5; iter++) {
          let hit = null;
          for (let j = 0; j < placed.length; j++) {
            const p = placed[j];
            const overlapX = Math.abs(cx - p.cx) < (lw + p.lw) * 0.5 + padX;
            const overlapY = (by - lh) < (p.by + padY) && (by + padY) > (p.by - p.lh);
            if (overlapX && overlapY) {
              hit = p;
              break;
            }
          }
          if (!hit) break;
          const upBy = hit.by - hit.lh - padY;
          if (upBy - lh >= topSafe) {
            by = upBy;
          } else {
            by = Math.min(botSafe, hit.by + lh + padY);
          }
        }

        placed.push({ cx, by, lw, lh });
        item.el.style.transform = `translate3d(${cx.toFixed(1)}px, ${by.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
      frameLabels.length = 0;
    }

    function resize() {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      viewW = w;
      viewH = h;
      const maxDpr = w > 900 ? 1.25 : 1.65;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    }

    // --- Main 3D Animation Loop (only runs while 3D mode is active!) ---
    let ambientPulseTimer = 0;
    function animate(now) {
      if (!active) return;
      rafId = requestAnimationFrame(animate);

      // Pause heavy 3D rendering while a fullscreen modal (Library / Explorer / Terminal) covers the screen!
      if (document.body.classList.contains('term-open')) {
        lastMs = now;
        return;
      }

      const dt = Math.min(0.06, (now - lastMs) / 1000);
      lastMs = now;
      simTime += dt;

      // Playable 3D Character Movement, Jump, Collisions & Proximity
      {
        let kx = (walkState.keys.KeyD || walkState.keys.ArrowRight ? 1 : 0) -
                 (walkState.keys.KeyA || walkState.keys.ArrowLeft ? 1 : 0);
        let kz = (walkState.keys.KeyW || walkState.keys.ArrowUp ? 1 : 0) -
                 (walkState.keys.KeyS || walkState.keys.ArrowDown ? 1 : 0);
        let inX = kx + walkState.joyX;
        let inY = kz + walkState.joyY;
        const inLen = Math.hypot(inX, inY);
        if (inLen > 1) { inX /= inLen; inY /= inLen; }

        let moveX = 0;
        let moveZ = 0;
        let speedFactor = 0;

        if (inLen > 0.06) {
          walkState.autoTargetId = null;
          const fwdX = -Math.sin(camState.theta);
          const fwdZ = -Math.cos(camState.theta);
          const rightX = Math.cos(camState.theta);
          const rightZ = -Math.sin(camState.theta);
          moveX = rightX * inX + fwdX * inY;
          moveZ = rightZ * inX + fwdZ * inY;
          const mLen = Math.hypot(moveX, moveZ) || 1;
          moveX /= mLen;
          moveZ /= mLen;
          speedFactor = Math.min(1, inLen);
        } else if (walkState.autoTargetId) {
          const tgt = walkState.autoTargetId;
          let tp = null;
          if (tgt.kind === 'station' && stationMap[tgt.id]) {
            tp = stationMap[tgt.id].group.position;
          } else if (tgt.kind === 'tank') {
            tp = (tgt.id === 'ram' ? ramTank : diskTank).group.position;
          } else if (tgt.kind === 'library' && libStandMap[tgt.id]) {
            tp = libStandMap[tgt.id].group.position;
          } else if (tgt.kind === 'chat_desk') {
            tp = chatDesk.group.position;
          } else if (tgt.kind === 'arcade') {
            const arcadeTargets = {
              battle_city: arcadeBattleCity,
              sea_battle: arcadeSeaBattle,
              pacman: arcadePacMan,
              battleship10: arcadeBattleship10,
              slots: arcadeSlots777,
              roulette: arcadeRoulette,
            };
            const foundCab = arcadeTargets[tgt.id] || arcadeBattleCity;
            tp = foundCab.group.position;
          } else if (tgt.kind === 'market_admin') {
            tp = marketDist.adminWorldPos;
          } else if (tgt.kind === 'shop') {
            tp = shopHologram.group.position;
          } else if (tgt.kind === 'pavilion') {
            const pv = pavilionsMap.get(Number(tgt.id));
            tp = pv ? pv.worldPos : null;
          }
          if (tp) {
            const dx = tp.x - walkState.x;
            const dz = tp.z - walkState.z;
            const dist = Math.hypot(dx, dz);
            const arriveDist = tgt.kind === 'shop' ? 3.4 : (tgt.kind === 'pavilion' ? 3.1 : 2.05);
            if (dist <= arriveDist) {
              const arrived = walkState.autoTargetId;
              walkState.autoTargetId = null;
              inspectTargetNode(arrived);
            } else {
              moveX = dx / dist;
              moveZ = dz / dist;
              speedFactor = 1.0;
            }
          } else {
            walkState.autoTargetId = null;
          }
        }

        const isSprint = walkState.sprint || walkState.keys.ShiftLeft || walkState.keys.ShiftRight;
        const preMk = worldToMarket(walkState.x, walkState.z);
        const onMarketAvenue = preMk.lz > 2.0 && Math.abs(preMk.lx) < 30.0;
        const maxSpeed = isSprint ? (onMarketAvenue ? 11.4 : 7.8) : (onMarketAvenue ? 6.4 : 5.4);
        const stepSpeed = maxSpeed * speedFactor;
        walkState.x += moveX * stepSpeed * dt;
        walkState.z += moveZ * stepSpeed * dt;

        // Soft cylinder collision against station plinths, admin console & nearby pavilions
        const obstacles = [];
        const curMkForObs = worldToMarket(walkState.x, walkState.z);
        if (curMkForObs.lz < 14.0) {
          STATIONS.forEach((sp) => {
            const p = stationMap[sp.id].group.position;
            obstacles.push({ x: p.x, z: p.z, r: sp.id === 'core' ? 1.55 : 1.25 });
          });
          obstacles.push({ x: ramTank.group.position.x, z: ramTank.group.position.z, r: 1.05 });
          obstacles.push({ x: diskTank.group.position.x, z: diskTank.group.position.z, r: 1.05 });
          libStands.forEach((ls) => {
            obstacles.push({ x: ls.group.position.x, z: ls.group.position.z, r: 0.98 });
          });
          obstacles.push({ x: chatDesk.group.position.x, z: chatDesk.group.position.z, r: 0.95 });
          obstacles.push({ x: arcadeBattleCity.group.position.x, z: arcadeBattleCity.group.position.z, r: 1.25 });
          obstacles.push({ x: arcadeSeaBattle.group.position.x, z: arcadeSeaBattle.group.position.z, r: 1.25 });
          obstacles.push({ x: arcadePacMan.group.position.x, z: arcadePacMan.group.position.z, r: 1.25 });
          obstacles.push({ x: arcadeBattleship10.group.position.x, z: arcadeBattleship10.group.position.z, r: 1.25 });
          obstacles.push({ x: arcadeSlots777.group.position.x, z: arcadeSlots777.group.position.z, r: 1.25 });
          obstacles.push({ x: arcadeRoulette.group.position.x, z: arcadeRoulette.group.position.z, r: 1.25 });
        }
        if (walkState.marketFloor === 0) {
          obstacles.push({ x: marketDist.adminWorldPos.x, z: marketDist.adminWorldPos.z, r: 1.05 });
          obstacles.push({ x: shopHologram.group.position.x, z: shopHologram.group.position.z, r: 2.55 });
        }
        obstacles.push({ x: marketDist.atriumShaftPos.x, z: marketDist.atriumShaftPos.z, r: 2.25 });
        pavilionsMap.forEach((pv) => {
          if (!pv.isAtrium && (pv.floor || 0) !== walkState.marketFloor) return;
          if (Math.abs(pv.lz - curMkForObs.lz) < 28) {
            obstacles.push({ x: pv.worldPos.x, z: pv.worldPos.z, r: 2.45 });
          }
        });
        obstacles.push({ x: aelitaAI.x, z: aelitaAI.z, r: 0.85 });
        droneMap.forEach((dr) => {
          obstacles.push({ x: dr.group.position.x, z: dr.group.position.z, r: 0.78 });
        });

        for (let oi = 0; oi < obstacles.length; oi++) {
          const ob = obstacles[oi];
          const dx = walkState.x - ob.x;
          const dz = walkState.z - ob.z;
          const d = Math.hypot(dx, dz);
          if (d < ob.r) {
            const nx = d > 0.001 ? dx / d : 0;
            const nz = d > 0.001 ? dz / d : 1;
            walkState.x = ob.x + nx * ob.r;
            walkState.z = ob.z + nz * ob.r;
          }
        }
        // Границы прогулки: Главная Площадь 3D Mine + Рынок + Луч Развлечений + Примыкающие лучи (+ Серверная/мост только если !mineOnly)
        const radDist = Math.hypot(walkState.x, walkState.z);
        const hubDist = Math.hypot(walkState.x - HUB_CENTER.x, walkState.z - HUB_CENTER.z);
        const mk = worldToMarket(walkState.x, walkState.z);
        const ar = worldToRay(ARCADE_RAY_ANGLE, walkState.x, walkState.z);
        const pl = worldToRay(PLOTS_RAY_ANGLE, walkState.x, walkState.z);
        marketDist.updateStreaming(Math.max(0, mk.lz));

        const isGuestHere = mineOnly || document.body.classList.contains('guest-mode');
        const maxZLimit = marketDist.getLoadedMaxZ() - 5.0;
        const minZLimit = -1.8;
        const inAtriumBounds = mk.lz >= CUBE_MIN_Z - 0.5 && mk.lz <= CUBE_MAX_Z + 0.5;
        const nearCross = marketDist.isNearCrossroad(mk.lz);
        const minLx = inAtriumBounds ? -20.2 : (nearCross ? -28.0 : -10.8);
        const maxLx = inAtriumBounds ? 20.2 : (nearCross ? 28.0 : 10.8);

        const inAmphitheater = !isGuestHere && radDist <= 13.7;
        // Мост между Серверной и Главной Площадью (только для владельца вне mineOnly)
        const bridgeProj = walkState.x * MARKET_SIN + walkState.z * MARKET_COS;
        const bridgeLat = Math.abs(walkState.x * MARKET_COS - walkState.z * MARKET_SIN);
        const inServerBridge = !isGuestHere && bridgeProj >= 12.0 && bridgeProj <= HUB_DIST - HUB_R + 1.5 && bridgeLat <= 2.4;

        const inHub = hubDist <= HUB_R - 0.5;
        const inMarket = mk.lz >= minZLimit && mk.lz <= maxZLimit && mk.lx >= minLx && mk.lx <= maxLx;
        const arcadeAllowedW = arcadeMaxHalfW(ar.rz);
        const inArcadeRay = arcadeAllowedW > 0 && Math.abs(ar.rx) <= arcadeAllowedW;
        const inPlotsRay = pl.rz >= -1.8 && pl.rz <= PLOTS_RAY_LEN - 0.6 && Math.abs(pl.rx) <= 11.4;

        let inSideRay = false;
        let nearestSideClamp = null;
        for (let si = 0; si < SIDE_RAYS.length; si++) {
          const sr = SIDE_RAYS[si];
          const sp = worldToRay(sr.angle, walkState.x, walkState.z);
          if (sp.rz >= -1.8 && sp.rz <= sr.len - 0.6 && Math.abs(sp.rx) <= sr.halfW - 0.4) {
            inSideRay = true;
            break;
          }
          if (sp.rz > 0 && sp.rz < sr.len + 4 && Math.abs(sp.rx) < sr.halfW + 4) {
            nearestSideClamp = rayToWorld(
              sr.angle,
              Math.max(-(sr.halfW - 0.4), Math.min(sr.halfW - 0.4, sp.rx)),
              Math.max(-1.5, Math.min(sr.len - 0.6, sp.rz))
            );
          }
        }

        const curFloorNow = walkState.marketFloor || 0;
        const onUpperOrLowerTier = curFloorNow !== 0 && Math.abs(elevAnim.curFloorY - WALK_GROUND_Y) > 0.5;
        if (onUpperOrLowerTier) {
          // На парящих верхних/нижних ярусах: круглая стеклянная площадка + балконы-лучи,
          // а на Ярусе +1 — полноценная прогулка по проспекту «🎨 Ярмарка Мастеров»!
          let inTierZone = false;
          const cfRay = curFloorNow === 1 ? worldToRay(MARKET_ANGLE, walkState.x, walkState.z) : null;
          if (curFloorNow === 1 && cfRay) {
            const cfW = craftsFairMaxHalfW(cfRay.rz);
            if (cfW > 0 && Math.abs(cfRay.rx) <= cfW) {
              inTierZone = true;
            }
          }
          if (!inTierZone) {
            const tierAngles = curFloorNow === 1
              ? [ARCADE_RAY_ANGLE, PLOTS_RAY_ANGLE, MARKET_ANGLE + Math.PI]
              : [MARKET_ANGLE, ARCADE_RAY_ANGLE, PLOTS_RAY_ANGLE, MARKET_ANGLE + Math.PI];
            for (let ti = 0; ti < tierAngles.length; ti++) {
              const tp = worldToRay(tierAngles[ti], walkState.x, walkState.z);
              if (tp.rz >= -2.0 && tp.rz <= 11.8 && Math.abs(tp.rx) <= 2.55) {
                inTierZone = true;
                break;
              }
            }
          }
          if (hubDist > HUB_R - 0.9 && !inTierZone) {
            if (curFloorNow === 1 && cfRay && cfRay.rz > 0.2 && cfRay.rz < CRAFTS_PLAZA_Z + CRAFTS_PLAZA_R + 8.0 && Math.abs(cfRay.rx) < CRAFTS_HALF_W + 5.5) {
              const maxWalkZ = CRAFTS_PLAZA_Z + CRAFTS_PLAZA_R - 0.6;
              let clampRz = Math.max(-1.5, Math.min(maxWalkZ, cfRay.rz));
              if (cfRay.rz > CRAFTS_ZONE_LEN - 0.6 && cfRay.rz < CRAFTS_ZONE_LEN + 3.5 && Math.abs(cfRay.rx) > 4.8) {
                clampRz = CRAFTS_ZONE_LEN - 0.6;
              }
              const maxW = Math.max(0.1, craftsFairMaxHalfW(clampRz));
              const clamped = rayToWorld(
                MARKET_ANGLE,
                Math.max(-maxW, Math.min(maxW, cfRay.rx)),
                clampRz
              );
              walkState.x = clamped.x;
              walkState.z = clamped.z;
            } else {
              const dxH = walkState.x - HUB_CENTER.x;
              const dzH = walkState.z - HUB_CENTER.z;
              const dH = Math.max(0.01, Math.hypot(dxH, dzH));
              walkState.x = HUB_CENTER.x + (dxH / dH) * (HUB_R - 0.95);
              walkState.z = HUB_CENTER.z + (dzH / dH) * (HUB_R - 0.95);
            }
          }
        } else if (!inHub && !inMarket && !inArcadeRay && !inPlotsRay && !inSideRay && !inAmphitheater && !inServerBridge) {
          if (mk.lz > 0.2 && Math.abs(mk.lx) < (inAtriumBounds ? 26.0 : (nearCross ? 32.0 : 16.5))) {
            const clamped = marketToWorld(
              Math.max(minLx, Math.min(maxLx, mk.lx)),
              Math.max(minZLimit, Math.min(maxZLimit, mk.lz))
            );
            walkState.x = clamped.x;
            walkState.z = clamped.z;
          } else if (ar.rz > 0.2 && ar.rz < ARCADE_RAY_LEN + 8.0 && Math.abs(ar.rx) < ARCADE_HALF_W + 5.5) {
            const maxWalkZ = ARCADE_PLAZA_Z + ARCADE_PLAZA_R - 0.6;
            let clampRz = Math.max(-1.5, Math.min(maxWalkZ, ar.rz));
            // Если игрок ушёл вглубь широкой зоны (|rx| > 5.0) и упёрся в её дальнюю стенку — останавливаем по Z, не дёргая вбок на дорогу
            if (ar.rz > ARCADE_ZONE_LEN - 0.6 && ar.rz < ARCADE_ZONE_LEN + 3.5 && Math.abs(ar.rx) > 5.0) {
              clampRz = ARCADE_ZONE_LEN - 0.6;
            }
            const maxW = Math.max(0.1, arcadeMaxHalfW(clampRz));
            const clamped = rayToWorld(
              ARCADE_RAY_ANGLE,
              Math.max(-maxW, Math.min(maxW, ar.rx)),
              clampRz
            );
            walkState.x = clamped.x;
            walkState.z = clamped.z;
          } else if (pl.rz > 0.2 && pl.rz < PLOTS_RAY_LEN + 5.0 && Math.abs(pl.rx) < 16.0) {
            const clamped = rayToWorld(
              PLOTS_RAY_ANGLE,
              Math.max(-11.4, Math.min(11.4, pl.rx)),
              Math.max(-1.5, Math.min(PLOTS_RAY_LEN - 0.6, pl.rz))
            );
            walkState.x = clamped.x;
            walkState.z = clamped.z;
          } else if (nearestSideClamp) {
            walkState.x = nearestSideClamp.x;
            walkState.z = nearestSideClamp.z;
          } else if (!isGuestHere && radDist < 18.0) {
            walkState.x = (walkState.x / Math.max(0.01, radDist)) * 13.7;
            walkState.z = (walkState.z / Math.max(0.01, radDist)) * 13.7;
          } else {
            // Возвращаем к краю Главной Площади
            const dxH = walkState.x - HUB_CENTER.x;
            const dzH = walkState.z - HUB_CENTER.z;
            const dH = Math.max(0.01, Math.hypot(dxH, dzH));
            walkState.x = HUB_CENTER.x + (dxH / dH) * (HUB_R - 0.6);
            walkState.z = HUB_CENTER.z + (dzH / dH) * (HUB_R - 0.6);
          }
        }
        const nowInMarketZone = mk.lz >= 1.5 && Math.abs(mk.lx) <= 30.0;
        const curLoc = (inAmphitheater && !isGuestHere) ? 'server_room' : 'public';
        if (walkState.locationKind !== curLoc) {
          walkState.locationKind = curLoc;
          onLocationChange(curLoc);
        }
        const curCellIdx = Math.max(0, Math.floor((mk.lz - MARKET_CELL_START_Z + MARKET_CELL_LEN * 0.5) / MARKET_CELL_LEN));
        if (walkState.inMarketZone !== nowInMarketZone || (nowInMarketZone && walkState.lastMarketCell !== curCellIdx)) {
          walkState.inMarketZone = nowInMarketZone;
          walkState.lastMarketCell = curCellIdx;
          onMarketZoneChange(nowInMarketZone, mk.lz, curCellIdx);
        }

        // Зона Пульта Рынка (~5 м): появляется рядом со стойкой и исчезает при отдалении
        const distToAdminDesk = Math.hypot(
          walkState.x - marketDist.adminWorldPos.x,
          walkState.z - marketDist.adminWorldPos.z,
        );
        const nowNearAdminDesk =
          walkState.marketFloor === 0 &&
          (walkState.nearAdminDesk ? distToAdminDesk <= 5.6 : distToAdminDesk <= 5.0);
        if (Boolean(walkState.nearAdminDesk) !== nowNearAdminDesk) {
          walkState.nearAdminDesk = nowNearAdminDesk;
          onAdminDeskZoneChange(nowNearAdminDesk, distToAdminDesk);
        }

        // Реальный вертикальный переезд 3D-платформы лифта, персонажа и камеры между ярусами!
        if (elevAnim.active) {
          elevAnim.t += dt / elevAnim.dur;
          const p = Math.min(1, elevAnim.t);
          // Плавное ускорение и мягкое торможение (smoothstep)
          const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
          const curY = elevAnim.fromY + (elevAnim.toY - elevAnim.fromY) * ease;
          elevAnim.curFloorY = curY;

          const relH = curY - WALK_GROUND_Y;
          if (elevPlatformGroup) elevPlatformGroup.position.y = relH;
          if (hubElevPos) hubElevPos.y = -0.22 + relH;

          const beamAlpha = Math.sin(p * Math.PI);
          elevBeamMat.opacity = beamAlpha * 0.36;
          elevWaveMat.opacity = beamAlpha * 0.88;
          elevBeamMesh.position.set(HUB_CENTER.x, relH + 5.0, HUB_CENTER.z);
          elevBeamMesh.rotation.y += dt * 2.8;
          elevWaveRing.position.set(HUB_CENTER.x, relH + 0.15 + beamAlpha * 2.2, HUB_CENTER.z);
          elevWaveRing.rotation.z += dt * 4.0;

          if (p >= 0.55 && !elevAnim.switched) {
            elevAnim.switched = true;
            applyMarketFloorVisuals(elevAnim.targetFloor, elevAnim.dir);
          }
          if (p >= 1.0) {
            elevAnim.active = false;
            elevAnim.curFloorY = elevAnim.toY;
            elevBeamMesh.visible = false;
            elevWaveRing.visible = false;
          }
        }

        // Высота пола персонажа = реальная высота текущего яруса (Ярус 0 остаётся внизу и отдаляется!)
        walkState.curGroundY = elevAnim.curFloorY;
        marketDist.atriumFloorGroup.position.y = 0;
        if (walkState.grounded) {
          walkState.y = walkState.curGroundY;
        }
        if (!walkState.grounded || walkState.vy !== 0) {
          walkState.vy -= 20.0 * dt;
          walkState.y += walkState.vy * dt;
          if (walkState.y <= walkState.curGroundY) {
            walkState.y = walkState.curGroundY;
            walkState.vy = 0;
            walkState.grounded = true;
          }
        }

        // Smooth character turning & Roblox run/idle animation
        if (stepSpeed > 0.25) {
          const goalYaw = Math.atan2(moveX, moveZ);
          let diff = goalYaw - walkState.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          walkState.yaw += diff * Math.min(1, dt * 13);
          walkState.runCycle += dt * (isSprint ? 15 : 11) * speedFactor;

          const swing = Math.sin(walkState.runCycle) * 0.72;
          playerRig.legL.rotation.x = swing;
          playerRig.legR.rotation.x = -swing;
          playerRig.armL.rotation.x = -swing * 0.85;
          playerRig.armR.rotation.x = swing * 0.85;
          playerRig.bodyGroup.position.y = Math.abs(Math.sin(walkState.runCycle)) * 0.07;
          playerRig.bodyGroup.rotation.x = 0.08 * speedFactor;
        } else {
          const kIdle = Math.min(1, dt * 10);
          playerRig.legL.rotation.x *= (1 - kIdle);
          playerRig.legR.rotation.x *= (1 - kIdle);
          playerRig.armL.rotation.x *= (1 - kIdle);
          playerRig.armR.rotation.x *= (1 - kIdle);
          playerRig.bodyGroup.position.y = Math.sin(simTime * 2.4) * 0.018;
          playerRig.bodyGroup.rotation.x *= (1 - kIdle);
        }

        if (!walkState.grounded) {
          playerRig.armL.rotation.x = -0.65;
          playerRig.armR.rotation.x = -0.65;
        }

        walkState.isMovingNow = stepSpeed > 0.25;
        playerRig.root.position.set(walkState.x, walkState.y, walkState.z);
        playerRig.root.rotation.y = walkState.yaw;
        playerRig.footRing.position.y = (walkState.curGroundY - walkState.y) + 0.02;
        playerRig.footRing.scale.setScalar(walkState.grounded ? 1.0 : 0.72);
        // Self overhead speech bubble
        const showSelfBub = simTime < selfBubbleState.until && Boolean(selfBubbleState.text);
        positionLabel(selfBubbleEl, playerRig.root.position, 2.02, showSelfBub, 120);

        // Animate remote multiplayer avatars + name tags + overhead speech bubbles
        remotePlayers.forEach((rp) => {
          const kMove = Math.min(1, dt * 10);
          rp.x += (rp.goalX - rp.x) * kMove;
          rp.y += (rp.goalY - rp.y) * kMove;
          rp.z += (rp.goalZ - rp.z) * kMove;
          let yDiff = rp.goalYaw - rp.yaw;
          while (yDiff > Math.PI) yDiff -= Math.PI * 2;
          while (yDiff < -Math.PI) yDiff += Math.PI * 2;
          rp.yaw += yDiff * Math.min(1, dt * 11);

          const distRem = Math.hypot(rp.goalX - rp.x, rp.goalZ - rp.z);
          if (rp.moving || distRem > 0.08) {
            rp.runCycle += dt * 11;
            const sw = Math.sin(rp.runCycle) * 0.72;
            rp.rig.legL.rotation.x = sw;
            rp.rig.legR.rotation.x = -sw;
            rp.rig.armL.rotation.x = -sw * 0.85;
            rp.rig.armR.rotation.x = sw * 0.85;
            rp.rig.bodyGroup.position.y = Math.abs(Math.sin(rp.runCycle)) * 0.06;
          } else {
            const kI = Math.min(1, dt * 10);
            rp.rig.legL.rotation.x *= (1 - kI);
            rp.rig.legR.rotation.x *= (1 - kI);
            rp.rig.armL.rotation.x *= (1 - kI);
            rp.rig.armR.rotation.x *= (1 - kI);
            rp.rig.bodyGroup.position.y = Math.sin(simTime * 2.4) * 0.018;
          }
          if (!rp.grounded) {
            rp.rig.armL.rotation.x = -0.65;
            rp.rig.armR.rotation.x = -0.65;
          }
          rp.rig.root.position.set(rp.x, rp.y, rp.z);
          rp.rig.root.rotation.y = rp.yaw;
          rp.rig.footRing.position.y = (WALK_GROUND_Y - rp.y) + 0.02;

          // Skyward beacon beam & floating diamond pulse (brighter when guest is far away!)
          const distToMe = Math.hypot(rp.x - walkState.x, rp.z - walkState.z);
          if (rp.rig.beamMat) {
            const targetOp = distToMe < 4.5 ? 0.04 : Math.min(0.32, 0.12 + distToMe * 0.004);
            rp.rig.beamMat.opacity = targetOp * (0.82 + 0.18 * Math.sin(simTime * 3.0));
          }
          if (rp.rig.beaconGem) {
            rp.rig.beaconGem.rotation.y += dt * 2.1;
            rp.rig.beaconGem.position.y = 2.75 + Math.sin(simTime * 2.6) * 0.14;
          }
          if (rp.nameDistEl) {
            rp.nameDistEl.textContent = distToMe >= 3.5 ? `${Math.round(distToMe)}м · 📍 клик` : '';
          }

          positionLabel(rp.nameEl, rp.rig.root.position, 1.78, true, 92);
          const showBub = simTime < rp.bubbleUntil;
          positionLabel(rp.bubbleEl, rp.rig.root.position, 2.32, showBub, 125);

          // Edge-of-screen compass beacon when guest is off-screen, behind camera, or far away (> 20m)
          if (rp.beaconEl) {
            if (skyFocus || shopFocus) {
              rp.beaconEl.classList.add('is-hidden');
            } else {
              tmpVec.set(rp.x, rp.y + 1.4, rp.z).project(camera);
              const behind = tmpVec.z > 1.0;
              let nx = behind ? -tmpVec.x : tmpVec.x;
              let ny = behind ? -tmpVec.y : tmpVec.y;
              const onScreen = !behind && Math.abs(nx) <= 0.90 && Math.abs(ny) <= 0.84;
              if (onScreen && distToMe < 20.0) {
                rp.beaconEl.classList.add('is-hidden');
              } else {
                const len = Math.hypot(nx, ny) || 0.001;
                const ux = nx / len;
                const uy = ny / len;
                const padX = 78;
                const padY = 66;
                const halfW = Math.max(60, (viewW || 360) * 0.5 - padX);
                const halfH = Math.max(60, (viewH || 360) * 0.5 - padY);
                const scale = Math.min(halfW / (Math.abs(ux) || 0.001), halfH / (Math.abs(uy) || 0.001));
                const bx = (viewW || 360) * 0.5 + ux * scale;
                const by = (viewH || 360) * 0.5 - uy * scale;
                const angleDeg = Math.atan2(-uy, ux) * (180 / Math.PI);
                rp.beaconEl.classList.remove('is-hidden');
                rp.beaconEl.style.transform = `translate3d(${bx.toFixed(1)}px, ${by.toFixed(1)}px, 0) translate(-50%, -50%)`;
                if (rp.beaconArrowEl) rp.beaconArrowEl.style.transform = `rotate(${angleDeg.toFixed(1)}deg)`;
                if (rp.beaconDistEl) rp.beaconDistEl.textContent = `${Math.round(distToMe)}м`;
              }
            }
          }
        });

        // Throttled (3 Hz) HUD locator list update for active guests
        if (!walkState._lastGuestHudAt || simTime - walkState._lastGuestHudAt >= 0.35) {
          walkState._lastGuestHudAt = simTime;
          const gList = [];
          remotePlayers.forEach((rp) => {
            gList.push({
              pid: rp.pid,
              name: rp.name,
              role: rp.role,
              color: rp.color,
              dist: Math.round(Math.hypot(rp.x - walkState.x, rp.z - walkState.z)),
              zone: describeGuestZone(rp.x, rp.z),
            });
          });
          gList.sort((a, b) => a.dist - b.dist);
          onGuestsBeaconUpdate(gList);
        }

        // Camera smoothly follows the character in 3rd-person (or locks level onto Sky Screen in skyFocus!)
        if (skyFocus) {
          camState.goalTarget.set(0, 7.0, -16.1);
        } else if (shopFocus) {
          camState.goalTarget.copy(shopHologram.getFocusTarget());
        } else {
          camState.goalTarget.set(walkState.x, walkState.y + 1.05, walkState.z);
        }

        // Proximity detection to nearest station or RAM/DISK rack (disabled in standalone 3D Mine)
        let bestNode = null;
        let bestDist = 3.35;
        let dChat = 9999;
        if (!mineOnly) {
          STATIONS.forEach((sp) => {
            const p = stationMap[sp.id].group.position;
            const d = Math.hypot(walkState.x - p.x, walkState.z - p.z);
            if (d < bestDist) {
              bestDist = d;
              bestNode = { kind: 'station', id: sp.id, icon: sp.icon, title: sp.name, hex: sp.hex };
            }
          });
          const dRam = Math.hypot(walkState.x - ramTank.group.position.x, walkState.z - ramTank.group.position.z);
          if (dRam < bestDist) {
            bestDist = dRam;
            bestNode = { kind: 'tank', id: 'ram', icon: '🎛️', title: 'RAM VPS', hex: '#67c8e2' };
          }
          const dDisk = Math.hypot(walkState.x - diskTank.group.position.x, walkState.z - diskTank.group.position.z);
          if (dDisk < bestDist) {
            bestDist = dDisk;
            bestNode = { kind: 'tank', id: 'disk', icon: '💾', title: 'DISK VPS', hex: '#f0c475' };
          }
          libStands.forEach((ls) => {
            const dl = Math.hypot(walkState.x - ls.group.position.x, walkState.z - ls.group.position.z);
            if (dl < bestDist) {
              bestDist = dl;
              bestNode = { kind: 'library', id: ls.id, icon: ls.icon, title: ls.title, hex: ls.hex };
            }
          });
          dChat = Math.hypot(walkState.x - chatDesk.group.position.x, walkState.z - chatDesk.group.position.z);
          if (dChat < bestDist) {
            bestDist = dChat;
            bestNode = { kind: 'chat_desk', id: 'chat_desk', icon: '💬', title: 'Чат с Аэлитой', hex: '#d97757' };
          }
        }
        if ((walkState.marketFloor || 0) === 0) {
          const dArcade = Math.hypot(walkState.x - arcadeBattleCity.group.position.x, walkState.z - arcadeBattleCity.group.position.z);
          if (dArcade < bestDist) {
            bestDist = dArcade;
            bestNode = { kind: 'arcade', id: 'battle_city', icon: '🕹️', title: 'Играть: Battle City', hex: '#f472b6' };
          }
          const dSeaBattle = Math.hypot(walkState.x - arcadeSeaBattle.group.position.x, walkState.z - arcadeSeaBattle.group.position.z);
          if (dSeaBattle < bestDist) {
            bestDist = dSeaBattle;
            bestNode = { kind: 'arcade', id: 'sea_battle', icon: '⚓', title: 'Играть: Морской бой (1980)', hex: '#2dd4bf' };
          }
          const dPacMan = Math.hypot(walkState.x - arcadePacMan.group.position.x, walkState.z - arcadePacMan.group.position.z);
          if (dPacMan < bestDist) {
            bestDist = dPacMan;
            bestNode = { kind: 'arcade', id: 'pacman', icon: '🟡', title: 'Играть: Pac-Man (1980)', hex: '#facc15' };
          }
          const dBs10 = Math.hypot(walkState.x - arcadeBattleship10.group.position.x, walkState.z - arcadeBattleship10.group.position.z);
          if (dBs10 < bestDist) {
            bestDist = dBs10;
            bestNode = { kind: 'arcade', id: 'battleship10', icon: '📝', title: 'Играть: Морской бой 10×10', hex: '#38bdf8' };
          }
          const dSlots = Math.hypot(walkState.x - arcadeSlots777.group.position.x, walkState.z - arcadeSlots777.group.position.z);
          if (dSlots < bestDist) {
            bestDist = dSlots;
            bestNode = { kind: 'arcade', id: 'slots', icon: '🎰', title: 'Играть: Слоты 777', hex: '#facc15' };
          }
          const dRoulette = Math.hypot(walkState.x - arcadeRoulette.group.position.x, walkState.z - arcadeRoulette.group.position.z);
          if (dRoulette < bestDist) {
            bestDist = dRoulette;
            bestNode = { kind: 'arcade', id: 'roulette', icon: '🎡', title: 'Играть: Рулетка VIP', hex: '#10b981' };
          }
        }
        if (walkState.marketFloor === 0) {
          const dAdmin = Math.hypot(walkState.x - marketDist.adminWorldPos.x, walkState.z - marketDist.adminWorldPos.z);
          if (dAdmin < Math.min(bestDist, 3.2)) {
            bestDist = dAdmin;
            bestNode = { kind: 'market_admin', id: 'market_admin', icon: '🎛️', title: 'Пульт Рынка (Админка)', hex: '#f0c475' };
          }
          const dShop = Math.hypot(walkState.x - shopHologram.group.position.x, walkState.z - shopHologram.group.position.z);
          if (dShop < 6.4) {
            bestDist = Math.min(bestDist, dShop);
            bestNode = { kind: 'shop', id: 'main_shop', icon: '🛍️', title: 'Магазин #4 (Главный)', hex: '#f0c475' };
          }
        }
        const curMkNear = worldToMarket(walkState.x, walkState.z);
        let nearestFreeSlot = null;
        let nearestFreeDist = walkState.nearFreeSlotKey ? 4.8 : 4.2;
        pavilionsMap.forEach((pv) => {
          if (!pv.isAtrium && (pv.floor || 0) !== walkState.marketFloor) return;
          if (Math.abs(pv.lz - curMkNear.lz) > 18) return;
          const dp = Math.hypot(walkState.x - pv.worldPos.x, walkState.z - pv.worldPos.z);
          const d = pv.getData();
          if (!d.claimed && Number(pv.slot) !== MARKET_MAIN_SLOT && dp < nearestFreeDist) {
            nearestFreeDist = dp;
            nearestFreeSlot = {
              slot: Number(pv.slot),
              floor: Number(pv.capsuleFloor || pv.floor || 0),
              dist: Math.round(dp * 10) / 10,
            };
          }
          if (dp < Math.min(bestDist, 4.9)) {
            bestDist = dp;
            const flStr = pv.capsuleFloor ? ` (Яр.${pv.capsuleFloor > 0 ? '+' : ''}${pv.capsuleFloor})` : '';
            bestNode = {
              kind: 'pavilion',
              id: pv.slot,
              icon: d.claimed ? '🏪' : '👻',
              title: d.claimed ? `${d.title || `Магазин ${d.owner_name}`}${flStr}` : `Павильон #${pv.slot}${flStr} · Открыть`,
              hex: d.claimed ? '#f0c475' : '#94a3b8',
            };
          }
        });
        // Проверка ближайшего свободного строительного участка в луче «Участки & Фабрики»
        for (let pi = 0; pi < landPlotsList.length; pi++) {
          const lp = landPlotsList[pi];
          const dlp = Math.hypot(walkState.x - lp.x, walkState.z - lp.z);
          if (dlp < Math.max(nearestFreeDist, 5.4)) {
            if (!nearestFreeSlot || dlp < nearestFreeDist) {
              nearestFreeDist = dlp;
              nearestFreeSlot = {
                slot: lp.slot,
                floor: walkState.marketFloor || 0,
                dist: Math.round(dlp * 10) / 10,
                isLandPlot: true,
                label: lp.label,
              };
            }
          }
        }
        const nextFreeKey = nearestFreeSlot ? `${nearestFreeSlot.slot}:${nearestFreeSlot.floor}` : '';
        if ((walkState.nearFreeSlotKey || '') !== nextFreeKey) {
          walkState.nearFreeSlotKey = nextFreeKey;
          onNearFreeSlotChange(nearestFreeSlot);
        }
        // Детектор «встал в световой круг лифта» (в центре Главной Площади или у лифта Куба)
        let inElevCircleNow = false;
        const elevRad = walkState.inElevatorCircle ? 3.55 : 2.95;
        if (hubElevPos && Math.hypot(walkState.x - hubElevPos.x, walkState.z - hubElevPos.z) <= elevRad) {
          inElevCircleNow = true;
        } else {
          for (let ei = 0; ei < marketDist.elevatorsList.length; ei++) {
            const elv = marketDist.elevatorsList[ei];
            if (!elv.dynamicDelta && elv.floor !== walkState.marketFloor) continue;
            if (Math.hypot(walkState.x - elv.worldPos.x, walkState.z - elv.worldPos.z) <= elevRad) {
              inElevCircleNow = true;
              break;
            }
          }
        }
        if (Boolean(walkState.inElevatorCircle) !== inElevCircleNow) {
          walkState.inElevatorCircle = inElevCircleNow;
          onElevatorZoneChange(inElevCircleNow, walkState.marketFloor || 0);
        }

        // Центральный Лифт Ярусов в центре Главной Площади
        if (hubElevPos) {
          const dhEl = Math.hypot(walkState.x - hubElevPos.x, walkState.z - hubElevPos.z);
          if (dhEl < Math.min(bestDist, 3.1)) {
            bestDist = dhEl;
            const curFl = walkState.marketFloor || 0;
            bestNode = {
              kind: 'market_elevator',
              id: 'hub_elev',
              deltaFloor: 1,
              icon: '🧊',
              title: `Лифт Ярусов (Яр. ${curFl > 0 ? '+' : ''}${curFl}) · ▲ Вверх`,
              hex: '#f0c475',
            };
          }
        }
        for (let ei = 0; ei < marketDist.elevatorsList.length; ei++) {
          const elv = marketDist.elevatorsList[ei];
          if (!elv.dynamicDelta && elv.floor !== walkState.marketFloor) continue;
          if (Math.abs(elv.lz - curMkNear.lz) > 12) continue;
          const de = Math.hypot(walkState.x - elv.worldPos.x, walkState.z - elv.worldPos.z);
          if (de < Math.min(bestDist, 3.6)) {
            bestDist = de;
            const curFl = walkState.marketFloor || 0;
            bestNode = {
              kind: 'market_elevator',
              id: `elev_${ei}`,
              openPicker: true,
              icon: '🧊',
              title: `Лифт Ярусов (Яр. ${curFl > 0 ? '+' : ''}${curFl}) · Выбрать уровень`,
              hex: elv.hex,
            };
          }
        }
        if (walkState.marketFloor === 0) {
          for (let ci = 0; ci < marketDist.crossroadsList.length; ci++) {
            const cr = marketDist.crossroadsList[ci];
            if (Math.abs(cr.lz - curMkNear.lz) > 10) continue;
            const dc = Math.hypot(walkState.x - cr.worldPos.x, walkState.z - cr.worldPos.z);
            if (dc < Math.min(bestDist, 3.4)) {
              bestDist = dc;
              bestNode = { kind: 'market_district', id: cr.region, region: cr.region, icon: cr.icon, title: cr.label, hex: cr.hex };
            }
          }
        }
        if (!mineOnly) {
          const dAelita = Math.hypot(walkState.x - aelitaAI.x, walkState.z - aelitaAI.z);
          if (dAelita < Math.min(bestDist, 2.55)) {
            bestDist = dAelita;
            bestNode = { kind: 'aelita', id: 'aelita', icon: '⚡', title: 'Поговорить с Аэлитой', hex: '#d97757' };
          }
          droneMap.forEach((dr) => {
            const da = Math.hypot(walkState.x - dr.group.position.x, walkState.z - dr.group.position.z);
            if (da < Math.min(bestDist, 2.25)) {
              bestDist = da;
              bestNode = { kind: 'subagent', id: dr.data.id, icon: '🧑‍💻', title: `Агент: ${dr.data.role}`, hex: '#8be29a' };
            }
          });
        }
        // Hysteresis zone for automatic bottom chat popup when walking up to Пульт Аэлиты
        if (!walkState.inChatZone && dChat < 2.25) {
          walkState.inChatZone = true;
          haptic('medium');
          onChatDeskProximity(true);
        } else if (walkState.inChatZone && dChat > 2.95) {
          walkState.inChatZone = false;
          onChatDeskProximity(false);
        }

        const prevNearId = walkState.nearby ? walkState.nearby.id : null;
        const nextNearId = bestNode ? bestNode.id : null;
        walkState.nearby = bestNode;
        if (prevNearId !== nextNearId) {
          if (nextNearId) haptic('light');
          onWalkProximity(bestNode);
        }
      }

      // Smooth camera interpolation
      const kCam = Math.min(1, dt * 8.5);
      camState.theta += (camState.goalTheta - camState.theta) * kCam;
      camState.phi += (camState.goalPhi - camState.phi) * kCam;
      camState.radius += (camState.goalRadius - camState.radius) * kCam;
      camState.target.lerp(camState.goalTarget, kCam);

      camera.position.set(
        camState.target.x + camState.radius * Math.sin(camState.phi) * Math.sin(camState.theta),
        camState.target.y + camState.radius * Math.cos(camState.phi),
        camState.target.z + camState.radius * Math.sin(camState.phi) * Math.cos(camState.theta)
      );
      camera.lookAt(camState.target);

      // Smoothly morph station positions: ACTIVE stations glide INTO Core's Activity Circle, PASSIVE glide back out!
      const kPos = Math.min(1, dt * 3.8);
      const coreBusy = lastTelemetry && lastTelemetry.core_state !== 'idle';
      const coreAnchor = stationMap.core.targetPos;
      const dynTarget = new THREE.Vector3();

      STATIONS.forEach((sp, i) => {
        const node = stationMap[sp.id];
        const isHeld = simTime < (node.holdUntil || 0);
        if (isHeld) {
          node.activeEnergy = Math.max(node.activeEnergy, 0.88);
        } else {
          node.activeEnergy = Math.max(0, node.activeEnergy - dt * 0.16);
        }
        const isActive = Boolean(node.stats && node.stats.active) || isHeld || node.activeEnergy > 0.18 || (sp.id === 'core' && coreBusy);

        dynTarget.copy(node.targetPos);
        node.group.position.lerp(dynTarget, kPos);

        const bob = Math.sin(simTime * 1.6 + i * 0.9) * 0.09;
        if (node.hero) node.hero.position.y = node.baseY + bob;
        if (sp.id === 'core' && node.hero) {
          if (node.hero.userData.synapses) {
            node.hero.userData.synapses.forEach((sn) => {
              const w = 0.5 + 0.5 * Math.sin(simTime * (coreBusy ? 8.5 : 2.6) + sn.phase);
              sn.mat.opacity = 0.28 + w * (coreBusy ? 0.72 : 0.42);
              sn.mesh.scale.setScalar(0.75 + w * (coreBusy ? 0.65 : 0.28));
            });
          }
        }
        if (node.spinner) {
          const spd = (sp.id === 'core' && coreBusy) ? 2.4 : (node.activeEnergy > 0.2 ? 1.8 : 0.55);
          node.spinner.rotation.y += dt * spd;
          if (sp.id === 'core') node.spinner.rotation.x += dt * spd * 0.6;
        }
        const pulse = isActive
          ? (0.72 + node.activeEnergy * 0.65 + 0.25 * Math.sin(simTime * 7 + i))
          : 0.14;
        node.matSolid.emissiveIntensity = pulse;
        const isNearby = Boolean(walkState.nearby && walkState.nearby.id === sp.id);
        const scHalo = isNearby
          ? (1.28 + 0.12 * Math.sin(simTime * 7))
          : (isActive
            ? (1.14 + node.activeEnergy * 0.28 + 0.08 * Math.sin(simTime * 5 + i))
            : (0.96 + 0.02 * Math.sin(simTime * 1.5 + i)));
        node.halo.scale.set(scHalo, scHalo, 1);
        node.halo.material.opacity = isNearby ? 0.98 : (isActive ? 0.92 : 0.22);

        const expanded = isActive || isNearby || selectedStationId === sp.id;
        node.labelEl.classList.toggle('compact', !expanded);
        node.labelEl.classList.toggle('active', isActive);
        const prio = sp.id === 'core' ? 95 : (isActive ? 90 : (selectedStationId === sp.id ? 85 : 50));
        // For Core, the live 3D hologram floats right above the sphere — keep HTML badge cleanly above it (or subtle)
        if (!mineOnly) {
          positionLabel(node.labelEl, node.group.position, sp.id === 'core' ? 3.45 : 1.55, sp.id !== 'core', prio);
        } else if (node.labelEl) {
          node.labelEl.style.display = 'none';
        }
      });

      corePointLight.position.set(aelitaAI.x, aelitaAI.y + 1.4, aelitaAI.z);
      corePointLight.intensity = coreBusy ? (2.4 + 0.8 * Math.sin(simTime * 6)) : 1.5;

      // --- Living 3D Aelita Human-Paced Choreographed Action Queue & Autonomous Life ---
      {
        if (!aelitaAI.activeAction && aelitaAI.queue.length > 0) {
          aelitaAI.activeAction = aelitaAI.queue.shift();
          setAelitaDestination(aelitaAI.activeAction.spot, true);
        }
        const curAct = aelitaAI.activeAction;
        const hasRealTask = Boolean(curAct) || simTime < aelitaAI.taskUntil;
        let moving = false;
        let working = false;
        let waving = false;

        {
          const distToPlayer = Math.hypot(walkState.x - aelitaAI.x, walkState.z - aelitaAI.z);
          const forcedGreet = simTime < aelitaForcedGreetUntil;
          const inGreetZone = distToPlayer < 3.5;
          if (inGreetZone && !aelitaWasInGreetRadius && simTime - aelitaLastGreetSnapAt >= 11.0) {
            // Player just walked up to Aelita -> trigger greeting wave + eye panorama snap!
            aelitaLastGreetSnapAt = simTime;
            aelitaPendingGreetSnapAt = simTime + 0.38;
            aelitaForcedGreetUntil = Math.max(aelitaForcedGreetUntil, simTime + 3.2);
            aelitaForcedLookX = walkState.x;
            aelitaForcedLookZ = walkState.z;
          }
          aelitaWasInGreetRadius = inGreetZone;

          if ((!hasRealTask && inGreetZone) || forcedGreet) {
            // Pause & greet warmly when someone approaches or talks to Aelita!
            aelitaAI.state = 'greet';
            waving = true;
            const gx = forcedGreet ? aelitaForcedLookX : walkState.x;
            const gz = forcedGreet ? aelitaForcedLookZ : walkState.z;
            const wantYaw = Math.atan2(gx - aelitaAI.x, gz - aelitaAI.z);
            let diff = wantYaw - aelitaAI.yaw;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            aelitaAI.yaw += diff * Math.min(1, dt * 8.5);
          } else {
            if (!hasRealTask && simTime >= aelitaAI.nextRoamAt) {
              const pick = ROAM_SPOTS[Math.floor(Math.random() * ROAM_SPOTS.length)];
              setAelitaDestination(pick, false);
              aelitaAI.nextRoamAt = simTime + 8.5 + Math.random() * 5.0;
            }
            const dx = aelitaAI.goalX - aelitaAI.x;
            const dz = aelitaAI.goalZ - aelitaAI.z;
            const dist = Math.hypot(dx, dz);
            if (dist > 0.24) {
              moving = true;
              // Human-paced natural walking speed (never frantic teleporting!)
              const spd = hasRealTask ? 2.75 : 2.15;
              const step = Math.min(dist, spd * dt);
              aelitaAI.x += (dx / dist) * step;
              aelitaAI.z += (dz / dist) * step;
              const goalYaw = Math.atan2(dx, dz);
              let diff = goalYaw - aelitaAI.yaw;
              while (diff > Math.PI) diff -= Math.PI * 2;
              while (diff < -Math.PI) diff += Math.PI * 2;
              aelitaAI.yaw += diff * Math.min(1, dt * 8);
              aelitaAI.runCycle += dt * (hasRealTask ? 8.2 : 6.8);
            } else {
              // Arrived at target: face it smoothly & perform full human-paced manipulation!
              if (curAct) {
                if (!curAct.arrivedAt) {
                  curAct.arrivedAt = simTime;
                  if (curAct.onArrive) {
                    try { curAct.onArrive(); } catch (_) {}
                    curAct.onArrive = null;
                  }
                } else if (simTime >= curAct.arrivedAt + curAct.holdSec) {
                  aelitaAI.activeAction = null;
                  aelitaAI.nextRoamAt = simTime + 5.0;
                }
              }
              const ldx = aelitaAI.lookX - aelitaAI.x;
              const ldz = aelitaAI.lookZ - aelitaAI.z;
              if (Math.hypot(ldx, ldz) > 0.15) {
                const faceYaw = Math.atan2(ldx, ldz);
                let diff = faceYaw - aelitaAI.yaw;
                while (diff > Math.PI) diff -= Math.PI * 2;
                while (diff < -Math.PI) diff += Math.PI * 2;
                aelitaAI.yaw += diff * Math.min(1, dt * 7);
              }
              working = hasRealTask || (aelitaAI.targetSpot && aelitaAI.targetSpot.id !== 'core' && aelitaAI.targetSpot.id !== 'chat_desk');
            }
          }
          aelitaAI.y = WALK_GROUND_Y;
        }

        const isOrchestrating = simTime < (aelitaAI.orchestrateUntil || 0);
        // Limb, hair & holographic work animations
        if (isOrchestrating) {
          const k = Math.min(1, dt * 10);
          aelitaRig.legL.rotation.x *= (1 - k);
          aelitaRig.legR.rotation.x *= (1 - k);
          aelitaRig.armL.rotation.x = -1.65 + Math.sin(simTime * 7.5) * 0.18;
          aelitaRig.armR.rotation.x = -1.65 + Math.cos(simTime * 7.5) * 0.18;
          aelitaRig.armL.rotation.z = 0.28 + Math.sin(simTime * 4.5) * 0.12;
          aelitaRig.armR.rotation.z = -0.28 - Math.sin(simTime * 4.5) * 0.12;
          aelitaRig.bodyGroup.position.y = 0.04 + Math.sin(simTime * 5.2) * 0.03;
          aelitaRig.backHair.rotation.x = 0.14 + Math.sin(simTime * 4.0) * 0.06;
          aelitaRig.workHolo.visible = true;
          aelitaRig.holoRing.rotation.z += dt * 5.2;
        } else if (moving) {
          const sw = Math.sin(aelitaAI.runCycle) * 0.62;
          aelitaRig.legL.rotation.x = sw;
          aelitaRig.legR.rotation.x = -sw;
          aelitaRig.armL.rotation.x = -sw * 0.72;
          aelitaRig.armR.rotation.x = sw * 0.72;
          aelitaRig.armL.rotation.z = 0;
          aelitaRig.armR.rotation.z = 0;
          aelitaRig.bodyGroup.position.y = Math.abs(Math.sin(aelitaAI.runCycle)) * 0.055;
          aelitaRig.backHair.rotation.x = 0.24 + Math.abs(Math.sin(aelitaAI.runCycle)) * 0.14;
          aelitaRig.workHolo.visible = false;
        } else if (waving) {
          const k = Math.min(1, dt * 8);
          aelitaRig.legL.rotation.x *= (1 - k);
          aelitaRig.legR.rotation.x *= (1 - k);
          aelitaRig.armL.rotation.x *= (1 - k);
          aelitaRig.armL.rotation.z *= (1 - k);
          aelitaRig.armR.rotation.x = -2.35;
          aelitaRig.armR.rotation.z = -0.35 + Math.sin(simTime * 8.5) * 0.28;
          aelitaRig.bodyGroup.position.y = Math.sin(simTime * 2.4) * 0.02;
          aelitaRig.backHair.rotation.x = 0.06 + Math.sin(simTime * 1.8) * 0.04;
          aelitaRig.workHolo.visible = false;
        } else if (working) {
          const k = Math.min(1, dt * 8);
          aelitaRig.legL.rotation.x *= (1 - k);
          aelitaRig.legR.rotation.x *= (1 - k);
          aelitaRig.armL.rotation.z *= (1 - k);
          aelitaRig.armR.rotation.z *= (1 - k);
          aelitaRig.armL.rotation.x = -0.92 + Math.sin(simTime * 9.5) * 0.16;
          aelitaRig.armR.rotation.x = -0.92 + Math.cos(simTime * 9.5) * 0.16;
          aelitaRig.bodyGroup.position.y = Math.sin(simTime * 2.8) * 0.025;
          aelitaRig.backHair.rotation.x = 0.08 + Math.sin(simTime * 2.2) * 0.05;
          aelitaRig.workHolo.visible = true;
          aelitaRig.holoRing.rotation.z += dt * 2.4;
        } else {
          const k = Math.min(1, dt * 8);
          aelitaRig.legL.rotation.x *= (1 - k);
          aelitaRig.legR.rotation.x *= (1 - k);
          aelitaRig.armL.rotation.x *= (1 - k);
          aelitaRig.armR.rotation.x *= (1 - k);
          aelitaRig.armL.rotation.z *= (1 - k);
          aelitaRig.armR.rotation.z *= (1 - k);
          aelitaRig.bodyGroup.position.y = Math.sin(simTime * 2.2) * 0.022;
          aelitaRig.backHair.rotation.x = 0.06 + Math.sin(simTime * 1.6) * 0.04;
          aelitaRig.workHolo.visible = false;
        }

        aelitaRig.root.position.set(aelitaAI.x, aelitaAI.y, aelitaAI.z);
        aelitaRig.root.rotation.y = aelitaAI.yaw;
        aelitaRig.auraRing.scale.setScalar(working ? (1.15 + 0.08 * Math.sin(simTime * 6)) : 1.0);
        aelitaRig.auraRing.material.color.setHex(working ? 0x67e8f9 : 0xd97757);

        // Position Aelita's own overhead speech bubble
        const showABub = simTime < aelitaBubbleState.until && Boolean(aelitaBubbleState.text);
        if (!mineOnly) {
          positionLabel(aelitaBubbleEl, aelitaRig.root.position, 2.08, showABub, 128);
        } else if (aelitaBubbleEl) {
          aelitaBubbleEl.style.display = 'none';
        }

        // Fire scheduled greeting first-person eye panorama snap once Aelita has turned to face the player
        if (aelitaPendingGreetSnapAt > 0 && simTime >= aelitaPendingGreetSnapAt) {
          aelitaPendingGreetSnapAt = 0;
          const eyeB64 = captureAelitaEyePanorama(new THREE.Vector3(walkState.x, walkState.y + 1.15, walkState.z));
          onAelitaPerception({
            reason: 'greet',
            image_b64: eyeB64,
            aelita_pos: { x: aelitaAI.x, z: aelitaAI.z, yaw: aelitaAI.yaw, state: aelitaAI.state },
            players: collectSpatialPlayers(),
            want_reply: true,
          });
        }

        // Float the 3D translucent hologram directly above Aelita's head & sync live state text!
        const coreUd = stationMap.core && stationMap.core.hero && stationMap.core.hero.userData;
        const holo = coreUd && coreUd.coreHolo;
        if (holo) {
          holo.position.set(aelitaAI.x, aelitaAI.y + 2.38 + Math.sin(simTime * 1.8) * 0.06, aelitaAI.z);
          holo.lookAt(camera.position);

          const modelTxt = (lastTelemetry && lastTelemetry.model) || 'Aelita Core';
          const sys = (lastTelemetry && lastTelemetry.sys) || {};
          const activeTools = Array.isArray(lastTelemetry && lastTelemetry.active_tools) ? lastTelemetry.active_tools : [];
          const tk = (lastTelemetry && lastTelemetry.tokens) || {};
          const tokInfo = (tk.input || tk.output) ? ` · ${tk.output || 0} tok` : '';
          let hPhase = 'На связи';
          let hDetail = 'Готова к задачам';
          let hBusy = false;

          if (curAct) {
            hBusy = true;
            hPhase = curAct.spot.label || 'Работаю над шагом';
            const qRem = aelitaAI.queue.length ? ` (+${aelitaAI.queue.length} в очереди)` : '';
            hDetail = `${curAct.detail || (moving ? 'Иду к модулю…' : 'Выполняю операцию…')}${qRem}`;
          } else if (coreBusy || hasRealTask || activeTools.length > 0) {
            hBusy = true;
            hPhase = (lastTelemetry && lastTelemetry.current_phase) || 'Работаю над задачей';
            hDetail = activeTools.length > 0
              ? `⚙️ ${activeTools[0].label || activeTools[0].detail || 'Выполняю инструмент'}`
              : `${(lastTelemetry && lastTelemetry.current_detail) || 'Обработка запроса'}${tokInfo}`;
          } else if (waving) {
            hPhase = 'Добро пожаловать в 3D Mine!';
            hDetail = 'Рада тебя видеть · нажми [E] или подойди к пульту';
          } else if (aelitaAI.targetSpot) {
            const spLbl = aelitaAI.targetSpot.label || 'Гуляю по базе';
            hPhase = moving ? spLbl : spLbl;
            if (working) {
              hDetail = 'Проверяю состояние модуля · всё стабильно';
            } else if (moving) {
              hDetail = 'Обхожу базу · слежу за процессами';
            } else {
              const ramPct = sys.ram_total_mb ? Math.round((sys.ram_used_mb / sys.ram_total_mb) * 100) : '--';
              hDetail = `VPS LOAD ${sys.load1 != null ? sys.load1 : '—'} · RAM ${ramPct}% · ${lastTelemetry && lastTelemetry.pc_bridge_online ? 'ПК онлайн' : 'ПК ожид.'}`;
            }
          } else {
            const ramPct = sys.ram_total_mb ? Math.round((sys.ram_used_mb / sys.ram_total_mb) * 100) : '--';
            hPhase = 'На связи · в покое';
            hDetail = `VPS LOAD ${sys.load1 != null ? sys.load1 : '—'} · RAM ${ramPct}% · DISK ${sys.disk_pct != null ? sys.disk_pct : '--'}%`;
          }

          const holoKey = `${modelTxt}|${hPhase}|${hDetail}|${hBusy ? 1 : 0}`;
          if (coreUd.lastHoloKey !== holoKey && coreUd.drawCoreHolo) {
            coreUd.lastHoloKey = holoKey;
            coreUd.drawCoreHolo(hPhase, hDetail, modelTxt, hBusy);
          }
        }
      }

      // Update Tanks (RAM / DISK) — always turn screens cleanly toward camera + animate bay LEDs!
      [ramTank, diskTank].forEach((tk, ti) => {
        tk.group.position.lerp(tk.targetPos, kPos);
        tk.group.lookAt(camera.position.x, tk.group.position.y, camera.position.z);
        const targetH = Math.max(0.12, tk.pct * 2.0);
        tk.fill.scale.y += (targetH - tk.fill.scale.y) * Math.min(1, dt * 4);
        tk.fill.position.y = 0.14 + tk.fill.scale.y * 0.5;
        if (tk.leds) {
          tk.leds.forEach((ledMat, li) => {
            const blink = Math.sin(simTime * (coreBusy ? 14 : 4.5) + li * 1.9 + ti * 2.7) > (coreBusy ? -0.2 : 0.25);
            ledMat.color.setHex(blink ? (li === 0 ? 0x22c55e : (ti === 0 ? 0x38bdf8 : 0xfbbf24)) : 0x1e293b);
          });
        }
        const tkDist = Math.hypot(walkState.x - tk.group.position.x, walkState.z - tk.group.position.z);
        const showTkLabel = tkDist < 12.5 || Boolean(walkState.nearby && walkState.nearby.kind === 'tank' && walkState.nearby.id === tk.id);
        if (!mineOnly) {
          positionLabel(tk.el, tk.group.position, 2.55, showTkLabel, 20);
        }
      });
      // Rotate unified Telegram Twin Stand (Боты Telegram + Медиа-Плеер) smoothly as ONE block toward camera!
      {
        const twinYaw = Math.atan2(camera.position.x - TG_TWIN_CENTER.x, camera.position.z - TG_TWIN_CENTER.z);
        tgTwinBaseGroup.rotation.y = twinYaw;
        const cT = Math.cos(twinYaw);
        const sT = Math.sin(twinYaw);
        if (libStandMap.tg_bots) {
          libStandMap.tg_bots.group.position.set(TG_TWIN_CENTER.x - cT * 0.66, -0.22, TG_TWIN_CENTER.z + sT * 0.66);
          libStandMap.tg_bots.fixedYaw = twinYaw;
        }
        if (libStandMap.media_player) {
          libStandMap.media_player.group.position.set(TG_TWIN_CENTER.x + cT * 0.66, -0.22, TG_TWIN_CENTER.z - sT * 0.66);
          libStandMap.media_player.fixedYaw = twinYaw;
        }
      }
      // Update 3D Monolith Stands (smart proximity visibility so panorama stays clean!)
      libStands.forEach((ls, li) => {
        if (typeof ls.fixedYaw === 'number') {
          ls.group.rotation.y = ls.fixedYaw;
        } else {
          ls.group.lookAt(camera.position.x, ls.group.position.y, camera.position.z);
        }
        ls.crown.rotation.y += dt * 1.1;
        ls.crown.position.y = 2.24 + Math.sin(simTime * 2.2 + li * 1.4) * 0.08;
        const isNearLib = Boolean(walkState.nearby && walkState.nearby.kind === 'library' && walkState.nearby.id === ls.id);
        ls.halo.material.opacity = isNearLib ? 0.96 : 0.42;
        ls.halo.scale.setScalar(isNearLib ? (1.22 + 0.08 * Math.sin(simTime * 7)) : 1.0);
        const distToStand = Math.hypot(walkState.x - ls.group.position.x, walkState.z - ls.group.position.z);
        const alwaysShow = (ls.id === 'plan_board' || ls.id === 'web_radar' || ls.id === 'media_player');
        const showStandLabel = isNearLib || distToStand < 11.2 || (alwaysShow && distToStand < 15.5);
        if (!mineOnly) {
          positionLabel(ls.el, ls.group.position, 2.62, showStandLabel, isNearLib ? 75 : 26);
        }
      });
      // Animate 3D violet equalizer bars on the Media Player half of the Telegram Twin Stand!
      if (mediaEqBars.length > 0) {
        mediaEqBars.forEach((eb, idx) => {
          const hScale = mediaMusicPlaying
            ? (0.45 + 0.95 * Math.abs(Math.sin(simTime * (5.2 + idx * 0.9) + eb.phase)))
            : (0.24 + 0.12 * Math.sin(simTime * 1.8 + eb.phase));
          eb.mesh.scale.y = hScale;
          eb.mesh.position.y = 2.02 + hScale * 0.21;
        });
      }
      // Update 3D Chat Console ("Пульт Аэлиты")
      chatDesk.beacon.rotation.y += dt * 1.6;
      chatDesk.beacon.position.y = 2.16 + Math.sin(simTime * 2.6) * 0.08;
      const nearDesk = walkState.inChatZone || (walkState.nearby && walkState.nearby.kind === 'chat_desk');
      chatDesk.halo.material.opacity = nearDesk ? 0.96 : 0.45;
      chatDesk.halo.scale.setScalar(nearDesk ? (1.16 + 0.08 * Math.sin(simTime * 6)) : 1.0);
      chatDesk.halo.material.color.setHex(nearDesk ? 0x67e8f9 : 0xd97757);
      if (!mineOnly) {
        positionLabel(chatDesk.el, chatDesk.group.position, 2.52, true, 62);
      }
      // Update 3D Battle City Arcade Cabinet in Entertainment Zone
      if (hubElevLabelEl && hubElevPos) {
        const dHubEl = Math.hypot(walkState.x - hubElevPos.x, walkState.z - hubElevPos.z);
        positionLabel(hubElevLabelEl, hubElevPos, 1.85, dHubEl < 22.0, dHubEl < 4.5 ? 86 : 42);
      }

      const onGroundTierNow = (walkState.marketFloor || 0) === 0;
      const nearArcadeId = (onGroundTierNow && walkState.nearby && walkState.nearby.kind === 'arcade') ? walkState.nearby.id : '';
      arcadeBattleCity.update(simTime, dt, nearArcadeId === 'battle_city');
      arcadeSeaBattle.update(simTime, dt, nearArcadeId === 'sea_battle');
      arcadePacMan.update(simTime, dt, nearArcadeId === 'pacman');
      arcadeBattleship10.update(simTime, dt, nearArcadeId === 'battleship10');
      arcadeSlots777.update(simTime, dt, nearArcadeId === 'slots');
      arcadeRoulette.update(simTime, dt, nearArcadeId === 'roulette');
      // Update Unified Flagship Hologram Shop Showcase (#4 on Market Avenue)
      const nearShop = onGroundTierNow && Boolean(walkState.nearby && walkState.nearby.kind === 'shop');
      shopHologram.update(simTime, dt, nearShop);
      const distShop = Math.hypot(walkState.x - shopHologram.group.position.x, walkState.z - shopHologram.group.position.z);
      positionLabel(shopHologram.el, shopHologram.group.position, 5.25, onGroundTierNow && (nearShop || distShop < 34.0), nearShop ? 82 : 42);
      // Market Admin Control Console + Holo Level Map beacon & label at entrance
      marketDist.adminBeacon.rotation.y += dt * 1.4;
      marketDist.adminBeacon.position.y = 4.28 + Math.sin(simTime * 2.4) * 0.08;
      const distAdmin = Math.hypot(walkState.x - marketDist.adminWorldPos.x, walkState.z - marketDist.adminWorldPos.z);
      positionLabel(marketDist.adminLabelEl, marketDist.adminWorldPos, 4.65, onGroundTierNow && distAdmin < 24.0, distAdmin < 4.5 ? 84 : 44);
      const animMk = worldToMarket(walkState.x, walkState.z);
      pavilionsMap.forEach((pv, sl) => {
        if (pv.tickCapsule) pv.tickCapsule(dt);
        if (Math.abs(pv.lz - animMk.lz) > 65) return;
        pv.crown.rotation.y += dt * 0.9;
        pv.crown.position.y = 4.75 + Math.sin(simTime * 2.0 + sl) * 0.08;
        if (pv.npc && pv.npc.visible) {
          pv.npc.position.y = 0.16 + Math.sin(simTime * 2.4 + sl * 0.9) * 0.03;
          if (pv.npcArmR) pv.npcArmR.rotation.x = Math.sin(simTime * 2.6 + sl) * 0.25;
        }
      });
      // Animate HDD/SSD drive bay activity LEDs on Memory station + face camera
      if (stationMap.memory && stationMap.memory.hero) {
        stationMap.memory.hero.lookAt(camera.position.x, stationMap.memory.group.position.y + 0.12, camera.position.z);
        const dLeds = stationMap.memory.hero.userData.driveLeds || [];
        const memBusy = stationMap.memory.activeEnergy > 0.15 || coreBusy;
        dLeds.forEach((dl, idx) => {
          const speed = memBusy ? (16 + idx * 3.5) : (3.2 + idx * 0.9);
          const on = Math.sin(simTime * speed + dl.phase) > (memBusy ? -0.15 : 0.45);
          dl.rwMat.color.setHex(on ? (memBusy ? 0x38bdf8 : 0xf0c475) : 0x23262f);
        });
      }
      // Keep Terminal monitor & Telegram badge turned toward camera + live blinking cursor
      if (stationMap.terminal && stationMap.terminal.hero) {
        stationMap.terminal.hero.lookAt(camera.position.x, stationMap.terminal.group.position.y + 0.62, camera.position.z);
        const blinkNow = Math.floor(simTime / 0.55) % 2 === 0;
        if (stationMap.terminal.hero.userData.lastBlink !== blinkNow && stationMap.terminal.hero.userData.drawTerm) {
          stationMap.terminal.hero.userData.lastBlink = blinkNow;
          stationMap.terminal.hero.userData.drawTerm(null, blinkNow);
        }
      }
      if (stationMap.portal && stationMap.portal.hero) {
        stationMap.portal.hero.lookAt(camera.position.x, stationMap.portal.group.position.y + 0.62, camera.position.z);
      }
      // Animate Code Forge workbench: articulated welding arms + code block + welding sparks
      if (stationMap.forge && stationMap.forge.hero && stationMap.forge.hero.userData.forgeRig) {
        const rig = stationMap.forge.hero.userData.forgeRig;
        const forgeBusy = stationMap.forge.activeEnergy > 0.15 || coreBusy;
        const spd = forgeBusy ? 6.2 : 1.6;
        // Rotate & float central code block
        rig.codeBlockGroup.rotation.y += dt * (forgeBusy ? 1.8 : 0.45);
        rig.codeBlockGroup.rotation.x = Math.sin(simTime * (forgeBusy ? 2.4 : 0.7)) * 0.22;
        rig.codeBlockGroup.position.y = 0.42 + Math.sin(simTime * (forgeBusy ? 4.0 : 1.4)) * 0.05;
        rig.codeCoreMat.emissiveIntensity = forgeBusy
          ? (0.95 + Math.sin(simTime * 14) * 0.35)
          : (0.45 + Math.sin(simTime * 2.2) * 0.12);

        // Articulated left & right arms welding inward
        [rig.armL, rig.armR].forEach((arm, idx) => {
          const wave = Math.sin(simTime * spd + idx * Math.PI);
          const reach = forgeBusy ? (0.46 + wave * 0.14) : (0.34 + wave * 0.06);
          arm.shoulder.rotation.z = arm.side * reach;
          arm.elbow.rotation.z = arm.side * (forgeBusy ? (1.28 - wave * 0.18) : (1.08 - wave * 0.08));
          // Welding arc flash when arm reaches closest to code block
          const weldHit = forgeBusy
            ? Math.max(0, Math.sin(simTime * 18 + idx * 2.1))
            : Math.max(0, Math.sin(simTime * 3.5 + idx * 3.1) - 0.78) * 3.2;
          arm.flashMat.opacity = Math.min(0.95, weldHit);
          const fScale = 0.65 + weldHit * 0.9;
          arm.flash.scale.setScalar(fScale);
        });

        // Welding sparks flying upward
        rig.sparks.forEach((sp) => {
          const cycle = (simTime * (forgeBusy ? 2.4 : 0.65) + sp.phase) % 1.0;
          const active = forgeBusy || cycle < 0.35;
          sp.mat.opacity = active ? Math.max(0, (1.0 - cycle) * (forgeBusy ? 0.95 : 0.42)) : 0;
          sp.mesh.position.set(
            sp.vx * cycle,
            0.42 + cycle * 0.78 - cycle * cycle * 0.38,
            sp.vz * cycle
          );
          sp.mesh.rotation.x += dt * 6;
          sp.mesh.rotation.y += dt * 8;
        });
      }

      starField.rotation.y += dt * 0.014;
      if (skyScreen) {
        skyScreen.group.position.y = skyFocus ? 7.0 : (7.0 + Math.sin(simTime * 0.55) * 0.12);
        skyScreen.group.rotation.x = skyFocus ? 0.0 : 0.08;
      }
      // Animate Web Search Radar parabolic dish & sky scan rings
      if (radarRig) {
        const radarHot = simTime < radarRig.activeUntil || Boolean(lastTelemetry && lastTelemetry.web_search && lastTelemetry.web_search.active);
        radarRig.pivot.rotation.y += dt * (radarHot ? 3.8 : 0.65);
        radarRig.dishMat.emissiveIntensity = radarHot ? (0.85 + 0.35 * Math.sin(simTime * 10)) : 0.32;
        radarRig.waveRings.forEach((wr) => {
          if (radarHot) {
            wr.phase = (wr.phase + dt * 0.72) % 1.0;
            wr.mesh.position.y = 2.55 + wr.phase * 2.8;
            wr.mesh.scale.setScalar(0.8 + wr.phase * 3.4);
            wr.mat.opacity = (1.0 - wr.phase) * 0.72;
          } else {
            wr.mat.opacity *= Math.max(0, 1 - dt * 5);
          }
        });
      }
      // Animate Aelita's parallel holographic mini-drones (fan-out -> scan -> return to Aelita!)
      for (let mi = multiDrones.length - 1; mi >= 0; mi--) {
        const md = multiDrones[mi];
        md.t += dt * md.speed;
        if (md.t < 0) {
          md.mesh.visible = false;
          md.beam.visible = false;
          continue;
        }
        if (md.t >= 1.0) {
          scene.remove(md.mesh, md.beam);
          md.mat.dispose();
          md.beamMat.dispose();
          md.beam.geometry.dispose();
          multiDrones.splice(mi, 1);
          continue;
        }
        md.mesh.visible = true;
        md.beam.visible = true;
        const originX = aelitaAI.x;
        const originY = aelitaAI.y + 1.18;
        const originZ = aelitaAI.z;
        const tgt = getTargetWorldPos(md.targetKey);
        let px, py, pz;
        if (md.t < 0.38) {
          const u = md.t / 0.38;
          px = originX + (tgt.x - originX) * u;
          py = originY + (tgt.y - originY) * u + Math.sin(u * Math.PI) * 1.1;
          pz = originZ + (tgt.z - originZ) * u;
        } else if (md.t < 0.68) {
          const ang = simTime * 6.5 + md.orbitPhase;
          px = tgt.x + Math.cos(ang) * 0.72;
          py = tgt.y + 0.35 + Math.sin(ang * 1.5) * 0.16;
          pz = tgt.z + Math.sin(ang) * 0.72;
        } else {
          const u = (md.t - 0.68) / 0.32;
          px = tgt.x + (originX - tgt.x) * u;
          py = tgt.y + (originY - tgt.y) * u + Math.sin(u * Math.PI) * 0.9;
          pz = tgt.z + (originZ - tgt.z) * u;
          md.mat.color.setHex(0x8be29a);
          md.beamMat.color.setHex(0x8be29a);
        }
        md.mesh.position.set(px, py, pz);
        md.mesh.rotation.y += dt * 5.5;
        md.mesh.rotation.x += dt * 3.5;
        const bPos = md.beam.geometry.attributes.position;
        bPos.setXYZ(0, originX, originY, originZ);
        bPos.setXYZ(1, px, py, pz);
        bPos.needsUpdate = true;
      }

      // Update 3D Dashed Directional Energy Conduits (scrolls dashes in send/receive direction!)
      linkObjs.forEach((lk, li) => {
        const nA = stationMap[lk.aId];
        const nB = stationMap[lk.bId];
        const pA = nA.group.position;
        const pB = nB.group.position;
        linkDir.set(pB.x - pA.x, (pB.y - pA.y), pB.z - pA.z);
        const len = Math.max(0.01, linkDir.length());
        linkMid.set((pA.x + pB.x) * 0.5, (pA.y + pB.y) * 0.5 - 0.14, (pA.z + pB.z) * 0.5);
        lk.mesh.position.copy(linkMid);
        lk.mesh.quaternion.setFromUnitVectors(upAxis, linkDir.clone().normalize());

        lk.flowBoost = Math.max(0, (lk.flowBoost || 0) - dt * 0.18);
        const linkActive = lk.flowBoost > 0.08 || nA.activeEnergy > 0.2 || nB.activeEnergy > 0.2 || (nA.stats && nA.stats.active) || (nB.stats && nB.stats.active);
        // Scale dash repeat by link length so dashes stay crisp & proportional
        lk.tex.repeat.y = Math.max(4, Math.round(len * 1.15));
        const flowSpeed = linkActive ? (2.6 + lk.flowBoost * 2.2) : 0.45;
        lk.tex.offset.y -= dt * flowSpeed * (lk.flowDir || 1);

        const thick = linkActive ? (1.35 + 0.18 * Math.sin(simTime * 8 + li)) : 0.72;
        lk.mesh.scale.set(thick, len, thick);
        if (lk.bId !== 'pc_bridge') {
          lk.mat.opacity = linkActive ? 0.78 : 0.24;
        }
      });

      // Ambient heartbeat pulses so the living system always breathes
      ambientPulseTimer += dt;
      if (ambientPulseTimer >= (coreBusy ? 0.55 : 1.85)) {
        ambientPulseTimer = 0;
        const pick = LINKS[Math.floor(Math.random() * LINKS.length)];
        if (pick[1] !== 'pc_bridge' || (lastTelemetry && lastTelemetry.pc_bridge_online)) {
          spawnPacket(pick[0], pick[1], pick[2], coreBusy ? 1.15 : 0.62, coreBusy ? 1.05 : 0.72);
        }
      }

      // Animate traveling packets (supports staggered delayT < 0 for smooth 3-pulse trains!)
      for (let i = packets.length - 1; i >= 0; i--) {
        const pk = packets[i];
        pk.t += dt * pk.speed;
        if (pk.t < 0) {
          pk.mesh.visible = false;
          continue;
        }
        pk.mesh.visible = true;
        if (pk.t >= 1.0) {
          scene.remove(pk.mesh);
          packets.splice(i, 1);
          continue;
        }
        const pA = stationMap[pk.fromId].group.position;
        const pB = stationMap[pk.toId].group.position;
        pk.mesh.position.lerpVectors(pA, pB, pk.t);
        pk.mesh.position.y += -0.10 + Math.sin(pk.t * Math.PI) * (pk.arcH * 0.55);
      }

      // Animate Subagent Workstations (each has a permanent desk, chair & laptop — sleeps with Zzz when idle, opens laptop & types when running!)
      const hangarPos = stationMap.agents.group.position;
      const WALK_DESK_SLOTS = [
        [2.2, WALK_GROUND_Y, -11.5],
        [5.0, WALK_GROUND_Y, -11.0],
        [7.5, WALK_GROUND_Y, -9.6],
        [8.8, WALK_GROUND_Y, -7.2],
        [3.0, WALK_GROUND_Y, -9.6],
        [6.6, WALK_GROUND_Y, -7.4],
      ];
      const nearAgentsOffice = Math.hypot(walkState.x - hangarPos.x, walkState.z - hangarPos.z) < 6.4;
      droneMap.forEach((dr) => {
        const isRun = dr.data.status === 'running' || simTime < (dr.localWakeUntil || 0);
        const isErr = dr.data.status === 'error' && !isRun;
        if (dr.prevVisualRun !== isRun) {
          dr.prevVisualRun = isRun;
          const col = isErr ? 0xe85d5d : (isRun ? 0x67e8f9 : 0x7bc88d);
          dr.bodyMat.color.setHex(col);
          dr.bodyMat.emissive.setHex(col);
          dr.bodyMat.emissiveIntensity = isRun ? 0.52 : 0.16;
          dr.visorMat.color.setHex(isRun ? 0x67e8f9 : (isErr ? 0xf87171 : 0x264b54));
          dr.trimMat.color.setHex(isRun ? 0x67e8f9 : 0x456e54);
          dr.beamMat.color.setHex(col);
          dr.beamMat.opacity = isRun ? 0.78 : 0.22;
          const badge = isRun ? (dr.data.duration_sec ? `⌨️ за ноутом · ${dr.data.duration_sec}с` : '⌨️ за ноутом…') : (isErr ? `✗ ${dr.data.duration_sec}с` : '😴 спит');
          const shortRole = String(dr.data.role || dr.data.type || 'Agent').slice(0, 20);
          dr.el.classList.toggle('running', isRun);
          dr.el.classList.toggle('err', isErr);
          dr.el.innerHTML = `<span class="b3d-l-title">🧑‍💻 ${shortRole}</span><span class="b3d-l-sub">${badge}</span>`;
        }
        const slot = WALK_DESK_SLOTS[dr.idx % WALK_DESK_SLOTS.length];
        dr.group.position.lerp(tmpVec.set(slot[0], slot[1], slot[2]), Math.min(1, dt * 4));
        dr.group.lookAt(hangarPos.x, dr.group.position.y, hangarPos.z);

        const kPose = Math.min(1, dt * 7);
        if (isRun) {
          // Awake & sitting upright at desk, laptop wide open, typing fast!
          dr.upperBody.rotation.x += (0.08 - dr.upperBody.rotation.x) * kPose;
          dr.headGroup.rotation.x += (0.14 + Math.sin(simTime * 4 + dr.idx) * 0.05 - dr.headGroup.rotation.x) * kPose;
          dr.armL.rotation.x = -1.18 + Math.sin(simTime * 16 + dr.idx) * 0.16;
          dr.armR.rotation.x = -1.18 + Math.cos(simTime * 16 + dr.idx) * 0.16;
          dr.laptopLid.rotation.x += (0.22 - dr.laptopLid.rotation.x) * kPose;
          dr.laptopScreenMat.opacity = 0.85 + 0.15 * Math.sin(simTime * 9 + dr.idx);
          dr.lapKeys.material.opacity = 0.65;
          dr.zzzMesh.visible = false;
        } else {
          // Sleeping peacefully slumped forward onto the desk, laptop shut, floating Zzz!
          const breathe = Math.sin(simTime * 1.9 + dr.idx * 1.4);
          dr.upperBody.rotation.x += ((0.68 + breathe * 0.035) - dr.upperBody.rotation.x) * kPose;
          dr.headGroup.rotation.x += (0.36 - dr.headGroup.rotation.x) * kPose;
          dr.armL.rotation.x += (-1.22 - dr.armL.rotation.x) * kPose;
          dr.armR.rotation.x += (-1.22 - dr.armR.rotation.x) * kPose;
          dr.laptopLid.rotation.x += (-1.42 - dr.laptopLid.rotation.x) * kPose;
          dr.laptopScreenMat.opacity = 0.06;
          dr.lapKeys.material.opacity = 0.05;

          const zPhase = (simTime * 0.42 + dr.idx * 0.33) % 1.0;
          dr.zzzMesh.visible = true;
          dr.zzzMesh.position.set(
            0.22 + Math.sin(zPhase * Math.PI * 2) * 0.06,
            1.02 + zPhase * 0.58,
            0.18
          );
          dr.zzzMesh.scale.setScalar(0.72 + zPhase * 0.38);
          dr.zzzMat.opacity = Math.sin(zPhase * Math.PI) * 0.88;
          dr.zzzMesh.lookAt(camera.position);
        }

        const bPos = dr.beam.geometry.attributes.position;
        bPos.setXYZ(0, dr.group.position.x, dr.group.position.y + 0.72, dr.group.position.z);
        bPos.setXYZ(1, hangarPos.x, hangarPos.y + 0.35, hangarPos.z);
        bPos.needsUpdate = true;

        const showDroneLabel = isRun || nearAgentsOffice || selectedStationId === 'agents' || (stationMap.agents && stationMap.agents.activeEnergy > 0.25);
        if (!mineOnly) {
          positionLabel(dr.el, dr.group.position, 1.48, showDroneLabel, isRun ? 80 : 35);
        }
      });

      // Animate Linux Process Satellites orbiting their parent stations with live beams
      const anchorSlotCount = {};
      procSats.forEach((sat, idx) => {
        const anchorNode = stationMap[sat.anchorId] || stationMap.core;
        const anchorPos = anchorNode.group.position;
        const slot = anchorSlotCount[sat.anchorId] || 0;
        anchorSlotCount[sat.anchorId] = slot + 1;

        const cpu = Number(sat.data.cpu || 0.2);
        sat.phase += dt * (0.28 + Math.min(1.4, cpu * 0.12));
        const r = 1.85 + (slot % 3) * 0.48;
        const ang = sat.phase + slot * 2.1;
        const yOff = 1.25 + (slot % 2) * 0.55 + Math.sin(sat.phase * 1.6 + idx) * 0.22;
        sat.mesh.position.set(
          anchorPos.x + Math.cos(ang) * r,
          anchorPos.y + yOff,
          anchorPos.z + Math.sin(ang) * r
        );
        sat.mesh.rotation.y += dt * 1.3;
        sat.mesh.rotation.x += dt * 0.6;

        const bPos = sat.beam.geometry.attributes.position;
        bPos.setXYZ(0, sat.mesh.position.x, sat.mesh.position.y, sat.mesh.position.z);
        bPos.setXYZ(1, anchorPos.x, anchorPos.y + 0.45, anchorPos.z);
        bPos.needsUpdate = true;

        const anchorActive = Boolean(anchorNode.stats && anchorNode.stats.active) || anchorNode.activeEnergy > 0.25;
        const satDist = Math.hypot(walkState.x - anchorPos.x, walkState.z - anchorPos.z);
        const showProcLabel = (Boolean(sat.data.key) && satDist < 10.5) || (selectedStationId === sat.anchorId);
        if (!mineOnly) {
          positionLabel(sat.el, sat.mesh.position, 0.42, showProcLabel, anchorActive ? 65 : 32);
        }
      });

      flushFrameLabels();
      renderer.render(scene, camera);
    }

    function setActive(on) {
      active = Boolean(on);
      if (active) {
        resize();
        lastMs = performance.now();
        pollBrainLive();
        if (!pollTimer) pollTimer = setInterval(pollBrainLive, 1800);
        if (!rafId) rafId = requestAnimationFrame(animate);
      } else {
        walkState.keys = Object.create(null);
        walkState.joyX = 0;
        walkState.joyY = 0;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      }
    }

    return {
      isReady: true,
      setActive,
      setSkyFocus,
      isSkyFocus: () => skyFocus,
      setShowLabels: (v) => {
        showLabels = Boolean(v);
        try { localStorage.setItem('aelita_3d_labels', showLabels ? '1' : '0'); } catch (_) {}
      },
      getShowLabels: () => showLabels,
      resetCamera,
      focusStation,
      triggerChatPulse,
      setWalkInput: (x, y) => {
        walkState.joyX = Math.max(-1, Math.min(1, Number(x) || 0));
        walkState.joyY = Math.max(-1, Math.min(1, Number(y) || 0));
      },
      setSprint: (on) => { walkState.sprint = Boolean(on); },
      triggerJump,
      interactNearby,
      pushTermLog: (kind, text) => {
        if (stationMap.terminal && stationMap.terminal.hero && stationMap.terminal.hero.userData.drawTerm) {
          const ud = stationMap.terminal.hero.userData;
          ud.termLogs = (ud.termLogs || []).concat([{ kind: kind || 'log', text: String(text || '') }]).slice(-7);
          ud.drawTerm(null, true);
        }
      },
      wakeSubagent: (agentId, holdSec = 75) => {
        const dr = droneMap.get(agentId) || [...droneMap.values()][0];
        if (!dr) return;
        dr.localWakeUntil = Math.max(dr.localWakeUntil || 0, simTime + holdSec);
        activateStation('agents', Math.min(holdSec, 12));
        activateStation('core', Math.min(holdSec, 12));
        spawnPacketTrain('core', 'agents', 0x67e8f9, 3, 0.58, 1.25);
      },
      sleepSubagent: (agentId) => {
        const dr = droneMap.get(agentId);
        if (dr) dr.localWakeUntil = simTime + 3.0;
      },
      setTgBotsCount: (count) => {
        const st = libStandMap.tg_bots;
        if (!st) return;
        const n = Math.max(0, Number(count) || 0);
        const label = `${n} БОТОВ`;
        st.drawScreen('TELEGRAM BOT', label, '@KOTEHOKbot', 't.me · вход', '● [клик / E: открыть]');
        const subEl = st.el && st.el.querySelector('.b3d-l-sub');
        if (subEl) subEl.textContent = label;
      },
      setMusicState: (info) => {
        const st = libStandMap.media_player;
        if (!st || !info) return;
        const playing = Boolean(info.playing);
        mediaMusicPlaying = playing;
        const title = String(info.title || 'Выбери поток').slice(0, 22);
        const sub = String(info.subtitle || 'EU / 320k Live').slice(0, 22);
        const q = String(info.quality || (playing ? 'LIVE' : 'READY')).slice(0, 12);
        st.drawScreen(
          playing ? '▶ В ЭФИРЕ' : '⏸ SOUND DECK',
          q.toUpperCase(),
          title,
          sub,
          playing ? '● ИГРАЕТ · [E: пульт]' : '● [клик / E: открыть]'
        );
        const subEl = st.el && st.el.querySelector('.b3d-l-sub');
        if (subEl) subEl.textContent = playing ? `▶ ${title.slice(0, 14)}` : 'EU · 320k';
      },
      setAelitaArcadeMode: (playing, mode) => {
        if (playing) {
          const lbl = mode === 'aelita' ? '⚡ Играю с тобой в Battle City!' : '🕹️ Болею за тебя в Battle City!';
          queueAelitaAction({ kind: 'arcade', id: 'battle_city', label: lbl }, 14.0, 'Battle City 2P');
        }
      },
      updateShopShowcase: (items, stats, pavilions, filterMeta) => {
        const mainPv = Array.isArray(pavilions) ? pavilions.find((p) => Number(p.slot) === MARKET_MAIN_SLOT) : null;
        if (shopHologram && shopHologram.setItems) shopHologram.setItems(items, stats, mainPv);
        marketDist.applyPavilionsData(pavilions, stats, filterMeta);
      },
      stepShopFloor: (delta) => (shopHologram && shopHologram.stepShopFloor ? shopHologram.stepShopFloor(Number(delta) || 1) : 0),
      getShopFloor: () => (shopHologram && shopHologram.getShopFloor ? shopHologram.getShopFloor() : 0),
      setShopFocus,
      isShopFocus: () => shopFocus,
      stepShopSlide: (delta) => {
        if (shopHologram && shopHologram.stepSlide) shopHologram.stepSlide(Number(delta) || 1);
      },
      getShopSlideMeta: () => (shopHologram && shopHologram.getSlideMeta ? shopHologram.getSlideMeta() : null),
      setMarketFloor: (fl) => setMarketFloor(fl, true),
      stepMarketFloor: (delta) => setMarketFloor((walkState.marketFloor || 0) + (Number(delta) || 0), true),
      getMarketFloor: () => walkState.marketFloor || 0,
      teleportToServerRoom: () => {
        if (document.body.classList.contains('guest-mode')) return;
        if (skyFocus) setSkyFocus(false);
        if (shopFocus) setShopFocus(false);
        walkState.marketFloor = 0;
        walkState.curGroundY = WALK_GROUND_Y;
        marketDist.syncAtriumToFloor(0, 0);
        marketDist.atriumFloorGroup.position.y = 0;
        onMarketFloorChange(0);
        walkState.x = 0;
        walkState.z = 7.6;
        walkState.y = WALK_GROUND_Y;
        walkState.vy = 0;
        walkState.grounded = true;
        walkState.yaw = Math.PI;
        walkState.autoTargetId = null;
        walkState.locationKind = 'server_room';
        onLocationChange('server_room');
        camState.goalTarget.set(0, WALK_GROUND_Y + 1.1, 7.6);
        camState.goalTheta = 0;
        camState.goalPhi = 1.24;
        camState.goalRadius = 7.6;
      },
      teleportToMarket: () => {
        if (skyFocus) setSkyFocus(false);
        if (shopFocus) setShopFocus(false);
        elevAnim.active = false;
        elevAnim.curFloorY = WALK_GROUND_Y;
        if (elevPlatformGroup) elevPlatformGroup.position.y = 0;
        if (hubElevPos) hubElevPos.y = -0.22;
        applyMarketFloorVisuals(0, 0);
        walkState.curGroundY = WALK_GROUND_Y;
        marketDist.atriumFloorGroup.position.y = 0;
        walkState.x = HUB_CENTER.x;
        walkState.z = HUB_CENTER.z;
        walkState.y = WALK_GROUND_Y;
        walkState.vy = 0;
        walkState.grounded = true;
        walkState.yaw = MARKET_ANGLE;
        walkState.autoTargetId = null;
        marketDist.updateStreaming(0);
        camState.goalTarget.set(walkState.x, walkState.y + 1.1, walkState.z);
        const wantTheta = MARKET_ANGLE + Math.PI;
        let diff = wantTheta - camState.theta;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        camState.goalTheta = camState.theta + diff;
        camState.goalPhi = 1.24;
        camState.goalRadius = 9.2;
      },
      teleportToPavilion: (slotNum) => {
        if (skyFocus) setSkyFocus(false);
        if (shopFocus) setShopFocus(false);
        const coords = marketDist.getSlotLocalCoords(slotNum);
        const fl = coords.floor || 0;
        walkState.marketFloor = fl;
        walkState.curGroundY = WALK_GROUND_Y + fl * MARKET_FLOOR_H;
        marketDist.syncAtriumToFloor(fl, 0);
        marketDist.atriumFloorGroup.position.y = fl * MARKET_FLOOR_H;
        onMarketFloorChange(fl);
        marketDist.ensureCellsUpTo(coords.cellIdx + 10);
        const dest = marketToWorld(0, coords.inAtrium ? 64.0 : coords.cz);
        walkState.x = dest.x;
        walkState.z = dest.z;
        walkState.y = walkState.curGroundY;
        walkState.vy = 0;
        walkState.grounded = true;
        walkState.yaw = coords.inAtrium ? MARKET_ANGLE : (coords.isRight ? (MARKET_ANGLE + Math.PI / 2) : (MARKET_ANGLE - Math.PI / 2));
        walkState.autoTargetId = null;
        marketDist.updateStreaming(coords.cz);
        camState.goalTarget.set(walkState.x, walkState.y + 1.1, walkState.z);
        const wantTheta = MARKET_ANGLE + Math.PI;
        let diff = wantTheta - camState.theta;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        camState.goalTheta = camState.theta + diff;
        camState.goalPhi = 1.24;
        camState.goalRadius = 7.6;
      },
      setMarketFloor,
      teleportToGuest,
      showAelitaBubble,
      captureAelitaEye: (optsSnap = {}) => {
        const facePlayer = optsSnap.facePlayer !== false;
        if (facePlayer) {
          aelitaForcedGreetUntil = Math.max(aelitaForcedGreetUntil, simTime + 3.0);
          aelitaForcedLookX = walkState.x;
          aelitaForcedLookZ = walkState.z;
          aelitaAI.yaw = Math.atan2(walkState.x - aelitaAI.x, walkState.z - aelitaAI.z);
          aelitaRig.root.rotation.y = aelitaAI.yaw;
        }
        const lookVec = facePlayer ? new THREE.Vector3(walkState.x, walkState.y + 1.15, walkState.z) : null;
        const img = captureAelitaEyePanorama(lookVec);
        return {
          image_b64: img,
          aelita_pos: { x: aelitaAI.x, z: aelitaAI.z, yaw: aelitaAI.yaw, state: aelitaAI.state },
          players: collectSpatialPlayers(optsSnap.localName || 'Админ', optsSnap.localRole || 'owner'),
          dist_to_local: Math.hypot(walkState.x - aelitaAI.x, walkState.z - aelitaAI.z),
        };
      },
      getAelitaSpatialState: () => ({
        x: aelitaAI.x,
        z: aelitaAI.z,
        yaw: aelitaAI.yaw,
        state: aelitaAI.state,
        dist_to_local: Math.hypot(walkState.x - aelitaAI.x, walkState.z - aelitaAI.z),
      }),
      getLocalPlayerState: () => ({
        x: walkState.x,
        y: walkState.y,
        z: walkState.z,
        yaw: walkState.yaw,
        moving: Boolean(walkState.isMovingNow),
        grounded: Boolean(walkState.grounded),
      }),
      setLocalSpawn: (x, z) => {
        if (typeof x === 'number') walkState.x = x;
        if (typeof z === 'number') walkState.z = z;
      },
      syncRemotePlayers: (list) => {
        const keep = new Set();
        (Array.isArray(list) ? list : []).forEach((p) => {
          if (p && p.pid) {
            keep.add(p.pid);
            upsertRemotePlayer(p);
          }
        });
        [...remotePlayers.keys()].forEach((pid) => {
          if (!keep.has(pid)) removeRemotePlayer(pid);
        });
      },
      expandCraftsFairCells: (count, customNamesMap) => {
        if (mineHubGroup && mineHubGroup.userData && mineHubGroup.userData.ensureCraftsFairCells) {
          mineHubGroup.userData.ensureCraftsFairCells(count, customNamesMap);
        }
      },
      registerTierMeta: (fl, meta) => {
        const n = Math.round(Number(fl) || 0);
        if (meta && typeof meta === 'object') {
          MARKET_TIER_META[n] = Object.assign({}, getTierMeta(n), meta);
          if (marketDist && marketDist.redrawHoloLevelMap) marketDist.redrawHoloLevelMap(walkState.marketFloor || 0);
        }
      },
      upsertRemotePlayer,
      removeRemotePlayer,
      showPlayerBubble,
      resize,
    };
  }

  window.createAelitaBrain3D = createBrain3D;
})();
