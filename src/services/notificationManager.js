/* =========================================================
   ZashFlow Notification Manager (Capacitor Native + Web Fallback)
   - Native Android & iOS: @capacitor/local-notifications +
     @capacitor/push-notifications + ZashFlowNativeSettings
   - Desktop Web Fallback: Standard Web Notification / SW Push
   ========================================================= */
(() => {
  'use strict';

  const CHANNEL_ID = 'zashflow_floating_alerts';
  const CHANNEL_NAME = 'ZashFlow Priority Alerts';
  const CHANNEL_DESC = 'Floating alerts for schedules and reminders.';
  const TOKEN_KEY = 'zashflow:nativeFcmToken';
  const SETUP_SEEN_KEY = 'zashflow:nativeNotifSetupSeenV4';
  const DAYS_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const WD_MAP = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  const WIB_OFFSET_MS = 7 * 3600 * 1000;

  function cap() {
    return typeof window !== 'undefined' ? window.Capacitor || null : null;
  }

  function plugins() {
    const c = cap();
    return (c && c.Plugins) ? c.Plugins : {};
  }

  function isCapacitorNative() {
    try {
      const c = cap();
      return !!(c && typeof c.isNativePlatform === 'function' && c.isNativePlatform());
    } catch {
      return false;
    }
  }

  function isLegacyBridge() {
    try {
      return !!(window.ZashFlowNative && typeof window.ZashFlowNative.isNative === 'function' && window.ZashFlowNative.isNative());
    } catch {
      return false;
    }
  }

  function isNative() {
    return isCapacitorNative() || isLegacyBridge();
  }

  function getPlatform() {
    if (isCapacitorNative()) {
      try {
        const p = String(cap().getPlatform() || '').toLowerCase();
        if (p === 'android' || p === 'ios') return p;
      } catch { /* noop */ }
    }
    if (isLegacyBridge() && typeof window.ZashFlowNative.getPlatform === 'function') {
      try {
        const p = String(window.ZashFlowNative.getPlatform() || '').toLowerCase();
        if (p === 'android' || p === 'ios') return p;
      } catch { /* noop */ }
    }
    return 'web';
  }

  function localNotifs() {
    return plugins().LocalNotifications || null;
  }

  function pushNotifs() {
    // Android builds ship without google-services.json: PushNotifications.register() would crash.
  // Local notifications only on Android.
  if (getPlatform() === 'android') return null;
  return plugins().PushNotifications || null;
  }

  function nativeSettings() {
    return plugins().ZashFlowNativeSettings || null;
  }

  function splashPlugin() {
    return plugins().SplashScreen || null;
  }

  function getSavedToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
  }

  function saveToken(tok) {
    try {
      if (tok) localStorage.setItem(TOKEN_KEY, String(tok));
      else localStorage.removeItem(TOKEN_KEY);
    } catch { /* noop */ }
  }

  function getWibParts(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(now);
    const get = (t) => parts.find((p) => p.type === t)?.value || '00';
    return {
      year: Number(get('year')),
      month: Number(get('month')),
      day: Number(get('day')),
      dayIdx: WD_MAP[get('weekday')] ?? 0,
      hour: Number(get('hour')) % 24,
      minute: Number(get('minute')),
      second: Number(get('second'))
    };
  }

  function parseStartMinutes(timeStr) {
    if (typeof timeStr !== 'string' || !timeStr.trim()) return null;
    const clean = timeStr.replace(/[–—]/g, '-').replace(/wib/gi, '').trim();
    const m = clean.match(/(\d{1,2})[:.](\d{2})/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (!(h >= 0 && h <= 23 && min >= 0 && min <= 59)) return null;
    return h * 60 + min;
  }

  function nextWibOccurrenceDate(targetDayIdx, minuteOfDay, now = new Date()) {
    const wib = getWibParts(now);
    const midnightUtcMs = Date.UTC(wib.year, wib.month - 1, wib.day, 0, 0, 0, 0) - WIB_OFFSET_MS;
    const nowMs = now.getTime();
    const dayDelta = (targetDayIdx - wib.dayIdx + 7) % 7;
    let fireMs = midnightUtcMs + (dayDelta * 1440 + minuteOfDay) * 60000;
    if (fireMs <= nowMs + 5000) {
      fireMs += 7 * 86400000;
    }
    return new Date(fireMs);
  }

  function hashNotificationId(str, base = 10000, span = 75000) {
    let h = 2166136261;
    const s = String(str || 'zf');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return base + ((h >>> 0) % span);
  }

  let initialized = false;
  let listenersBound = false;
  let lastCtx = {
    apiBaseUrl: '',
    user: 'zaki',
    userName: 'Zaki',
    schedule: [],
    reminder: { enabled: true, leadMin: 15, sound: true },
    onNavigate: null,
    onReadinessChange: null
  };
  let lastReadiness = {
    permissionStatus: 'default',
    channelImportance: 5,
    channelId: CHANNEL_ID,
    isBatteryUnrestricted: true,
    isNotificationsEnabled: false,
    isXiaomi: false,
    platform: getPlatform(),
    isNative: isNative(),
    fcmToken: getSavedToken(),
    pushError: ''
  };

  function normalizePerm(raw) {
    const s = String(raw || '').toLowerCase();
    if (s === 'granted') return 'granted';
    if (s === 'denied') return 'denied';
    if (s === 'prompt' || s === 'prompt-with-rationale' || s === 'default') return 'default';
    return 'default';
  }

  async function ensureFloatingChannel() {
    if (!isCapacitorNative() || getPlatform() !== 'android') return true;
    const channel = {
      id: CHANNEL_ID,
      name: CHANNEL_NAME,
      description: CHANNEL_DESC,
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true
    };
    try {
      const ln = localNotifs();
      if (ln && typeof ln.createChannel === 'function') {
        await ln.createChannel(channel);
      }
    } catch { /* channel may already exist from native MainActivity */ }
    try {
      const pn = pushNotifs();
      if (pn && typeof pn.createChannel === 'function') {
        await pn.createChannel(channel);
      }
    } catch { /* optional */ }
    return true;
  }

  async function registerTokenWithBackend(token) {
    const fcmToken = String(token || getSavedToken() || '').trim();
    const apiBase = String(lastCtx.apiBaseUrl || '').replace(/\/+$/, '');
    if (!fcmToken || !apiBase) return false;
    try {
      const res = await fetch(`${apiBase}/api/devices/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          userId: lastCtx.user || 'zaki',
          userName: lastCtx.userName || (lastCtx.user === 'niza' ? 'Niza' : 'Zaki'),
          platform: getPlatform(),
          fcmToken,
          timezone: 'Asia/Jakarta',
          schedule: Array.isArray(lastCtx.schedule) ? lastCtx.schedule : undefined,
          reminder: lastCtx.reminder || undefined,
          updatedAt: Date.now()
        })
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function bindNativeListeners() {
    if (!isCapacitorNative() || listenersBound) return;
    listenersBound = true;

    const ln = localNotifs();
    if (ln && typeof ln.addListener === 'function') {
      try {
        await ln.addListener('localNotificationActionPerformed', (event) => {
          const extra = event?.notification?.extra || {};
          if (typeof lastCtx.onNavigate === 'function') {
            lastCtx.onNavigate(extra.view || 'schedule', extra.user || lastCtx.user);
          }
        });
      } catch { /* noop */ }
    }

    const pn = pushNotifs();
    if (pn && typeof pn.addListener === 'function') {
      try {
        await pn.addListener('registration', async (tokenObj) => {
          const tok = String(tokenObj?.value || '').trim();
          if (!tok) return;
          saveToken(tok);
          lastReadiness.fcmToken = tok;
          lastReadiness.pushError = '';
          await registerTokenWithBackend(tok);
          if (typeof lastCtx.onReadinessChange === 'function') {
            lastCtx.onReadinessChange({ ...lastReadiness });
          }
        });
        await pn.addListener('registrationError', (err) => {
          lastReadiness.pushError = String(err?.error || err?.message || 'Firebase config not installed yet');
          if (typeof lastCtx.onReadinessChange === 'function') {
            lastCtx.onReadinessChange({ ...lastReadiness });
          }
        });
        await pn.addListener('pushNotificationActionPerformed', (event) => {
          const data = event?.notification?.data || {};
          if (typeof lastCtx.onNavigate === 'function') {
            lastCtx.onNavigate(data.view || 'schedule', data.user || lastCtx.user);
          }
        });
      } catch { /* noop */ }
    }
  }

  async function registerRemotePush() {
    if (!isCapacitorNative()) return false;
    const pn = pushNotifs();
    if (!pn) return false;
    try {
      await bindNativeListeners();
      const status = await pn.checkPermissions();
      if (status?.receive !== 'granted') return false;
      await pn.register();
      return true;
    } catch {
      return false;
    }
  }

  async function checkReadiness() {
    const plat = getPlatform();
    if (isCapacitorNative()) {
      let permStatus = 'default';
      let channelImportance = 5;
      let isBatteryUnrestricted = true;
      let isXiaomi = false;
      let alertStyle = '';
      let flavor = lastCtx.user || 'zaki';

      const ns = nativeSettings();
      if (ns && typeof ns.checkNotificationReadiness === 'function') {
        try {
          const r = await ns.checkNotificationReadiness();
          permStatus = normalizePerm(r?.permissionStatus);
          channelImportance = typeof r?.channelImportance === 'number' ? r.channelImportance : 5;
          isBatteryUnrestricted = r?.isBatteryUnrestricted !== false;
          isXiaomi = !!r?.isXiaomi;
          alertStyle = String(r?.alertStyle || '');
          if (r?.flavor === 'niza' || r?.flavor === 'zaki') flavor = r.flavor;
        } catch { /* fallback to LocalNotifications check below */ }
      }

      const ln = localNotifs();
      if (ln && typeof ln.checkPermissions === 'function') {
        try {
          const lp = await ln.checkPermissions();
          const norm = normalizePerm(lp?.display);
          if (norm === 'granted' || permStatus === 'default') permStatus = norm;
        } catch { /* noop */ }
      }

      lastReadiness = {
        permissionStatus: permStatus,
        channelImportance,
        channelId: CHANNEL_ID,
        isBatteryUnrestricted,
        isNotificationsEnabled: permStatus === 'granted',
        isXiaomi,
        alertStyle,
        flavor,
        platform: plat,
        isNative: true,
        fcmToken: getSavedToken(),
        pushError: lastReadiness.pushError || ''
      };
      return { ...lastReadiness };
    }

    if (isLegacyBridge()) {
      const p = normalizePerm(window.ZashFlowNative.getNotificationPermission?.());
      lastReadiness = {
        permissionStatus: p,
        channelImportance: p === 'granted' ? 5 : 0,
        channelId: CHANNEL_ID,
        isBatteryUnrestricted: true,
        isNotificationsEnabled: p === 'granted',
        isXiaomi: !!window.ZashFlowNative.isXiaomiDevice?.(),
        platform: plat,
        isNative: true,
        fcmToken: '',
        pushError: ''
      };
      return { ...lastReadiness };
    }

    const webPerm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
    lastReadiness = {
      permissionStatus: webPerm,
      channelImportance: webPerm === 'granted' ? 5 : 0,
      channelId: CHANNEL_ID,
      isBatteryUnrestricted: true,
      isNotificationsEnabled: webPerm === 'granted',
      isXiaomi: /Xiaomi|Redmi|POCO|Mi\s/i.test(navigator.userAgent || ''),
      platform: 'web',
      isNative: false,
      fcmToken: '',
      pushError: ''
    };
    return { ...lastReadiness };
  }

  function getCachedPermission() {
    if (isCapacitorNative()) return lastReadiness.permissionStatus || 'default';
    if (isLegacyBridge()) return normalizePerm(window.ZashFlowNative.getNotificationPermission?.());
    return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  }

  async function requestPermissions() {
    if (isCapacitorNative()) {
      await ensureFloatingChannel();
      await bindNativeListeners();
      let perm = 'default';
      try {
        const ln = localNotifs();
        if (ln && typeof ln.requestPermissions === 'function') {
          const res = await ln.requestPermissions();
          perm = normalizePerm(res?.display);
        }
      } catch { /* noop */ }
      try {
        const pn = pushNotifs();
        if (pn && typeof pn.requestPermissions === 'function') {
          const pres = await pn.requestPermissions();
          if (normalizePerm(pres?.receive) === 'granted') {
            perm = 'granted';
            await pn.register().catch(() => {});
          }
        }
      } catch { /* noop */ }
      const r = await checkReadiness();
      if (r.permissionStatus === 'granted') perm = 'granted';
      if (typeof lastCtx.onReadinessChange === 'function') lastCtx.onReadinessChange(r);
      return perm;
    }

    if (isLegacyBridge() && typeof window.ZashFlowNative.requestNotificationPermission === 'function') {
      return await new Promise((resolve) => {
        const prev = window.__onZashFlowNativePerm;
        window.__onZashFlowNativePerm = (res) => {
          window.__onZashFlowNativePerm = prev;
          resolve(normalizePerm(res));
        };
        try { window.ZashFlowNative.requestNotificationPermission(); } catch { resolve('default'); }
      });
    }

    if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
      return await Notification.requestPermission();
    }
    return 'unsupported';
  }

  async function syncLocalSchedule({ user = 'zaki', userName = 'Zaki', enabled = true, leadMin = 15, sound = true, schedule = [] } = {}) {
    lastCtx.user = user;
    lastCtx.userName = userName;
    lastCtx.schedule = schedule;
    lastCtx.reminder = { enabled: !!enabled, leadMin: Number(leadMin) || 15, sound: sound !== false };

    if (isLegacyBridge() && !isCapacitorNative() && typeof window.ZashFlowNative.syncSchedule === 'function') {
      try {
        window.ZashFlowNative.syncSchedule(JSON.stringify({
          user, userName, enabled: !!enabled, leadMin: Number(leadMin) || 15, sound: sound !== false, schedule
        }));
      } catch { /* noop */ }
      return { scheduled: 0, native: true };
    }

    if (!isCapacitorNative()) return { scheduled: 0, native: false };

    const ln = localNotifs();
    if (!ln) return { scheduled: 0, native: true };

    await ensureFloatingChannel();

    try {
      const pending = await ln.getPending();
      const oldIds = (pending?.notifications || [])
        .map((n) => n.id)
        .filter((id) => id >= 10000 && id < 90000);
      if (oldIds.length) {
        await ln.cancel({ notifications: oldIds.map((id) => ({ id })) });
      }
    } catch { /* noop */ }

    if (!enabled || !Array.isArray(schedule) || schedule.length < 7) {
      await registerTokenWithBackend();
      return { scheduled: 0, native: true };
    }

    const lead = Math.max(1, Math.min(180, Number(leadMin) || 15));
    const now = new Date();
    const notifications = [];

    for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
      const dayItems = Array.isArray(schedule[dayIdx]) ? schedule[dayIdx] : [];
      for (let i = 0; i < dayItems.length; i++) {
        const it = dayItems[i];
        if (!it || typeof it !== 'object') continue;
        const type = String(it.type || '').trim().toLowerCase();
        const title = String(it.title || '').trim();
        const timeStr = String(it.time || '').trim();
        if (!title || !timeStr || type === 'ppa' || /\bppa\b/i.test(title)) continue;

        const startMin = parseStartMinutes(timeStr);
        if (startMin === null) continue;
        const safeId = String(it.id || `${dayIdx}_${i}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 28) || 'session';

        // 1) Pre-reminder (exact WIB, crosses midnight cleanly if needed)
        const rawPre = startMin - lead;
        const preDayIdx = rawPre < 0 ? (dayIdx + 6) % 7 : dayIdx;
        const preMinOfDay = rawPre < 0 ? rawPre + 1440 : rawPre;
        const preAt = nextWibOccurrenceDate(preDayIdx, preMinOfDay, now);

        notifications.push({
          id: hashNotificationId(`${user}|${dayIdx}|${safeId}|pre`),
          title,
          body: `${timeStr} · in ${lead} min`,
          largeBody: `${DAYS_EN[dayIdx]} · ${timeStr} · in ${lead} min`,
          channelId: CHANNEL_ID,
          sound: sound ? 'default' : undefined,
          smallIcon: 'ic_stat_zashflow',
          autoCancel: true,
          schedule: {
            at: preAt,
            repeats: true,
            every: 'week',
            allowWhileIdle: true
          },
          extra: { view: 'schedule', user, kind: 'pre' }
        });

        // 2) Exact start reminder
        const startAt = nextWibOccurrenceDate(dayIdx, startMin, now);
        notifications.push({
          id: hashNotificationId(`${user}|${dayIdx}|${safeId}|start`),
          title,
          body: timeStr,
          largeBody: `${DAYS_EN[dayIdx]} · ${timeStr}`,
          channelId: CHANNEL_ID,
          sound: sound ? 'default' : undefined,
          smallIcon: 'ic_stat_zashflow',
          autoCancel: true,
          schedule: {
            at: startAt,
            repeats: true,
            every: 'week',
            allowWhileIdle: true
          },
          extra: { view: 'schedule', user, kind: 'start' }
        });
      }
    }

    const capped = notifications.slice(0, 60);
    if (capped.length) {
      try {
        await ln.schedule({ notifications: capped });
      } catch { /* permission not granted yet */ }
    }

    await registerTokenWithBackend();
    return { scheduled: capped.length, native: true };
  }

  async function showImmediateNativeNotification({ title, body, tag = 'zashflow-now', silent = false, user = 'zaki' } = {}) {
    if (isLegacyBridge() && !isCapacitorNative() && typeof window.ZashFlowNative.showNotification === 'function') {
      try {
        return !!window.ZashFlowNative.showNotification(title, body, tag, !!silent, user);
      } catch {
        return false;
      }
    }
    if (!isCapacitorNative()) return false;
    const ln = localNotifs();
    if (!ln) return false;
    await ensureFloatingChannel();
    const id = hashNotificationId(tag, 91000, 7000);
    try {
      await ln.cancel({ notifications: [{ id }] }).catch(() => {});
      await ln.schedule({
        notifications: [{
          id,
          title: title || 'ZashFlow',
          body: body || 'Scheduled reminder.',
          largeBody: body || 'Scheduled reminder.',
          channelId: CHANNEL_ID,
          sound: silent ? undefined : 'default',
          smallIcon: 'ic_stat_zashflow',
          autoCancel: true,
          schedule: {
            at: new Date(Date.now() + 1500),
            allowWhileIdle: true
          },
          extra: { view: 'schedule', user, kind: 'immediate' }
        }]
      });
      return true;
    } catch {
      return false;
    }
  }

  async function scheduleFiveSecondFloatingTest({
    user = 'zaki',
    userName = 'Zaki',
    title = '',
    body = '',
    silent = false,
    apiBaseUrl = ''
  } = {}) {
    const finalTitle = title || 'ZashFlow';
    const finalBody = body || 'Floating notifications are active.';

    if (isCapacitorNative()) {
      const perm = await requestPermissions();
      if (perm !== 'granted') return { ok: false, reason: perm };
      await ensureFloatingChannel();
      const ln = localNotifs();
      const testId = 99005;
      try {
        await ln.cancel({ notifications: [{ id: testId }] }).catch(() => {});
        await ln.schedule({
          notifications: [{
            id: testId,
            title: finalTitle,
            body: finalBody,
            largeBody: finalBody,
            channelId: CHANNEL_ID,
            sound: silent ? undefined : 'default',
            smallIcon: 'ic_stat_zashflow',
            autoCancel: true,
            schedule: {
              at: new Date(Date.now() + 5000),
              allowWhileIdle: true
            },
            extra: { view: 'schedule', user, kind: 'test_5s' }
          }]
        });
      } catch (err) {
        return { ok: false, reason: String(err?.message || err) };
      }

      // Optional remote FCM test if device token + backend URL are configured
      const tok = getSavedToken();
      const base = String(apiBaseUrl || lastCtx.apiBaseUrl || '').replace(/\/+$/, '');
      if (tok && base) {
        fetch(`${base}/api/notifications/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fcmToken: tok,
            userId: user,
            platform: getPlatform(),
            title: finalTitle,
            body: finalBody,
            delayMs: 5000
          })
        }).catch(() => {});
      }
      return { ok: true, mode: 'capacitor_local_5s' };
    }

    if (isLegacyBridge()) {
      const perm = await requestPermissions();
      if (perm !== 'granted') return { ok: false, reason: perm };
      setTimeout(() => {
        window.ZashFlowNative.showNotification?.(finalTitle, finalBody, 'zashflow-test-5s', !!silent, user);
      }, 5000);
      return { ok: true, mode: 'legacy_native_5s' };
    }

    // Desktop / Web browser fallback (5s timer)
    return { ok: true, mode: 'web_fallback_5s', title: finalTitle, body: finalBody };
  }

  async function openFloatingNotificationSettings() {
    const ns = nativeSettings();
    if (ns && typeof ns.openFloatingNotificationSettings === 'function') {
      try { return await ns.openFloatingNotificationSettings(); } catch (err) {
        return { opened: false, supported: true, error: String(err?.message || err) };
      }
    }
    if (isLegacyBridge() && typeof window.ZashFlowNative.openFloatingSettings === 'function') {
      try { window.ZashFlowNative.openFloatingSettings(); return { opened: true }; } catch { /* noop */ }
    }
    return { opened: false, supported: false };
  }

  async function openBatteryOptimizationSettings() {
    const ns = nativeSettings();
    if (ns && typeof ns.openBatteryOptimizationSettings === 'function') {
      try { return await ns.openBatteryOptimizationSettings(); } catch (err) {
        return { opened: false, supported: true, error: String(err?.message || err) };
      }
    }
    return { opened: false, supported: false };
  }

  async function syncTheme(theme, userId) {
    const ns = nativeSettings();
    if (ns && typeof ns.setTheme === 'function') {
      try { await ns.setTheme({ theme, userId }); return true; } catch { /* noop */ }
    }
    if (isLegacyBridge() && typeof window.ZashFlowNative.setTheme === 'function') {
      try { window.ZashFlowNative.setTheme(theme, userId); return true; } catch { /* noop */ }
    }
    return false;
  }

  async function getFlavor() {
    const ns = nativeSettings();
    if (ns && typeof ns.getFlavor === 'function') {
      try {
        const res = await ns.getFlavor();
        if (res?.flavor === 'niza' || res?.flavor === 'zaki') return res.flavor;
      } catch { /* noop */ }
    }
    if (isLegacyBridge() && typeof window.ZashFlowNative.getFlavor === 'function') {
      try {
        const f = window.ZashFlowNative.getFlavor();
        if (f === 'niza' || f === 'zaki') return f;
      } catch { /* noop */ }
    }
    return null;
  }

  function hasSeenFirstLaunchSetup() {
    try { return localStorage.getItem(SETUP_SEEN_KEY) === '1'; } catch { return false; }
  }

  function markFirstLaunchSetupSeen() {
    try { localStorage.setItem(SETUP_SEEN_KEY, '1'); } catch { /* noop */ }
  }

  async function init(opts = {}) {
    lastCtx = { ...lastCtx, ...opts };
    if (isCapacitorNative()) {
      try {
        const sp = splashPlugin();
        if (sp && typeof sp.hide === 'function') {
          await sp.hide({ fadeOutDuration: 0 });
        }
      } catch { /* noop */ }
      if (!initialized) {
        initialized = true;
        await ensureFloatingChannel();
        await bindNativeListeners();
      }
      const readiness = await checkReadiness();
      if (readiness.permissionStatus === 'granted') {
        registerRemotePush().catch(() => {});
      }
      if (typeof lastCtx.onReadinessChange === 'function') {
        lastCtx.onReadinessChange(readiness);
      }
      return readiness;
    }
    return await checkReadiness();
  }

  window.ZashFlowNotificationManager = {
    CHANNEL_ID,
    isNative,
    isCapacitorNative,
    getPlatform,
    init,
    ensureFloatingChannel,
    checkReadiness,
    getCachedPermission,
    requestPermissions,
    syncLocalSchedule,
    showImmediateNativeNotification,
    scheduleFiveSecondFloatingTest,
    openFloatingNotificationSettings,
    openBatteryOptimizationSettings,
    registerRemotePush,
    syncTheme,
    getFlavor,
    hasSeenFirstLaunchSetup,
    markFirstLaunchSetupSeen
  };
})();
